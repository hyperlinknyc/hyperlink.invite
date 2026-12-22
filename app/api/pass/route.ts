import { NextResponse } from 'next/server';
import { doorUrl, ticketRef } from '@/lib/door';
import { qrSvg } from '@/lib/qr';
import { ticketForRequest } from '@/lib/ticketRequest';
import { appleWalletConfigured, googleWalletConfigured } from '@/lib/wallet';
import { inAppleWallet } from '@/lib/walletService';

export const dynamic = 'force-dynamic';

/**
 * The guest's ticket, for the terminal to draw on the reveal card: their name,
 * their chain, the QR code the door scans, and which wallets can take it.
 * ok | invalid | unpaid | ratelimited.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const t = await ticketForRequest(req, body.code);
  if (!t.ok) return NextResponse.json({ result: t.reason });
  const g = t.guest;
  const link = doorUrl(new URL(req.url).origin, g.token);
  return NextResponse.json(
    {
      result: 'ok',
      name: g.name,
      position: g.position,
      chain: g.chain,
      demo: g.demo,
      qr: qrSvg(link),
      // For the image and wallet links: names this ticket, and only it.
      ref: ticketRef(g.token),
      wallet: { apple: appleWalletConfigured(), google: googleWalletConfigured() },
      // Already on a phone's Apple Wallet: the card says so instead of offering it.
      inWallet: { apple: appleWalletConfigured() && (await inAppleWallet(g.token)) },
    },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
