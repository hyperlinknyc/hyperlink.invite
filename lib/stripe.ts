import Stripe from 'stripe';

// One client, created on first use. The key belongs to whichever account is
// selling — ours while testing, the venue's (or a Connect account) in
// production — and nothing here assumes which.
let client: Stripe | null = null;

export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
  if (!client) client = new Stripe(key);
  return client;
}
