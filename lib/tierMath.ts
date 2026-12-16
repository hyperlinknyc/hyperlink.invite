// ── Ticket tiers: the parts with no database ─────────────────────────
// Imported by the admin page as well as the server, so nothing here may
// touch Postgres or Stripe. The database side is lib/tiers.ts.

import { MAX_BONUS_INVITES } from './config';

export type Tier = {
  id: number;
  name: string;
  /** What the tier is for, in the guest's words. Shown under the name. */
  blurb: string;
  /** Cents. */
  price: number;
  /** How many may be sold, per world. Null is no limit. */
  cap: number | null;
  /** Sponsorship: every `sponsorEvery` PAID tickets on this tier add one
   *  place to the cap of tier `sponsorsTierId`. Both null: sponsors nothing. */
  sponsorsTierId: number | null;
  sponsorEvery: number | null;
  /** Waves, for a capped tier: `releaseStep` places at first, and another
   *  `releaseStep` every `releaseEvery` tickets paid in the world (any
   *  tier), up to the cap. Both null: the whole cap is on sale at once. */
  releaseStep: number | null;
  releaseEvery: number | null;
  /** Extra invitations a guest gets once this ticket is paid. 0: none. */
  bonusInvites: number;
};

/** A tier as the admin form edits it: no id until it has been saved. */
export type TierDraft = {
  id?: number;
  name: string;
  blurb: string;
  price: number;
  cap: number | null;
  /** The tier this one sponsors, as its INDEX in the same list — an index
   *  and not an id, because a tier added in the same save has no id yet. */
  sponsors?: number | null;
  sponsorEvery?: number | null;
  releaseStep?: number | null;
  releaseEvery?: number | null;
  bonusInvites?: number | null;
};

/** Stripe will not charge less than this in USD. */
export const MIN_TIER_CENTS = 50;

/**
 * The sliding scale the organiser asked for, as a starting point the admin
 * page can load and then edit. Work trade is left out on purpose: it is not
 * a sale, and a $0 tier would put a ticket in the flow that Stripe cannot
 * charge.
 *
 * Cheapest first. Guests see the list left to right in that order, like a
 * number line or a price slider: paying more reads as moving forward.
 *
 * Worst case for a full 200-person room with these caps — everyone not on a
 * capped tier paying the cheapest uncapped price, $25 — is $4,200 gross,
 * ~$4,018 after Stripe, and ~$1,834 to the organiser on a 50% split after
 * the venue's first $350. Not $2,000+: the venue's cut comes off the top.
 * See floorEstimate and yourShare.
 *
 * Waves and sponsorship do not change that worst case. Waves only hold the
 * cheap places back while the room fills; in a full room they are all out.
 * A sponsored $5 place is paid for: two $35 tickets plus one $5 ticket come
 * to $75, the same as three tickets at $25, so it loses nothing against the
 * suggested price. Nor do the extra invitations on the top two tiers: each
 * brings a guest who buys their own ticket, and the room's cap is the same.
 */
export const SUGGESTED_TIERS: TierDraft[] = [
  {
    name: 'HONOR SYSTEM — NEEDS BASED',
    blurb:
      'DEEPLY DISCOUNTED. FOR BIPOC, QUEER AND TRANS PEOPLE, STUDENTS, UNDEREMPLOYED FOLKS AND ANYONE WITH LIMITED FUNDS. HONOR SYSTEM — PLEASE LEAVE THESE FOR THOSE WHO NEED THEM.',
    price: 500,
    cap: 30,
    releaseStep: 10,
    releaseEvery: 40,
  },
  {
    name: 'ACCESSIBILITY',
    blurb: 'PAYING LESS LETS YOUR COMMUNITY HOLD YOU AND SUPPORT YOU.',
    price: 2000,
    cap: 40,
    releaseStep: 10,
    releaseEvery: 30,
  },
  {
    name: 'SUGGESTED',
    blurb: 'COVERS YOUR NIGHT — THE ROOM, THE SOUND, THE ARTISTS.',
    price: 2500,
    cap: null,
  },
  // The two above SUGGESTED say what the guest gets, not what the money is
  // for in the abstract: an invitation of their own to hand out, and a $5
  // place opened for someone else. A $5 place is $20 short of SUGGESTED, so
  // it takes 4 tickets $5 over to open one, or 2 tickets $10 over.
  {
    name: 'BRING ONE MORE',
    blurb: 'YOUR NIGHT, PLUS ONE MORE INVITE TO SEND. EVERY 4 OF THESE ALSO OPENS A $5 SPOT.',
    price: 3000,
    cap: null,
    sponsors: 0,
    sponsorEvery: 4,
    bonusInvites: 1,
  },
  {
    name: 'PAY IT FORWARD',
    blurb: 'ONE MORE INVITE FOR YOU, AND EVERY 2 OF THESE OPENS A $5 SPOT FOR SOMEONE WHO NEEDS IT.',
    price: 3500,
    cap: null,
    // Index 0: HONOR SYSTEM, at the top.
    sponsors: 0,
    sponsorEvery: 2,
    bonusInvites: 1,
  },
];

