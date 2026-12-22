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
// It is drawn as its spectrum (see "the spectrum" below, and chainWave.ts):
// lows at the left of the chain, highs at the right, every band jumping with
// the song. songLevel() is its overall loudness, which is what shapes the
// arrangement: a loud drop, a thinner verse, a build. The two sides are the
// two channels (hats right, shaker left, the stabs moving between), mixed
// for the spectrum as an analyzer hears them.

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

/** What made a hit, for where it sits in the spectrum (see timbre()). */
type Inst = 'kick' | 'clap' | 'bass' | 'hat' | 'shaker' | 'stab' | 'roll' | 'crash' | 'hit';

/** Every hit that starts on sixteenth `k`, on one side: how hard, how long it
 *  rings, and what it was. */
function hitsAt(
  k: number,
  side: Side,
  out: (amp: number, ms: number, inst: Inst) => void
) {
  if (k < 0) return;
  const p = k % BAR;
  const { part, bar } = partOf(k);
  const first = p === 0 && bar === 0;
  // Into the drop: a crash and a hit under it — the slam, the first time.
  if (part === 'drop' && first) {
    out(0.7, 900, 'crash');
    out(0.9, 160, 'hit');
  }
  if (part === 'verse' && first) out(0.35, 600, 'crash');
  // The drums: four on the floor, a clap on two and four, through all but
  // the last two bars of the build.
  const drums = part !== 'build' || bar < 2;
  if (drums) {
    if (p % 4 === 0) out(part === 'drop' ? 1.6 : 1.35, 95, 'kick');
    if (p === 4 || p === 12) out(0.62, 75, 'clap');
  }
  // Bass: rolling eighths in the drop, off-beats in the verse.
  if (part === 'drop' && p % 2 === 0 && p % 4 !== 0) out(0.32, 140, 'bass');
  if (part === 'drop' && p % 4 === 0) out(0.18, 140, 'bass');
  if (part === 'verse' && (p % 4 === 2 || (p === 15 && bar % 2 === 1))) out(0.3, 160, 'bass');
  // Hats right of centre, a shaker left of it; sixteenths all through the drop.
  if (p % 4 === 2) out(side > 0 ? 0.3 : 0.16, 55, 'hat');
  if (part === 'drop') out(side > 0 ? 0.12 : 0.06, 26, 'hat');
  else if (p % 2 === 1) out((side < 0 ? 0.16 : 0.07) + (p % 4 === 3 ? 0.04 : 0), 28, 'shaker');
  // Stabs, moving side to side, softer under the drop's chords.
  for (const [at, pan] of STABS[bar % 4]) {
    if (at === p && part !== 'build') {
      out((pan === side ? 0.5 : 0.18) * (part === 'drop' ? 0.7 : 1), 120, 'stab');
    }
  }
  // The build's roll: eighths, then sixteenths, climbing to the drop.
  if (part === 'build') {
    const climb = (bar * BAR + p) / (BUILD_BARS * BAR);
    if (bar >= 2 || p % 2 === 0) out(0.12 + 0.6 * climb, 45, 'roll');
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

// ── the spectrum ─────────────────────────────────────────────────────
// Once paid, the chain is drawn as the song's spectrum — an analyzer, the
// EQ view on a sampler — rather than its waveform: lows on the left, highs
// on the right, every band jumping in place as the song plays. The kick
// pumps the far left, the bass and claps the low middle, the vocal and the
// chords the middle, the hats and the crash the right. Nothing is heard and
// no audio is read: each part of the song above has a shape in frequency,
// and the bands are those shapes, at the loudness the song gives them.

/** The analyzer's range, left edge to right edge, in Hz. */
export const LOW_HZ = 30;
export const HIGH_HZ = 16000;

/** The frequency at a place along the analyzer, 0 (left) to 1 (right):
 *  spaced by octaves, as an EQ draws them. */
export function bandHz(at: number): number {
  return LOW_HZ * Math.pow(HIGH_HZ / LOW_HZ, Math.min(1, Math.max(0, at)));
}

/** The bass's note each bar, round four bars, in Hz. Spotify gives VOGUE's
 *  tempo but not its key, so these are a progression, not the song's notes;
 *  what matters is that the low end moves bar to bar as a bassline does. */
const ROOTS = [73.4, 98.0, 82.4, 110.0];

/** A hump in the spectrum: centred on `hz`, `oct` octaves wide, `gain` tall. */
type Lobe = [hz: number, oct: number, gain: number];

const lobes = (f: number, ls: Lobe[]) => {
  let v = 0;
  for (const [hz, oct, gain] of ls) {
    const d = Math.log2(f / hz) / oct;
    v += gain * Math.exp(-0.5 * d * d);
  }
  return v;
};

/** Where one hit sits in the spectrum at frequency `f`, `dt` ms after it
 *  started, in bar `bar`. */
function timbre(inst: Inst, f: number, dt: number, bar: number): number {
  const root = ROOTS[bar % ROOTS.length];
  switch (inst) {
    // The kick drops in pitch as it rings: a click, then the boom sliding
    // down into the sub.
    case 'kick': {
      const hz = 48 + 90 * Math.exp(-dt / 35);
      return lobes(f, [[hz, 0.45, 1], [hz * 2, 0.4, 0.3], [3500, 0.7, 0.12 * Math.exp(-dt / 15)]]);
    }
    case 'bass':
      return lobes(f, [[root, 0.22, 1], [root * 2, 0.22, 0.5], [root * 3, 0.3, 0.2]]);
    case 'clap':
      return lobes(f, [[200, 0.4, 0.45], [1500, 1, 0.9], [5000, 0.8, 0.35]]);
    case 'hat':
      return lobes(f, [[9500, 0.45, 1], [14000, 0.3, 0.55]]);
    case 'shaker':
      return lobes(f, [[6000, 0.5, 1], [9000, 0.4, 0.4]]);
    // A chord: its notes stand out as peaks.
    case 'stab':
      return lobes(f, [
        [root * 4, 0.14, 0.8],
        [root * 5, 0.14, 0.6],
        [root * 6, 0.14, 0.6],
        [root * 8, 0.2, 0.4],
        [root * 12, 0.3, 0.3],
      ]);
    case 'roll':
      return lobes(f, [[250, 0.4, 0.5], [1800, 0.9, 1]]);
    case 'crash':
      return lobes(f, [[5500, 1, 1], [11000, 0.6, 0.7]]);
    case 'hit':
      return lobes(f, [[60, 0.8, 1], [400, 1.5, 0.7], [3000, 1.5, 0.5]]);
  }
}

/**
 * The song's spectrum `ms` after it started: for each frequency in `hz`,
 * how loud that band is, 0 to 1, written into `out`. Not a sound but a
 * picture of one, so the shape matters and the numbers only have to look
 * right.
 */
export function spectrum(ms: number, hz: ArrayLike<number>, out: Float32Array): void {
  out.fill(0);
  if (!(ms >= 0)) return;
  const k = Math.floor(ms / STEP_MS + 1e-6);
  const { part, bar, through } = partOf(k);
  const sum = new Float32Array(hz.length);
  // Every hit still ringing, from both sides: an analyzer hears the mix.
  for (let j = k - 3; j <= k; j++) {
    if (j < 0) continue;
    const dt = ms - j * STEP_MS;
    const at = partOf(j).bar;
    for (const side of [-1, 1] as const) {
      hitsAt(j, side, (amp, ring, inst) => {
        const e = 0.5 * amp * Math.exp(-dt / ring);
        if (e < 0.005) return;
        for (let i = 0; i < hz.length; i++) sum[i] += e * timbre(inst, hz[i], dt, at);
      });
    }
  }
  // A crash rings long; reach back for the last one.
  const cycle = CYCLE_BARS * BAR;
  const dropAt = k - (k % cycle);
  const tail = k - dropAt > 3 ? 0.7 * Math.exp(-(ms - dropAt * STEP_MS) / 900) : 0;
  const root = ROOTS[bar % ROOTS.length];
  // The vocal: a voice and its formants, the vowel changing syllable to
  // syllable.
  const v = vocal(ms, part);
  const beat = Math.floor(ms / BEAT_MS + 1e-6);
  const vowel = grain(Math.floor(ms / STEP_MS), -1);
  const voice = 290 * (1 + 0.15 * grain(beat, 1));
  const swell = 1 + 0.2 * Math.sin((2 * Math.PI * ms) / (BEAT_MS * 4));
  for (let i = 0; i < hz.length; i++) {
    const f = hz[i];
    let e = sum[i];
    if (tail > 0.005) e += tail * timbre('crash', f, 0, bar);
    // The chords under it all: full in the drop, thin in the verse. In the
    // build they are filtered, and the filter opens as it climbs — the band
    // of sound sweeps left to right into the drop.
    if (part === 'build') {
      const cutoff = 300 * Math.pow(12, through);
      e += (0.14 + 0.5 * through * through) * lobes(f, [[cutoff, 0.6, 1]]);
      // And noise rising over it.
      e += (0.08 + 0.3 * through) * lobes(f, [[1500 * Math.pow(6, through), 0.5, 1]]);
    } else {
      const pad = (part === 'drop' ? 0.26 : 0.14) * swell;
      e += pad * lobes(f, [[root * 2, 0.6, 0.5], [root * 4, 0.7, 0.7], [root * 8, 0.8, 0.45], [6500, 1.1, 0.35]]);
    }
    // The wash over the top: cymbal and reverb tails that a mix never
    // lets fall silent, fullest in the drop.
    const wash = part === 'drop' ? 0.08 : part === 'verse' ? 0.045 : 0.03 + 0.1 * through;
    e += wash * lobes(f, [[10000, 0.8, 1]]);
    if (v > 0) {
      e +=
        v *
        lobes(f, [
          [voice, 0.18, 0.7],
          [voice * 2, 0.2, 0.4],
          [700 + 600 * vowel, 0.35, 0.6],
          [2400 + 500 * vowel, 0.35, 0.55],
          [6500, 0.5, 0.2],
        ]);
    }
    // A hiss under everything, so no band ever sits dead flat.
    e += 0.03;
    // Tilted up toward the top, as an EQ's display is, so the highs read
    // beside the lows rather than lying under them.
    e *= 1 + 0.07 * Math.max(0, Math.log2(f / 500));
    // Squeezed into 0 to 1 the way a meter is: the kick still stands out.
    out[i] = Math.pow(1 - Math.exp(-1.5 * e), 1.25);
  }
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

/**
 * The most links the bar draws, the `···` aside. Six is what its labels are
 * sized for: at seven (two above, the guest, and the four invitations a
 * $35 ticket brings) each link had a little over five letters, so INVITED
 * ran into the next one and YOUR PICK was cut to YOUR P….
 */
export const MAX_LINKS = 6;

/**
 * The bar as drawn. When the guest's own invitations need the room, the
 * people furthest above fold into the `···`, nearest kept: the one who sent
 * the invitation is never folded away. Everything that places a link
 * (nodeIndex, sparkPath, liveSpan, the slam) reads this, not the bar given,
 * so they all count the same row. Returns the bar itself when it fits.
 */
export function fitBar(b: ChainBar): ChainBar {
  const room = Math.max(1, MAX_LINKS - 1 - b.picks.length);
  if (b.above.length <= room) return b;
  return { ...b, above: b.above.slice(-room), more: true };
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
