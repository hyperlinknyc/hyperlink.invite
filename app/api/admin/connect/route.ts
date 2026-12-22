import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import {
  createVenueAccount,
  disconnectVenue,
  onboardingLink,
  refreshVenue,
  registerPaymentDomain,
  storedVenue,
  type VenueStatus,
} from '@/lib/connect';
import { stripeMode } from '@/lib/settings';
import { hasStripeKeys } from '@/lib/tickets';

export const dynamic = 'force-dynamic';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

/** The stored status without a call to Stripe: for when Stripe cannot be asked. */
async function cached(): Promise<VenueStatus> {
  const { account, ready } = await storedVenue();
  return { mode: stripeMode(), account, name: '', ready, cardPayments: null, payouts: null, due: [] };
}

function fail(e: unknown, status = 502) {
  const error = e instanceof Error ? e.message : String(e);
  return NextResponse.json({ ok: false, error }, { status });
}

/**
 * The venue's account as Stripe sees it now. Asked on demand from /admin
 * rather than on the page's 15-second refresh, which must not cost a Stripe
 * call each time.
 */
export async function GET(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  if (!hasStripeKeys()) {
    return NextResponse.json({ ok: true, keys: false, venue: await cached() });
  }
  try {
    return NextResponse.json({ ok: true, keys: true, venue: await refreshVenue() });
  } catch (e) {
    return NextResponse.json({
      ok: true,
      keys: true,
      venue: await cached(),
      error: e instanceof Error ? e.message : 'Stripe did not answer',
    });
  }
}

/**
 * One of:
 *   create      { name, email }  make the venue's account, return its first onboarding link
 *   link                         a fresh onboarding link to send the venue
 *   domain      { domain }       register a domain for Apple Pay / Google Pay on its account
 *   disconnect                   forget the venue for this mode (the Stripe account stays)
 */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  if (!hasStripeKeys()) return fail('no Stripe keys are set', 400);

  const body = await req.json().catch(() => ({}));
  const origin = new URL(req.url).origin;

  if (body.action === 'create') {
    const name = String(body.name ?? '').trim();
    const email = String(body.email ?? '').trim();
    if (!name || name.length > 100) return fail('the venue needs a name (up to 100 characters)', 400);
    if (!EMAIL.test(email)) return fail('the venue needs a contact email', 400);
    if ((await storedVenue()).account) {
      return fail('a venue is already connected — disconnect it first', 409);
    }
    try {
      const account = await createVenueAccount(name, email);
      return NextResponse.json({ ok: true, account, link: await onboardingLink(origin) });
    } catch (e) {
      return fail(e);
    }
  }

  if (body.action === 'link') {
    try {
      return NextResponse.json({ ok: true, link: await onboardingLink(origin) });
    } catch (e) {
      return fail(e);
    }
  }

  if (body.action === 'domain') {
    const domain = String(body.domain ?? '').trim().toLowerCase();
    if (!DOMAIN.test(domain)) return fail('that is not a domain name', 400);
    try {
      return NextResponse.json({ ok: true, ...(await registerPaymentDomain(domain)) });
    } catch (e) {
      return fail(e);
    }
  }

  if (body.action === 'disconnect') {
    await disconnectVenue();
    return NextResponse.json({ ok: true });
  }

  return fail('unknown action', 400);
}