/** Refuses a tier list that cannot be sold, naming the first problem. */
export function validateTiers(list: TierDraft[]): string | null {
  if (!Array.isArray(list)) return 'tiers must be a list';
  if (list.length > 12) return 'at most 12 tiers';
  for (const [i, t] of list.entries()) {
    const n = `tier ${i + 1}`;
    const name = String(t?.name ?? '').trim();
    if (!name) return `${n}: name cannot be empty`;
    if (name.length > 60) return `${n}: name is too long`;
    if (String(t?.blurb ?? '').length > 300) return `${n}: description is too long`;
    const price = Number(t?.price);
    if (!Number.isInteger(price) || price < MIN_TIER_CENTS || price > 1000000) {
      return `${n}: price must be between $0.50 and $10,000`;
    }
    if (t?.cap !== null && t?.cap !== undefined) {
      const cap = Number(t.cap);
      if (!Number.isInteger(cap) || cap < 0 || cap > 10000) {
        return `${n}: limit must be blank or a whole number up to 10000`;
      }
    }

    const sp = t?.sponsors;
    const every = t?.sponsorEvery;
    if (sp === null || sp === undefined) {
      if (every !== null && every !== undefined) return `${n}: "every" needs a tier to sponsor`;
    } else {
      if (!Number.isInteger(sp) || sp < 0 || sp >= list.length) {
        return `${n}: sponsors a tier that is not on the list`;
      }
      if (sp === i) return `${n}: a tier cannot sponsor itself`;
      const target = list[sp];
      if (target?.cap === null || target?.cap === undefined) {
        return `${n}: can only sponsor a limited tier — tier ${sp + 1} has no limit`;
      }
      if (!Number.isInteger(every) || Number(every) < 1 || Number(every) > 1000) {
        return `${n}: sponsoring needs "every" — a whole number from 1 to 1000`;
      }
    }

    const step = t?.releaseStep;
    const per = t?.releaseEvery;
    const hasStep = step !== null && step !== undefined;
    const hasPer = per !== null && per !== undefined;
    if (hasStep !== hasPer) return `${n}: set both wave numbers, or neither`;
    if (hasStep) {
      if (t.cap === null || t.cap === undefined) return `${n}: waves need a limit`;
      for (const v of [step, per]) {
        if (!Number.isInteger(v) || Number(v) < 1 || Number(v) > 10000) {
          return `${n}: wave numbers must be whole numbers from 1 to 10000`;
        }
      }
    }

    const bonus = t?.bonusInvites;
    if (bonus !== null && bonus !== undefined) {
      if (!Number.isInteger(bonus) || bonus < 0 || bonus > MAX_BONUS_INVITES) {
        return `${n}: extra invites must be a whole number from 0 to ${MAX_BONUS_INVITES}`;
      }
    }
  }

  // Each tier sponsors at most one other, so following the chain from any
  // tier either ends or comes back round. Coming back round is refused.
  for (let i = 0; i < list.length; i++) {
    const seen = new Set<number>([i]);
    let j = list[i]?.sponsors;
    while (j !== null && j !== undefined) {
      if (seen.has(j)) return `tier ${i + 1}: sponsorship goes round in a circle`;
      seen.add(j);
      j = list[j]?.sponsors;
    }
  }
  return null;
}

// ── how many places a limited tier has right now ─────────────────────
// These are the rule; holdTier in lib/tiers.ts repeats it in SQL so a place
// is checked and taken in one statement, and a test holds the two together.

/** Paid tickets in one world: per tier, and across all of them. */
export type SalesCount = {
  paid: (tierId: number) => number;
  /** Every paid ticket in the world, whatever tier (or none) it was on. */
  paidInWorld: number;
};

/** Places a limited tier has released so far: its whole cap, or as many
 *  waves as the room has paid for. Null for a tier with no limit. */
export function releasedSpots(
  t: Pick<Tier, 'cap' | 'releaseStep' | 'releaseEvery'>,
  paidInWorld: number
): number | null {
  if (t.cap === null) return null;
  if (!t.releaseStep || !t.releaseEvery) return t.cap;
  const waves = 1 + Math.floor(Math.max(0, paidInWorld) / t.releaseEvery);
  return Math.min(t.cap, t.releaseStep * waves);
}

