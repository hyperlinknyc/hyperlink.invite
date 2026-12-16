import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { ticketState } from '@/lib/invites';
import { tierOffers } from '@/lib/tiers';
import { TIER_HOLD_MINUTES } from '@/lib/config';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * The sliding scale, as one guest's ticket card shows it: every tier on
 * sale, what is left of the limited ones in their world, and which one they
 * are already holding. Asked for an accepted code only — the prices are not
 * a secret, but how many cheap tickets are left is nobody else's business.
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

  const tiers = await tierOffers(code, node.world);
  return NextResponse.json({ result: 'ok', tiers, holdMinutes: TIER_HOLD_MINUTES });
}
