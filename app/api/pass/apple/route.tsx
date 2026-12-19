import { applePassFor, PKPASS_HEADERS } from '@/lib/applePassFile';
import { noTicket, ticketFromRef } from '@/lib/ticketRequest';
import { appleWalletConfigured } from '@/lib/wallet';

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
    const pass = await applePassFor(t.guest, url.origin);
    return new Response(new Uint8Array(pass), {
      headers: { ...PKPASS_HEADERS, 'Content-Disposition': 'attachment; filename="hyperlink.pkpass"' },
    });
  } catch (e) {
    // A certificate that is wrong, expired or for another pass type. The
    // guest still has the QR on screen; this is the organiser's to fix.
    console.error('apple pass failed', e);
    return new Response('The wallet pass could not be made. Use the ticket on screen.', { status: 500 });
  }
}
