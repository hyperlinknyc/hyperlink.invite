import { NextResponse } from 'next/server';
import { isDoorAuthed } from '@/lib/adminAuth';
import { doorList } from '@/lib/door';
import { sweepAddressDrop } from '@/lib/walletUpdates';

export const dynamic = 'force-dynamic';

/**
 * Every ticket a scan could turn up. The scanner keeps this on the phone and
 * reads tickets against it first, so the answer is instant and still comes
 * when the doorway has no signal.
 */
export async function GET(req: Request) {
  if (!(await isDoorAuthed(req))) return NextResponse.json({ ok: false }, { status: 401 });
  const guests = await doorList();
  sweepAddressDrop();
  return NextResponse.json(
    { ok: true, at: new Date().toISOString(), guests },
    { headers: { 'Cache-Control': 'private, no-store' } }
  );
}
