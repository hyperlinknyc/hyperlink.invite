import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { declineInvite } from '@/lib/invites';
import { clientIp, overLimit } from '@/lib/rateLimit';
import { notifyDecline } from '@/lib/notify';
import { sendInviteBack } from '@/lib/guestmail';
import { inBackground } from '@/lib/welcome';
import { WORLD_LIVE } from '@/lib/defaults';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (!isPlausibleCode(code)) return NextResponse.json({ result: 'invalid' });

  // The token in the link they text back (see /api/back), picked by their
  // browser so the message can be written before this answers.
  const res = await declineInvite(code, typeof body.back === 'string' ? body.back : null);
  if (!res.ok) return NextResponse.json({ result: res.reason });

  // Tell the organiser a slot just opened, so the inviter can be nudged
  // instead of the slot sitting dead until someone checks /admin. Live world
  // only — a demo run must not push. Not awaited and never allowed to throw:
  // the guest who declined is not kept waiting on a push.
  if (res.inviter && res.world === WORLD_LIVE) {
    const origin = new URL(req.url).origin;
    const inviter = res.inviter;
    inBackground(() => notifyDecline({
      inviterName: inviter.name,
      chainColor: inviter.chainColor,
      slot: inviter.slot,
      declinedBy: inviter.invitedName,
      adminUrl: `${origin}/admin`,
    }));
    // And the inviter, privately, with their own way back in to everything.
    // The text the guest sends them opens only the returned invitation (see
    // /api/back), since the guest holds that link too.
    if (res.inviter.email && res.inviter.urlToken) {
      const email = res.inviter.email;
      inBackground(() => sendInviteBack(email, {
        invitedName: inviter.invitedName,
        nodeUrl: `${origin}/n/${inviter.urlToken}?back`,
      }));
    }
  }

  return NextResponse.json({ result: 'declined' });
}
