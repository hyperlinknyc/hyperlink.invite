import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { q } from '@/lib/db';
import { WORLD_LIVE } from '@/lib/defaults';
import { getSettings } from '@/lib/settings';
import { priceOf, ticketsOn } from '@/lib/tickets';
import { guestMailConfigured, sendTicketReminder } from '@/lib/guestmail';

export const dynamic = 'force-dynamic';

/**
 * Nudge every seat that accepted and never paid.
 *
 * A deliberate action rather than something the expiry sweep does on its own.
 * The sweep runs on ordinary traffic, so mailing from it would send a guest a
 * reminder every time anyone loaded the site — and a reminder that arrives
 * five times stops being a reminder. This way the send is a decision with a
 * person behind it, which is also the only way to pick the moment.
 */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });

  const settings = await getSettings();
  if (!ticketsOn(settings.ticketUrl, priceOf(settings))) {
    return NextResponse.json({ ok: false, error: 'no ticket is being sold' });
  }
  if (!guestMailConfigured()) {
    return NextResponse.json({
      ok: false,
      error: 'guest mail is not configured — set RESEND_API_KEY and GUEST_MAIL_FROM',
    });
  }

  const rows = await q(
    `SELECT position, url_token, email FROM codes
     WHERE world = $1 AND status = 'accepted'
       AND ticket_status IN ('unclaimed', 'expired')
       AND email IS NOT NULL
     ORDER BY position`,
    [WORLD_LIVE]
  );

  const origin = new URL(req.url).origin;
  let sent = 0;
  for (const r of rows) {
    const token = r.url_token as string | null;
    if (!token) continue;
    const ok = await sendTicketReminder(String(r.email), {
      position: r.position === null ? null : Number(r.position),
      nodeUrl: `${origin}/n/${token}`,
      cover: settings.cover,
    });
    if (ok) sent++;
  }

  // Seats with no address cannot be reached at all — worth reporting, since
  // that number is the cost of email having been optional.
  const unreachable = await q(
    `SELECT count(*)::int AS n FROM codes
     WHERE world = $1 AND status = 'accepted'
       AND ticket_status IN ('unclaimed', 'expired') AND email IS NULL`,
    [WORLD_LIVE]
  );

  return NextResponse.json({
    ok: true,
    sent,
    candidates: rows.length,
    unreachable: Number(unreachable[0]?.n ?? 0),
  });
}
