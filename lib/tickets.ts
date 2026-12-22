// ── Ticket sales ─────────────────────────────────────────────────────
// Three modes, chosen the same way lib/sms.ts chooses its two — by what is
// configured, not by a flag someone has to remember to flip:
//
//   off       (no ticket URL, no Stripe keys) — there is no ticket step. The
//             flow is exactly what it was before tickets existed, which is
//             what every edition that charges nothing at the door wants.
//
//   link      (ticket URL set, no Stripe keys) — the terminal shows a button
//             that opens the seller's own page. Works with anything: a Stripe
//             Payment Link, a venue's storefront, a third-party ticketer.
//             Apple Pay comes free on Stripe's hosted page.
//
//   embedded  (Stripe keys set) — the card form mounts inside the terminal and
//             the guest never leaves. Needs API access to whichever account is
//             selling, which for a venue door deal means their keys or Connect;
//             Apple Pay additionally needs this domain verified in THAT
//             account's dashboard.
//
// The rest of the app asks which mode is live and does not care why.

import { WORLD_LIVE, WORLD_DEMO } from './defaults';
import { MAX_BONUS_INVITES } from './config';

export type TicketMode = 'off' | 'link' | 'embedded';

/**
 * What a ticket costs as far as the mode is concerned: anything above zero
 * means something is for sale.
 *
 * With tiers on sale the single TICKET $ price stops applying — the guest's
 * chosen tier is the charge — so the cheapest tier stands in for it. Every
 * caller of ticketMode and ticketsOn passes this rather than the raw price,
 * or a tiered install with TICKET $ left at 0 would read as free and hide
 * the ticket step it is selling.
 */
export function priceOf(s: { ticketPrice: number; tiers?: { price: number }[] }): number {
  const tiers = s.tiers ?? [];
  return tiers.length ? Math.min(...tiers.map((t) => t.price)) : s.ticketPrice;
}

export function hasStripeKeys(): boolean {
  return Boolean(
    process.env.STRIPE_SECRET_KEY && process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  );
}

/**
 * Whether the configured key is Stripe's test key.
 *
 * It matters because of what a test key does to a real guest: test mode
 * refuses real cards, so someone reaching the ticket step with their own card
 * gets a decline they cannot explain and concludes the party is fake. And
 * anyone who knows to type 4242 4242 4242 4242 is marked paid for nothing —
 * which, now that the address is gated on payment, is a free pass to the
 * location.
 */
export function isTestKey(): boolean {
  // Restricted keys (rk_test_…) are what Stripe recommends for an integration
  // like this one, and they are test keys just the same.
  return /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? '');
}

/**
 * The venue's Stripe account, as far as selling goes: its id, blank when no
 * venue is connected, and whether Stripe has switched on card payments for it.
 * Read from settings (lib/settings.ts) for whichever mode the key is in.
 */
export type VenueGate = { account: string; ready: boolean } | null;

/**
 * Which mode is live.
 *
 * Keys win over a link: if the card form can mount, mounting it is strictly
 * better than sending someone to another tab, and the link stays on as the
 * thing admin can point at if Stripe is having a bad night.
 *
 * The price is part of the question, not a detail checked later. Keys with no
 * price set is the state every install starts in, and treating that as
 * 'embedded' puts a ticket step in the agenda that cannot complete — the
 * intent route has no amount to ask Stripe for, so the guest meets an error at
 * the one step that costs them money. Priced at zero, there is nothing to sell
 * and the step should not exist.
 */
export function ticketMode(
  ticketUrl: string,
  priceCents = 0,
  world: number = WORLD_LIVE,
  venue: VenueGate = null
): TicketMode {
  // A test key sells to the sandbox and nowhere else. This is what makes it
  // safe to leave test keys in production while waiting on the venue's real
  // ones: the demo world gets the whole embedded flow to show people, and the
  // live world behaves exactly as if no keys were set at all.
  //
  // A connected venue that Stripe has not cleared for card payments counts as
  // no keys too. Charging it would fail at the PAY button, after the guest has
  // typed their card; until it is ready the step falls back to the link (or
  // off), exactly as before the venue was connected.
  const venueOk = !venue?.account || venue.ready;
  const sellable = hasStripeKeys() && (!isTestKey() || world === WORLD_DEMO) && venueOk;
  if (sellable && priceCents > 0) return 'embedded';
  return ticketUrl.trim() ? 'link' : 'off';
}

