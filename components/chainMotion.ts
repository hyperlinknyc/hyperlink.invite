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
 *          song at 129 BPM, rolling out from their link (see songLevel)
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

/**
 * The tempo of the song the chain plays once the ticket is paid: 129 beats
 * a minute, the tempo of "VOGUE" (Don Toliver, Tame Impala and FKA twigs,
 * on NITROUS) as Spotify gives it. One beat, in ms. The bar's colour cuts
 * once a bar on the same clock (cb-hue-bars in globals.css).
 */
export const BEAT_MS = 60000 / 129;

// ── the song ─────────────────────────────────────────────────────────
// Once the ticket is paid the line between the links becomes the waveform
// of a song nobody hears, written out here as how loud it is at each
// moment. It is shaped like a finished, mastered track rather than a drum
// loop: dense and loud in the chorus, a vocal riding over everything, thin
// out again for the verse, a build, then the chorus drops back in. It is
// at VOGUE's tempo, but it is drawn, not traced: the arrangement is a
// stand-in, since no audio is read anywhere.
//
// It rolls outward from the guest's own link — up the chain one way, out
// to the people they brought the other — so a kick leaves them on the beat
// and reaches each link a moment later, and every link is somewhere else
// in the song. The two sides are the two channels: hats right, shaker
// left, the stabs moving between.

/** One sixteenth: the grid everything in the song sits on. */
export const STEP_MS = BEAT_MS / 4;
const BAR = 16;

/** The song, in bars, as it goes round: it starts on the drop — the slam
 *  is the drop — then a verse, then a build back into it. */
const DROP_BARS = 8;
const VERSE_BARS = 8;
const BUILD_BARS = 4;
const CYCLE_BARS = DROP_BARS + VERSE_BARS + BUILD_BARS;

type Part = 'drop' | 'verse' | 'build';

/** Which part of the song sixteenth `k` is in, and how far through it, 0 to 1. */
function partOf(k: number): { part: Part; bar: number; through: number } {
  const bar = Math.floor(k / BAR) % CYCLE_BARS;
  const at = (k % (CYCLE_BARS * BAR)) / BAR; // bars into the cycle, fractional
  if (bar < DROP_BARS) return { part: 'drop', bar, through: at / DROP_BARS };
  if (bar < DROP_BARS + VERSE_BARS) {
    return { part: 'verse', bar: bar - DROP_BARS, through: (at - DROP_BARS) / VERSE_BARS };
  }
  const b = bar - DROP_BARS - VERSE_BARS;
  return { part: 'build', bar: b, through: (at - DROP_BARS - VERSE_BARS) / BUILD_BARS };
}

/** The song's sides: the chain above the guest (-1), the people they bring (+1). */
export type Side = -1 | 1;

/** Chord stabs over four bars: the sixteenth each lands on, and its side. */
const STABS: [number, Side][][] = [
  [[3, -1], [10, 1]],
  [[6, 1], [14, -1]],
  [[3, -1], [10, 1], [13, -1]],
  [[7, 1]],
];

