import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { WORLD_DEMO, WORLD_LIVE } from '@/lib/defaults';
import { createPass, deletePass, deleteUnusedPasses } from '@/lib/guestPass';

export const dynamic = 'force-dynamic';

/** Make a guest list code (world 'demo' for one to try on a demo pass). */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const pass = await createPass(body.world === 'demo' ? WORLD_DEMO : WORLD_LIVE, String(body.note ?? ''));
  return NextResponse.json({ ok: true, pass });
}

export async function DELETE(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (body.unused === true) {
    return NextResponse.json({ ok: true, removed: await deleteUnusedPasses() });
  }
  return NextResponse.json({ ok: await deletePass(String(body.pass ?? '')) });
}
