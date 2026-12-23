// ── The door ─────────────────────────────────────────────────────────
// A guest's ticket is a QR code that carries one thing: a link to /d/<token>,
// where the token is the guest's door_token (lib/db.ts). Door staff scan it
// and see who it is and which wristband to hand over, without reading down a
// list. Everything a scan can show lives here, so the scanner page, the
// guest's own ticket and the wallet passes all describe a guest the same way.
//
// The token is not the code and not url_token. Both of those open the guest's
// own screen, and a ticket gets screenshotted and sent round. The door token
// opens nothing on its own: /d/<token> tells a stranger only that it is a
// ticket, and the details sit behind the door login.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { q } from './db';
import { chainColor } from './config';
import { WORLD_DEMO } from './defaults';
import { getSettings, type Settings } from './settings';
import { ticketModeFor } from './tickets';
import { tierNames } from './tiers';
import { isDoorToken, type DoorGuest, type DoorTicket } from './doorToken';

export { isDoorToken, doorUrl, tokenFromScan } from './doorToken';
export type { DoorGuest, DoorTicket } from './doorToken';

const COLUMNS = `door_token, guest_name, position, chain_color, world, status,
                 ticket_status, ticket_tier_id, camera_amount, instagram,
                 checked_in_at,
                 (SELECT p.note FROM guest_passes p WHERE p.pass = codes.guest_pass) AS guest_note,
                 guest_pass`;

/** Accepted guests, and guests removed after accepting (so a scan of a
 *  removed guest says so instead of "not a ticket"). */
const ON_LIST = `(status = 'accepted' OR (status = 'dead' AND guest_name IS NOT NULL))`;

type Context = { settings: Settings; tiers: Map<number, string> };

async function context(): Promise<Context> {
  const [settings, tiers] = await Promise.all([getSettings(), tierNames()]);
  return { settings, tiers };
}

export function ticketStanding(
  mode: 'off' | 'link' | 'embedded',
  status: string
): DoorTicket {
  if (status === 'paid') return 'paid';
  if (mode === 'embedded') return 'unpaid';
  if (mode === 'link') return 'elsewhere';
  return 'none';
}

function toGuest(r: Record<string, unknown>, ctx: Context): DoorGuest {
  const world = Number(r.world);
  const c = chainColor(r.chain_color as string | null);
  const mode = ticketModeFor(ctx.settings, world);
  const at = r.checked_in_at;
  const ticket = ticketStanding(mode, String(r.ticket_status ?? ''));
  return {
    token: String(r.door_token),
    name: String(r.guest_name ?? '').trim().replace(/\s+/g, ' ').toUpperCase() || '(UNNAMED)',
    position: r.position == null ? null : Number(r.position),
    chain: c ? { name: c.name, hex: c.hex } : r.chain_color ? { name: String(r.chain_color), hex: '#e6e6e3' } : null,
    demo: world === WORLD_DEMO,
    ticket,
    // Only once settled: a code entered but not finished with is still unpaid.
    guestList: r.guest_pass && ticket === 'paid' ? String(r.guest_note ?? '').trim() : null,
    tier: r.ticket_tier_id != null ? ctx.tiers.get(Number(r.ticket_tier_id)) ?? null : null,
    camera: r.camera_amount != null && Number(r.camera_amount) > 0,
    instagram: (r.instagram as string | null) ?? null,
    checkedInAt: at == null ? null : new Date(at as string).toISOString(),
    removed: r.status !== 'accepted',
  };
}

// ── the guest's side ─────────────────────────────────────────────────

export type GuestTicket =
  | { ok: true; guest: DoorGuest }
  | { ok: false; reason: 'invalid' | 'unpaid' };

/**
 * The ticket for a guest's own code. Only an accepted code has one. Where the
 * ticket is sold here, it waits for the payment: a QR for an unpaid seat
 * would be a ticket that the door then has to turn away.
 */
export async function guestTicket(code: string): Promise<GuestTicket> {
  const [rows, ctx] = await Promise.all([
    q(`SELECT ${COLUMNS} FROM codes WHERE code = $1 AND status = 'accepted'`, [code]),
    context(),
  ]);
  if (!rows.length) return { ok: false, reason: 'invalid' };
  const guest = toGuest(rows[0], ctx);
  if (guest.ticket === 'unpaid') return { ok: false, reason: 'unpaid' };
  return { ok: true, guest };
}

