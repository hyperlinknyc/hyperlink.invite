// ── The venue's Stripe account (Connect) ─────────────────────────────
// Tickets can be sold through the venue's own Stripe account rather than
// ours: the venue is the seller of record, its name is on the guest's
// statement and receipt, and it handles its own refunds and disputes. The
// organiser's share comes back on every charge as an application fee (see
// applicationFee in lib/tierMath.ts). This is Stripe's "direct charges".
//
// The account is made with the Accounts v2 API and configured as:
//   dashboard: 'full'           the venue logs in at dashboard.stripe.com
//   fees_collector: 'stripe'    Stripe bills its processing fees to the venue
//   losses_collector: 'stripe'  Stripe, not the organiser, is on the hook if
//                               the venue's balance goes negative
//   configuration.merchant      with card_payments: it takes the charges
//
// Nothing here is used until a venue is connected at /admin. With no venue,
// tickets charge whichever account the key belongs to, exactly as before.

import { createHmac, timingSafeEqual } from 'crypto';
import type Stripe from 'stripe';
import { q } from './db';
import { stripe } from './stripe';
import { stripeMode } from './settings';

/** What /admin shows about the venue's account. */
export type VenueStatus = {
  mode: 'test' | 'live';
  /** acct_…, or '' when no venue is connected for this mode. */
  account: string;
  name: string;
  /** Card payments are on: tickets can be sold through this account. */
  ready: boolean;
  /** Stripe's word for each capability: active, pending, restricted … */
  cardPayments: string | null;
  payouts: string | null;
  /** What Stripe is waiting on the venue for, in Stripe's own words. */
  due: string[];
};

// The venue columns come in pairs, one per mode (lib/db.ts). The suffix is
// one of two literals, never input, so it is safe to put in the SQL.
const col = (name: string) => `${name}_${stripeMode()}`;

/** The venue account stored for the key's mode, and whether it is ready. */
export async function storedVenue(): Promise<{ account: string; ready: boolean }> {
  const rows = await q(
    `SELECT ${col('venue_account')} AS account, ${col('venue_ready')} AS ready
     FROM settings WHERE id = 1`
  );
  return { account: String(rows[0]?.account ?? ''), ready: rows[0]?.ready === true };
}

async function saveVenue(account: string, ready: boolean): Promise<void> {
  await q(
    `UPDATE settings SET ${col('venue_account')} = $1, ${col('venue_ready')} = $2 WHERE id = 1`,
    [account, ready]
  );
}

/**
 * Record what Stripe just said about readiness — but only for the account
 * that is stored. An event about some other account (an old venue, another
 * edition) must not switch selling on or off for this one.
 */
async function saveReady(account: string, ready: boolean): Promise<void> {
  await q(
    `UPDATE settings SET ${col('venue_ready')} = $2
     WHERE id = 1 AND ${col('venue_account')} = $1`,
    [account, ready]
  );
}

/**
 * Make the venue's connected account. Stored straight away, not ready: it
 * cannot take a charge until the venue has been through onboarding and
 * Stripe has switched card payments on.
 */
export async function createVenueAccount(name: string, email: string): Promise<string> {
  const account = await stripe().v2.core.accounts.create({
    display_name: name,
    contact_email: email,
    identity: { country: 'us' },
    dashboard: 'full',
    defaults: {
      currency: 'usd',
      responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' },
    },
    configuration: {
      merchant: { capabilities: { card_payments: { requested: true } } },
    },
    include: ['configuration.merchant', 'requirements'],
  });
  await saveVenue(account.id, false);
  return account.id;
}

/**
 * Whether an account can take tickets, and what is holding it up.
 *
 * Read from the v2 configuration — card_payments under the merchant
 * configuration — and never from the deprecated v1 charges_enabled.
 */
export function readinessOf(account: Stripe.V2.Core.Account): {
  ready: boolean;
  cardPayments: string | null;
  payouts: string | null;
  due: string[];
} {
  const caps = account.configuration?.merchant?.capabilities;
  const cardPayments = caps?.card_payments?.status ?? null;
  const payouts = caps?.stripe_balance?.payouts?.status ?? null;
  const due = (account.requirements?.entries ?? [])
    .filter(
      (e) =>
        e.awaiting_action_from === 'user' &&
        (e.minimum_deadline?.status === 'currently_due' || e.minimum_deadline?.status === 'past_due')
    )
    .map((e) => e.description);
  return { ready: cardPayments === 'active', cardPayments, payouts, due };
}

/**
 * Ask Stripe where the stored venue account stands, save the answer, and
 * return it for /admin. With no venue connected, says so without a call.
 */
export async function refreshVenue(): Promise<VenueStatus> {
  const mode = stripeMode();
  const { account } = await storedVenue();
  if (!account) {
    return { mode, account: '', name: '', ready: false, cardPayments: null, payouts: null, due: [] };
  }
  const acct = await stripe().v2.core.accounts.retrieve(account, {
    include: ['configuration.merchant', 'requirements'],
  });
  const r = readinessOf(acct);
  await saveReady(account, r.ready);
  return { mode, account, name: acct.display_name ?? '', ...r };
}

/** Called from webhooks: re-check an account if it is the venue's. */
export async function refreshIfVenue(account: string | null | undefined): Promise<void> {
  if (!account) return;
  const stored = await storedVenue();
  if (stored.account === account) await refreshVenue();
}

/** Forget the venue for this mode — the Stripe account itself is untouched.
 *  The next edition's venue is connected fresh. */
export async function disconnectVenue(): Promise<void> {
  await saveVenue('', false);
}

// ── Onboarding links ─────────────────────────────────────────────────
// The venue never logs into /admin, so it is sent a link instead. Links
// expire, and when one has, Stripe sends the venue to refresh_url for a new
// one — a public address, since the venue has no session here. It is signed,
// so only someone holding a link that admin made can mint another, and only
// for the account that link was for.

export function signAccount(account: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error('SESSION_SECRET env var is not set');
  return createHmac('sha256', secret).update(`venue:${account}`).digest('hex').slice(0, 32);
}

export function accountSigOk(account: string, sig: string): boolean {
  if (!/^acct_[A-Za-z0-9]+$/.test(account) || !sig) return false;
  const a = Buffer.from(signAccount(account));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A fresh Stripe-hosted onboarding link for the stored venue account. */
export async function onboardingLink(origin: string): Promise<string> {
  const { account } = await storedVenue();
  if (!account) throw new Error('no venue account is connected');
  const query = `a=${encodeURIComponent(account)}&s=${signAccount(account)}`;
  const link = await stripe().v2.core.accountLinks.create({
    account,
    use_case: {
      type: 'account_onboarding',
      // Onboards for whatever the account is configured as (merchant, here).
      account_onboarding: {
        refresh_url: `${origin}/api/connect/refresh?${query}`,
        return_url: `${origin}/api/connect/return?${query}`,
      },
    },
  });
  return link.url;
}

/**
 * Register a domain for Apple Pay and Google Pay on the venue's account.
 *
 * With direct charges the wallet sheet belongs to the venue's account, so the
 * domain has to be registered there, not on ours. Done through the API on the
 * venue's behalf, rather than asking them to find the setting in their
 * dashboard.
 */
export async function registerPaymentDomain(domain: string): Promise<{ domain: string; applePay: string | null }> {
  const { account } = await storedVenue();
  if (!account) throw new Error('no venue account is connected');
  const d = await stripe().paymentMethodDomains.create(
    { domain_name: domain },
    { stripeAccount: account }
  );
  return { domain: d.domain_name, applePay: d.apple_pay?.status ?? null };
}
