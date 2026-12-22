import { NextResponse } from 'next/server';
import { checkDoorPassword, doorCookie, isDoorAuthed } from '@/lib/adminAuth';
import { clientIp, overLimit } from '@/lib/rateLimit';

export const dynamic = 'force-dynamic';

/** Whether this phone is already logged in at the door. */
export async function GET(req: Request) {
  return NextResponse.json({ ok: await isDoorAuthed(req) });
}

export async function POST(req: Request) {
  if (await overLimit(clientIp(req))) {
    return NextResponse.json({ ok: false, reason: 'ratelimited' }, { status: 429 });
  }
  const body = await req.json().catch(() => ({}));
  if (!(await checkDoorPassword(String(body.password ?? '')))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  const res = NextResponse.json({ ok: true });
  res.headers.set('Set-Cookie', await doorCookie());
  return res;
}
