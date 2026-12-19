import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { setGuestEmail } from '@/lib/invites';
import { isEmailAddress, normalizeEmail } from '@/lib/email';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * The address from the card form, saved the moment PAY is pressed and before
 * Stripe is asked to charge anything.
 *
 * Before, not after: a guest who pays and closes the tab still has their
 * address on file (the webhook settles the seat and the acceptance mail goes
 * to it), and one whose card is refused is still someone the unpaid-ticket
 * reminder can reach. The receipt itself is Stripe's: the form passes the
 * same address as receipt_email when it confirms.
 *
 * Only for a seat that is theirs, as with /api/email. No mail from here — see
 * lib/welcome.ts for why it waits for the payment.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }
  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  const email = normalizeEmail(body.email);
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });
  if (!isEmailAddress(email)) return NextResponse.json({ result: 'bademail' });
  if (!(await setGuestEmail(code, email))) return NextResponse.json({ result: 'invalid' });
  return NextResponse.json({ result: 'ok', email });
}
