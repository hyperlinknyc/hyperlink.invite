import { NextResponse } from 'next/server';
import { isDoorAuthed } from '@/lib/adminAuth';
import { checkIn, tokenFromScan, undoCheckIn } from '@/lib/door';

export const dynamic = 'force-dynamic';

/**
 * A scan. Takes the token or whatever the camera read (the ticket link), and
 * answers in, already (with when), removed, unpaid or unknown, with the guest
 * so the scanner can show their wristband. `undo: true` takes a scan back.
 */
export async function POST(req: Request) {
  if (!(await isDoorAuthed(req))) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const token = tokenFromScan(String(body.token ?? ''));
  if (!token) return NextResponse.json({ ok: true, result: 'unknown' });
  if (body.undo === true) {
    const guest = await undoCheckIn(token);
    return NextResponse.json(guest ? { ok: true, result: 'undone', guest } : { ok: true, result: 'unknown' });
  }
  return NextResponse.json({ ok: true, ...(await checkIn(token)) });
}