/**
 * A guest's own ticket by its door token: the same rules as guestTicket.
 * Removed guests and unpaid seats have none.
 */
export async function ticketByToken(token: string): Promise<GuestTicket> {
  const guest = await doorLookup(token);
  if (!guest || guest.removed) return { ok: false, reason: 'invalid' };
  if (guest.ticket === 'unpaid') return { ok: false, reason: 'unpaid' };
  return { ok: true, guest };
}

// ── links to the ticket ──────────────────────────────────────────────
// The saved image and the wallet passes are fetched by plain links, which
// end up in history and server logs. So they carry a signed reference to
// the ticket rather than the guest's code: it names this one ticket, only
// for a while, and opens nothing else. It also means fetching them costs no
// code lookup — on venue wifi, where a room full of guests shares one IP,
// that is the difference between a ticket that opens and a lockout.

const REF_DAYS = 3;

function refSig(token: string, exp: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET env var is not set');
  return createHmac('sha256', secret).update(`ticket.${token}.${exp}`).digest('base64url').slice(0, 27);
}

/** "<token>.<expiry>.<signature>", good for REF_DAYS. */
export function ticketRef(token: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000 + REF_DAYS * 86400).toString(36);
  return `${token}.${exp}.${refSig(token, exp)}`;
}

/** The door token a reference names, or null if it is forged or stale. */
export function tokenFromRef(ref: string, now = Date.now()): string | null {
  const [token, exp, sig] = ref.split('.');
  if (!token || !exp || !sig || !isDoorToken(token)) return null;
  if (parseInt(exp, 36) * 1000 < now) return null;
  const want = Buffer.from(refSig(token, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got) ? token : null;
}

// ── the door's side ──────────────────────────────────────────────────

export async function doorLookup(token: string): Promise<DoorGuest | null> {
  if (!isDoorToken(token)) return null;
  const [rows, ctx] = await Promise.all([
    q(`SELECT ${COLUMNS} FROM codes WHERE door_token = $1 AND ${ON_LIST}`, [token]),
    context(),
  ]);
  return rows.length ? toGuest(rows[0], ctx) : null;
}

export type CheckIn =
  /** In now, for the first time. */
  | { result: 'in'; guest: DoorGuest }
  /** Scanned in before: guest.checkedInAt says when. */
  | { result: 'already'; guest: DoorGuest }
  /** Taken off the list in /admin. */
  | { result: 'removed'; guest: DoorGuest }
  /** Sold here and never paid for. */
  | { result: 'unpaid'; guest: DoorGuest }
  | { result: 'unknown' };

/**
 * Scan someone in. One conditional UPDATE, so two phones on the door scanning
 * the same screenshot at once cannot both get "in": the second is told when
 * the first one was. A removed or unpaid guest is shown (the door needs to
 * see why) but never stamped.
 *
 * A sandbox ticket goes through like a real one — stamped, and caught on a
 * second scan — so the door can rehearse with demo codes before the night.
 * guest.demo is what makes the scanner say it is not valid for real.
 */
export async function checkIn(token: string): Promise<CheckIn> {
  if (!isDoorToken(token)) return { result: 'unknown' };
  const before = await doorLookup(token);
  if (!before) return { result: 'unknown' };
  if (before.removed) return { result: 'removed', guest: before };
  if (before.ticket === 'unpaid') return { result: 'unpaid', guest: before };
  const hit = await q(
    `UPDATE codes SET checked_in_at = now()
     WHERE door_token = $1 AND status = 'accepted' AND checked_in_at IS NULL
     RETURNING id`,
    [token]
  );
  const guest = (await doorLookup(token)) ?? before;
  return { result: hit.length ? 'in' : 'already', guest };
}

/** Take back a scan: a mis-scan, or someone who has to step out and back. */
export async function undoCheckIn(token: string): Promise<DoorGuest | null> {
  if (!isDoorToken(token)) return null;
  await q(`UPDATE codes SET checked_in_at = NULL WHERE door_token = $1`, [token]);
  return doorLookup(token);
}

/**
 * Everyone a scan could turn up, both worlds. The scanner keeps a copy on the
 * phone, so a doorway with no signal can still read a ticket.
 */
export async function doorList(): Promise<DoorGuest[]> {
  const [rows, ctx] = await Promise.all([
    q(`SELECT ${COLUMNS} FROM codes WHERE ${ON_LIST} ORDER BY world, position NULLS LAST, id`),
    context(),
  ]);
  return rows.map((r) => toGuest(r, ctx));
}
