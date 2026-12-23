import { NextResponse } from 'next/server';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { q } from '@/lib/db';

export const dynamic = 'force-dynamic';

/**
 * The guest has now seen their chain colour. Until then no mail of theirs
 * carries it (lib/guestmail.ts). Says the same whatever the code is.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (isPlausibleCode(code)) {
    await q(
      `UPDATE codes SET revealed_at = now()
        WHERE code = $1 AND status = 'accepted' AND revealed_at IS NULL`,
      [code]
    );
  }
  return NextResponse.json({ ok: true });
}
