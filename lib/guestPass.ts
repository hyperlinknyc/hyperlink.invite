// Guest list codes: single-use, made in /admin, typed in at the ticket step.
//
// A code belongs to the first seat that enters it (codes.guest_pass), and that
// seat's ticket is free from then on. It does not replace the invitation: only
// an accepted guest can use one. A disposable camera is still paid for, on an
// ordinary charge with nothing for the ticket (/api/ticket/intent).
//
// Free seats never count toward opening more cheap places (lib/tiers.ts): the
// waves follow money actually taken.

import { q } from './db';
import { generateCode } from './codes';
import { markTicketPaid, ticketState } from './invites';
import { bonusInvitesOf, hasStripeKeys, splitCharge } from './tickets';
import { stripe } from './stripe';
import type { World } from './invites';

export const GUEST_LIST = 'GUEST LIST';

export type GuestPass = {
  pass: string;
  world: number;
  /** Who it is for, as typed in /admin. May be empty. */
  note: string;
  /** The guest who entered it, if any, and whether their ticket is settled. */
  usedBy: string | null;
  usedName: string | null;
  claimed: boolean;
  /** Its guest has since been removed from the list. */
  removed: boolean;
};

export async function createPass(world: World, note: string): Promise<string> {
  for (;;) {
    const rows = await q(
      `INSERT INTO guest_passes (pass, world, note) VALUES ($1, $2, $3)
       ON CONFLICT (pass) DO NOTHING RETURNING pass`,
      [generateCode(), world, note.trim().slice(0, 60)]
    );
    if (rows.length) return String(rows[0].pass);
  }
}

export async function listPasses(): Promise<GuestPass[]> {
  const rows = await q(
    `SELECT p.pass, p.world, p.note, p.used_by, c.guest_name, c.status, c.ticket_status
       FROM guest_passes p LEFT JOIN codes c ON c.code = p.used_by
      ORDER BY p.created_at, p.pass`
  );
  return rows.map((r) => ({
    pass: String(r.pass),
    world: Number(r.world),
    note: String(r.note ?? ''),
    usedBy: (r.used_by as string | null) ?? null,
    usedName: (r.guest_name as string | null) ?? null,
    claimed: r.ticket_status === 'paid' && r.status === 'accepted',
    removed: !!r.used_by && r.status !== 'accepted',
  }));
}

/** Delete a code nobody has a ticket on. A claimed one stays: REMOVE the guest
 *  first, which is what takes the free ticket away. */
export async function deletePass(pass: string): Promise<boolean> {
  const rows = await q(
    `WITH gone AS (
       DELETE FROM guest_passes p WHERE p.pass = $1 AND NOT EXISTS (
         SELECT 1 FROM codes c WHERE c.code = p.used_by
            AND c.status = 'accepted' AND c.ticket_status = 'paid'
       ) RETURNING pass, used_by
     ), freed AS (
       UPDATE codes c SET guest_pass = NULL FROM gone
        WHERE c.code = gone.used_by AND c.guest_pass = gone.pass
       RETURNING 1
     )
     SELECT pass FROM gone`,
    [pass]
  );
  return rows.length > 0;
}

/** Delete every code nobody has a ticket on, both worlds. Returns how many. */
export async function deleteUnusedPasses(): Promise<number> {
  let n = 0;
  for (const p of await listPasses()) {
    if (!p.claimed && (await deletePass(p.pass))) n++;
  }
  return n;
}

/**
 * Put a code on a seat. False when there is no such code in this world,
 * someone else has used it, or the seat already holds another.
 */
export async function claimPass(code: string, world: number, pass: string): Promise<boolean> {
  let rows;
  try {
    rows = await q(
      `UPDATE guest_passes SET used_by = $1, used_at = now()
        WHERE pass = $2 AND world = $3 AND (used_by IS NULL OR used_by = $1)
        RETURNING pass`,
      [code, pass, world]
    );
  } catch (e) {
    // The unique index on used_by: this seat already has a code.
    if ((e as { code?: string }).code === '23505') return false;
    throw e;
  }
  if (!rows.length) return false;
  // Any place held in a tier goes back: this seat is not buying one.
  await q(
    `UPDATE codes SET guest_pass = $2, ticket_tier_id = NULL, tier_slot = NULL, tier_held_at = NULL
      WHERE code = $1 AND status = 'accepted' AND ticket_status <> 'paid'`,
    [code, pass]
  );
  return true;
}

/**
 * Settle a guest list seat with nothing to charge. An open charge on the seat
 * is cancelled first, so a card form left in another tab cannot take money for
 * a free ticket; one that has already gone through settles the seat instead.
 * 'busy' while Stripe is still processing it.
 */
export async function settleGuestList(code: string): Promise<'paid' | 'busy' | 'no'> {
  const node = await ticketState(code);
  if (!node) return 'no';
  if (node.status === 'paid') return 'paid';
  if (!node.guestPass) return 'no';

  if (node.intentId && hasStripeKeys()) {
    const opts = node.stripeAccount ? { stripeAccount: node.stripeAccount } : undefined;
    const s = stripe();
    const open = await s.paymentIntents.retrieve(node.intentId, {}, opts).catch(() => null);
    if (open?.status === 'succeeded') {
      const paid = splitCharge(open.amount, open.metadata);
      const changed = await markTicketPaid(
        code,
        open.id,
        paid.ticket,
        paid.camera,
        bonusInvitesOf(open.metadata),
        open.application_fee_amount ?? null,
        undefined,
        paid.cardFee
      );
      // Refused only for the charge that was refunded: fall through to free.
      if (changed || node.status !== 'refunded') return 'paid';
    } else if (open && open.status !== 'canceled') {
      const gone = await s.paymentIntents.cancel(open.id, {}, opts).catch(() => null);
      if (!gone) return 'busy';
    }
  }

  await q(
    `UPDATE codes
        SET ticket_status = 'paid', ticket_amount = 0, camera_amount = NULL, card_fee = NULL,
            application_fee = NULL, fee_returned = NULL, stripe_payment_intent = NULL,
            stripe_account = NULL, paid_at = now(), node_expires_at = NULL
      WHERE code = $1 AND status = 'accepted' AND ticket_status <> 'paid'`,
    [code]
  );
  return 'paid';
}
