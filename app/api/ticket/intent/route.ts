import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { ticketState, attachPaymentIntent, markTicketPaid, isFull } from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { BONUS_META, CAMERA_META, bonusInvitesOf, priceOf, splitCharge, ticketMode } from '@/lib/tickets';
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
  if (ticketMode(settings.ticketUrl, priceOf(settings), node.world) !== 'embedded') {
    return NextResponse.json({ result: 'notembedded' });
  }
  if (node.status === 'paid') return NextResponse.json({ result: 'paid' });

  // What this seat costs: the chosen tier, or the one price.
  let amount = settings.ticketPrice;
  let tier: { id: number; name: string; price: number } | null = null;
  /** Extra invitations the chosen tier comes with, once paid. */
  let bonus = 0;
  if (settings.tiers.length) {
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
  if (amount <= 0) return NextResponse.json({ result: 'free' });

  // The camera, on top of whatever the ticket costs. Asked for by the browser,
  // priced here. Off sale (0) means a stale tick from an old page buys nothing.
  const cameraPrice = Math.max(0, settings.cameraPrice);
  const camera = body.camera === true && cameraPrice > 0 ? cameraPrice : 0;
  const ticketAmount = amount;
  amount += camera;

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
  };
  // What the receipt says was bought. Blank for one plain ticket, as before.
  const bought = [tier?.name ?? (camera ? 'TICKET' : ''), camera ? 'DISPOSABLE CAMERA' : '']
    .filter(Boolean);
  const description = bought.length ? `HYPERLINK — ${bought.join(' + ')}` : '';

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
      bonusInvites: bonus,
    });

  const s = stripe();

  if (node.intentId) {
    const existing = await s.paymentIntents.retrieve(node.intentId).catch(() => null);
    if (existing && existing.status === 'succeeded') {
      const paid = splitCharge(existing.amount, existing.metadata);
      const first = await markTicketPaid(code, existing.id, paid.ticket, paid.camera, bonusInvitesOf(existing.metadata));
      const origin = new URL(req.url).origin;
      if (first) inBackground(() => welcomeOnPaid(code, origin));
      return NextResponse.json({ result: 'paid' });
    }
    if (existing && existing.client_secret && UPDATABLE.has(existing.status)) {
      if (
        existing.amount === amount &&
        existing.metadata?.tier_id === metadata.tier_id &&
        (existing.metadata?.[CAMERA_META] ?? '0') === metadata[CAMERA_META] &&
        (existing.metadata?.[BONUS_META] ?? '0') === metadata[BONUS_META]
      ) {
        return ok(existing);
      }
      const updated = await s.paymentIntents
        .update(existing.id, { amount, metadata, description })
        .catch(() => null);
      if (updated) return ok(updated);
    }
    // Could not be reused or changed. Cancel it where Stripe still allows,
    // so it can never be confirmed alongside the one that replaces it.
    if (existing && UPDATABLE.has(existing.status)) {
      await s.paymentIntents.cancel(existing.id).catch(() => null);
    }
  }

  const intent = await s.paymentIntents.create({
    amount,
    currency: 'usd',
    // Lets Stripe offer Apple Pay, Link and cards without the client naming
    // them. Apple Pay additionally needs this domain verified in the selling
    // account's dashboard — see RUNBOOK.
    automatic_payment_methods: { enabled: true },
    ...(node.email ? { receipt_email: node.email } : {}),
    ...(description ? { description } : {}),
    metadata,
  });
  await attachPaymentIntent(code, intent.id);
  return ok(intent);
}
