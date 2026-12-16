// ── Ticket tiers: the database side ──────────────────────────────────
// A sliding scale of prices. Every guest picks one; the cheap tiers are
// limited so the room still pays for itself. The pure parts (validation, the
// worst-case floor, the suggested preset) are in lib/tierMath.ts so the admin
// page can use them too.
//
// How a limit holds under a rush: a capped tier has numbered places 1..cap,
// and picking it takes the lowest free one. The unique index
// codes_tier_slot_live (lib/db.ts) allows one live holder per place, so two
// guests who read the last place as free at the same instant cannot both
// take it — the second write is refused and retried, and finds it gone. This
// is the same shape as codes_issuer_slot_live, which holds the invitation
// limit, rather than a count checked and then written, which a race slips
// through.
//
// A place is held from the moment the tier is picked, not from payment, so
// two people cannot both pay for the last $5 ticket. An unpaid hold lapses
// after TIER_HOLD_MINUTES; a paid one is kept for good (and only freed if
// the guest is revoked, since the index only counts accepted nodes).

import { q } from './db';
import { TIER_HOLD_MINUTES } from './config';
import { validateTiers, type Tier, type TierDraft } from './tierMath';

export type { Tier, TierDraft } from './tierMath';

function toTier(r: Record<string, unknown>): Tier {
  return {
    id: Number(r.id),
    name: String(r.name ?? ''),
    blurb: String(r.blurb ?? ''),
    price: Number(r.price ?? 0),
    cap: r.cap === null || r.cap === undefined ? null : Number(r.cap),
  };
}

/** The tiers on sale, in the order the admin set. Empty means no tiers: the
 *  single TICKET $ price applies, as before tiers existed. */
export async function activeTiers(): Promise<Tier[]> {
  const rows = await q(
    `SELECT id, name, blurb, price, cap FROM ticket_tiers
     WHERE active ORDER BY ord, id`
  );
  return rows.map(toTier);
}

/**
 * Replace the tier list with this one.
 *
 * Rows with an id are updated in place, so a ticket already sold at a tier
 * keeps pointing at it after a rename or a price change. A tier left off the
 * list is retired, not deleted, for the same reason.
 */