/**
 * True when a ticket has to be bought at all. The agenda reads this: a step
 * that does not exist must not be counted, or the terminal promises a guest
 * one more thing than it is going to ask of them.
 */
export function ticketsOn(
  ticketUrl: string,
  priceCents = 0,
  world: number = WORLD_LIVE,
  venue: VenueGate = null
): boolean {
  return ticketMode(ticketUrl, priceCents, world, venue) !== 'off';
}

/** What every route has to hand: the settings, as getSettings() returns them. */
type Sellable = {
  ticketUrl: string;
  ticketPrice: number;
  tiers?: { price: number }[];
  venue?: VenueGate;
};

/**
 * ticketMode for the settings as they stand: the price as priceOf reads it,
 * and the venue's readiness. Routes call this rather than ticketMode, so none
 * of them can forget the venue and sell through an account that cannot take
 * the charge.
 */
export function ticketModeFor(s: Sellable, world: number = WORLD_LIVE): TicketMode {
  return ticketMode(s.ticketUrl, priceOf(s), world, s.venue ?? null);
}

/** ticketsOn for the settings as they stand; see ticketModeFor. */
export function ticketsOnFor(s: Sellable, world: number = WORLD_LIVE): boolean {
  return ticketModeFor(s, world) !== 'off';
}

// ── The camera add-on ────────────────────────────────────────────────
// A disposable camera bought on the same charge as the ticket. It rides on
// the ticket's PaymentIntent rather than a second one, so the guest pays once
// and Apple Pay shows one total. The intent's metadata says how much of the
// amount was the camera, and that is the only place the split is written —
// the webhook, the confirm route and the intent route all read it from the
// intent Stripe hands back, never from the browser.

/** The metadata key on the PaymentIntent: the camera's share, in cents. */
export const CAMERA_META = 'camera';

/**
 * Split what Stripe charged into the ticket, the camera and the card fee.
 *
 * Defensive on purpose: the metadata is a string someone could edit in the
 * Stripe dashboard, so anything that is not a whole number of cents between
 * zero and the amount itself reads as no camera, and the whole amount stays
 * the ticket's — the venue's money math is never short-changed by a typo.
 */
export function splitCharge(
  amount: number | null | undefined,
  metadata: Record<string, string> | null | undefined
): { ticket: number | null; camera: number | null; cardFee: number | null } {
  const total = Number.isFinite(amount) ? Number(amount) : null;
  const raw = Number(metadata?.[CAMERA_META] ?? 0);
  const camera =
    total !== null && Number.isInteger(raw) && raw > 0 && raw <= total ? raw : null;
  // The card fee the guest paid on top, read the same careful way: it has to
  // fit in what is left once the camera is out.
  const rest = total === null ? null : total - (camera ?? 0);
  const rawFee = Number(metadata?.[CARD_FEE_META] ?? 0);
  const cardFee =
    rest !== null && Number.isInteger(rawFee) && rawFee > 0 && rawFee < rest ? rawFee : null;
  return { ticket: rest === null ? null : rest - (cardFee ?? 0), camera, cardFee };
}

/** The metadata key on the PaymentIntent: cents of the amount the guest paid
 *  on top for card processing (cardFeeFor, lib/tierMath.ts). Not the ticket's
 *  and not the camera's; it is there to cover Stripe's fee. */
export const CARD_FEE_META = 'card_fee';

// ── Extra invitations ────────────────────────────────────────────────
// A pricier tier can come with extra invitations, minted once its ticket is
// paid. How many is written onto the intent when it is made, from the tier
// as it stood then, so the guest gets what the card they paid from promised
// even if the tier is edited before the payment settles.

/** The metadata key on the PaymentIntent: extra invitations owed once paid. */
export const BONUS_META = 'bonus_invites';

/** Extra invitations an intent's metadata promises. Anything that is not a
 *  whole number from 1 to MAX_BONUS_INVITES reads as none. */
export function bonusInvitesOf(metadata: Record<string, string> | null | undefined): number {
  const raw = Number(metadata?.[BONUS_META] ?? 0);
  return Number.isInteger(raw) && raw > 0 && raw <= MAX_BONUS_INVITES ? raw : 0;
}
