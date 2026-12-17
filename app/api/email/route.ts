import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import {
  setGuestEmail,
  setGuestInstagram,
  setGuestNoInstagram,
  ticketState,
  tokenForCode,
} from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { priceOf, ticketsOn } from '@/lib/tickets';
import { sendAcceptance } from '@/lib/guestmail';
import { normalizeInstagram } from '@/lib/instagram';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

// Shape only. Whether mail actually arrives is the real test, and refusing an
// unusual but valid address at the prompt costs more than accepting one that
// bounces — a bounce is visible in Resend, a refused guest just leaves.
const SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Attach the guest's contact details to a node that has already taken its
 * seat: the address, the Instagram handle they follow from, or both.
 *
 * Both are asked on one card, so they normally arrive together. A guest who
 * accepted before the handle was asked for comes back and gives the handle
 * alone, which is why each is optional here as long as one is present.
 *
 * `noInstagram: true` stands in for the handle: the guest has none, was told
 * what that costs and how the address reaches them instead, and went on.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  const email = String(body.email ?? '')
    .trim()
    .toLowerCase();
  const igRaw = String(body.instagram ?? '').trim();
  // A handle, when one comes too, wins: it is the more specific answer.
  const noInstagram = body.noInstagram === true && !igRaw;

  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });
  if (!email && !igRaw && !noInstagram) return NextResponse.json({ result: 'bademail' });
  if (email && (!SHAPE.test(email) || email.length > 254)) {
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
        ticketsOn(settings.ticketUrl, priceOf(settings), node.world) &&
        node.status !== 'paid',
      noInstagram,
    });
  })().catch(() => {});

  return NextResponse.json({ result: 'ok', instagram, noInstagram });
}
