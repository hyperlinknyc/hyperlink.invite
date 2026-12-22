// ── REFUND (from /admin) ─────────────────────────────────────────────
// A refund made in the venue's own dashboard gives the guest their money back
// out of the venue's balance and leaves the organiser's application fee where
// it is: on a $30 sale, the venue pays back $30 and the organiser keeps their
// cut of a sale that no longer exists. Refunding from /admin instead hands
// the fee back to the venue too, so neither side is left paying for the
// other. RETURN FEE does just that second half, for a ticket the venue has
// already refunded itself.

import type Stripe from 'stripe';
import { q } from './db';
import { markTicketRefunded, ticketState } from './invites';
import { stripeMode } from './settings';
import { stripe } from './stripe';

export type RefundResult =
  | {
      ok: true;
      /** Cents given back to the guest by this call (0: already refunded). */
      refunded: number;
      /** Cents of the organiser's fee handed back to the venue by this call. */
      feeReturned: number;
      /** Cents taken off SETTLE VENUE's settled total (see recordFeeReturned). */
      unsettled: number;
    }
  | { ok: false; reason: 'notfound' | 'notpaid'; message: string };

/**
 * Record that this ticket's fee has gone back to the venue, and take the part
 * of it an earlier SETTLE VENUE had already handed back off the settled total.
 *
 * Why: SETTLE refunds slices of application fees to give the venue its first
 * cut, and counts them. Once a ticket's whole fee is back with the venue,
 * a slice taken from that fee is no longer a payment towards the first cut —
 * it is part of a fee that was returned anyway — so it stops counting, and
 * the next settle takes the first cut from the tickets still sold.
 *
 * Only the first call for a code counts, however many times it is made (a
 * retried request, REFUND pressed twice): the code's fee_returned is the
 * guard, written in the same statement. The total is only touched while the
 * ticket's account is the venue the total belongs to. Returns the cents
 * taken off, 0 if none were.
 */
export async function recordFeeReturned(
  code: string,
  settledPart: number,
  account: string
): Promise<number> {
  const part = Math.max(0, Math.floor(settledPart));
  const mode = stripeMode();
  const rows = await q(
    `WITH c AS (
       UPDATE codes SET fee_returned = $2
        WHERE code = $1 AND fee_returned IS NULL
        RETURNING 1
     ), before AS (
       SELECT venue_settled_${mode} AS n FROM settings WHERE id = 1
     )
     UPDATE settings
        SET venue_settled_${mode} = GREATEST(0, venue_settled_${mode} - $2)
      WHERE id = 1 AND venue_account_${mode} = $3 AND EXISTS (SELECT 1 FROM c)
      RETURNING (SELECT n FROM before) - venue_settled_${mode} AS taken`,
    [code, part, account]
  );
  return rows.length ? Number(rows[0].taken) : 0;
}

const idOf = (x: string | { id: string } | null | undefined) =>
  x == null ? null : typeof x === 'string' ? x : x.id;

/**
 * Refund a guest's ticket in full from /admin, and hand the organiser's fee on
 * it back to the venue.
 *
 * Every call is made on the account the payment was made on. Works from what
 * Stripe says now rather than from what this database last heard, so it is
 * safe to press again: a charge already refunded (by the venue, or by an
 * earlier press) is not refunded twice, and only whatever is left of the fee
 * is handed back. Stripe refuses to refund more than a charge or a fee holds,
 * so two presses at once cannot move more money than one.
 *
 * A ticket paid to the organiser's own account (no venue connected) is simply
 * refunded: there is no fee to hand back.
 */
export async function refundTicket(code: string): Promise<RefundResult> {
  const st = await ticketState(code);
  if (!st) return { ok: false, reason: 'notfound', message: 'no such guest' };
  if (!st.intentId || (st.status !== 'paid' && st.status !== 'refunded')) {
    return { ok: false, reason: 'notpaid', message: 'no paid ticket to refund' };
  }
  const account = st.stripeAccount;
  const opts = account ? { stripeAccount: account } : {};
  const s = stripe();

  const pi = await s.paymentIntents.retrieve(st.intentId, { expand: ['latest_charge'] }, opts);
  const charge = typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  if (pi.status !== 'succeeded' || !charge) {
    return { ok: false, reason: 'notpaid', message: 'Stripe has no payment to refund' };
  }

  // The fee lives on the platform's own account, not the venue's.
  const feeId = account ? idOf(charge.application_fee) : null;
  const feeBefore = feeId ? await s.applicationFees.retrieve(feeId) : null;

  let refunded = 0;
  const left = charge.amount - charge.amount_refunded;
  if (left > 0) {
    const r = await s.refunds.create(
      {
        payment_intent: pi.id,
        // Stripe hands the fee back in proportion, in the same step, so the
        // venue's balance never carries the whole refund on its own.
        ...(feeId ? { refund_application_fee: true } : {}),
        metadata: { reason: 'admin_refund', code },
      },
      opts
    );
    refunded = r.amount;
  }

  let feeReturned = 0;
  let unsettled = 0;
  if (feeId && feeBefore && account) {
    let fee = await s.applicationFees.retrieve(feeId);
    // Whatever is still with the organiser: all of it when the venue refunded
    // from its dashboard, the rounding when Stripe's proportional share fell
    // short of it.
    if (fee.amount - fee.amount_refunded > 0) {
      await s.applicationFees.createRefund(feeId, { metadata: { reason: 'ticket_refunded', code } });
      fee = await s.applicationFees.retrieve(feeId);
    }
    feeReturned = fee.amount_refunded - feeBefore.amount_refunded;

    let settledPart = 0;
    for await (const fr of s.applicationFees.listRefunds(feeId, { limit: 100 })) {
      if ((fr as Stripe.FeeRefund).metadata?.reason === 'venue_first_cut') settledPart += fr.amount;
    }
    unsettled = await recordFeeReturned(code, settledPart, account);
  }

  // The webhook says the same when Stripe's event arrives; whichever is first.
  await markTicketRefunded(pi.id, account);
  return { ok: true, refunded, feeReturned, unsettled };
}