/** Places a sponsoring tier has opened so far, on the tier it sponsors. */
export function spotsOpenedBy(
  t: Pick<Tier, 'id' | 'sponsorsTierId' | 'sponsorEvery'>,
  paid: (tierId: number) => number
): number {
  return t.sponsorsTierId !== null && t.sponsorEvery
    ? Math.floor(paid(t.id) / t.sponsorEvery)
    : 0;
}

/** Places opened on `tierId` by every tier that sponsors it. */
export function sponsoredSpots(
  tierId: number,
  tiers: Pick<Tier, 'id' | 'sponsorsTierId' | 'sponsorEvery'>[],
  paid: (tierId: number) => number
): number {
  return tiers
    .filter((s) => s.sponsorsTierId === tierId)
    .reduce((n, s) => n + spotsOpenedBy(s, paid), 0);
}

/** What a limited tier may hold right now: released + sponsored. Null for
 *  a tier with no limit. Sponsored places come on top of the cap — they are
 *  paid for by the sponsoring tickets, so they are not the cap's to hold. */
export function effectiveCap(t: Tier, tiers: Tier[], sales: SalesCount): number | null {
  const released = releasedSpots(t, sales.paidInWorld);
  return released === null ? null : released + sponsoredSpots(t.id, tiers, sales.paid);
}

/**
 * What the guest's card says about a tier, without a number in it.
 *
 * open     no limit.
 * limited  limited, and there is a place to take.
 * soon     none to take now, but a later wave or a sponsor can still open one.
 * soldout  none, and nothing will open more: every wave is out and no tier
 *          sponsors it.
 *
 * `taken` is held + paid places, not counting the guest's own.
 */
export function tierStatus(t: Tier, tiers: Tier[], sales: SalesCount, taken: number): TierStatus {
  const eff = effectiveCap(t, tiers, sales);
  if (eff === null) return 'open';
  if (taken < eff) return 'limited';
  const moreWaves = (releasedSpots(t, sales.paidInWorld) ?? 0) < (t.cap ?? 0);
  const fed = tiers.some((s) => s.sponsorsTierId === t.id && !!s.sponsorEvery);
  return moreWaves || fed ? 'soon' : 'soldout';
}

export type TierStatus = 'open' | 'limited' | 'soon' | 'soldout';

/** The organiser's split of the takings, and the venue's cut off the top. */
export const DEFAULT_SPLIT_PCT = 50;
export const DEFAULT_VENUE_FIRST_CENTS = 35000;

/**
 * The organiser's money from `amount` cents: what is left once the venue
 * has taken its first `venueFirst`, times their percentage. Pass the net
 * (after Stripe) for the honest number; the gross is shown beside it.
 */
export function yourShare(amount: number, venueFirst: number, splitPct: number): number {
  const pct = Math.min(100, Math.max(0, Number(splitPct) || 0));
  return Math.round((Math.max(0, amount - Math.max(0, venueFirst)) * pct) / 100);
}

/** Stripe's US card pricing: 2.9% + 30¢ per successful charge. */
export const STRIPE_PCT = 0.029;
export const STRIPE_FIXED_CENTS = 30;

export type Floor = {
  /** Tickets the floor counts as sold. Less than seats when every tier is
   *  capped and the caps run out first. */
  sold: number;
  gross: number;
  fees: number;
  net: number;
  /** Seats left over because every tier was capped and the caps ran out. */
  unsold: number;
};

/**
 * The least a full room can take, in cents.
 *
 * Guests choose their own tier, and only the capped ones can be held back.
 * So the worst case is every buyer taking the cheapest tier still available:
 * the capped cheap tiers sell out first, and everyone after them pays the
 * cheapest uncapped price. Whatever the mix actually comes to, it is at least
 * this — which is what makes it the right number to size the caps against.
 */
export function floorEstimate(
  tiers: Pick<Tier, 'price' | 'cap'>[],
  seats: number
): Floor {
  let left = Math.max(0, Math.floor(seats));
  let gross = 0;
  let sold = 0;
  for (const t of [...tiers].sort((a, b) => a.price - b.price)) {
    const n = Math.min(left, t.cap ?? Infinity);
    gross += n * t.price;
    sold += n;
    left -= n;
  }
  const fees = Math.round(gross * STRIPE_PCT + sold * STRIPE_FIXED_CENTS);
  return { sold, gross, fees, net: gross - fees, unsold: left };
}

