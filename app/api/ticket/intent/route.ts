import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { ticketState, attachPaymentIntent, markTicketPaid } from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { ticketMode } from '@/lib/tickets';
import { stripe } from '@/lib/stripe';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * The charge for one seat.
 *
 * An intent already attached to the node is reused rather than replaced: a
 * guest who reloads, or who comes back through the mail link an hour later,
 * must not end up with two live charges against the same seat. A stale one is
 * only abandoned when the price has since changed or Stripe has cancelled it.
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
  if (ticketMode(settings.ticketUrl, settings.ticketPrice, node.world) !== 'embedded') {
    return NextResponse.json({ result: 'notembedded' });
  }
  if (settings.ticketPrice <= 0) return NextResponse.json({ result: 'free' });
  if (node.status === 'paid') return NextResponse.json({ result: 'paid' });

  const s = stripe();

  if (node.intentId) {
    const existing = await s.paymentIntents
      .retrieve(node.intentId)
      .catch(() => null);
    if (existing && existing.status === 'succeeded') {
      await markTicketPaid(code, existing.id);
      return NextResponse.json({ result: 'paid' });
    }
    if (
      existing &&
      existing.status !== 'canceled' &&
      existing.amount === settings.ticketPrice &&
      existing.client_secret
    ) {
      return NextResponse.json({
        result: 'ok',
        clientSecret: existing.client_secret,
        amount: existing.amount,
        email: node.email,
      });
    }
  }

  const intent = await s.paymentIntents.create({
    amount: settings.ticketPrice,
    currency: 'usd',
    // Lets Stripe offer Apple Pay, Link and cards without the client naming
    // them. Apple Pay additionally needs this domain verified in the selling
    // account's dashboard — see RUNBOOK.
    automatic_payment_methods: { enabled: true },
    ...(node.email ? { receipt_email: node.email } : {}),
    // The join key. Tickets may be sold through the venue's account, where
    // this is the only thing tying a payment row back to a node.
    metadata: { code, position: String(node.position ?? '') },
  });
  await attachPaymentIntent(code, intent.id);

  return NextResponse.json({
    result: 'ok',
    clientSecret: intent.client_secret,
    amount: intent.amount,
    email: node.email,
  });
}
