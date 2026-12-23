import { NextResponse } from 'next/server';
import { dropBackMail } from '@/lib/backMail';

export const dynamic = 'force-dynamic';

/** The declining guest's text to their inviter went (lib/backMail.ts). */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  await dropBackMail(String(body.back ?? ''));
  return NextResponse.json({ ok: true });
}
