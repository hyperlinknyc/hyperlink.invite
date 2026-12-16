import { NextResponse } from 'next/server';
import { markTicketPaid } from '@/lib/invites';
import { stripe } from '@/lib/stripe';

export const dynamic = 'force-dynamic';

/**
 * Stripe's own word on whether a ticket was paid for.
 *
 * This is the authority, not the browser: a guest can close the tab between
 * paying and the confirmation call, and that seat still has to come back as
 * paid. Verified by signature, so an unsigned POST here settles nothing.
 */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = req.headers.get('stripe-signature');
  if (!secret || !signature) {
    return NextResponse.json({ received: false }, { status: 400 });
  }

  // Raw body: the signature is over the bytes Stripe sent, so this must not
  // be parsed first.
  const raw = await req.text();

  let event;
  try {
    event = stripe().webhooks.constructEvent(raw, signature, secret);
  } catch {
    return NextResponse.json({ received: false }, { status: 400 });
  }

  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object as {
      id: string;
      amount?: number;
      metadata?: { code?: string };
    };
    const code = intent.metadata?.code;
    if (code) await markTicketPaid(code, intent.id, intent.amount ?? null);
  }

  return NextResponse.json({ received: true });
}