/** "$25" for 2500, "$25.50" for 2550. */
export function dollars(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString('en-US', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/**
 * The line under the price row that says which tickets come with extra
 * invitations: "$30 AND UP COMES WITH ONE MORE INVITE".
 *
 * The carousel opens on the middle of the scale, so a guest who never swipes
 * never sees the top tiers' cards — but everyone sees the price row. Said as
 * a plain fact about the scale, not as a nudge on the ticket in front of them.
 * "AND UP" only when every tier from the cheapest one with a perk upwards has
 * the same perk; otherwise the prices are named. Null when no tier has one.
 */
export function perkLine(offers: { price: number; bonusInvites?: number }[]): string | null {
  const has = (o: { bonusInvites?: number }) => (o.bonusInvites ?? 0) > 0;
  const perks = offers.filter(has).sort((a, b) => a.price - b.price);
  if (!perks.length) return null;
  const counts = new Set(perks.map((o) => o.bonusInvites));
  const n = perks[0].bonusInvites ?? 1;
  const what =
    counts.size > 1 ? 'MORE INVITES' : n === 1 ? 'ONE MORE INVITE' : `${n} MORE INVITES`;
  const from = perks[0].price;
  const upward = counts.size === 1 && offers.every((o) => o.price < from || has(o));
  if (upward && offers.some((o) => o.price > from)) return `${dollars(from)} AND UP COMES WITH ${what}`;
  const prices = [...new Set(perks.map((o) => dollars(o.price)))];
  const named = prices.length === 1 ? prices[0] : `${prices.slice(0, -1).join(', ')} AND ${prices[prices.length - 1]}`;
  return `${named} ${prices.length === 1 ? 'COMES' : 'COME'} WITH ${what}`;
}

/** One line of the order summary above PAY. `note` is a dim second line. */
export type OrderLine = { label: string; note?: string; amount: number };

/**
 * What the guest is about to pay for, line by line, for the summary between
 * the card fields and PAY — the check a checkout gives you before the button,
 * so nobody is charged for something they did not see.
 *
 * The total is the intent's own amount, the number Stripe will charge, and
 * never a sum done here. The lines are shown only when they add up to it: a
 * summary whose items disagree with its total is worse than none, so if the
 * two ever drift apart the guest sees the total alone, which is the one figure
 * that is certainly right.
 */
export function orderSummary(o: {
  /** The tier's name, on a sliding scale. */
  tier?: string | null;
  /** Extra invitations the tier comes with: a line of their own, at no
   *  charge, because they are what the guest gets for paying more. */
  invites?: number;
  /** Cents for the ticket itself. */
  ticket: number;
  /** Cents for the camera; 0 when it is not in the order. */
  camera: number;
  /** Cents on the intent: everything above, as Stripe will charge it. */
  total: number;
}): { lines: OrderLine[]; total: number } {
  const lines: OrderLine[] = [
    { label: 'TICKET', ...(o.tier ? { note: o.tier } : {}), amount: o.ticket },
  ];
  if (o.camera > 0) lines.push({ label: 'DISPOSABLE CAMERA', amount: o.camera });
  const n = o.invites && o.invites > 0 ? o.invites : 0;
  if (n) lines.push({ label: n === 1 ? 'ONE MORE INVITE' : `${n} MORE INVITES`, amount: 0 });
  const sum = lines.reduce((n, l) => n + l.amount, 0);
  return { lines: o.ticket > 0 && sum === o.total ? lines : [], total: o.total };
}

/**
 * Which tier the carousel opens on.
 *
 * A carousel shows one tier at a time, and the one shown first is the one
 * most people take — so this is a pricing decision, not a layout one. It
 * opens on the middle of the scale (with the suggested set, SUGGESTED $25):
 * neither the top price, which reads as pushy, nor the bottom, which quietly
 * makes the cheapest ticket the default. A guest who already picked a tier
 * comes back to it. If the middle cannot be bought right now it moves to the
 * nearest tier that can, trying the pricier neighbour first — so the answer
 * is the same whichever way round the admin has ordered the scale.
 */
export function carouselStart(
  offers: { status: TierStatus; mine?: boolean; price?: number }[]
): number {
  if (offers.length === 0) return 0;
  const mine = offers.findIndex((o) => o.mine);
  if (mine >= 0) return mine;
  const mid = Math.floor((offers.length - 1) / 2);
  const open = (i: number) =>
    i >= 0 && i < offers.length && (offers[i].status === 'open' || offers[i].status === 'limited');
  for (let d = 0; d < offers.length; d++) {
    const near = [mid - d, mid + d].filter(open);
    if (near.length === 2) {
      return (offers[near[1]].price ?? 0) > (offers[near[0]].price ?? 0) ? near[1] : near[0];
    }
    if (near.length === 1) return near[0];
  }
  return mid;
}
