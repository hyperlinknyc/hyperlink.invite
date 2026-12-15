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

export type TicketMode = 'off' | 'link' | 'embedded';

export function hasStripeKeys(): boolean {
  return Boolean(
    process.env.STRIPE_SECRET_KEY && process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  );
}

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
export function ticketMode(ticketUrl: string, priceCents = 0): TicketMode {
  if (hasStripeKeys() && priceCents > 0) return 'embedded';
  return ticketUrl.trim() ? 'link' : 'off';
}

/**
 * True when a ticket has to be bought at all. The agenda reads this: a step
 * that does not exist must not be counted, or the terminal promises a guest
 * one more thing than it is going to ask of them.
 */
export function ticketsOn(ticketUrl: string, priceCents = 0): boolean {
  return ticketMode(ticketUrl, priceCents) !== 'off';
}
