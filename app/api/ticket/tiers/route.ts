import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { isFull, ticketState } from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { tierOffers } from '@/lib/tiers';
import { TIER_HOLD_MINUTES } from '@/lib/config';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * The sliding scale, as one guest's ticket card shows it: every tier on
 * sale, a status for each ('open' | 'limited' | 'soon' | 'soldout'), and
 * which one they are already holding. No counts and no caps — not even to
 * this guest; see TierOffer in lib/tiers.ts. Asked for an accepted code only.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });

  const node = await ticketState(code);
  if (!node) return NextResponse.json({ result: 'invalid' });
  if (node.status === 'paid') return NextResponse.json({ result: 'paid' });

  if (node.guestPass) {
    const s = await getSettings();
    return NextResponse.json({
      result: 'guestlist',
      cameraPrice: Math.max(0, s.cameraPrice),
      passCardFee: s.passCardFee,
    });
  }

  const [offers, full, settings] = await Promise.all([
    tierOffers(code, node.world),
    isFull(node.world),
    getSettings(),
  ]);
  // A sealed room has nobody left to invite, so no tier offers an invitation:
  // the card never promises what the payment could not deliver.
  const tiers = full ? offers.map(({ bonusInvites: _, ...t }) => t) : offers;
  // Guests pay the card fee on top: the list shows every price with it in
  // (shownPrice, lib/tierMath.ts), worked out from this.
  return NextResponse.json({
    result: 'ok',
    tiers,
    holdMinutes: TIER_HOLD_MINUTES,
    passCardFee: settings.passCardFee,
  });
}
