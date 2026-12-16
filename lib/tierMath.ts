// ── Ticket tiers: the parts with no database ─────────────────────────
// Imported by the admin page as well as the server, so nothing here may
// touch Postgres or Stripe. The database side is lib/tiers.ts.

export type Tier = {
  id: number;
  name: string;
  /** What the tier is for, in the guest's words. Shown under the name. */
  blurb: string;
  /** Cents. */
  price: number;
  /** How many may be sold, per world. Null is no limit. */
  cap: number | null;
};

/** A tier as the admin form edits it: no id until it has been saved. */
export type TierDraft = Omit<Tier, 'id'> & { id?: number };

/** Stripe will not charge less than this in USD. */
export const MIN_TIER_CENTS = 50;

/**
 * The sliding scale the organiser asked for, as a starting point the admin
 * page can load and then edit. Work trade is left out on purpose: it is not
 * a sale, and a $0 tier would put a ticket in the flow that Stripe cannot
 * charge.
 *
 * The caps are sized for a 200-person room so that the organiser's half of
 * the takings clears $2,000 even in the worst case — everyone who is not on
 * a capped tier picking the cheapest one left ($25). See floorEstimate.
 */
export const SUGGESTED_TIERS: TierDraft[] = [
  {
    name: 'MORE IS MORE',
    blurb: '<3 COVER AN ACCESSIBILITY SPOT.',
    price: 3500,
    cap: null,
  },
  {
    name: 'SUSTAINABILITY',
    blurb:
      'PAYING MORE KEEPS THE NIGHT GOING — THE SPACE, THE ARTISTS, AND SOMEONE ELSE’S WAY IN.',
    price: 3000,
    cap: null,
  },
  {
    name: 'SUGGESTED',
    blurb: 'PAYING THE SUGGESTED AMOUNT HELPS US COVER COSTS.',
    price: 2500,
    cap: null,
  },
  {
    name: 'ACCESSIBILITY',
    blurb: 'PAYING LESS LETS YOUR COMMUNITY HOLD YOU AND SUPPORT YOU.',
    price: 2000,
    cap: 40,
  },
  {
    name: 'HONOR SYSTEM — NEEDS BASED',
    blurb:
      'DEEPLY DISCOUNTED. FOR BIPOC, QUEER AND TRANS PEOPLE, STUDENTS, UNDEREMPLOYED FOLKS AND ANYONE WITH LIMITED FUNDS. HONOR SYSTEM — PLEASE LEAVE THESE FOR THOSE WHO NEED THEM.',
    price: 500,
    cap: 30,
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
  }
  return null;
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
 * Which tier the carousel opens on.
 *
 * A carousel shows one tier at a time, and the one shown first is the one
 * most people take — so this is a pricing decision, not a layout one. It
 * opens on the middle of the scale (with the suggested set, SUGGESTED $25):
 * neither the top price, which reads as pushy, nor the bottom, which quietly
 * makes the cheapest ticket the default. A guest who already picked a tier
 * comes back to it. If the middle has sold out it moves to the nearest tier
 * still on sale, trying the one above before the one below.
 */
export function carouselStart(offers: { left: number | null; mine?: boolean }[]): number {
  if (offers.length === 0) return 0;
  const mine = offers.findIndex((o) => o.mine);
  if (mine >= 0) return mine;
  const mid = Math.floor((offers.length - 1) / 2);
  const open = (i: number) => i >= 0 && i < offers.length && offers[i].left !== 0;
  for (let d = 0; d < offers.length; d++) {
    if (open(mid - d)) return mid - d;
    if (open(mid + d)) return mid + d;
  }
  return mid;
}
