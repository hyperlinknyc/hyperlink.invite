import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { ticketState, markTicketPaid } from '@/lib/invites';
import { stripe } from '@/lib/stripe';
import { bonusInvitesOf, hasStripeKeys, splitCharge } from '@/lib/tickets';
import { clientIp, overLimit } from '@/lib/rateLimit';
import { inBackground, welcomeOnPaid } from '@/lib/welcome';

export const dynamic = 'force-dynamic';

/**
 * What the browser asks after it has confirmed a payment.
 *
 * The webhook is the authority and may well have landed first; this exists so
 * the guest is not staring at a terminal waiting for one. Both paths call the
 * same guarded update, so whichever arrives second changes nothing.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });

  const node = await ticketState(code);
  if (!node) return NextResponse.json({ result: 'invalid' });
  if (node.status === 'paid') return NextResponse.json({ result: 'paid' });
  if (!node.intentId || !hasStripeKeys()) {
    return NextResponse.json({ result: 'pending' });
  }

  // On the account the intent was made on: the venue's, with Connect.
  const intent = await stripe()
    .paymentIntents.retrieve(
      node.intentId,
      {},
      node.stripeAccount ? { stripeAccount: node.stripeAccount } : undefined
    )
    .catch(() => null);
  if (intent?.status === 'succeeded') {
    const paid = splitCharge(intent.amount, intent.metadata);
    const changed = await markTicketPaid(
      code,
      intent.id,
      paid.ticket,
      paid.camera,
      bonusInvitesOf(intent.metadata),
      intent.application_fee_amount ?? null,
      undefined,
      paid.cardFee
    );
    // The old intent of a refunded seat still reads succeeded; it settles
    // nothing (markTicketPaid refuses it), so the seat is not paid.
    if (!changed && node.status === 'refunded') {
      return NextResponse.json({ result: 'pending', status: 'refunded' });
    }
    // This request settled it: the address from the card form gets its
    // acceptance mail now (lib/welcome.ts) — after the answer, so the guest
    // is not kept waiting on Resend, and kept alive until it is sent.
    const origin = new URL(req.url).origin;
    if (changed) inBackground(() => welcomeOnPaid(code, origin));
    return NextResponse.json({ result: 'paid', camera: paid.camera });
  }
  return NextResponse.json({ result: 'pending', status: intent?.status ?? null });
}
