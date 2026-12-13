import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { inviteSlots, codeInfo, worldState } from '@/lib/invites';
import { WORLD_DEMO } from '@/lib/defaults';

export const dynamic = 'force-dynamic';

/**
 * The invitations the caller holds, by slot.
 *
 * Authorisation is the accepted code itself: knowing it is what proves you
 * are the guest who was handed these invitations. Nothing is returned for a
 * code that is not an accepted seat, so an unused or burned code learns
 * nothing from asking.
 *
 * This is what makes a returning guest see the SAME two invitations — and
 * their current state — rather than whatever their browser happened to keep.
 * Deliberately outside the attempt limit, like /api/session: every return
 * visit makes one of these, and it reveals nothing about any other guest.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'gone' });

  const info = await codeInfo(code);
  if (info === null || info.status !== 'accepted') {
    return NextResponse.json({ result: 'gone' });
  }

  const [invites, state] = await Promise.all([
    inviteSlots(code),
    worldState(info.world),
  ]);

  return NextResponse.json({
    result: 'ok',
    invites,
    // A sealed room means a reissue would mint a code that is already dead,
    // so the screen stops offering it.
    full: state.full,
    spotsRemaining: state.remaining,
    demo: info.world === WORLD_DEMO,
  });
}
