import { NextResponse, after } from 'next/server';
import {
  worldState,
  worldEpoch,
  expireStaleCodes,
  flagUnpaidNodes,
} from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { ticketModeFor, ticketsOnFor } from '@/lib/tickets';
import { WORLD_DEMO } from '@/lib/defaults';
import { guestMailConfigured } from '@/lib/guestmail';
import { tellExpired } from '@/lib/expiry';
import { sendNudges } from '@/lib/nudge';
import { sendDueBackMails } from '@/lib/backMail';
import { inBackground } from '@/lib/welcome';
import { releaseStaleHolds } from '@/lib/tiers';
import { sweepAddressDrop } from '@/lib/walletUpdates';

export const dynamic = 'force-dynamic';

// Boot payload for the terminal: live-world occupancy plus the event copy.
export async function GET(req: Request) {
  // Swept here rather than on a schedule: this is the one request every
  // visitor makes, so the deadlines stay honest without a cron to forget
  // about. Both are no-ops when nothing is stale.
  const [expired] = await Promise.all([
    expireStaleCodes(),
    flagUnpaidNodes(),
    releaseStaleHolds(),
  ]);

  const [state, settings, epoch] = await Promise.all([
    worldState(),
    getSettings(),
    worldEpoch(),
  ]);
  // The address drop's Wallet alert goes out from the first request after
  // ADDR DROP, after the response (lib/walletUpdates.ts).
  sweepAddressDrop(settings);
  // Inviters of soon-to-run-out invitations are asked to nudge (lib/nudge.ts).
  if (!state.full && guestMailConfigured()) {
    const origin = new URL(req.url).origin;
    inBackground(() => sendNudges(origin));
    inBackground(() => sendDueBackMails(origin));
  }
  // An invitation that ran out came back to its inviter, as a decline does:
  // tell them (lib/expiry.ts), after the response so the visitor whose
  // request ran the sweep waits on nobody. Not once the room has sealed:
  // there is nothing left to send it to.
  if (expired.length && !state.full) {
    const origin = new URL(req.url).origin;
    const run = () => tellExpired(expired, origin).catch(() => {});
    try {
      after(run);
    } catch {
      void run();
    }
  }
  return NextResponse.json({
    // Changes when the live world is purged, so browsers can drop sessions
    // that belonged to the old one.
    epoch,
    full: state.full,
    accepted: state.accepted,
    capacity: state.capacity,
    spotsRemaining: state.remaining,
    settings: {
      edition: settings.edition,
      eventDate: settings.eventDate,
      eventTime: settings.eventTime,
      hood: settings.hood,
      cover: settings.cover,
      bar: settings.bar,
      igHandle: settings.igHandle,
      igUrl: settings.igUrl,
      // The terminal says how many spots are left only at this many or fewer.
      spotsShownAt: settings.spotsShownAt,
      // Only offer the calendar when there is a real datetime behind it.
      hasCalendar: Boolean(settings.startsAt && settings.endsAt),
      // Whether a ticket is part of the flow, and where it is bought when the
      // card form is not mounting here. The secret key never leaves the server;
      // only the mode and the public destination do.
      tickets: ticketsOnFor(settings),
      ticketMode: ticketModeFor(settings),
      // Reported separately because a test key sells to the sandbox only, so
      // the two worlds can be in different modes at the same time.
      demoTickets: ticketsOnFor(settings, WORLD_DEMO),
      demoTicketMode: ticketModeFor(settings, WORLD_DEMO),
      ticketUrl: settings.ticketUrl,
      // A sliding scale is on sale: the ticket card asks the guest to pick a
      // tier before the card form opens. Only means anything in embedded
      // mode — a link-out sells on someone else's page, at their prices.
      ticketTiers: settings.tiers.length > 0,
      // Decides whether the closing screen may claim that missing the story
      // means missing the address.
      guestMail: guestMailConfigured(),
    },
  });
}
