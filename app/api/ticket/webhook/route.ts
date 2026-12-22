import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { markTicketPaid, markTicketRefunded, ticketState } from '@/lib/invites';
import { refreshIfVenue, storedVenue } from '@/lib/connect';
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
 *
 * Two endpoints can point here, each with its own signing secret:
 *   STRIPE_WEBHOOK_SECRET          events on the platform's own account
 *   STRIPE_CONNECT_WEBHOOK_SECRET  events on connected accounts — with a venue
 *                                  connected, its ticket payments and refunds
 *                                  happen on its account and arrive only here
 * A Connect event names the account it happened on (event.account).
 */
export async function POST(req: Request) {
  const secrets = [process.env.STRIPE_WEBHOOK_SECRET, process.env.STRIPE_CONNECT_WEBHOOK_SECRET].filter(
    (s): s is string => !!s
  );
  const signature = req.headers.get('stripe-signature');
  if (!secrets.length || !signature) {
    return NextResponse.json({ received: false }, { status: 400 });
  }

  // Raw body: the signature is over the bytes Stripe sent, so this must not
  // be parsed first.
  const raw = await req.text();

  let event: Stripe.Event | null = null;
  for (const secret of secrets) {
    try {
      event = stripe().webhooks.constructEvent(raw, signature, secret);
      break;
    } catch {
      // Signed with the other endpoint's secret, or not by Stripe at all.
    }
  }
  if (!event) return NextResponse.json({ received: false }, { status: 400 });

  /** The connected account the event happened on; null: the platform's own. */
  const account = event.account ?? null;

  if (event.type === 'payment_intent.succeeded') {
    const intent = event.data.object;
    const code = intent.metadata?.code;
    // The camera, if one was bought on this charge, is split out of the
    // amount so the ticket total stays the ticket's.
    const paid = splitCharge(intent.amount, intent.metadata);
    if (code && (await fromKnownAccount(code, account))) {
      const first = await markTicketPaid(
        code,
        intent.id,
        paid.ticket,
        paid.camera,
        bonusInvitesOf(intent.metadata),
        intent.application_fee_amount ?? null,
        account,
        paid.cardFee
      );
      // Awaited here, unlike the browser's path: a serverless function can
      // be stopped once it has answered, and Stripe does not mind the wait.
      if (first) await welcomeOnPaid(code, new URL(req.url).origin);
    }
  }

  // Refunded in full — most likely by the venue, in its own dashboard. The
  // seat stops being paid (lib/invites.ts markTicketRefunded); a partial
  // refund leaves it as it is.
  if (event.type === 'charge.refunded') {
    const charge = event.data.object;
    const intentId =
      typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
    if (charge.refunded && intentId) await markTicketRefunded(intentId, account);
  }

  // The venue's account changed: onboarding finished, a requirement came due,
  // card payments were switched on or off. Re-ask Stripe, so the ticket step
  // opens (or closes) without anyone opening /admin.
  if (event.type === 'account.updated') {
    await refreshIfVenue(account);
  }

  return NextResponse.json({ received: true });
}

/**
 * Whether a payment event comes from an account this seat could have been
 * charged on: ours, the one recorded with its intent, or the venue connected
 * now. A Connect endpoint hears every connected account the platform has, and
 * only these can be selling HYPERLINK tickets.
 */
async function fromKnownAccount(code: string, account: string | null): Promise<boolean> {
  if (account === null) return true;
  const node = await ticketState(code);
  if (node?.stripeAccount === account) return true;
  return (await storedVenue()).account === account;
}
