import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { claimPass, settleGuestList } from '@/lib/guestPass';
import { ticketState } from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { ticketModeFor } from '@/lib/tickets';
import { clientIp, overLimit } from '@/lib/rateLimit';
import { inBackground, welcomeOnPaid } from '@/lib/welcome';

export const dynamic = 'force-dynamic';

/**
 * A guest list code at the ticket step.
 *
 * { code, pass } puts the code on the seat and answers what is left to decide:
 * whether to buy a camera. { code, claim: true } then takes the free ticket
 * without one. With no camera on sale there is nothing to decide, and entering
 * the code is the whole of it.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });

  const [settings, node] = await Promise.all([getSettings(), ticketState(code)]);
  if (!node || ticketModeFor(settings, node.world) !== 'embedded') {
    return NextResponse.json({ result: 'invalid' });
  }
  if (node.status === 'paid') return NextResponse.json({ result: 'paid' });

  if (body.claim !== true) {
    const pass = normalizeCode(String(body.pass ?? ''));
    if (!isPlausibleCode(pass) || !(await claimPass(code, node.world, pass))) {
      return NextResponse.json({ result: 'badpass' });
    }
    const cameraPrice = Math.max(0, settings.cameraPrice);
    if (cameraPrice > 0) {
      return NextResponse.json({ result: 'guestlist', cameraPrice, passCardFee: settings.passCardFee });
    }
  }

  const settled = await settleGuestList(code);
  if (settled === 'no') return NextResponse.json({ result: 'invalid' });
  if (settled === 'busy') return NextResponse.json({ result: 'busy' });
  const origin = new URL(req.url).origin;
  inBackground(() => welcomeOnPaid(code, origin));
  return NextResponse.json({ result: 'paid' });
}
