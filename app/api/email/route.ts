import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { setGuestEmail, setGuestInstagram, setGuestNoInstagram } from '@/lib/invites';
import { normalizeInstagram } from '@/lib/instagram';
import { isEmailAddress, normalizeEmail } from '@/lib/email';
import { inBackground, sendWelcome } from '@/lib/welcome';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * Attach the guest's contact details to a node that has already taken its
 * seat: the address, the Instagram handle they follow from, or both.
 *
 * They arrive separately now: the address from the contact card (on a night
 * with no card form — the form saves its own, see /api/ticket/email), the
 * handle from the last card, under the suggested follow. Each is optional
 * here as long as one is present.
 *
 * `noInstagram: true` stands in for the handle: the guest skipped it, and
 * their invite link is how the address reaches them.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  const email = normalizeEmail(body.email);
  const igRaw = String(body.instagram ?? '').trim();
  // A handle, when one comes too, wins: it is the more specific answer.
  const noInstagram = body.noInstagram === true && !igRaw;

  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });
  if (!email && !igRaw && !noInstagram) return NextResponse.json({ result: 'bademail' });
  if (email && !isEmailAddress(email)) {
    return NextResponse.json({ result: 'bademail' });
  }
  const instagram = igRaw ? normalizeInstagram(igRaw) : null;
  if (igRaw && !instagram) return NextResponse.json({ result: 'badinstagram' });

  if (instagram && !(await setGuestInstagram(code, instagram))) {
    return NextResponse.json({ result: 'invalid' });
  }
  if (noInstagram && !(await setGuestNoInstagram(code))) {
    return NextResponse.json({ result: 'invalid' });
  }
  if (!email) return NextResponse.json({ result: 'ok', instagram, noInstagram });

  const ok = await setGuestEmail(code, email);
  if (!ok) return NextResponse.json({ result: 'invalid' });

  // Not awaited. The guest is watching a prompt, and the mail is a four-second
  // round trip to Resend that must not sit in front of the next screen. If it
  // fails, their original invitation text still carries the code.
  const origin = new URL(req.url).origin;
  inBackground(() => sendWelcome(code, email, origin, { noInstagram }));

  return NextResponse.json({ result: 'ok', instagram, noInstagram });
}
