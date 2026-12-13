import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { declineInvite } from '@/lib/invites';
import { clientIp, overLimit } from '@/lib/rateLimit';
import { notifyDecline } from '@/lib/notify';
import { WORLD_LIVE } from '@/lib/defaults';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });

  const res = await declineInvite(code);
  if (!res.ok) return NextResponse.json({ result: res.reason });

  // Tell the organiser a slot just opened, so the inviter can be nudged
  // instead of the slot sitting dead until someone checks /admin. Live world
  // only — a demo run must not push. Not awaited and never allowed to throw:
  // the guest who declined is not kept waiting on a push.
  if (res.inviter && res.world === WORLD_LIVE) {
    const origin = new URL(req.url).origin;
    void notifyDecline({
      inviterName: res.inviter.name,
      chainColor: res.inviter.chainColor,
      slot: res.inviter.slot,
      declinedBy: res.inviter.invitedName,
      adminUrl: `${origin}/admin`,
    }).catch(() => {});
  }

  return NextResponse.json({ result: 'declined' });
}
