// ── The address, by mail ─────────────────────────────────────────────
// [SEND ADDRESS EMAILS] in /admin: one mail each to every confirmed guest
// who has no pass in Apple Wallet (those passes show the address on their
// own). Confirmed means accepted, and paid where a ticket is being sold.
// Each seat records the address it was sent, so pressing again only reaches
// the ones still missing it, or everyone again if the address was corrected.

import { q } from './db';
import { WORLD_LIVE } from './defaults';
import { getSettings } from './settings';
import { ticketsOnFor } from './tickets';
import { nyLocalToUtc } from './ical';
import { guestMailConfigured, sendAddress } from './guestmail';

/** Stop starting new mails after this long, inside the route's 60 seconds. */
const BUDGET_MS = 40_000;
/** This many refusals in a row is a limit or a bad password, not a bad address. */
const GIVE_UP_AFTER = 3;

const DUE = `world = $1 AND status = 'accepted' AND email IS NOT NULL
  AND ($2::boolean = false OR ticket_status = 'paid')
  AND address_mailed IS DISTINCT FROM $3
  AND NOT EXISTS (SELECT 1 FROM wallet_passes w WHERE w.door_token = codes.door_token)`;

async function current() {
  const s = await getSettings();
  const address = s.address.trim();
  const at = s.addressAt.trim() ? nyLocalToUtc(s.addressAt) : null;
  return { s, address, out: Boolean(address && at && at <= new Date()) };
}

export async function addressMailSummary() {
  const { s, address, out } = await current();
  const rows = await q(`SELECT count(*)::int AS n FROM codes WHERE ${DUE}`, [
    WORLD_LIVE,
    ticketsOnFor(s),
    address,
  ]);
  return { configured: guestMailConfigured(), out, waiting: Number(rows[0].n) };
}

export type AddressMailResult =
  | { ok: true; sent: number; failed: number; waiting: number }
  | { ok: false; error: string };

export async function sendAddressMails(origin: string): Promise<AddressMailResult> {
  if (!guestMailConfigured()) {
    return { ok: false, error: 'Guest mail is not set up: add GMAIL_USER and GMAIL_APP_PASSWORD.' };
  }
  const { s, address, out } = await current();
  if (!out) return { ok: false, error: "The address isn't out yet: set ADDRESS and ADDR DROP first." };

  const paidOnly = ticketsOnFor(s);
  const rows = await q(`SELECT id, email, url_token FROM codes WHERE ${DUE} ORDER BY position`, [
    WORLD_LIVE,
    paidOnly,
    address,
  ]);
  const start = Date.now();
  let sent = 0;
  let failed = 0;
  let inARow = 0;
  for (const r of rows) {
    if (inARow >= GIVE_UP_AFTER || Date.now() - start > BUDGET_MS) break;
    if (!r.url_token) continue;
    // Claimed first, so a second press cannot mail the same seat.
    const claim = await q(
      `UPDATE codes SET address_mailed = $3 WHERE id = $4 AND ${DUE} RETURNING id`,
      [WORLD_LIVE, paidOnly, address, r.id]
    );
    if (!claim.length) continue;
    const ok = await sendAddress(String(r.email), {
      address,
      nodeUrl: `${origin}/n/${r.url_token}`,
      eventDate: s.eventDate,
      eventTime: s.eventTime,
    });
    if (ok) {
      sent++;
      inARow = 0;
    } else {
      failed++;
      inARow++;
      await q(`UPDATE codes SET address_mailed = NULL WHERE id = $1`, [r.id]);
    }
  }
  return { ok: true, sent, failed, waiting: (await addressMailSummary()).waiting };
}
