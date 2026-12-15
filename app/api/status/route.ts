import { NextResponse } from 'next/server';
import {
  worldState,
  worldEpoch,
  expireStaleCodes,
  flagUnpaidNodes,
} from '@/lib/invites';
import { getSettings } from '@/lib/settings';
import { ticketMode, ticketsOn } from '@/lib/tickets';
import { WORLD_DEMO } from '@/lib/defaults';
import { guestMailConfigured } from '@/lib/guestmail';

export const dynamic = 'force-dynamic';

// Boot payload for the terminal: live-world occupancy plus the event copy.
export async function GET() {
  // Swept here rather than on a schedule: this is the one request every
  // visitor makes, so the deadlines stay honest without a cron to forget
  // about. Both are no-ops when nothing is stale.
  await Promise.all([expireStaleCodes(), flagUnpaidNodes()]);

  const [state, settings, epoch] = await Promise.all([
    worldState(),
    getSettings(),
    worldEpoch(),
  ]);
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
      // Only offer the calendar when there is a real datetime behind it.
      hasCalendar: Boolean(settings.startsAt && settings.endsAt),
      // Whether a ticket is part of the flow, and where it is bought when the
      // card form is not mounting here. The secret key never leaves the server;
      // only the mode and the public destination do.
      tickets: ticketsOn(settings.ticketUrl, settings.ticketPrice),
      ticketMode: ticketMode(settings.ticketUrl, settings.ticketPrice),
      // Reported separately because a test key sells to the sandbox only, so
      // the two worlds can be in different modes at the same time.
      demoTickets: ticketsOn(settings.ticketUrl, settings.ticketPrice, WORLD_DEMO),
      demoTicketMode: ticketMode(settings.ticketUrl, settings.ticketPrice, WORLD_DEMO),
      ticketUrl: settings.ticketUrl,
      // Decides whether the closing screen may claim that missing the story
      // means missing the address.
      guestMail: guestMailConfigured(),
    },
  });
}
