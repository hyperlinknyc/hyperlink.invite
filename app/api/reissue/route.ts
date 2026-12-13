import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { reissueInvite, inviteSlots, codeInfo } from '@/lib/invites';
import { clientIp, overLimit } from '@/lib/rateLimit';
import { WORLD_DEMO } from '@/lib/defaults';

export const dynamic = 'force-dynamic';

/**
 * Refill one declined slot. The caller's own accepted code is the
 * authorisation, and lib/invites.reissueInvite() holds every rule — this
 * route only shapes the answer.
 *
 * Tapping twice is safe: the second call finds the slot already filled and
 * returns the same code, so a guest can never end up with a third invitation
 * or with two codes for one slot.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  const slot = Number(body.slot);
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });

  const res = await reissueInvite(code, slot);
  if (!res.ok) return NextResponse.json({ result: res.reason });

  const info = await codeInfo(code);
  return NextResponse.json({
    result: 'reissued',
    slot: res.slot,
    code: res.code,
    // True when this tap found the work already done.
    alreadyLive: res.alreadyLive,
    // The whole set, so the screen redraws from one source of truth.
    invites: await inviteSlots(code),
    demo: info?.world === WORLD_DEMO,
  });
}
