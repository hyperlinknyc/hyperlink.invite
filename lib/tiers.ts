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
//
// The places 1..N on offer are the tier's EFFECTIVE cap, not its cap: the
// waves released so far plus the places sponsoring tiers have opened (see
// effectiveCap in lib/tierMath.ts). It moves with sales. When it rises, new
// places simply appear. When it falls — a refund or a revoke takes paid
// tickets away — nobody loses a place they hold or paid for: new holds are
// refused until the count is back under it.

import { q } from './db';
import { TIER_HOLD_MINUTES } from './config';
import {
  effectiveCap,
  releasedSpots,
  sponsoredSpots,
  spotsOpenedBy,
  tierStatus,
  validateTiers,
  type SalesCount,
  type Tier,
  type TierDraft,
  type TierStatus,
} from './tierMath';

export type { Tier, TierDraft, TierStatus } from './tierMath';

const intOrNull = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function toTier(r: Record<string, unknown>): Tier {
  return {
    id: Number(r.id),
    name: String(r.name ?? ''),
    blurb: String(r.blurb ?? ''),
    tagline: String(r.tagline ?? ''),
    price: Number(r.price ?? 0),
    cap: intOrNull(r.cap),
    sponsorsTierId: intOrNull(r.sponsors_tier_id),
    sponsorEvery: intOrNull(r.sponsor_every),
    releaseStep: intOrNull(r.release_step),
    releaseEvery: intOrNull(r.release_every),
    bonusInvites: Number(r.bonus_invites ?? 0),
  };
}

/** The tiers on sale, in the order the admin set. Empty means no tiers: the
 *  single TICKET $ price applies, as before tiers existed. */
