// ── SETTLE VENUE ─────────────────────────────────────────────────────
// Every ticket sold through the venue's account carries the plain split as
// the organiser's application fee (applicationFee, lib/tierMath.ts). The deal
// gives the venue its first cut before the split, so once the night's sales
// are in, the organiser owes the venue split% of that first cut back. This
// hands it back by refunding application fees on the venue's charges, which
// moves the money from the platform's balance to the venue's.

import type Stripe from 'stripe';
import { q } from './db';
import { WORLD_DEMO, WORLD_LIVE } from './defaults';
import { getSettings, stripeMode } from './settings';
import { stripe } from './stripe';
import { isTestKey } from './tickets';
import { venueSettlement, type Settlement } from './tierMath';

/**
 * The world whose sales are settled: the one the key actually sells to. A test
 * key only sells the demo world (ticketMode), so in test mode the rehearsal is
 * settled; with a live key, the party.
 */
export function settleWorld(): number {
  return isTestKey() ? WORLD_DEMO : WORLD_LIVE;
}

export type SettlePreview = Settlement & { account: string; world: number };

/** What settling would hand back now, without moving any money. */
export async function settlePreview(): Promise<SettlePreview> {
  const settings = await getSettings();
  const account = settings.venue.account;
  const world = settleWorld();
  const rows = account
    ? await q(
        `SELECT ticket_amount, camera_amount, card_fee, application_fee FROM codes
          WHERE world = $1 AND ticket_status = 'paid'
            AND stripe_account = $2 AND application_fee IS NOT NULL`,
        [world, account]
      )
    : [];
  const s = venueSettlement(
    rows.map((r) => ({
      ticket: Number(r.ticket_amount ?? 0),
      camera: r.camera_amount == null ? null : Number(r.camera_amount),
      fee: Number(r.application_fee),
      cardFee: r.card_fee == null ? null : Number(r.card_fee),
    })),
    settings.venueFirst,
    settings.splitPct,
    settings.venueSettled
  );
  return { ...s, account, world };
}

const feeAccount = (f: Stripe.ApplicationFee) =>
  typeof f.account === 'string' ? f.account : f.account.id;

/**
 * Hand back what is due. Walks the platform's application fees from the
 * venue's account, newest first, refunding each as far as it goes until the
 * amount due is covered.
 *
 * The running total is saved after every refund, not once at the end, so a
 * run cut short (a timeout, Stripe failing halfway) leaves the count true and
 * the next run carries on from it. Each refund has an idempotency key built
 * from that total, so a retried request cannot refund the same money twice.
 */
export async function settleVenue(): Promise<SettlePreview & { refunded: number; short: number }> {
  const before = await settlePreview();
  if (!before.account || before.due <= 0) return { ...before, refunded: 0, short: 0 };

  const s = stripe();
  const column = `venue_settled_${stripeMode()}`;
  let left = before.due;
  let refunded = 0;
  for await (const fee of s.applicationFees.list({ limit: 100 })) {
    if (left <= 0) break;
    if (feeAccount(fee) !== before.account) continue;
    const room = fee.amount - fee.amount_refunded;
    if (room <= 0) continue;
    const amount = Math.min(room, left);
    await s.applicationFees.createRefund(
      fee.id,
      { amount, metadata: { reason: 'venue_first_cut' } },
      // Not keyed on the amount: a run cut short after Stripe refunded but
      // before the total was saved meets the same key with a different amount
      // next time, and Stripe refuses it — an error to look at, rather than
      // the same money handed back twice.
      { idempotencyKey: `settle:${fee.id}:${before.settled + refunded}` }
    );
    left -= amount;
    refunded += amount;
    await q(`UPDATE settings SET ${column} = ${column} + $1 WHERE id = 1`, [amount]);
  }
  const after = await settlePreview();
  // Fees on the account did not cover what is due (refunds already returned
  // most of them, say). Reported, never guessed around.
  return { ...after, refunded, short: Math.max(0, left) };
}
