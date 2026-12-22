// ── Live Google passes ───────────────────────────────────────────────
// The Google side of lib/walletUpdates.ts. Google keeps the pass on its own
// servers, so there is no phone to push to: the pass is patched through the
// Wallet API and Google carries it to the phone. The address alert is a
// message added to the pass with TEXT_AND_NOTIFY. Google allows three of
// those per pass per day.
//
// Only passes whose save link was handed out since this was built are known
// (google_passes). A link that was opened but never saved answers 404, which
// is not a failure.

import { q } from './db';
import { WORLD_DEMO } from './defaults';
import { doorLookup, doorUrl, type DoorGuest } from './door';
import { passAddressFor } from './passAddress';
import { passEvent } from './ticketRequest';
import {
  ADDRESS_ALERT,
  googleClaims,
  googleSave,
  googleTokenAssertion,
  googleWalletConfigured,
  type PassEvent,
} from './wallet';

const API = 'https://walletobjects.googleapis.com/walletobjects/v1';
const AT_ONCE = 8;
const TIMEOUT_MS = 8_000;

type Fetch = typeof fetch;
let http: Fetch = (...args) => fetch(...args);
/** Tests: a stand-in for Google. */
export function setGoogleFetch(f: Fetch | undefined) {
  http = f ?? ((...args) => fetch(...args));
}

/** The save link, remembering the ids so the pass can be updated. A ticket
 *  keeps the id it first had, so saving again never makes a second pass. */
export async function saveGooglePass(
  g: DoorGuest,
  ev: PassEvent,
  doorLink: string,
  origin: string
): Promise<string | null> {
  const [known, addr] = await Promise.all([
    q(`SELECT object_id FROM google_passes WHERE door_token = $1`, [g.token]),
    passAddressFor(g, origin),
  ]);
  const save = googleSave(g, ev, doorLink, origin, {
    addr,
    ...(known.length ? { objectId: String(known[0].object_id) } : {}),
  });
  if (!save) return null;
  await q(
    `INSERT INTO google_passes (door_token, object_id, class_id, origin) VALUES ($1, $2, $3, $4)
     ON CONFLICT (door_token) DO UPDATE SET origin = $4`,
    [g.token, save.objectId, save.classId, origin]
  );
  return save.url;
}

type Row = { door_token: string; object_id: string; class_id: string; origin: string };

async function passRows(scope: 'all' | 'demo', code?: string): Promise<Row[]> {
  const where = code ? 'c.code = $1' : scope === 'demo' ? 'c.world = $1' : '';
  const rows = await q(
    `SELECT w.door_token, w.object_id, w.class_id, w.origin
     FROM google_passes w JOIN codes c ON c.door_token = w.door_token
     ${where ? `WHERE ${where}` : ''}`,
    where ? [code ?? WORLD_DEMO] : []
  );
  return rows as unknown as Row[];
}

async function accessToken(): Promise<string> {
  const assertion = googleTokenAssertion();
  const res = await http('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: assertion ?? '',
    }).toString(),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const j = (await res.json()) as { access_token?: string };
  if (!res.ok || !j.access_token) throw new Error(`Google Wallet token refused: ${res.status}`);
  return j.access_token;
}

async function call(token: string, method: string, path: string, body: unknown): Promise<void> {
  const res = await http(`${API}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`Google Wallet ${method} ${path.split('/')[0]}: ${res.status} ${await res.text()}`);
  }
}

/** Run over the passes a few at a time. One failure doesn't stop the rest. */
async function each<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += AT_ONCE) {
    const done = await Promise.allSettled(items.slice(i, i + AT_ONCE).map(work));
    for (const d of done) if (d.status === 'rejected') console.error('google wallet update failed', d.reason);
  }
}

/** What a saved pass should say now. */
async function current(r: Row, ev: PassEvent) {
  const g = await doorLookup(r.door_token);
  if (!g) return null;
  const addr = await passAddressFor(g, r.origin);
  const claims = googleClaims(g, ev, doorUrl(r.origin, g.token), {
    issuerId: String(process.env.GOOGLE_WALLET_ISSUER_ID),
    email: '',
    origin: r.origin,
    addr,
    objectId: r.object_id,
  });
  const payload = claims.payload as {
    eventTicketClasses: Record<string, unknown>[];
    eventTicketObjects: Record<string, unknown>[];
  };
  return { addr, cls: payload.eventTicketClasses[0], object: payload.eventTicketObjects[0] };
}

/**
 * Bring saved passes up to date, quietly: date, time, wristband colour, the
 * address once it's out, and for a removed guest an inactive pass with the
 * address taken off. `code` narrows it to one guest.
 */
export async function syncGooglePasses(scope: 'all' | 'demo' = 'all', code?: string): Promise<void> {
  if (!googleWalletConfigured()) return;
  const rows = await passRows(scope, code);
  if (!rows.length) return;
  const [token, ev] = await Promise.all([accessToken(), passEvent()]);
  const classes = new Map<string, Record<string, unknown>>();
  await each(rows, async (r) => {
    const now = await current(r, ev);
    if (!now) return;
    const { id: _id, classId: _classId, ...body } = now.object;
    await call(token, 'PATCH', `eventTicketObject/${r.object_id}`, {
      ...body,
      // An empty list clears a link that was there.
      linksModuleData: body.linksModuleData ?? { uris: [] },
    });
    // The event's date lives on the class, shared by every pass on it.
    if (scope === 'all' && !code) classes.set(r.class_id, now.cls);
  });
  await each([...classes], async ([classId, cls]) => {
    await call(token, 'PATCH', `eventTicketClass/${classId}`, {
      eventName: cls.eventName,
      reviewStatus: 'UNDER_REVIEW',
      ...(cls.dateTime ? { dateTime: cls.dateTime } : {}),
    });
  });
}

/** The address alert, to every pass whose guest can see the address. */
export async function alertGooglePasses(scope: 'all' | 'demo' = 'all', at = new Date()): Promise<void> {
  if (!googleWalletConfigured()) return;
  const rows = await passRows(scope);
  if (!rows.length) return;
  const [token, ev] = await Promise.all([accessToken(), passEvent()]);
  await each(rows, async (r) => {
    const now = await current(r, ev);
    if (now?.addr.state !== 'open') return;
    await call(token, 'POST', `eventTicketObject/${r.object_id}/addMessage`, {
      message: {
        id: `address_${at.getTime()}`,
        header: 'HYPERLINK',
        body: ADDRESS_ALERT.replace('%@', now.addr.address.replace(/\s*\r?\n\s*/g, ', ')),
        messageType: 'TEXT_AND_NOTIFY',
      },
    });
  });
}

/** For the admin's GOOGLE WALLET block. */
export async function googleSummary(): Promise<{ on: boolean; passes: number }> {
  const rows = await q(`SELECT count(*)::int AS n FROM google_passes`);
  return { on: googleWalletConfigured(), passes: Number(rows[0]?.n ?? 0) };
}
