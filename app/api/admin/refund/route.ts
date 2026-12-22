import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { normalizeCode, isPlausibleCode } from '@/lib/codes';
import { refundTicket } from '@/lib/refund';

export const dynamic = 'force-dynamic';

/**
 * REFUND / RETURN FEE on the door list: refund a guest's ticket in full and
 * hand the organiser's fee on it back to the venue (lib/refund.ts). On a
 * ticket the venue already refunded itself, only the fee moves.
 */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const code = normalizeCode(String(body.code ?? ''));
  if (!isPlausibleCode(code)) {
    return NextResponse.json({ ok: false, reason: 'notfound', message: 'no such guest' });
  }
  try {
    return NextResponse.json(await refundTicket(code));
  } catch (e) {
    // Stripe's own words (the venue's balance is short, say) are what the
    // organiser needs to see. Every step reads Stripe afresh, so pressing it
    // again carries on from wherever this one stopped.
    const message = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ ok: false, reason: 'stripe', message }, { status: 502 });
  }
}
