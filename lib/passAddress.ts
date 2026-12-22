// ── The address, from a Wallet pass ──────────────────────────────────
// When the address drops, the pass's WHERE becomes the address, and that
// change is the lock-screen alert (lib/wallet.ts ADDRESS_ALERT); the back has
// it in full, with an OPEN IN MAPS link to /a/<ref>. A pass outlives a guest's place on the list, so removing
// a guest refreshes their pass (lib/walletUpdates.ts passChangedForCode):
// voided, with the address off it. That page is just for this ticket, opens
// the same gates as the invite link (lib/invites.ts addressFor), and stops
// showing anything the moment the guest is removed.
//
// <ref> is the door token and a signature over it. No expiry, unlike the
// ticket's image and wallet links: it sits on a pass for weeks before the
// drop. It opens nothing but this ticket's address, and only once it's out.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { q } from './db';
import type { DoorGuest } from './door';
import { isDoorToken } from './doorToken';
import type { PassAddress } from './wallet';
import { addressByDoorToken, DEMO_ADDRESS, type AddressState } from './invites';

function sig(token: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET env var is not set');
  return createHmac('sha256', secret).update(`address.${token}`).digest('base64url').slice(0, 22);
}

export const addressRef = (token: string) => `${token}.${sig(token)}`;
export const addressLink = (origin: string, token: string) => `${origin}/a/${addressRef(token)}`;

/** The door token an address link names, or null if it's not one we made. */
export function tokenFromAddressRef(ref: string): string | null {
  const [token, s, extra] = ref.split('.');
  if (!token || !s || extra !== undefined || !isDoorToken(token)) return null;
  const want = Buffer.from(sig(token));
  const got = Buffer.from(s);
  return want.length === got.length && timingSafeEqual(want, got) ? token : null;
}

/** When the address alert last went out: for real, and as a test on demo passes. */
export async function alertTimes(): Promise<{ dropAlertedAt: Date | null; demoAlertAt: Date | null }> {
  const rows = await q(`SELECT drop_alerted_at, demo_alert_at FROM wallet_state WHERE id = 1`);
  const d = (v: unknown) => (v == null ? null : new Date(v as string));
  return { dropAlertedAt: d(rows[0]?.drop_alerted_at), demoAlertAt: d(rows[0]?.demo_alert_at) };
}

export type TicketAddress = {
  state: AddressState;
  /** When the alert that this pass should be showing went out. It's written
   *  on the pass, so each alert reads differently from the last one: Wallet
   *  only puts a change on the lock screen when the words change. */
  alertAt: Date | null;
};

/**
 * The address for whoever holds this ticket, as the pass and /a/ see it.
 *
 * A test alert from the admin (TEST ON DEMO PASSES) opens it on demo tickets
 * before the drop, with the demo world's stand-in address, so the whole
 * thing can be tried on a phone without telling the live room anything.
 */
export async function ticketAddress(token: string, demo: boolean): Promise<TicketAddress> {
  const [state, t] = await Promise.all([addressByDoorToken(token), alertTimes()]);
  if (demo && t.demoAlertAt && (state.state === 'early' || state.state === 'sealed')) {
    return { state: { state: 'open', address: DEMO_ADDRESS }, alertAt: t.demoAlertAt };
  }
  if (state.state !== 'open') return { state, alertAt: null };
  const latest = demo && t.demoAlertAt && (!t.dropAlertedAt || t.demoAlertAt > t.dropAlertedAt) ? t.demoAlertAt : t.dropAlertedAt;
  return { state, alertAt: latest };
}

/** What this guest's pass says about the address right now. */
export async function passAddressFor(guest: DoorGuest, origin: string): Promise<PassAddress> {
  const { state } = await ticketAddress(guest.token, guest.demo);
  switch (state.state) {
    case 'open':
      return { state: 'open', address: state.address, link: addressLink(origin, guest.token) };
    case 'early':
      return { state: 'early', at: state.at };
    case 'unpaid':
      return { state: 'unpaid' };
    default:
      return { state: 'sealed' };
  }
}
