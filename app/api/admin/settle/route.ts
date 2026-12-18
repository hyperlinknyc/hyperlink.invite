import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { settlePreview, settleVenue } from '@/lib/settle';
import { hasStripeKeys } from '@/lib/tickets';

export const dynamic = 'force-dynamic';
// One refund per application fee it draws on: give a long settle room to finish.
export const maxDuration = 60;

/** What SETTLE VENUE would hand back to the venue now. Moves nothing. */
export async function GET(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  return NextResponse.json({ ok: true, settle: await settlePreview() });
}

/** Hand the venue its first cut back, as application fee refunds. */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  if (!hasStripeKeys()) {
    return NextResponse.json({ ok: false, error: 'no Stripe keys are set' }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, settle: await settleVenue() });
  } catch (e) {
    const error = e instanceof Error ? e.message : 'Stripe refused the settlement';
    // What was refunded before the failure is already counted (lib/settle.ts).
    return NextResponse.json({ ok: false, error, settle: await settlePreview() }, { status: 502 });
  }
}