export async function activeTiers(): Promise<Tier[]> {
  const rows = await q(
    `SELECT id, name, blurb, tagline, price, cap,
            sponsors_tier_id, sponsor_every, release_step, release_every, bonus_invites
       FROM ticket_tiers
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
      intOrNull(t.cap),
      intOrNull(t.releaseStep),
      intOrNull(t.releaseEvery),
      Number(t.bonusInvites ?? 0),
      String(t.tagline ?? '').trim(),
    ];
    let id: number | null = null;
    if (t.id) {
      const rows = await q(
        `UPDATE ticket_tiers
            SET ord = $2, name = $3, blurb = $4, price = $5, cap = $6,
                release_step = $7, release_every = $8, bonus_invites = $9, tagline = $10,
                active = true
          WHERE id = $1 RETURNING id`,
        [t.id, ...vals]
      );
      id = rows.length ? Number(rows[0].id) : null;
    }
    if (id === null) {
      const rows = await q(
        `INSERT INTO ticket_tiers
           (ord, name, blurb, price, cap, release_step, release_every, bonus_invites, tagline)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        vals
      );
      id = Number(rows[0].id);
    }
    keep.push(id);
  }
  // Sponsorship points at another tier of the same list, by position — a
  // tier added in this save had no id until the loop above gave it one.
  for (const [i, t] of list.entries()) {
    const target = t.sponsors === null || t.sponsors === undefined ? null : keep[t.sponsors];
    await q(`UPDATE ticket_tiers SET sponsors_tier_id = $2, sponsor_every = $3 WHERE id = $1`, [
      keep[i],
      target ?? null,
      target === null ? null : intOrNull(t.sponsorEvery),
    ]);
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

/** One world's sales, per tier: paid, held, taken (held + paid), revenue. */
type WorldCounts = SalesCount & {
  held: (tierId: number) => number;
  taken: (tierId: number) => number;
  revenue: (tierId: number) => number;
  /** Every paid ticket in the world, whatever tier (or none) it was on. */
  paidInWorld: number;
  revenueInWorld: number;
};

/**
 * wavePrice and opensWaves from lib/tierMath.ts, in SQL: `bar` is the price
 * of the cheapest active tier with no limit (null when every tier has one),
 * and a paid ticket opens waves when its tier costs at least that, or it has
 * no tier, or there is no bar. `t` is the ticket's tier, LEFT JOINed so a
 * retired tier still has its price and a ticket with none still counts.
 */
const WAVE_BAR = `SELECT min(price) AS p FROM ticket_tiers WHERE active AND cap IS NULL`;
const OPENS_WAVES = (t: string) => `(bar.p IS NULL OR ${t}.price IS NULL OR ${t}.price >= bar.p)`;

/**
 * Everything the cap arithmetic needs from one world, in one read. `except`
 * leaves one guest's own place out of `taken`, so a tier they hold never
 * reads as full to them.
 */
async function worldCounts(world: number, except = ''): Promise<WorldCounts> {
  const rows = await q(
    `WITH bar AS (${WAVE_BAR})
     SELECT c.ticket_tier_id AS id,
            count(*) FILTER (WHERE c.ticket_status = 'paid')::int AS paid,
            count(*) FILTER (WHERE c.ticket_status = 'paid' AND c.guest_pass IS NULL
                               AND ${OPENS_WAVES('t')})::int AS wave_paid,
            count(*) FILTER (WHERE c.ticket_status <> 'paid' AND c.tier_slot IS NOT NULL)::int AS held,
            count(*) FILTER (WHERE (c.tier_slot IS NOT NULL OR c.ticket_status = 'paid')
                               AND c.code <> $2)::int AS taken,
            COALESCE(sum(c.ticket_amount) FILTER (WHERE c.ticket_status = 'paid'), 0)::int AS revenue
       FROM codes c
       CROSS JOIN bar
       LEFT JOIN ticket_tiers t ON t.id = c.ticket_tier_id
      WHERE c.world = $1 AND c.status = 'accepted'
      GROUP BY c.ticket_tier_id`,
    [world, except]
  );
  const by = (k: string) => {
    const m = new Map(rows.filter((r) => r.id !== null).map((r) => [Number(r.id), Number(r[k])]));
    return (id: number) => m.get(id) ?? 0;
  };
  const total = (k: string) => rows.reduce((n, r) => n + Number(r[k]), 0);
  return {
    paid: by('paid'),
    held: by('held'),
    taken: by('taken'),
    revenue: by('revenue'),
    paidInWorld: total('paid'),
    wavePaid: total('wave_paid'),
    revenueInWorld: total('revenue'),
  };
}

/**
 * A tier as the guest's ticket card shows it. No counts: how many cheap
 * tickets are left — or how many there are at all — is not the guest's
 * business, and a number on a discount reads either as plenty (take one) or
 * as scarcity (grab one), both of which push people down the scale.
 */
export type TierOffer = {
  id: number;
  name: string;
  blurb: string;
  /** The few words on its row of the list. May be empty. */
  tagline: string;
  /** Cents. */
  price: number;
  status: TierStatus;
  /** On a sponsoring tier: places it has opened so far. Only when above 0. */
  opened?: number;
  /** Extra invitations it comes with, once paid. Only when above 0 — and
   *  never once the room is full, when there is nobody left to invite. */
  bonusInvites?: number;
  /** This guest is holding it right now. */
  mine: boolean;
};

/**
 * Every tier on sale as one guest sees it, counted in their own world. A
 * place this guest already holds is theirs whatever the counts say, so the
 * tier they picked a minute ago never reads as gone to them.
 */
export async function tierOffers(code: string, world: number): Promise<TierOffer[]> {
  await releaseStaleHolds();
  const [tiers, counts, me] = await Promise.all([
    activeTiers(),
    worldCounts(world, code),
    q(
      `SELECT ticket_tier_id, tier_slot,
              tier_held_at > now() - ($2 || ' minutes')::interval AS fresh
         FROM codes WHERE code = $1`,
      [code, String(TIER_HOLD_MINUTES)]
    ),
  ]);
  const held = me[0] ?? {};
  return tiers.map((t) => {
    const mine =
      Number(held.ticket_tier_id) === t.id &&
      (t.cap === null ? !!held.fresh : held.tier_slot !== null && held.tier_slot !== undefined);
    const status: TierStatus =
      mine && t.cap !== null ? 'limited' : tierStatus(t, tiers, counts, counts.taken(t.id));
    const opened = spotsOpenedBy(t, counts.paid);
    return {
      id: t.id,
      name: t.name,
      blurb: t.blurb,
      tagline: t.tagline,
      price: t.price,
      status,
      ...(opened > 0 ? { opened } : {}),
      ...(t.bonusInvites > 0 ? { bonusInvites: t.bonusInvites } : {}),
      mine,
    };
  });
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

  // Already holding a place in this tier: it stays theirs, and the clock on
  // it restarts. Checked before the cap, because the cap may have dropped
  // below the places already out since they took this one — and a dropping
  // cap only ever refuses new holds, it never takes one back.
  const kept = await q(
    `UPDATE codes SET tier_held_at = now()
      WHERE code = $1 AND status = 'accepted' AND ticket_status <> 'paid'
        AND ticket_tier_id = $2 AND tier_slot IS NOT NULL
      RETURNING id`,
    [code, tier.id]
  );
  if (kept.length) return { ok: true };

  // Two guests can pick the same free place in the same instant; the index
  // refuses the second, and trying again finds the next place or none.
  //
  // The effective cap is worked out inside the same statement that takes
  // the place, from the sales as that statement sees them — never counted
  // first and written after. It is effectiveCap() from lib/tierMath.ts in
  // SQL: the released waves, LEAST(cap, step × (1 + paid at the wave price
  // or more ÷ every)), plus ⌊paid ÷ every⌋ for each tier that sponsors this
  // one. A test keeps the two in step.
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const rows = await q(
        `WITH me AS (
           SELECT id, world FROM codes
            WHERE code = $1 AND status = 'accepted' AND ticket_status <> 'paid'
         ),
         tier AS (
           SELECT cap, release_step, release_every FROM ticket_tiers
            WHERE id = $2 AND active AND cap IS NOT NULL
         ),
         bar AS (${WAVE_BAR}),
         paid AS (
           SELECT x.ticket_tier_id AS tier_id, count(*)::int AS n,
                  count(*) FILTER (WHERE x.guest_pass IS NULL AND ${OPENS_WAVES('pt')})::int AS w
             FROM codes x
             JOIN me ON x.world = me.world
             CROSS JOIN bar
             LEFT JOIN ticket_tiers pt ON pt.id = x.ticket_tier_id
            WHERE x.status = 'accepted' AND x.ticket_status = 'paid'
            GROUP BY x.ticket_tier_id
         ),
         bonus AS (
           SELECT COALESCE(sum(COALESCE(p.n, 0) / s.sponsor_every), 0)::int AS n
             FROM ticket_tiers s LEFT JOIN paid p ON p.tier_id = s.id
            WHERE s.active AND s.sponsors_tier_id = $2 AND s.sponsor_every > 0
         ),
         eff AS (
           SELECT CASE
                    WHEN tier.release_step > 0 AND tier.release_every > 0 THEN
                      LEAST(tier.cap, tier.release_step *
                        (1 + (SELECT COALESCE(sum(w), 0)::int FROM paid) / tier.release_every))
                    ELSE tier.cap
                  END + bonus.n AS n
             FROM tier, bonus
         ),
         taken AS (
           SELECT count(*)::int AS n FROM codes x, me
            WHERE x.world = me.world AND x.ticket_tier_id = $2
              AND x.status = 'accepted' AND x.id <> me.id
              AND (x.tier_slot IS NOT NULL OR x.ticket_status = 'paid')
         ),
         free AS (
           SELECT s FROM me, eff, generate_series(1, eff.n) AS s
            WHERE NOT EXISTS (
              SELECT 1 FROM codes x
               WHERE x.world = me.world AND x.ticket_tier_id = $2
                 AND x.tier_slot = s AND x.status = 'accepted' AND x.id <> me.id
            )
            ORDER BY s LIMIT 1
         )
         UPDATE codes c
            SET ticket_tier_id = $2, tier_slot = free.s, tier_held_at = now()
           FROM me, free, taken, eff
          WHERE c.id = me.id AND taken.n < eff.n
          RETURNING c.tier_slot`,
        [code, tier.id]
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

/** Per tier, for the admin page: what has sold, what is held, what it took,
 *  and — for a limited tier — what it may hold right now and why. */
export type TierStat = {
  id: number;
  paid: number;
  held: number;
  revenue: number;
  /** Effective cap: released + sponsored. Null for no limit. */
  cap: number | null;
  /** Places the waves have let out so far (the whole cap without waves). */
  released: number | null;
  /** Places opened on this tier by the tiers that sponsor it. */
  sponsored: number;
  /** On a sponsoring tier, places it has opened elsewhere. */
  opened: number;
  status: TierStatus;
};

export async function tierStats(world: number): Promise<{
  tiers: TierStat[];
  /** Everything paid in this world, tiers or not, in cents. */
  revenue: number;
  paid: number;
  /** Of `paid`, the tickets that open waves (see wavePrice). */
  wavePaid: number;
}> {
  await releaseStaleHolds();
  const [tiers, c] = await Promise.all([activeTiers(), worldCounts(world)]);
  return {
    tiers: tiers.map((t) => ({
      id: t.id,
      paid: c.paid(t.id),
      held: c.held(t.id),
      revenue: c.revenue(t.id),
      cap: effectiveCap(t, tiers, c),
      released: releasedSpots(t, c.wavePaid),
      sponsored: t.cap === null ? 0 : sponsoredSpots(t.id, tiers, c.paid),
      opened: spotsOpenedBy(t, c.paid),
      status: tierStatus(t, tiers, c, c.taken(t.id)),
    })),
    revenue: c.revenueInWorld,
    paid: c.paidInWorld,
    wavePaid: c.wavePaid,
  };
}

/** The tier a node is on, by id, including retired ones — for the export. */
export async function tierNames(): Promise<Map<number, string>> {
  const rows = await q(`SELECT id, name FROM ticket_tiers`);
  return new Map(rows.map((r) => [Number(r.id), String(r.name)]));
}
