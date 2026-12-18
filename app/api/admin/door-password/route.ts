import { NextResponse } from 'next/server';
import { clearDoorPassword, doorPasswordStatus, isAuthed, setDoorPassword } from '@/lib/adminAuth';

export const dynamic = 'force-dynamic';

/**
 * The door password, set from /admin. Setting or clearing it logs out every
 * door phone on the old one (see doorEpoch in lib/adminAuth.ts). The answer
 * says where the password now comes from, never what it is.
 */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const set = await setDoorPassword(String(body.password ?? ''));
  if (!set.ok) return NextResponse.json({ ok: false, reason: set.reason }, { status: 400 });
  return NextResponse.json({ ok: true, door: await doorPasswordStatus() });
}

/** Back to DOOR_PASSWORD from Vercel, or the admin password alone. */
export async function DELETE(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  await clearDoorPassword();
  return NextResponse.json({ ok: true, door: await doorPasswordStatus() });
}
