import type { ChainBar } from './lines';

// ── the chain bar, alive ─────────────────────────────────────────────
// The bar above the card is the one picture that stays on screen for the
// whole first visit, so it is where the guest watches their own doing land.
// Every step they take sends a spark down the line to the link it changed,
// and the link takes the change only when the spark arrives: accepting
// closes their own link, naming someone closes that one. Paying lands as a
// slam. In between, something is always being passed along the line, over
// more of the chain and harder with every step, until the ticket turns the
// line into a song's waveform and the colour lands on top of it.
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
 *  paid    the ticket — after the slam, the line becomes the waveform of a
 *          song at 124 BPM, rolling out from their link (see songLevel)
 *  lit     the colour has landed, and the song carries on in it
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

/** 124 beats a minute: one beat, in ms. */
export const BEAT_MS = 60000 / 124;

// ── the song ─────────────────────────────────────────────────────────
// Once the ticket is paid the line between the links becomes the waveform
// of a song nobody hears: a house track at 124, written out here as how
// loud it is at each moment. It rolls outward from the guest's own link —
// up the chain one way, out to the people they brought the other — so a
// kick leaves them on the beat and reaches each link a moment later, and
// every link is somewhere else in the song. The two sides are the two
// channels: the hats sit right, the shaker left, the stabs move between.

/** One sixteenth: the grid everything in the song sits on. */
export const STEP_MS = BEAT_MS / 4;
/** Sixteenths in a bar, and in the four-phrase loop the song repeats. */
const BAR = 16;
const LOOP = BAR * 16;

/** The chain above the guest (-1), or the people they bring (+1). */
export type Side = -1 | 1;

/** Chord stabs over four bars: the sixteenth each lands on, and its side. */
const STABS: [number, Side][][] = [
  [[3, -1], [10, 1]],
  [[6, 1], [14, -1]],
  [[3, -1], [10, 1], [13, -1]],
  [[7, 1]],
];

/** The last two bars of every fourth phrase drop the drums and build. */
const inBreak = (k: number) => {
  const bar = Math.floor(k / BAR) % 16;
  return bar === 14 || bar === 15;
};

/** How loud one sixteenth's hits are, on one side, and how long they ring. */
function hitsAt(k: number, side: Side, out: (amp: number, ms: number) => void) {
  if (k < 0) return;
  const p = k % BAR;
  const bar = Math.floor(k / BAR);
  const loop = k % LOOP;
  const brk = inBreak(k);
  // The drop: every time round, the first beat back lands with a crash and
  // a hit under it — the slam, the first time.
  if (loop === 0) {
    out(0.7, 900);
    out(0.9, 160);
  }
  if (!brk) {
    if (p % 4 === 0) out(1.6, 95); // kick
    if (p === 4 || p === 12) out(0.62, 75); // clap
    // Off-beat bass, with a pickup into every other bar.
    if (p % 4 === 2 || (p === 15 && bar % 2 === 1)) out(0.3, 160);
  }
  // Open hat on the off-beat, right of centre; a shaker on the sixteenths,
  // left of it.
  if (p % 4 === 2) out(side > 0 ? 0.32 : 0.18, 55);
  if (p % 2 === 1) out((side < 0 ? 0.16 : 0.07) + (p % 4 === 3 ? 0.04 : 0), 28);
  // A ride through the second phrase of the loop, right.
  if (side > 0 && Math.floor(loop / (BAR * 4)) === 1 && p % 4 === 0) out(0.2, 220);
  for (const [at, pan] of STABS[bar % 4]) if (at === p) out(pan === side ? 0.5 : 0.18, 120);
  // Through the build, a snare roll that climbs to the drop.
  if (brk && Math.floor(k / BAR) % 16 === 15) out(0.15 + 0.55 * (p / BAR), 45);
}

/**
 * How loud the song is `ms` after it started, on one side, from 0 (before
 * it starts) to 1. Not a sound: a picture of one, so the shape matters and
 * the numbers only have to look right. A kick is the loudest thing in a
 * bar, the off-beat next, and just before a kick the quietest.
 */
export function songLevel(ms: number, side: Side): number {
  if (!(ms >= 0)) return 0;
  // A hair over, so a time computed to land on a sixteenth lands on it.
  const k = Math.floor(ms / STEP_MS + 1e-6);
  let sum = 0;
  // Hits from the last few sixteenths are still ringing.
  for (let j = k - 3; j <= k; j++) {
    const dt = ms - j * STEP_MS;
    hitsAt(j, side, (amp, ring) => {
      sum += amp * Math.exp(-dt / ring);
    });
  }
  // The crash rings long; reach back for it.
  const loopStart = k - (k % LOOP);
  if (k - loopStart > 3) sum += 0.7 * Math.exp(-(ms - loopStart * STEP_MS) / 900);
  // A pad underneath that never quite goes silent, swelling through the build.
  const bar = Math.floor(k / BAR) % 16;
  const build = bar >= 14 ? (k % (BAR * 2)) / (BAR * 2) : 0;
  sum +=
    0.14 +
    0.05 * Math.sin((2 * Math.PI * ms) / (BEAT_MS * 4)) +
    (bar >= 14 ? 0.18 + 0.6 * build * build : 0);
  // Squeezed into 0 to 1, then spread back out so the quiet parts are quiet.
  return Math.pow(1 - Math.exp(-sum), 1.6);
}

/**
 * The grain of the waveform: a fixed roughness for each sliver of the song,
 * 0 to 1, the same every time that sliver goes by, so the jagged edge
 * travels with the sound instead of shimmering on the spot.
 */
export function grain(slice: number, side: Side): number {
  let h = (Math.imul(slice | 0, 0x9e3779b1) ^ (side > 0 ? 0x85ebca6b : 0xc2b2ae35)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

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
