import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { isMailKind, mailableGuests, sendToGuest } from '@/lib/manualMail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: true, guests: await mailableGuests() });
}

export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const id = Number(body.id);
  if (!isMailKind(body.kind) || !Number.isInteger(id)) {
    return NextResponse.json({ ok: false, error: 'Pick an email and a guest.' }, { status: 400 });
  }
  const res = await sendToGuest(body.kind, id, new URL(req.url).origin);
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}
