import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { isEmailAddress, normalizeEmail } from '@/lib/email';
import { sendTestMails } from '@/lib/testMail';
import { isMailKind } from '@/lib/manualMail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  if (!isEmailAddress(email)) {
    return NextResponse.json({ ok: false, error: 'That is not an email address.' }, { status: 400 });
  }
  const res = await sendTestMails(
    email,
    new URL(req.url).origin,
    isMailKind(body.kind) ? body.kind : undefined
  );
  return NextResponse.json(res, { status: res.ok ? 200 : 400 });
}
