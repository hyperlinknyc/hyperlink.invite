import { NextResponse } from 'next/server';
import { markTicketPaid } from '@/lib/invites';
import { stripe } from '@/lib/stripe';
import { bonusInvitesOf, splitCharge } from '@/lib/tickets';
import { welcomeOnPaid } from '@/lib/welcome';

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
      metadata?: Record<string, string>;
    };
    const code = intent.metadata?.code;
    // The camera, if one was bought on this charge, is split out of the
    // amount so the ticket total stays the ticket's.
    const paid = splitCharge(intent.amount, intent.metadata);
    if (code) {
      const first = await markTicketPaid(code, intent.id, paid.ticket, paid.camera, bonusInvitesOf(intent.metadata));
      // Awaited here, unlike the browser's path: a serverless function can
      // be stopped once it has answered, and Stripe does not mind the wait.
      if (first) await welcomeOnPaid(code, new URL(req.url).origin);
    }
  }

  return NextResponse.json({ received: true });
}
