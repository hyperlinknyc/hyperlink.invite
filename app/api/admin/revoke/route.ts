import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { revokeGuest } from '@/lib/invites';
import { normalizeCode } from '@/lib/codes';
import { passChangedForCode, soon } from '@/lib/walletUpdates';

export const dynamic = 'force-dynamic';

// Remove an accepted guest and return their seat to the pool.
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  const res = await revokeGuest(code);
  if (!res.ok) return NextResponse.json({ ok: false, reason: res.reason });
  // Their Wallet pass, if they saved one: voided, and the address off it.
  soon(() => passChangedForCode(code));
  return NextResponse.json({
    ok: true,
    name: res.name,
    freedChildren: res.freedChildren,
    remaining: res.remaining,
  });
}
