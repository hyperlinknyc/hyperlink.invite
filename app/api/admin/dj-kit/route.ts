import { NextResponse } from 'next/server';
import { isAuthed } from '@/lib/adminAuth';
import { WORLD_DEMO, WORLD_LIVE } from '@/lib/defaults';
import { createPass } from '@/lib/guestPass';
import { mintSeedCodes } from '@/lib/invites';

export const dynamic = 'force-dynamic';

/** One for the DJ and one for each of their two guest list spots. */
const DJ_PASSES = 3;

/**
 * A DJ's kit in one go: a seed for their own chain, in the colour named (or
 * the next free one), and guest list codes noted with their name.
 */
export async function POST(req: Request) {
  if (!isAuthed(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  const name = String(body.name ?? '').trim().slice(0, 40);
  if (!name) return NextResponse.json({ ok: false, error: 'noname' });
  const world = body.world === 'demo' ? WORLD_DEMO : WORLD_LIVE;
  const color = body.color ? String(body.color) : undefined;
  // A colour picked by hand may already have a chain: that is a choice, as it
  // is on the seed picker. Unpicked takes a free one or refuses.
  const seed = await mintSeedCodes(world, 1, { color, allowDuplicate: !!color });
  if (!seed.ok) return NextResponse.json({ ok: false, error: seed.reason });
  const passes: string[] = [];
  for (let i = 0; i < DJ_PASSES; i++) passes.push(await createPass(world, `DJ ${name}`));
  return NextResponse.json({ ok: true, seed: seed.codes[0], color: seed.color, passes });
}
