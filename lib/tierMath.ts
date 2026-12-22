// ── Ticket tiers: the parts with no database ─────────────────────────
// Imported by the admin page as well as the server, so nothing here may
// touch Postgres or Stripe. The database side is lib/tiers.ts.

import { MAX_BONUS_INVITES } from './config';

export type Tier = {
  id: number;
  name: string;
  /** What the tier is for, in the guest's words. Opens under the name once
   *  the guest picks the tier on the list. */
  blurb: string;
  /** A few words on the tier's row of the list, where every tier shows at
   *  once: what it does, so the scale can be compared at a glance. */
  tagline: string;
  /** Cents. */
  price: number;
  /** How many may be sold, per world. Null is no limit. */
  cap: number | null;
  /** Sponsorship: every `sponsorEvery` PAID tickets on this tier add one
   *  place to the cap of tier `sponsorsTierId`. Both null: sponsors nothing. */
  sponsorsTierId: number | null;
  sponsorEvery: number | null;
  /** Waves, for a capped tier: `releaseStep` places at first, and another
   *  `releaseStep` every `releaseEvery` tickets paid in the world at the
   *  wave price or more (see wavePrice), up to the cap. Both null: the
   *  whole cap is on sale at once. */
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
  tagline?: string | null;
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

/** The most a tier's short line may run: one line on a phone's row. */
export const TAGLINE_MAX = 40;

/** Stripe will not charge less than this in USD. */
export const MIN_TIER_CENTS = 50;

/**
 * The sliding scale the organiser asked for, as a starting point the admin
 * page can load and then edit. Work trade is left out on purpose: it is not
 * a sale, and a $0 tier would put a ticket in the flow that Stripe cannot
 * charge.
 *
 * Cheapest first. Guests see the list top to bottom in that order, every
 * tier at once, starting with SUGGESTED picked (see startTier).
 *
 * Worst case for a full 200-person room with these caps — everyone not on a
 * capped tier paying the cheapest uncapped price, $25 — is $4,200 gross,
 * ~$4,018 after Stripe, and ~$1,834 to the organiser on a 50% split after
 * the venue's first $350. Not $2,000+: the venue's cut comes off the top.
 * See floorEstimate and yourShare.
 *
 * Waves and sponsorship do not change that worst case. Waves only hold the
 * cheap places back while the room fills, and only tickets at $25 or more
 * open them: the last $5 wave needs 80 of those, the last $20 one 90, and a
 * full room has at least 130. In a full room they are all out.
 * A sponsored $5 place is paid for: two $35 tickets plus one $5 ticket come
 * to $75, the same as three tickets at $25, so it loses nothing against the
 * suggested price. Nor do the extra invitations on the top two tiers: each
 * brings a guest who buys their own ticket, and the room's cap is the same.
 */
export const SUGGESTED_TIERS: TierDraft[] = [
  {
    name: 'HONOR SYSTEM — NEEDS BASED',
    // Said on the row, where the closed list shows it: the one tier people
    // should think twice about taking. Every limited tier also says LIMITED
    // in its description once picked, the $20 one included.
    tagline: 'FOR ANYONE SHORT ON FUNDS · LIMITED',
    blurb:
      'DEEPLY DISCOUNTED. FOR BIPOC, QUEER AND TRANS PEOPLE, STUDENTS, UNDEREMPLOYED FOLKS AND ANYONE WITH LIMITED FUNDS. HONOR SYSTEM — PLEASE LEAVE THESE FOR THOSE WHO NEED THEM.',
    price: 500,
    cap: 30,
    releaseStep: 10,
    releaseEvery: 40,
  },
  {
    name: 'ACCESSIBILITY',
    tagline: 'THE SAME NIGHT, FOR A LITTLE LESS',
    blurb: 'PAYING LESS LETS YOUR COMMUNITY HOLD YOU AND SUPPORT YOU.',
    price: 2000,
    cap: 40,
    releaseStep: 10,
    releaseEvery: 30,
  },
  {
    name: 'SUGGESTED',
    tagline: 'COVERS YOUR NIGHT',
    blurb: 'COVERS YOUR NIGHT — THE ROOM, THE SOUND, THE ARTISTS.',
    price: 2500,
    cap: null,
  },
  // The two above SUGGESTED say what the guest gets, not what the money is
  // for in the abstract: invitations of their own to hand out (one at $30,
  // two at $35), and a $5 place opened for someone else. A $5 place is $20
  // short of SUGGESTED, so it takes 4 tickets $5 over to open one, or 2
  // tickets $10 over. Their
  // words leave the invitation out: the list adds it from EXTRA INVITES, so
  // it is never promised once the room is full and none can be sent.
  {
    name: 'BRING ONE MORE',
    tagline: 'EVERY 4 OF THESE OPENS A $5 SPOT',
    blurb:
      'COVERS YOUR NIGHT, PLUS $5 TOWARDS THE $5 SPOTS. EVERY 4 OF THESE OPENS ONE FOR SOMEONE WHO COULD NOT COME OTHERWISE.',
    price: 3000,
    cap: null,
    sponsors: 0,
    sponsorEvery: 4,
    bonusInvites: 1,
  },
  {
    name: 'PAY IT FORWARD',
    tagline: 'EVERY 2 OF THESE OPENS A $5 SPOT',
    blurb:
      'COVERS YOUR NIGHT, PLUS $10 TOWARDS THE $5 SPOTS. EVERY 2 OF THESE OPENS ONE FOR SOMEONE WHO COULD NOT COME OTHERWISE.',
    price: 3500,
    cap: null,
    // Index 0: HONOR SYSTEM, at the top.
    sponsors: 0,
    sponsorEvery: 2,
    // Two, not one: with the same perk as $30, the $5 more bought nothing
    // the guest could see but the sponsorship. Two gives it its own reason.
    bonusInvites: 2,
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
    if (String(t?.tagline ?? '').trim().length > TAGLINE_MAX) {
      return `${n}: short line is too long — ${TAGLINE_MAX} characters at most`;
    }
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

/** Paid tickets in one world: per tier, and the ones that open waves. */
export type SalesCount = {
  paid: (tierId: number) => number;
  /** Paid tickets in the world that open waves: see opensWaves. */
  wavePaid: number;
};

/**
 * The least a ticket must cost to open a wave: the price of the cheapest
 * tier with no limit — SUGGESTED, $25, on the scale above. The cheap tiers
 * are the limited ones, and they open as the room fills with people paying
 * the full price, not with each other. Null when every tier is limited:
 * there is no full price, so every paid ticket counts.
 */
export function wavePrice(tiers: Pick<Tier, 'price' | 'cap'>[]): number | null {
  const full = tiers.filter((t) => t.cap === null).map((t) => t.price);
  return full.length ? Math.min(...full) : null;
}

/**
 * Whether a paid ticket at `price` cents counts towards the waves, against
 * the bar wavePrice sets. A ticket with no tier (sold at the one TICKET $
 * before tiers were saved) counts: it was nobody's discount. holdTier and
 * worldCounts in lib/tiers.ts say the same in SQL.
 */
export function opensWaves(price: number | null, bar: number | null): boolean {
  return bar === null || price === null || price >= bar;
}

/** Places a limited tier has released so far: its whole cap, or as many
 *  waves as the room has paid for at the wave price or more. Null for a
 *  tier with no limit. */
export function releasedSpots(
  t: Pick<Tier, 'cap' | 'releaseStep' | 'releaseEvery'>,
  wavePaid: number
): number | null {
  if (t.cap === null) return null;
  if (!t.releaseStep || !t.releaseEvery) return t.cap;
  const waves = 1 + Math.floor(Math.max(0, wavePaid) / t.releaseEvery);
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
  const released = releasedSpots(t, sales.wavePaid);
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
  const moreWaves = (releasedSpots(t, sales.wavePaid) ?? 0) < (t.cap ?? 0);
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

// ── The organiser's application fee (Connect) ─────────────────────────
// When tickets are sold through the venue's own Stripe account (lib/connect.ts)
// the whole charge lands with the venue, Stripe takes its fee there, and the
// organiser's share comes back as an application fee on each charge. These say
// how much, from the same split and the same 2.9% + 30¢ the admin page uses.

/** Stripe's estimated fee on one charge of `amount` cents. */
export function stripeFeeOn(amount: number): number {
  return amount > 0 ? Math.round(amount * STRIPE_PCT) + STRIPE_FIXED_CENTS : 0;
}

/**
 * The processing fee a guest pays on top of `base` cents when the card fee is
 * passed on (settings.passCardFee): just enough that once Stripe takes 2.9% +
 * 30¢ of the whole charge, `base` is left — so neither the venue nor the
 * organiser pays anything to Stripe.
 *
 * The smallest total T with T − 2.9% of T − 30¢ ≥ base, worked in whole
 * thousandths so no floating point decides a cent. Stripe rounds its
 * percentage to the nearest cent, which can take at most half a cent more
 * than that, and what is left is a whole number of cents — so it is never
 * less than base. At most a cent over, which stays with the venue.
 */
export function cardFeeFor(base: number): number {
  if (!(base > 0)) return 0;
  const keep = 1000 - Math.round(STRIPE_PCT * 1000);
  return Math.ceil(((base + STRIPE_FIXED_CENTS) * 1000) / keep) - base;
}

/**
 * The price a guest is shown for `base` cents: what they will actually pay,
 * the card fee in it when they pay it. Tickets must be advertised at their
 * total price, so a list of tiers shows this, never the base with a fee
 * added at the end. An add-on is shown as what it adds to the total:
 * shownPrice(ticket + camera) − shownPrice(ticket).
 */
export function shownPrice(base: number, guestPaysFee: boolean): number {
  return guestPaysFee ? base + cardFeeFor(base) : base;
}

/**
 * What a ticket leaves once Stripe's fee is out, in cents — the NET the split
 * is taken from. The charge's fixed 30¢ is the ticket's even when a camera
 * rides on the same charge: the ticket would have paid it alone.
 *
 * When the guest paid the card fee on top (`cardFee` above 0), Stripe's fee
 * came out of that, and the whole ticket is the net.
 */
export function ticketNet(ticket: number, cardFee: number | null = 0): number {
  if ((cardFee ?? 0) > 0) return Math.max(0, ticket);
  return Math.max(0, ticket - stripeFeeOn(ticket));
}

/** The camera, back to the organiser whole, less its own share of Stripe's
 *  percentage — so the venue is not left paying the fee on a camera. With the
 *  card fee paid by the guest, the whole camera. */
export function cameraFee(camera: number, cardFee: number | null = 0): number {
  if (!(camera > 0)) return 0;
  return (cardFee ?? 0) > 0 ? camera : camera - Math.round(camera * STRIPE_PCT);
}

/**
 * The organiser's application fee on one charge, in cents: their percentage
 * of the ticket's net, plus the camera.
 *
 * The venue's first cut is not taken off here. Counted charge by charge it
 * would depend on the order payments land in, and two guests paying at once
 * would both be "before" it; instead every ticket carries the plain split and
 * SETTLE VENUE hands back the difference once, after the night (see
 * venueSettlement). Never more than the ticket and camera themselves.
 *
 * `cardFee` is what the guest paid on top for Stripe (cardFeeFor): with it,
 * the split is of the whole ticket and the camera comes back whole.
 */
export function applicationFee(o: {
  ticket: number;
  camera: number;
  splitPct: number;
  cardFee?: number;
}): number {
  const pct = Math.min(100, Math.max(0, Number(o.splitPct) || 0));
  const ticket = Math.max(0, o.ticket);
  const camera = Math.max(0, o.camera);
  const cardFee = Math.max(0, o.cardFee ?? 0);
  const fee = Math.round((ticketNet(ticket, cardFee) * pct) / 100) + cameraFee(camera, cardFee);
  return Math.max(0, Math.min(fee, ticket + camera));
}

/** One paid ticket charged through the venue's account, as SETTLE VENUE reads
 *  it. `cardFee`: what the guest paid on top for Stripe, if anything. */
export type SettleRow = { ticket: number; camera: number | null; fee: number; cardFee?: number | null };

export type Settlement = {
  tickets: number;
  /** Ticket net across the night, after Stripe's estimated fees. */
  net: number;
  /** Application fees taken on tickets (the camera's part left out). */
  ticketFees: number;
  /** What the deal says is the organiser's: yourShare of the net. */
  target: number;
  /** Fees owed back to the venue in all: ticketFees − target. */
  owed: number;
  /** Already handed back by an earlier settle. */
  settled: number;
  /** Still to hand back now. */
  due: number;
};

/**
 * What SETTLE VENUE owes the venue: the fees taken on tickets, less what the
 * deal says is the organiser's once the venue has had its first cut. With
 * every ticket carrying the plain split, that comes to split% of the venue's
 * first `venueFirst` of net (or of all of it, on a night that took less).
 *
 * Reads the fees actually recorded on each charge, not what they would be
 * now, so changing the split mid-sale cannot make the settlement wrong about
 * money already taken. Running it again hands back only what is still due.
 */
export function venueSettlement(
  rows: SettleRow[],
  venueFirst: number,
  splitPct: number,
  settled = 0
): Settlement {
  // Each ticket as it was sold: a guest who paid the card fee on top left the
  // whole ticket, whatever the setting says now.
  const net = rows.reduce((n, r) => n + ticketNet(r.ticket, r.cardFee), 0);
  const ticketFees = rows.reduce(
    (n, r) => n + Math.max(0, r.fee - cameraFee(r.camera ?? 0, r.cardFee)),
    0
  );
  const target = yourShare(net, venueFirst, splitPct);
  const owed = Math.max(0, ticketFees - target);
  const done = Math.max(0, settled);
  return { tickets: rows.length, net, ticketFees, target, owed, settled: done, due: Math.max(0, owed - done) };
}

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
  seats: number,
  /** Guests pay the card fee on top (settings.passCardFee): nothing comes out. */
  guestPaysFee = false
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
  const fees = guestPaysFee ? 0 : Math.round(gross * STRIPE_PCT + sold * STRIPE_FIXED_CENTS);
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
  /** Cents the guest pays on top for card processing (cardFeeFor); 0: none. */
  fee?: number;
  /** Cents on the intent: everything above, as Stripe will charge it. */
  total: number;
}): { lines: OrderLine[]; total: number } {
  const lines: OrderLine[] = [
    { label: 'TICKET', ...(o.tier ? { note: o.tier } : {}), amount: o.ticket },
  ];
  if (o.camera > 0) lines.push({ label: 'DISPOSABLE CAMERA', amount: o.camera });
  const n = o.invites && o.invites > 0 ? o.invites : 0;
  // In words, as the paid card says it ("+ TWO MORE INVITES").
  const word = ['', 'ONE', 'TWO', 'THREE', 'FOUR'][n] ?? String(n);
  if (n) lines.push({ label: `${word} MORE INVITE${n === 1 ? '' : 'S'}`, amount: 0 });
  // Last, just above the total, where checkouts put it. Worded like the note
  // above the tier list (PRICES INCLUDE THE CARD PROCESSING FEE).
  if (o.fee && o.fee > 0) lines.push({ label: 'CARD PROCESSING FEE', amount: o.fee });
  const sum = lines.reduce((n, l) => n + l.amount, 0);
  return { lines: o.ticket > 0 && sum === o.total ? lines : [], total: o.total };
}

/**
 * Which tier the ticket list starts with picked.
 *
 * Every tier is on the list, but one has to be picked to begin with, and the
 * one picked first is the one most people take — so this is a pricing
 * decision, not a layout one. It starts on the middle of the scale (with the
 * suggested set, SUGGESTED $25): neither the top price, which reads as
 * pushy, nor the bottom, which quietly makes the cheapest ticket the default.
 * A guest who already picked a tier comes back to it. If the middle cannot be
 * bought right now it moves to the nearest tier that can, trying the pricier
 * neighbour first — so the answer is the same whichever way round the admin
 * has ordered the scale.
 */
export function startTier(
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
