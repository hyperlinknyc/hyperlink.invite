// ── Live passes ──────────────────────────────────────────────────────
// What's on a pass in someone's Wallet follows the site: change the date, the
// time or the neighbourhood in the admin, colour a chain, drop the address,
// and the phones that hold those passes are told (lib/walletPush.ts), fetch
// the new pass, and show the change on the lock screen.
//
// Each registration (a pass on a phone) carries updated_at. Marking passes
// changed bumps it and pushes; the phone then asks the web service which of
// its passes are newer than the last answer it got, and fetches those.
//
// The address drop has no schedule to fire it (no cron here; see
// app/api/status). The first request after ADDR DROP passes sends it,
// whichever comes first: a guest opening the site, the admin, the door list,
// a phone asking Wallet's web service. drop_alerted makes it go out once per
// drop time, however many requests race for it.

import { after } from 'next/server';
import { q } from './db';
import { WORLD_DEMO } from './defaults';
import { alertGooglePasses, googleSummary, syncGooglePasses } from './googleLive';
import { nyLocalToUtc } from './ical';
import { getSettings, type Settings } from './settings';
import { appleWalletConfigured } from './wallet';
import { pushPassUpdates, type PushTarget } from './walletPush';
import { passSerial } from './walletService';

export type UpdateResult = {
  /** Registrations marked changed (a pass on a phone). */
  passes: number;
  /** Phones told. */
  phones: number;
  sent: number;
  gone: number;
  failed: number;
};

let target: PushTarget | undefined;
/** Tests: send the pushes to a stand-in for Apple's push service. */
export function setPushTarget(t: PushTarget | undefined) {
  target = t;
}

/**
 * Mark passes changed and tell their phones. 'demo' touches demo tickets
 * only: the admin's test alert, which must not reach the live room.
 */
export async function passesChanged(scope: 'all' | 'demo' = 'all'): Promise<UpdateResult> {
  const rows =
    scope === 'demo'
      ? await q(
          `UPDATE wallet_passes w SET updated_at = now()
           FROM codes c WHERE c.door_token = w.door_token AND c.world = $1
           RETURNING w.push_token`,
          [WORLD_DEMO]
        )
      : await q(`UPDATE wallet_passes SET updated_at = now() RETURNING push_token`);
  const [apple] = await Promise.all([pushTo(rows), syncGooglePasses(scope)]);
  return apple;
}

/**
 * One guest's passes, after they're removed: their phone fetches the pass
 * again and gets it voided, without the address (applePassJson). Nobody else
 * is told anything.
 */
export async function passChangedForCode(code: string): Promise<UpdateResult> {
  const rows = await q(
    `UPDATE wallet_passes w SET updated_at = now()
     FROM codes c WHERE c.door_token = w.door_token AND c.code = $1
     RETURNING w.push_token`,
    [code]
  );
  const [apple] = await Promise.all([pushTo(rows), syncGooglePasses('all', code)]);
  return apple;
}

async function pushTo(rows: Record<string, unknown>[]): Promise<UpdateResult> {
  const tokens = [...new Set(rows.map((r) => String(r.push_token ?? '')).filter(Boolean))];
  const out: UpdateResult = { passes: rows.length, phones: tokens.length, sent: 0, gone: 0, failed: 0 };
  if (!tokens.length || !appleWalletConfigured()) return out;

  const res = await pushPassUpdates(tokens, target);
  // Apple says these phones no longer have the pass: it's not in their
  // Wallet, and the ticket card should stop saying it is.
  for (const t of res.gone) await q(`DELETE FROM wallet_passes WHERE push_token = $1`, [t]);
  await q(`UPDATE wallet_state SET pushed_at = now(), pushed_to = $1 WHERE id = 1`, [res.sent]);
  return { ...out, sent: res.sent, gone: res.gone.length, failed: res.failed };
}

const inflight = new Set<Promise<unknown>>();

/**
 * Run after the response has gone, where the request allows it (Next's
 * after()), so nobody waits on Apple; straight away otherwise. Never throws.
 */
export function soon(work: () => Promise<unknown>): void {
  const run = () => {
    const p = work().catch((e) => console.error('wallet update failed', e));
    inflight.add(p);
    void p.finally(() => inflight.delete(p));
    return p;
  };
  try {
    after(run);
  } catch {
    void run();
  }
}

/** Tests: wait for whatever soon() started. */
export async function settled(): Promise<void> {
  while (inflight.size) await Promise.all([...inflight]);
}

/**
 * The drop alert, if the address has just come out and it hasn't gone yet.
 * True when this call sent it.
 */
export async function checkAddressDrop(settings?: Settings, now = new Date()): Promise<boolean> {
  const s = settings ?? (await getSettings());
  if (!s.address.trim() || !s.addressAt.trim()) return false;
  const at = nyLocalToUtc(s.addressAt);
  if (!at || at > now) return false;
  const won = await q(
    `UPDATE wallet_state SET drop_alerted = $1, drop_alerted_at = now()
     WHERE id = 1 AND drop_alerted <> $1 RETURNING 1`,
    [s.addressAt]
  );
  if (!won.length) return false;
  await passesChanged('all');
  await alertGooglePasses('all', now);
  return true;
}

/** checkAddressDrop in the background: for the requests that sweep it. */
export const sweepAddressDrop = (settings?: Settings) => soon(() => checkAddressDrop(settings));

/** The settings a pass shows, or that decide what it says about the address. */
const PASS_KEYS = [
  'edition',
  'eventDate',
  'eventTime',
  'hood',
  'igHandle',
  'startsAt',
  'endsAt',
  'address',
  'addressAt',
  'ticketUrl',
  'ticketPrice',
] as const satisfies readonly (keyof Settings)[];

