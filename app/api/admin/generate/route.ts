import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { mintSeedCodes } from '@/lib/invites';
import { WORLD_DEMO, WORLD_LIVE } from '@/lib/defaults';

export const dynamic = 'force-dynamic';

/**
 * Mint `n` seed codes, all in one colour: the named one, or the next one
 * nobody holds. Several seeds in one colour are a group — everyone they bring
 * in wears the same wristband. The batch lands whole or not at all.
 */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const world = body.demo ? WORLD_DEMO : WORLD_LIVE;
  const res = await mintSeedCodes(world, Number(body.n) || 1, {
    color: body.color ? String(body.color) : undefined,
    allowDuplicate: body.allowDuplicate === true,
  });
  const demo = world === WORLD_DEMO;
  if (!res.ok) return NextResponse.json({ ok: false, error: res.reason, demo });
  return NextResponse.json({ ok: true, codes: res.codes, color: res.color, demo });
}
