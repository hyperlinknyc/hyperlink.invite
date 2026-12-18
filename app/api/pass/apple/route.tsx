import { doorUrl } from '@/lib/door';
import { applePassImages, BRAND } from '@/lib/passArt';
import { noTicket, passEvent, ticketFromRef } from '@/lib/ticketRequest';
import { appleWalletConfigured, buildApplePass } from '@/lib/wallet';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The Apple Wallet pass. Opened by navigating to it: Safari sees the content
 * type and shows "Add to Apple Wallet" over the page.
 */
export async function GET(req: Request) {
  if (!appleWalletConfigured()) {
    return new Response('Apple Wallet is not set up.', { status: 404 });
  }
  const url = new URL(req.url);
  const t = await ticketFromRef(url.searchParams.get('t'));
  if (!t.ok) return noTicket(t.reason);
  try {
    const [ev, images] = await Promise.all([
      passEvent(),
      applePassImages(t.guest.chain?.hex ?? BRAND),
    ]);
    const pass = await buildApplePass(t.guest, ev, doorUrl(url.origin, t.guest.token), images);
    return new Response(new Uint8Array(pass), {
      headers: {
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': 'attachment; filename="hyperlink.pkpass"',
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (e) {
    // A certificate that is wrong, expired or for another pass type. The
    // guest still has the QR on screen; this is the organiser's to fix.
    console.error('apple pass failed', e);
    return new Response('The wallet pass could not be made. Use the ticket on screen.', { status: 500 });
  }
}
