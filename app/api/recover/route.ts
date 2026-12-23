import { NextResponse } from 'next/server';
import { q } from '@/lib/db';
import { WORLD_LIVE } from '@/lib/defaults';
import { getSettings } from '@/lib/settings';
import { ticketsOnFor } from '@/lib/tickets';
import { sendAcceptance } from '@/lib/guestmail';
import { inBackground } from '@/lib/welcome';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/**
 * "I have lost my code."
 *
 * Always answers the same way, whether or not the address is on the list. An
 * endpoint that says "no such guest" is an endpoint that tells anyone whether
 * a given person is coming to a private party, which is worse than a guest
 * having to ask twice.
 */
export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ result: 'ratelimited' }, { status: 429 });
  }

  const body = await req.json().catch(() => ({}));
  const email = String(body.email ?? '')
    .trim()
    .toLowerCase();

  if (email && email.length <= 254) {
    inBackground(async () => {
      const rows = await q(
        `SELECT position, url_token, ticket_status FROM codes
         WHERE world = $1 AND status = 'accepted' AND email = $2`,
        [WORLD_LIVE, email]
      );
      if (!rows.length) return;
      const settings = await getSettings();
      const origin = new URL(req.url).origin;
      for (const r of rows) {
        const token = r.url_token as string | null;
        if (!token) continue;
        await sendAcceptance(email, {
          position: r.position === null ? null : Number(r.position),
          nodeUrl: `${origin}/n/${token}`,
          eventDate: settings.eventDate,
          eventTime: settings.eventTime,
          hood: settings.hood,
          igHandle: settings.igHandle,
          igUrl: settings.igUrl,
          ticketUnpaid:
            ticketsOnFor(settings) && r.ticket_status !== 'paid',
        });
      }
    });
  }

  // Deliberately unconditional.
  return NextResponse.json({ result: 'sent' });
}
