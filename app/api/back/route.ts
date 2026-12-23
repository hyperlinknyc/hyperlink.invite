import { NextResponse } from 'next/server';
import { normalizeCode } from '@/lib/codes';
import { backView, reissueInvite, type BackView } from '@/lib/invites';
import { clientIp, overLimit } from '@/lib/rateLimit';
import { dropBackMail } from '@/lib/backMail';
import { WORLD_DEMO } from '@/lib/defaults';

export const dynamic = 'force-dynamic';

/**
 * What a /back link opens: the one invitation that came back to the
 * inviter, so they can send it to someone else without their code.
 *
 * The token is the authorisation, and it is deliberately narrow. The guest
 * who declined sent the link, so they hold it too: it reaches that one slot
 * — mint its replacement, and the replacement's code to name and send — and
 * nothing else of the inviter's. No code of theirs, no address, no ticket,
 * no other invitation. That is no more than the guest could do with the
 * invitation before they gave it back.
 *
 * `code`, when a browser holds a saved session, says whether this is that
 * guest's own link (`mine`), so they get their whole screen instead.
 * `mint` mints the replacement, as /api/reissue does, and answers in its
 * shape.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  let view = await backView(String(body.t ?? ''));
  if (!view) return NextResponse.json({ result: 'gone' });
  // The text arrived: it is being read, so no mail need say it again.
  await dropBackMail(String(body.t));
  const mine =
    typeof body.code === 'string' && normalizeCode(body.code) === view.inviterCode;

  if (body.mint === true) {
    if (await overLimit(clientIp(req))) {
      return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
    }
    const res = await reissueInvite(view.inviterCode, view.slot);
    if (!res.ok) return NextResponse.json({ result: res.reason });
    view = (await backView(String(body.t))) ?? view;
    return NextResponse.json({
      result: 'reissued',
      alreadyLive: res.alreadyLive,
      ...shape(view, mine),
    });
  }
  return NextResponse.json({ result: 'ok', ...shape(view, mine) });
}

function shape(v: BackView, mine: boolean) {
  return {
    mine,
    inviter: v.inviter,
    slot: v.slot,
    total: v.total,
    was: v.was,
    full: v.full,
    demo: v.world === WORLD_DEMO,
    // The slot alone. Its code only while it is waiting to be sent: once
    // someone has accepted it, that code is theirs.
    invites: [{ ...v.invite, code: v.invite.status === 'unused' ? v.invite.code : '' }],
  };
}
