import { NextResponse } from 'next/server';
import { tokenFromRef } from '@/lib/door';
import { inAppleWallet } from '@/lib/walletService';

export const dynamic = 'force-dynamic';

/**
 * Whether the ticket a signed reference names is in Apple Wallet yet. The
 * ticket card asks this every few seconds after ADD TO APPLE WALLET, until
 * the phone's report arrives (lib/walletService.ts). The reference is the
 * same one the wallet links carry, so asking costs no code lookup.
 */
export async function GET(req: Request) {
  const token = tokenFromRef(new URL(req.url).searchParams.get('t') ?? '');
  if (!token) return NextResponse.json({ ok: false }, { status: 404 });
  return NextResponse.json(
    { ok: true, apple: await inAppleWallet(token) },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