export async function saveTiers(
  list: TierDraft[]
): Promise<{ ok: true; tiers: Tier[] } | { ok: false; error: string }> {
  const err = validateTiers(list);
  if (err) return { ok: false, error: err };

  const keep: number[] = [];
  for (const [i, t] of list.entries()) {
    const vals = [
      i,
      String(t.name).trim(),
      String(t.blurb ?? '').trim(),
      Number(t.price),
      t.cap === null || t.cap === undefined ? null : Number(t.cap),
    ];
    let id: number | null = null;
    if (t.id) {
      const rows = await q(
        `UPDATE ticket_tiers
            SET ord = $2, name = $3, blurb = $4, price = $5, cap = $6, active = true
          WHERE id = $1 RETURNING id`,
        [t.id, ...vals]
      );
      id = rows.length ? Number(rows[0].id) : null;
    }
    if (id === null) {
      const rows = await q(
        `INSERT INTO ticket_tiers (ord, name, blurb, price, cap)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        vals
      );
      id = Number(rows[0].id);
    }
    keep.push(id);
  }
  await q(
    `UPDATE ticket_tiers SET active = false
     WHERE active AND NOT (id = ANY(string_to_array($1, ',')::int[]))`,
    [keep.join(',')]
  );
  return { ok: true, tiers: await activeTiers() };
}

/**
 * Hand back places held by guests who picked a capped tier and never paid.
 * Called before anything reads or takes a place, and on the status sweep, so
 * nothing needs a schedule.
 */
export async function releaseStaleHolds(): Promise<number> {
  const rows = await q(
    `UPDATE codes SET tier_slot = NULL
      WHERE tier_slot IS NOT NULL
        AND ticket_status <> 'paid'
        AND (tier_held_at IS NULL
             OR tier_held_at < now() - ($1 || ' minutes')::interval)
      RETURNING id`,
    [String(TIER_HOLD_MINUTES)]
  );
  return rows.length;
}

/** A tier as the guest's ticket card shows it. */
export type TierOffer = Tier & {
  /** Places left for this guest to take, counting one they already hold.
   *  Null when the tier has no limit. */
  left: number | null;
  /** This guest is holding it right now. */
  mine: boolean;
};

/**
 * Every tier on sale, with what is left of each, as one guest sees it.
 *
 * Counted in the guest's own world. A place this guest already holds is not
 * counted against them, so the tier they picked a minute ago never reads as
 * sold out to them.
 */
export async function tierOffers(code: string, world: number): Promise<TierOffer[]> {
  await releaseStaleHolds();
  const [tiers, taken, me] = await Promise.all([
    activeTiers(),
    q(
      `SELECT ticket_tier_id AS id, count(*)::int AS n FROM codes
        WHERE world = $1 AND status = 'accepted' AND ticket_tier_id IS NOT NULL
          AND (tier_slot IS NOT NULL OR ticket_status = 'paid')
          AND code <> $2
        GROUP BY ticket_tier_id`,
      [world, code]
    ),
    q(
      `SELECT ticket_tier_id, tier_slot,
              tier_held_at > now() - ($2 || ' minutes')::interval AS fresh
         FROM codes WHERE code = $1`,
      [code, String(TIER_HOLD_MINUTES)]
    ),
  ]);
  const count = new Map(taken.map((r) => [Number(r.id), Number(r.n)]));
  const mine = me[0] ?? {};
  return tiers.map((t) => ({
    ...t,
    left: t.cap === null ? null : Math.max(0, t.cap - (count.get(t.id) ?? 0)),
    mine:
      Number(mine.ticket_tier_id) === t.id &&
      (t.cap === null ? !!mine.fresh : mine.tier_slot !== null && mine.tier_slot !== undefined),
  }));
}

export type HoldResult =
  | { ok: true }
  | { ok: false; reason: 'soldout' | 'paid' | 'invalid' };

const isUniqueViolation = (e: unknown) => {
  const err = e as { code?: string; message?: string };
  return err?.code === '23505' || /duplicate key|unique constraint/i.test(err?.message ?? '');
};

/**
 * Put this guest on a tier: take a place in it if it is capped, or simply
 * record the choice if it is not. Moving to another tier gives the old place
 * back in the same write.
 *
 * Refuses a node that is not on the list or has already paid — the price of
 * a paid ticket is settled, and changing its tier would free a place that
 * was bought.
 */
export async function holdTier(code: string, tier: Tier): Promise<HoldResult> {
  await releaseStaleHolds();

  if (tier.cap === null) {
    const rows = await q(
      `UPDATE codes
          SET ticket_tier_id = $2, tier_slot = NULL, tier_held_at = now()
        WHERE code = $1 AND status = 'accepted' AND ticket_status <> 'paid'
        RETURNING id`,
      [code, tier.id]
    );
    return rows.length ? { ok: true } : refusal(code);
  }

  // Two guests can pick the same free place in the same instant; the index
  // refuses the second, and trying again finds the next place or none.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const rows = await q(
        `WITH me AS (
           SELECT id, world FROM codes
            WHERE code = $1 AND status = 'accepted' AND ticket_status <> 'paid'
         ),
         taken AS (
           SELECT count(*)::int AS n FROM codes x, me
            WHERE x.world = me.world AND x.ticket_tier_id = $2
              AND x.status = 'accepted' AND x.id <> me.id
              AND (x.tier_slot IS NOT NULL OR x.ticket_status = 'paid')
         ),
         free AS (
           SELECT s FROM me, generate_series(1, $3::int) AS s
            WHERE NOT EXISTS (
              SELECT 1 FROM codes x
               WHERE x.world = me.world AND x.ticket_tier_id = $2
                 AND x.tier_slot = s AND x.status = 'accepted' AND x.id <> me.id
            )
            ORDER BY s LIMIT 1
         )
         UPDATE codes c
            SET ticket_tier_id = $2, tier_slot = free.s, tier_held_at = now()
           FROM me, free, taken
          WHERE c.id = me.id AND taken.n < $3
          RETURNING c.tier_slot`,
        [code, tier.id, tier.cap]
      );
      return rows.length ? { ok: true } : refusal(code);
    } catch (e) {
      if (!isUniqueViolation(e)) throw e;
    }
  }
  return { ok: false, reason: 'soldout' };
}

/** Why a hold did not land, when the write itself cannot say. */
async function refusal(code: string): Promise<HoldResult> {
  const rows = await q(`SELECT status, ticket_status FROM codes WHERE code = $1`, [code]);
  if (!rows.length || rows[0].status !== 'accepted') return { ok: false, reason: 'invalid' };
  if (rows[0].ticket_status === 'paid') return { ok: false, reason: 'paid' };
  return { ok: false, reason: 'soldout' };
}

/** Per tier, for the admin page: what has sold, what is held, what it took. */
export type TierStat = { id: number; paid: number; held: number; revenue: number };

export async function tierStats(world: number): Promise<{
  tiers: TierStat[];
  /** Everything paid in this world, tiers or not, in cents. */
  revenue: number;
  paid: number;
}> {
  await releaseStaleHolds();
  const [rows, total] = await Promise.all([
    q(
      `SELECT ticket_tier_id AS id,
              count(*) FILTER (WHERE ticket_status = 'paid')::int AS paid,
              count(*) FILTER (WHERE ticket_status <> 'paid' AND tier_slot IS NOT NULL)::int AS held,
              COALESCE(sum(ticket_amount) FILTER (WHERE ticket_status = 'paid'), 0)::int AS revenue
         FROM codes
        WHERE world = $1 AND status = 'accepted' AND ticket_tier_id IS NOT NULL
        GROUP BY ticket_tier_id`,
      [world]
    ),
    q(
      `SELECT count(*)::int AS paid, COALESCE(sum(ticket_amount), 0)::int AS revenue
         FROM codes WHERE world = $1 AND status = 'accepted' AND ticket_status = 'paid'`,
      [world]
    ),
  ]);
  return {
    tiers: rows.map((r) => ({
      id: Number(r.id),
      paid: Number(r.paid),
      held: Number(r.held),
      revenue: Number(r.revenue),
    })),
    revenue: Number(total[0]?.revenue ?? 0),
    paid: Number(total[0]?.paid ?? 0),
  };
}

/** The tier a node is on, by id, including retired ones — for the export. */
export async function tierNames(): Promise<Map<number, string>> {
  const rows = await q(`SELECT id, name FROM ticket_tiers`);
  return new Map(rows.map((r) => [Number(r.id), String(r.name)]));
}