export const passSettingsChanged = (a: Settings, b: Settings) => PASS_KEYS.some((k) => a[k] !== b[k]);

/**
 * After the admin saves settings. Moving ADDR DROP to now sends the drop
 * alert, and that push carries every other change too; otherwise one update
 * for whatever changed. Never both: each push would be its own alert.
 */
export async function afterSettingsSaved(before: Settings, now: Settings): Promise<void> {
  if (!passSettingsChanged(before, now)) return;
  if (await checkAddressDrop(now)) return;
  await passesChanged('all');
}

type AlertError = { ok: false; error: string };

/**
 * SEND ADDRESS ALERT: the drop alert again, by hand, to every pass. For when
 * the automatic one didn't go (nobody visited) or needs repeating. Only once
 * the address is out: before that the passes would say "out" and link to a
 * page that says "not yet".
 */
export async function sendAddressAlert(now = new Date()): Promise<({ ok: true } & UpdateResult) | AlertError> {
  const s = await getSettings();
  if (!s.address.trim()) return { ok: false, error: 'No address yet: write it in ADDRESS and save first.' };
  const at = s.addressAt.trim() ? nyLocalToUtc(s.addressAt) : null;
  if (!at) return { ok: false, error: 'Set ADDR DROP first.' };
  if (at > now) {
    return {
      ok: false,
      error: `The address isn't out yet: it drops at ${s.addressAt.replace('T', ' ')} (New York). To send it now, set ADDR DROP to now, save, then press this again.`,
    };
  }
  await q(`UPDATE wallet_state SET drop_alerted = $1, drop_alerted_at = now() WHERE id = 1`, [s.addressAt]);
  const apple = await passesChanged('all');
  await alertGooglePasses('all', now);
  return { ok: true, ...apple };
}

/**
 * TEST ON DEMO PASSES: demo passes show the address as out (with the demo
 * world's stand-in address) and get the alert. Nothing reaches a live pass.
 * The words don't change between tests, so a demo pass already showing them
 * stays quiet: reset first (resetTestAlert) to see it again.
 */
export async function testAddressAlert(): Promise<{ ok: true } & UpdateResult> {
  await q(`UPDATE wallet_state SET demo_alert_at = now() WHERE id = 1`);
  const apple = await passesChanged('demo');
  await alertGooglePasses('demo');
  return { ok: true, ...apple };
}

/** RESET DEMO PASSES: demo passes go back to "not out yet", without an
 *  alert, ready for the next test. */
export async function resetTestAlert(): Promise<{ ok: true } & UpdateResult> {
  await q(`UPDATE wallet_state SET demo_alert_at = NULL WHERE id = 1`);
  return { ok: true, ...(await passesChanged('demo')) };
}

/**
 * Wallet's "what changed": this phone's passes changed after `since` (the
 * tag it was given last time), and the tag to ask with next. Null when
 * nothing did. Tags are microseconds, so a change in the same millisecond as
 * the last answer still counts.
 */
export async function changedSince(
  deviceId: string,
  since: string | null
): Promise<{ serialNumbers: string[]; lastUpdated: string } | null> {
  const rows = await q(
    `SELECT w.door_token, c.world, floor(extract(epoch FROM w.updated_at) * 1000000)::bigint AS tag
     FROM wallet_passes w JOIN codes c ON c.door_token = w.door_token
     WHERE w.device_id = $1`,
    [deviceId]
  );
  const after = since && /^\d{1,20}$/.test(since) ? BigInt(since) : -1n;
  const tagOf = (r: Record<string, unknown>) => BigInt(String(r.tag));
  const newer = rows.filter((r) => tagOf(r) > after);
  if (!newer.length) return null;
  const last = rows.reduce((m, r) => (tagOf(r) > m ? tagOf(r) : m), -1n);
  return {
    serialNumbers: newer.map((r) => passSerial(String(r.door_token), Number(r.world) === WORLD_DEMO)),
    lastUpdated: last.toString(),
  };
}

/** For the admin's WALLET block. */
export async function walletSummary() {
  const [counts, state, s] = await Promise.all([
    q(
      `SELECT count(DISTINCT w.door_token) FILTER (WHERE c.world <> $1) AS live,
              count(DISTINCT w.door_token) FILTER (WHERE c.world = $1) AS demo,
              count(DISTINCT w.device_id) AS phones
       FROM wallet_passes w JOIN codes c ON c.door_token = w.door_token`,
      [WORLD_DEMO]
    ),
    q(`SELECT drop_alerted, drop_alerted_at, demo_alert_at, pushed_at, pushed_to FROM wallet_state WHERE id = 1`),
    getSettings(),
  ]);
  const google = await googleSummary();
  const iso = (v: unknown) => (v == null ? null : new Date(v as string).toISOString());
  const at = s.address.trim() && s.addressAt.trim() ? nyLocalToUtc(s.addressAt) : null;
  const st = state[0] ?? {};
  return {
    apple: appleWalletConfigured(),
    google,
    livePasses: Number(counts[0]?.live ?? 0),
    demoPasses: Number(counts[0]?.demo ?? 0),
    phones: Number(counts[0]?.phones ?? 0),
    /** sealed: no address or drop time. due: set, not yet. out: dropped. */
    address: !at ? 'sealed' : at.getTime() > Date.now() ? 'due' : 'out',
    /** Whether the alert that went out was for the drop time set now. */
    alertedForThisDrop: !!s.addressAt && st.drop_alerted === s.addressAt,
    dropAlertedAt: iso(st.drop_alerted_at),
    demoAlertAt: iso(st.demo_alert_at),
    pushedAt: iso(st.pushed_at),
    pushedTo: Number(st.pushed_to ?? 0),
  };
}

export type WalletSummary = Awaited<ReturnType<typeof walletSummary>>;
