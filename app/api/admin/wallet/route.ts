import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { appleWalletConfigured } from '@/lib/wallet';
import { passesChanged, resetTestAlert, sendAddressAlert, testAddressAlert, walletSummary } from '@/lib/walletUpdates';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The admin's WALLET buttons (lib/walletUpdates.ts):
 *   address  SEND ADDRESS ALERT: the drop alert, by hand, to every pass
 *   demo     TEST ON DEMO PASSES: the same alert, demo passes only
 *   reset    RESET DEMO PASSES: demo passes back to "not out yet", quietly
 *   update   SEND UPDATE NOW: every pass refetches, alerting only what changed
 * Each answers with how many phones it reached, and the WALLET block afresh.
 */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  if (!appleWalletConfigured()) {
    return NextResponse.json({ ok: false, error: 'Apple Wallet is not set up.' }, { status: 400 });
  }
  const body = await req.json().catch(() => ({}));
  const action = String(body?.action ?? '');
  const res =
    action === 'address'
      ? await sendAddressAlert()
      : action === 'demo'
        ? await testAddressAlert()
        : action === 'reset'
          ? await resetTestAlert()
          : action === 'update'
            ? { ok: true as const, ...(await passesChanged('all')) }
            : { ok: false as const, error: 'unknown action' };
  return NextResponse.json({ ...res, wallet: await walletSummary() }, { status: res.ok ? 200 : 400 });
}
