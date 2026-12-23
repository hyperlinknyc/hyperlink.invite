import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { addressMailSummary, sendAddressMails } from '@/lib/addressMail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: true, summary: await addressMailSummary() });
}

export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const res = await sendAddressMails(new URL(req.url).origin);
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}
