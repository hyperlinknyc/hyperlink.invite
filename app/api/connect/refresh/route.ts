import { NextResponse } from 'next/server';
import { accountSigOk, onboardingLink, storedVenue } from '@/lib/connect';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * Where Stripe sends the venue when an onboarding link has expired or was
 * already used: mint a fresh one and send them straight on.
 *
 * Public, because the venue has no session here — so it only works with the
 * signature from a link /admin made, and only for the venue account that is
 * connected now. A link for an account that has since been disconnected goes
 * nowhere.
 */
export async function GET(req: Request) {
  if (await overLimit(clientIp(req))) {
    return new NextResponse('Too many requests', { status: 429 });
  }
  const url = new URL(req.url);
  const account = url.searchParams.get('a') ?? '';
  const sig = url.searchParams.get('s') ?? '';
  if (!accountSigOk(account, sig)) return new NextResponse('Not found', { status: 404 });

  const stored = await storedVenue();
  if (stored.account !== account) return new NextResponse('Not found', { status: 404 });

  const link = await onboardingLink(url.origin).catch(() => null);
  if (!link) return new NextResponse('Stripe did not answer — try the link again', { status: 502 });
  return NextResponse.redirect(link, 303);
}
