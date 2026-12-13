import { q } from '../lib/db';
import { WORLD_LIVE } from '../lib/defaults';
import { mintSeedCode, acceptInvite } from '../lib/invites';
import { CHAIN_PALETTE } from '../lib/config';

/** Empty the live world and set its capacity. Call at the top of every test. */
export async function reset(capacity: number): Promise<void> {
  await q(`DELETE FROM codes WHERE world = $1`, [WORLD_LIVE]);
  await q(
    `UPDATE event_state SET accepted_count = 0, next_position = 0, capacity = $2
     WHERE id = $1`,
    [WORLD_LIVE, capacity]
  );
}

/**
 * A seed code, failing loudly rather than returning a refusal shape.
 *
 * Colours are cycled with allowDuplicate so a test can mint more seeds than
 * the palette holds — unasked, mintSeedCode refuses a seventh seed rather
 * than double up a wristband, which is correct in production and useless in
 * a capacity test that needs eleven.
 */
let seedsMinted = 0;
export async function seed(color?: string): Promise<string> {
  const pick = color ?? CHAIN_PALETTE[seedsMinted++ % CHAIN_PALETTE.length].name;
  const res = await mintSeedCode(WORLD_LIVE, { color: pick, allowDuplicate: true });
  if (!res.ok) throw new Error(`mintSeedCode refused: ${res.reason}`);
  return res.code;
}

/** Accept a code, failing loudly. Returns the accept result. */
export async function accept(code: string, name = 'TEST GUEST') {
  const res = await acceptInvite(code, name, '');
  if (!res.ok) throw new Error(`acceptInvite refused: ${res.reason}`);
  return res;
}

/** One accepted guest holding their invitations. */
export async function guest(name = 'TEST GUEST') {
  const code = await seed();
  const res = await accept(code, name);
  return { code, invites: res.invites, result: res };
}

export async function statusOf(code: string): Promise<string | null> {
  const rows = await q(`SELECT status FROM codes WHERE code = $1`, [code]);
  return rows.length ? String(rows[0].status) : null;
}

export async function occupancy(): Promise<number> {
  const rows = await q(`SELECT accepted_count FROM event_state WHERE id = $1`, [
    WORLD_LIVE,
  ]);
  return Number(rows[0].accepted_count);
}

/** Live (sendable or already redeemed) invitations a guest holds. */
export async function liveInviteCount(parentCode: string): Promise<number> {
  const rows = await q(
    `SELECT count(*)::int AS n FROM codes c JOIN codes p ON p.id = c.issuer_id
     WHERE p.code = $1 AND c.status IN ('unused', 'accepted')`,
    [parentCode]
  );
  return Number(rows[0].n);
}
