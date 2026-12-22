import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { isDoorAuthed } from '@/lib/adminAuth';
import { isDoorToken } from '@/lib/door';
import Unlock from './Unlock';

export const dynamic = 'force-dynamic';

/**
 * Where a ticket's QR code points.
 *
 * Door staff who scan it with the phone's own camera, logged in at /door, land
 * on the scanner with this ticket up. Not logged in yet, they type the door
 * password under the message and land there the same way, so nobody needs the
 * door link. Anyone else (a guest checking their own code, a friend handed a
 * screenshot) is told what it is and nothing more: no name, no colour, no
 * sign whether it is a real ticket.
 */
export default async function TicketLink({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const h = await headers();
  const req = new Request('http://door.local/', { headers: { cookie: h.get('cookie') ?? '' } });
  if (isDoorToken(token) && (await isDoorAuthed(req))) redirect(`/door?t=${token}`);
  return (
    <main className="door-plain">
      <div className="line">HYPERLINK</div>
      <div className="line dim">THIS IS A TICKET.</div>
      <div className="line dim">SHOW IT AT THE DOOR.</div>
      <Unlock token={token.slice(0, 64)} />
    </main>
  );
}
