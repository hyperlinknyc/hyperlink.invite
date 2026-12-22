import { NextResponse } from 'next/server';
import { doorPasswordStatus, isAuthed } from '@/lib/adminAuth';
import { allCodes, freeSlots, takenChainColors, worldState } from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { WORLD_DEMO, WORLD_LIVE } from '@/lib/defaults';
import { CHAIN_PALETTE } from '@/lib/config';
import { tierStats } from '@/lib/tiers';
import { sweepAddressDrop, walletSummary } from '@/lib/walletUpdates';

import { GUEST_LIST, listPasses } from '@/lib/guestPass';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });

  const [codes, live, demo, settings, liveTaken, demoTaken, open, sales, door, wallet] =
    await Promise.all([
      allCodes(),
      worldState(WORLD_LIVE),
      worldState(WORLD_DEMO),
      getSettings(),
      takenChainColors(WORLD_LIVE),
      takenChainColors(WORLD_DEMO),
      // Declined invitations nobody has refilled — the nudge worklist.
      freeSlots(WORLD_LIVE),
      // What each tier has sold and is holding, and what the door has taken.
      tierStats(WORLD_LIVE),
      // Where the door password comes from: /admin, Vercel, or neither.
      doorPasswordStatus(),
      // Passes in Apple Wallet, and the address alert (lib/walletUpdates.ts).
      walletSummary(),
    ]);
  sweepAddressDrop(settings);
  const tierName = new Map(settings.tiers.map((t) => [t.id, t.name]));

  const liveCodes = codes.filter((c) => c.world === WORLD_LIVE);
  const demoCodes = codes.filter((c) => c.world === WORLD_DEMO);

  const tally = (rows: typeof codes) => ({
    declined: rows.filter((c) => c.status === 'declined').length,
    pending: rows.filter((c) => c.status === 'unused').length,
    dead: rows.filter((c) => c.status === 'dead').length,
  });

  // The door list: live world only, in the order people accepted. Each
  // guest's number is the one their invitation was texted to.
  const guests = liveCodes
    .filter((c) => c.status === 'accepted')
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((c) => ({
      position: c.position,
      name: c.guest_name ?? '(unnamed)',
      phone: c.guest_phone ?? c.invitee_phone ?? '',
      code: c.code,
      // What the inviter called them, so a claim by someone else is visible.
      invitedAs: c.invited_name ?? '',
      // Which wristband they get.
      chain: c.chain_color ?? '',
      // Checked against the follow requests on the private account.
      instagram: c.instagram ?? '',
      // Chose to go without, as opposed to a gap: their address comes through
      // their own link and email, so they are not a follow request to chase.
      noInstagram: !!c.no_instagram,
      // Shown only beside a guest with no Instagram, whose address it carries.
      email: c.no_instagram ? c.email ?? '' : '',
      ticket: c.ticket_status,
      tier: c.guest_pass ? GUEST_LIST : c.ticket_tier_id != null ? tierName.get(c.ticket_tier_id) ?? '' : '',
      guestList: !!c.guest_pass,
      amount: c.ticket_amount,
      // A disposable camera to hand them at the door, in cents; null for none.
      camera: c.camera_amount,
      // Paid on top for card processing; it goes back with a full refund.
      cardFee: c.card_fee,
      // Paid through the venue's account, so the organiser took a fee on it.
      venueSale: !!c.stripe_account,
      // That fee has already been handed back to the venue (REFUND / RETURN FEE).
      feeReturned: c.fee_returned != null,
      // When the door scanner let them in; null until then.
      checkedInAt: c.checked_in_at,
    }));

  return NextResponse.json({
    ok: true,
    counts: {
      accepted: live.accepted,
      capacity: live.capacity,
      remaining: live.remaining,
      ...tally(liveCodes),
    },
    demoCounts: {
      accepted: demo.accepted,
      capacity: demo.capacity,
      remaining: demo.remaining,
      ...tally(demoCodes),
    },
    door,
    settings,
    codes: liveCodes,
    demoCodes,
    guests,
    // Served here, behind the login, so the palette never ships in a bundle.
    palette: CHAIN_PALETTE,
    // Guests who are owed a replacement invitation and do not know it.
    freeSlots: open,
    taken: { live: liveTaken, demo: demoTaken },
    sales,
    wallet,
    passes: await listPasses(),
  });
}
