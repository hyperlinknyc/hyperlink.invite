import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { setGuestEmail, ticketState, tokenForCode } from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { ticketsOn } from '@/lib/tickets';
import { sendAcceptance } from '@/lib/guestmail';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

// Shape only. Whether mail actually arrives is the real test, and refusing an
// unusual but valid address at the prompt costs more than accepting one that
// bounces — a bounce is visible in Resend, a refused guest just leaves.
const SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Attach the address to a node that has already taken its seat. */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  const email = String(body.email ?? '')
    .trim()
    .toLowerCase();

  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });
  if (!SHAPE.test(email) || email.length > 254) {
    return NextResponse.json({ result: 'bademail' });
  }

  const ok = await setGuestEmail(code, email);
  if (!ok) return NextResponse.json({ result: 'invalid' });

  // Not awaited. The guest is watching a prompt, and the mail is a four-second
  // round trip to Resend that must not sit in front of the next screen. If it
  // fails, the confirmation screen has already told them to check spam, and
  // their original invitation text still carries the code.
  void (async () => {
    const [settings, node, token] = await Promise.all([
      getSettings(),
      ticketState(code),
      tokenForCode(code),
    ]);
    if (!token) return;
    await sendAcceptance(email, {
      position: node?.position ?? null,
      nodeUrl: `${new URL(req.url).origin}/n/${token}`,
      eventDate: settings.eventDate,
      eventTime: settings.eventTime,
      hood: settings.hood,
      ticketUnpaid: !!node &&
        ticketsOn(settings.ticketUrl, settings.ticketPrice, node.world) &&
        node.status !== 'paid',
    });
  })().catch(() => {});

  return NextResponse.json({ result: 'ok' });
}