/** Every hit that starts on sixteenth `k`, on one side: how hard, how long it rings. */
function hitsAt(k: number, side: Side, out: (amp: number, ms: number) => void) {
  if (k < 0) return;
  const p = k % BAR;
  const { part, bar } = partOf(k);
  const first = p === 0 && bar === 0;
  // Into the drop: a crash and a hit under it — the slam, the first time.
  if (part === 'drop' && first) {
    out(0.7, 900);
    out(0.9, 160);
  }
  if (part === 'verse' && first) out(0.35, 600);
  // The drums: four on the floor, a clap on two and four, through all but
  // the last two bars of the build.
  const drums = part !== 'build' || bar < 2;
  if (drums) {
    if (p % 4 === 0) out(part === 'drop' ? 1.6 : 1.35, 95);
    if (p === 4 || p === 12) out(0.62, 75);
  }
  // Bass: rolling eighths in the drop, off-beats in the verse.
  if (part === 'drop' && p % 2 === 0 && p % 4 !== 0) out(0.32, 140);
  if (part === 'drop' && p % 4 === 0) out(0.18, 140);
  if (part === 'verse' && (p % 4 === 2 || (p === 15 && bar % 2 === 1))) out(0.3, 160);
  // Hats right of centre, a shaker left of it; sixteenths all through the drop.
  if (p % 4 === 2) out(side > 0 ? 0.3 : 0.16, 55);
  if (part === 'drop') out(side > 0 ? 0.12 : 0.06, 26);
  else if (p % 2 === 1) out((side < 0 ? 0.16 : 0.07) + (p % 4 === 3 ? 0.04 : 0), 28);
  // Stabs, moving side to side, softer under the drop's chords.
  for (const [at, pan] of STABS[bar % 4]) {
    if (at === p && part !== 'build') out((pan === side ? 0.5 : 0.18) * (part === 'drop' ? 0.7 : 1), 120);
  }
  // The build's roll: eighths, then sixteenths, climbing to the drop.
  if (part === 'build') {
    const climb = (bar * BAR + p) / (BUILD_BARS * BAR);
    if (bar >= 2 || p % 2 === 0) out(0.12 + 0.6 * climb, 45);
  }
}

/**
 * The vocal: in phrases two bars long with a breath at the end of each,
 * and a syllable every sixteenth or two inside them — the part of a real
 * track's waveform that is never on the grid, and never quite still.
 */
function vocal(ms: number, part: Part): number {
  const beat = Math.floor(ms / BEAT_MS + 1e-6);
  const inPhrase = beat % 8;
  // A breath before each phrase; in the build the line is held instead.
  if (part !== 'build' && inPhrase >= 7) return 0;
  const level = part === 'drop' ? 0.4 : part === 'verse' ? 0.32 : 0.26;
  if (part === 'build') return level * (0.85 + 0.15 * Math.sin(ms / 90));
  const syl = STEP_MS * (1 + Math.floor(grain(beat, 1) * 2));
  const into = ms - beat * BEAT_MS;
  return level * (0.45 + 0.55 * Math.abs(Math.sin((Math.PI * into) / syl)));
}

/**
 * How loud the song is `ms` after it started, on one side, from 0 (before
 * it starts) to 1. Not a sound: a picture of one, so the shape matters and
 * the numbers only have to look right. The drop is loud nearly all the way
 * through, with the kick standing out of it; the verse leaves room between
 * kicks; the build thins out and climbs.
 */
export function songLevel(ms: number, side: Side): number {
  if (!(ms >= 0)) return 0;
  // A hair over, so a time computed to land on a sixteenth lands on it.
  const k = Math.floor(ms / STEP_MS + 1e-6);
  const { part, through } = partOf(k);
  let sum = 0;
  // Hits from the last few sixteenths are still ringing.
  for (let j = k - 3; j <= k; j++) {
    const dt = ms - j * STEP_MS;
    hitsAt(j, side, (amp, ring) => {
      sum += amp * Math.exp(-dt / ring);
    });
  }
  // A crash rings long; reach back for the last one.
  const cycle = CYCLE_BARS * BAR;
  const dropAt = k - (k % cycle);
  if (k - dropAt > 3) sum += 0.7 * Math.exp(-(ms - dropAt * STEP_MS) / 900);
  // The chords and pads under it all: full in the drop, thin in the verse,
  // swelling through the build.
  const swell = 0.05 * Math.sin((2 * Math.PI * ms) / (BEAT_MS * 4));
  sum += swell + (part === 'drop' ? 0.26 : part === 'verse' ? 0.14 : 0.14 + 0.5 * through * through);
  sum += vocal(ms, part);
  // Squeezed into 0 to 1 the way a master is — loud, but the kick still
  // shows — then spread back out a little so the quiet parts read.
  return Math.pow(1 - Math.exp(-1.1 * sum), 1.5);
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
