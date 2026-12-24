import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { ticketState, attachPaymentIntent, markTicketPaid, isFull } from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import {
  BONUS_META,
  CAMERA_META,
  CARD_FEE_META,
  bonusInvitesOf,
  splitCharge,
  ticketModeFor,
} from '@/lib/tickets';
import { applicationFee, cardFeeFor, dollars } from '@/lib/tierMath';
import { holdTier } from '@/lib/tiers';
import { stripe } from '@/lib/stripe';
import { clientIp, overLimit } from '@/lib/rateLimit';
import { inBackground, welcomeOnPaid } from '@/lib/welcome';

export const dynamic = 'force-dynamic';

/** Stripe lets an intent's amount change only before it is being paid. */
const UPDATABLE = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);

/**
 * The charge for one seat.
 *
 * With tiers on sale the guest names one (tierId), and the price is that
 * tier's — read here, never taken from the browser. Picking a limited tier
 * holds a place in it first; if the last place has just gone, nothing is
 * charged and the card says so.
 *
 * One intent per seat. An intent already attached to the node is reused, and
 * when the guest moves to another tier its amount is changed in place rather
 * than a second intent being opened — a guest who tries three tiers must not
 * end up with three live charges against the same seat. Only an intent that
 * can no longer change is replaced.
 *
 * The disposable camera works the same way. The browser says only whether it
 * wants one (camera: true); the price is the setting's, added here, and the
 * camera's share is written into the intent's metadata so whoever settles the
 * payment can split it back out. Ticking or unticking it changes the same
 * intent's amount in place, so the card form the guest is typing into stays.
 *
 * With a venue connected (lib/connect.ts) the intent is made on the venue's
 * own Stripe account — a direct charge, the venue the seller — and carries
 * the organiser's application fee: their split of the ticket's net plus the
 * camera, worked out here like the price. The browser is told which account,
 * so Stripe.js confirms the payment there too. An intent left on another
 * account (made before the venue was connected, or for a previous venue) is
 * cancelled there and a new one made, never reused across accounts.
 *
 * With the card fee passed on (settings.passCardFee) the guest pays Stripe's
 * fee on top: cardFeeFor the ticket and camera together, added to the amount
 * and written into the metadata like the camera, so the ticket's net is the
 * whole ticket and the split is taken from that.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });

  const settings = await getSettings();
  const node = await ticketState(code);
  if (!node) return NextResponse.json({ result: 'invalid' });

  // The node's own world decides, not the install's: a test key is embedded in
  // the sandbox and nothing in the live room.
  if (ticketModeFor(settings, node.world) !== 'embedded') {
    return NextResponse.json({ result: 'notembedded' });
  }
  if (node.status === 'paid') return NextResponse.json({ result: 'paid' });

  // What this seat costs: the chosen tier, or the one price.
  let amount = settings.ticketPrice;
  let tier: { id: number; name: string; price: number } | null = null;
  /** Extra invitations the chosen tier comes with, once paid. */
  let bonus = 0;
  // A guest list seat (lib/guestPass.ts): the ticket is free, so there is a
  // charge only for a camera.
  const listed = !!node.guestPass;
  if (listed) {
    const price = Math.max(0, settings.cameraPrice);
    if (body.camera !== true || !price) {
      return NextResponse.json({ result: 'guestlist', cameraPrice: price, passCardFee: settings.passCardFee });
    }
    amount = 0;
  } else if (settings.tiers.length) {
    const want = Number(body.tierId);
    const t = settings.tiers.find((x) => x.id === want);
    if (!t) return NextResponse.json({ result: 'notier' });
    const held = await holdTier(code, t);
    if (!held.ok) {
      if (held.reason === 'paid') return NextResponse.json({ result: 'paid' });
      if (held.reason === 'soldout') return NextResponse.json({ result: 'soldout' });
      return NextResponse.json({ result: 'invalid' });
    }
    amount = t.price;
    tier = { id: t.id, name: t.name, price: t.price };
    // Not in a sealed room: nobody is left to invite, and the tier card the
    // guest picked from (the tiers route) did not offer it either.
    bonus = t.bonusInvites > 0 && !(await isFull(node.world)) ? t.bonusInvites : 0;
  }
  if (amount <= 0 && !listed) return NextResponse.json({ result: 'free' });

  // The camera, on top of whatever the ticket costs. Asked for by the browser,
  // priced here. Off sale (0) means a stale tick from an old page buys nothing.
  const cameraPrice = Math.max(0, settings.cameraPrice);
  const camera = body.camera === true && cameraPrice > 0 ? cameraPrice : 0;
  const ticketAmount = amount;
  amount += camera;
  // Stripe's fee on the whole charge, paid by the guest on top when the
  // setting says so. Worked from the ticket and camera alone, never from a
  // total that already has a fee in it.
  const cardFee = settings.passCardFee ? cardFeeFor(amount) : 0;
  amount += cardFee;

  // The join key, and the tier for whoever reads the payment in Stripe.
  // Tickets may be sold through the venue's account, where this is the only
  // thing tying a payment row back to a node.
  const metadata: Record<string, string> = {
    code,
    position: String(node.position ?? ''),
    tier: tier?.name ?? '',
    tier_id: tier ? String(tier.id) : '',
    // Cents of the amount that are the camera. '0' rather than absent, so an
    // intent that once had a camera and has it taken off is overwritten.
    [CAMERA_META]: String(camera),
    // What settling it owes the guest, as promised now. '0' rather than
    // absent, so moving off a tier that had extra invitations clears it.
    [BONUS_META]: String(bonus),
    // Cents of the amount that are the card fee, '0' for none — overwritten
    // when the setting changes between one visit and the next.
    [CARD_FEE_META]: String(cardFee),
  };
  // Whose charge it is. ticketModeFor has already refused a venue that is not
  // ready, so a stored account here is one that can take it.
  const account = settings.venue.account || null;
  const opts = account ? { stripeAccount: account } : undefined;
  const fee = account
    ? applicationFee({ ticket: ticketAmount, camera, splitPct: settings.splitPct, cardFee })
    : null;

  // What was bought, item by item with its price: the guest's receipt and the
  // venue's dashboard both show it, so a $36.36 charge explains itself and the
  // venue can see which sales carried a camera. Blank for one plain ticket
  // with nothing added, as before.
  const items = [
    ...(tier || camera || cardFee
      ? [`${tier?.name ?? (listed ? 'GUEST LIST' : 'TICKET')} ${dollars(ticketAmount)}`]
      : []),
    ...(camera ? [`DISPOSABLE CAMERA (SOUVENIR, YOU DEVELOP IT) ${dollars(camera)}`] : []),
    ...(cardFee ? [`CARD PROCESSING FEE ${dollars(cardFee)}`] : []),
  ];
  const description = items.length ? `HYPERLINK — ${items.join(' + ')}` : '';

  const ok = (intent: Stripe.PaymentIntent) =>
    NextResponse.json({
      result: 'ok',
      clientSecret: intent.client_secret,
      amount: intent.amount,
      email: node.email,
      tier,
      // What the add-on costs, so the checkout can offer it (0: not on sale),
      // and whether this intent includes it.
      cameraPrice,
      camera: camera > 0,
      ticketAmount,
      // The card fee on this intent (0: none), and whether guests pay it at
      // all, so the checkout can show the camera at what it adds.
      cardFee,
      passCardFee: settings.passCardFee,
      bonusInvites: bonus,
      // The connected account the intent lives on, for Stripe.js; null: ours.
      account,
    });

  const s = stripe();

  if (node.intentId) {
    // Asked of the account it was made on, whichever that was.
    const was = node.stripeAccount ? { stripeAccount: node.stripeAccount } : undefined;
    const sameAccount = (node.stripeAccount ?? null) === account;
    const existing = await s.paymentIntents.retrieve(node.intentId, {}, was).catch(() => null);
    if (existing && existing.status === 'succeeded') {
      const paid = splitCharge(existing.amount, existing.metadata);
      const changed = await markTicketPaid(
        code,
        existing.id,
        paid.ticket,
        paid.camera,
        bonusInvitesOf(existing.metadata),
        existing.application_fee_amount ?? null,
        undefined,
        paid.cardFee
      );
      // This request settled it: the acceptance mail goes out now
      // (lib/welcome.ts), after the answer.
      const origin = new URL(req.url).origin;
      if (changed) inBackground(() => welcomeOnPaid(code, origin));
      // Refused only when this is the payment that was refunded: it still
      // reads succeeded, but it is not a payment for this seat any more, so a
      // new intent is made below. Otherwise the seat is paid.
      if (changed || node.status !== 'refunded') return NextResponse.json({ result: 'paid' });
    }
    if (sameAccount && existing && existing.client_secret && UPDATABLE.has(existing.status)) {
      if (
        existing.amount === amount &&
        (existing.application_fee_amount ?? null) === fee &&
        existing.metadata?.tier_id === metadata.tier_id &&
        (existing.metadata?.[CAMERA_META] ?? '0') === metadata[CAMERA_META] &&
        (existing.metadata?.[BONUS_META] ?? '0') === metadata[BONUS_META] &&
        (existing.metadata?.[CARD_FEE_META] ?? '0') === metadata[CARD_FEE_META]
      ) {
        return ok(existing);
      }
      const updated = await s.paymentIntents
        .update(
          existing.id,
          { amount, metadata, description, ...(fee !== null ? { application_fee_amount: fee } : {}) },
          opts
        )
        .catch(() => null);
      if (updated) return ok(updated);
    }
    // Could not be reused or changed, or lives on another account. Cancel it
    // where Stripe still allows, so it can never be confirmed alongside the
    // one that replaces it.
    if (existing && UPDATABLE.has(existing.status)) {
      await s.paymentIntents.cancel(existing.id, {}, was).catch(() => null);
    }
  }

  const intent = await s.paymentIntents.create(
    {
      amount,
      currency: 'usd',
      // Lets Stripe offer Apple Pay, Link and cards without the client naming
      // them. Apple Pay additionally needs this domain registered on the
      // selling account — the venue's, with Connect (/admin → VENUE).
      automatic_payment_methods: { enabled: true },
      ...(fee !== null ? { application_fee_amount: fee } : {}),
      ...(node.email ? { receipt_email: node.email } : {}),
      ...(description ? { description } : {}),
      metadata,
    },
    opts
  );
  await attachPaymentIntent(code, intent.id, account);
  return ok(intent);
}
