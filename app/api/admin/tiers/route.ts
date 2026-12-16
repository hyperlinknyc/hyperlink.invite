import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { saveTiers, type TierDraft } from '@/lib/tiers';

export const dynamic = 'force-dynamic';

/**
 * Replace the sliding scale. The whole list is sent each time, in order:
 * rows with an id are edited, rows without are added, and a tier left out is
 * retired (kept, so a ticket already sold at it keeps its name). An empty
 * list turns tiers off and puts the single TICKET $ price back in charge.
 */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const list = Array.isArray(body?.tiers) ? (body.tiers as TierDraft[]) : null;
  if (!list) return NextResponse.json({ ok: false, error: 'tiers must be a list' }, { status: 400 });
  const res = await saveTiers(list);
  if (!res.ok) return NextResponse.json(res, { status: 400 });
  return NextResponse.json({ ok: true, tiers: res.tiers });
}
