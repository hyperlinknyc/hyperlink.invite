import { doorUrl } from '@/lib/door';
import { png, TicketImage, TICKET_IMAGE } from '@/lib/passArt';
import { noTicket, passEvent, ticketFromRef } from '@/lib/ticketRequest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The ticket as a PNG, to keep in Photos: the reveal, the name, the QR. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const t = await ticketFromRef(url.searchParams.get('t'));
  if (!t.ok) return noTicket(t.reason);
  const ev = await passEvent();
  const body = await png(
    <TicketImage
      guest={t.guest}
      doorLink={doorUrl(url.origin, t.guest.token)}
      edition={ev.edition}
      eventDate={ev.eventDate}
    />,
    TICKET_IMAGE.width,
    TICKET_IMAGE.height
  );
  return new Response(new Uint8Array(body), {
    headers: {
      'Content-Type': 'image/png',
      'Content-Disposition': 'inline; filename="hyperlink-ticket.png"',
      'Cache-Control': 'private, no-store',
    },
  });
}
