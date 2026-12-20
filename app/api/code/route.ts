import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import {
  addressFor,
  chainLineage,
  chainBarFor,
  ticketState,
  nodeResume,
  codeInfo,
  isFull,
  worldState,
  killAllUnused,
  phoneMatches,
  nameMatches,
  hasNoInstagram,
} from '@/lib/invites';
import { clientIp, overLimit } from '@/lib/rateLimit';
import { WORLD_DEMO } from '@/lib/defaults';
import { getSettings } from '@/lib/settings';
import { priceOf, ticketsOn } from '@/lib/tickets';
import { chainColor } from '@/lib/config';

export const dynamic = 'force-dynamic';

// Validate a code without consuming it: valid | invalid | dead | full | ratelimited
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));

  // Resolve the code first, so its own world decides the capacity question —
  // a demo code must keep working after the real party has sealed.
  const info = isPlausibleCode(code) ? await codeInfo(code) : null;

  if (info === null) {
    // Unknown code. Once the live room is sealed, report 'full' rather than
    // 'invalid' so the endpoint stops acting as a code-existence oracle.
    if (await isFull()) {
      await killAllUnused();
      return NextResponse.json({ result: 'full' });
    }
    return NextResponse.json({ result: 'invalid' });
  }

  // Their own code, after they are in. Checked before the capacity gate: a
  // sealed room must not stop someone reading the address they already hold a
  // seat for, and before the 'dead' branch, which used to tell a guest
  // re-entering their own code that it had expired. This is the path the link
  // in the Instagram bio lands on once the night is close.
  if (info.status === 'accepted') {
    const [address, ticket, settings, noInstagram] = await Promise.all([
      addressFor(code),
      ticketState(code),
      getSettings(),
      hasNoInstagram(code),
    ]);
    // Owing a ticket is said apart from the address, because the address
    // may not be out yet: a guest who left at the payment card and comes
    // back with their code before the release still has to be able to pay.
    const unpaid =
      !!ticket &&
      ticketsOn(settings.ticketUrl, priceOf(settings), ticket.world) &&
      ticket.status !== 'paid';
    // Owing a ticket means they never finished. Their screen is rebuilt
    // from the node so it can take them through the rest — the board, any
    // invitation still to send, the ticket, their chain's colour — rather
    // than only to the address. So is the screen of someone opening /back,
    // paid or not: an invitation came back to them to send again. The code
    // is the credential either way, as it is for /api/invites.
    const resume = unpaid || body.back === true ? await nodeResume(code) : null;
    return NextResponse.json({
      result: 'yours',
      address,
      demo: info.world === WORLD_DEMO,
      unpaid,
      // Whether they went without Instagram, so a restored session ends on
      // the card that points at their link rather than at the follow.
      noInstagram,
      ...(resume
        ? { resume: { ...resume, chain: chainColor(resume.chainColor), chainColor: undefined } }
        : {}),
    });
  }

  const state = await worldState(info.world);
  if (state.full) {
    await killAllUnused(info.world);
    return NextResponse.json({ result: 'full' });
  }
  if (info.status !== 'unused') return NextResponse.json({ result: 'dead' });

  // Bound to a number: prove you are the person it was addressed to.
  if (info.inviteePhone) {
    const last4 = String(body.last4 ?? '');
    if (!last4) return NextResponse.json({ result: 'needverify' });
    if (!phoneMatches(info.inviteePhone, last4)) {
      return NextResponse.json({ result: 'wrongphone' });
    }
  }

  // Addressed to a name: they must produce it. The name is never sent back
  // before this passes, so opening the link reveals nothing to guess with.
  if (info.invitedName) {
    const claimed = String(body.claimName ?? '');
    if (!claimed) return NextResponse.json({ result: 'needname' });
    if (!nameMatches(info.invitedName, claimed)) {
      return NextResponse.json({ result: 'wrongname' });
    }
  }

  return NextResponse.json({
    result: 'valid',
    code,
    demo: info.world === WORLD_DEMO,
    // Safe to return only now: they already proved they know it.
    invitedName: info.invitedName,
    spotsRemaining: state.remaining,
    capacity: state.capacity,
    // What the terminal traces before the invitation is shown. Depth comes
    // off the code itself; the lineage is the accepted nodes above it. Both
    // describe the chain, not the holder — their own number does not exist
    // until they accept and a position is assigned.
    depth: info.depth,
    lineage: await chainLineage(code),
    network: state.capacity - state.remaining,
    // The chain bar: the two people nearest above them by first name, and
    // the time the code has left. Fine to show here — they hold the code
    // and have passed whatever check it carries.
    ...(await chainBarFor(code)),
  });
}
