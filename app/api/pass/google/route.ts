import { doorUrl } from '@/lib/door';
import { noTicket, passEvent, ticketFromRef } from '@/lib/ticketRequest';
import { saveGooglePass } from '@/lib/googleLive';

export const dynamic = 'force-dynamic';

/** On to Google Wallet's save screen, with this guest's ticket signed in. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const t = await ticketFromRef(url.searchParams.get('t'));
  if (!t.ok) return noTicket(t.reason);
  const save = await saveGooglePass(t.guest, await passEvent(), doorUrl(url.origin, t.guest.token), url.origin);
  if (!save) return new Response('Google Wallet is not set up.', { status: 404 });
  return new Response(null, {
    status: 302,
    headers: { Location: save, 'Cache-Control': 'private, no-store' },
  });
}
