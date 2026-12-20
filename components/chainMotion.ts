import type { ChainBar } from './lines';

// ── the chain bar, alive ─────────────────────────────────────────────
// The bar above the card is the one picture that stays on screen for the
// whole first visit, so it is where the guest watches their own doing land.
// Every step they take sends a spark down the line to the link it changed,
// and the link takes the change only when the spark arrives: accepting
// closes their own link, naming someone closes that one. Paying lands as a
// slam. In between, something is always being passed along the line, over
// more of the chain and harder with every step, until the ticket sets the
// whole chain to a beat and the colour lands on top of it.
//
// Kept free of React and the DOM so the rules can be tested: what changed,
// how charged the chain is, and which stretch of it is live. ChainBar.tsx
// and the .chainbar rules in globals.css do the drawing.

/**
 * How far along the guest is, which sets what the bar does while nothing is
 * happening. Each level is hotter than the one before it.
 *
 *  open    the invitation is waiting on them — their own link breathes
 *  in      accepted — a light runs back and forth between their inviter
 *          and them, and that line glows
 *  naming  someone named — their link joins the run; brighter, quicker
 *  linked  everyone they get is named — the whole chain runs, brighter still
 *  paid    the ticket — after the slam, the chain pulses at 124 BPM: a kick
 *          on every beat, a flicker on the off-beats, a lift every four bars
 *  lit     the colour has landed, and the beat carries on in it
 */
export type Charge = 'open' | 'in' | 'naming' | 'linked' | 'paid' | 'lit';

export function chargeOf(b: Pick<ChainBar, 'you' | 'picks' | 'paid' | 'lit'>): Charge {
  if (b.lit) return 'lit';
  if (b.you === null) return 'open';
  // Once paid, the beat stays: an extra invitation that comes with the
  // ticket is named over it.
  if (b.paid) return 'paid';
  if (b.picks.every(Boolean)) return 'linked';
  return b.picks.some(Boolean) ? 'naming' : 'in';
}

/**
 * The stretch of the chain the light runs along, as node indices, or null
 * when there is none. From the guest's inviter to the guest once in; out to
 * the furthest person they have named as they name them; the whole chain
 * once it is whole. A seed has nobody above, so their first stretch reaches
 * out to the first link they get to fill instead.
 */
export function liveSpan(
  b: Pick<ChainBar, 'more' | 'above' | 'you' | 'picks' | 'paid' | 'lit'>
): { from: number; to: number } | null {
  const charge = chargeOf(b);
  if (charge === 'open') return null;
  const you = nodeIndex(b, 'you');
  const last = you + b.picks.length;
  if (charge === 'linked' || charge === 'paid' || charge === 'lit') {
    return last > 0 ? { from: 0, to: last } : null;
  }
  const top = you > 0 ? you - 1 : you;
  let far = you;
  b.picks.forEach((p, i) => {
    if (p) far = nodeIndex(b, { pick: i });
  });
  if (far === you && top === you) far = b.picks.length ? you + 1 : you;
  return far > top ? { from: top, to: far } : null;
}

/** 124 beats a minute: one beat, in ms. The CSS keeps the same number. */
export const BEAT_MS = 60000 / 124;

/**
 * One thing the guest did, as the bar shows it.
 *
 *  arrive  the bar's first sight of an open invitation: the chain reaches them
 *  join    they accepted: their own link closes and takes its number
 *  name    they named someone: that link closes and takes the name.
 *          `last` when that was the final empty link — the whole chain
 *          answers, because it is complete
 *  grow    an invitation they did not have before (a paid tier's extra):
 *          a new link forms on the end
 *  paid    the ticket is paid: the chain slams, and their link fills in
 *  lit     the colour is revealed: it runs down the chain link by link
 */
export type ChainEvent =
  | { kind: 'arrive' }
  | { kind: 'join' }
  | { kind: 'name'; pick: number; last: boolean }
  | { kind: 'grow'; pick: number }
  | { kind: 'paid' }
  | { kind: 'lit' };

type Seen = Pick<ChainBar, 'you' | 'picks' | 'paid' | 'lit'>;

/**
 * What the guest just did, from the bar before and after. One event at most:
 * the flow changes one thing at a time, and when several land together it is
 * the biggest that is shown. A bar seen for the first time is an arrival only
 * if the invitation is still open — mounting on a later state is a page
 * coming back, not a step being taken, and replays nothing.
 */
export function chainEvent(prev: Seen | null, next: Seen): ChainEvent | null {
  if (!prev) return next.you === null && !next.lit ? { kind: 'arrive' } : null;
  if (!prev.lit && next.lit) return { kind: 'lit' };
  if (prev.you === null && next.you !== null) return { kind: 'join' };
  if (!prev.paid && next.paid) return { kind: 'paid' };
  if (next.picks.length > prev.picks.length) return { kind: 'grow', pick: prev.picks.length };
  const named = next.picks.findIndex((p, i) => !!p && !prev.picks[i]);
  if (named >= 0) return { kind: 'name', pick: named, last: next.picks.every(Boolean) };
  return null;
}

/**
 * The part of the bar an event keeps back until its spark arrives, so the
 * link changes on impact rather than before the spark has left. Null for an
 * event that changes nothing on arrival: an arrival, a new link (which forms
 * as the spark reaches it), and the colour (which CSS staggers link by link).
 */
export function heldBack(ev: ChainEvent, next: Seen): Partial<Seen> | null {
  switch (ev.kind) {
    case 'join':
      return { you: null };
    case 'paid':
      return { paid: false };
    case 'name':
      return { picks: next.picks.map((p, i) => (i === ev.pick ? null : p)) };
    default:
      return null;
  }
}

/** Where a node sits in the drawn row: `more` dots first, then above, you, picks. */
export function nodeIndex(
  b: Pick<ChainBar, 'more' | 'above'>,
  who: 'you' | { pick: number }
): number {
  const you = (b.more ? 1 : 0) + b.above.length;
  return who === 'you' ? you : you + 1 + who.pick;
}

/**
 * Where a spark starts and stops, as node indices. Joining and the colour
 * come down from the top of the chain: what is above them flows into them.
 * A first name goes out from the guest to that link. The last name starts
 * from the top and runs the whole chain, because that is the moment it is
 * whole. Paying sends no spark: it is a slam, on the spot.
 */
export function sparkPath(
  ev: ChainEvent,
  b: Pick<ChainBar, 'more' | 'above' | 'picks'>
): { from: number; to: number } {
  const you = nodeIndex(b, 'you');
  const last = you + b.picks.length;
  switch (ev.kind) {
    case 'arrive':
    case 'join':
      return { from: 0, to: you };
    case 'paid':
      return { from: you, to: you };
    case 'name':
      return { from: ev.last ? 0 : you, to: nodeIndex(b, { pick: ev.pick }) };
    case 'grow':
      return { from: you, to: nodeIndex(b, { pick: ev.pick }) };
    case 'lit':
      return { from: 0, to: last };
  }
}
