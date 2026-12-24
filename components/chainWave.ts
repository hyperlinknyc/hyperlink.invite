'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';

import { bandHz, grain, spectrum } from './chainMotion';
import { liveSpectrum } from './soundtrack';

// ── the analyzer ─────────────────────────────────────────────────────
// After the ticket, the line between the links is drawn as the spectrum of
// the song in chainMotion.ts, the way the EQ on a sampler shows what is
// playing: the lows at the left end of the chain, the highs at the right,
// one band per bar, each jumping in place with the song. Bars rise fast and
// fall slowly, and each leaves a peak that hangs for a moment before it
// drops, as a meter's does. Each link swells with the band behind it, so
// the top of the chain thumps with the kick and the newest links shimmer
// with the hats.
//
// The bars reach well past the links, up beside YOUR CHAIN and down between
// the names, but never over a word: each column is measured against the
// words above and below it, and stops short of the nearest.

/** A bar every this many px: two drawn, one clear. */
const PITCH = 3;
const BAR_W = 2;
/** How far a bar at full level reaches either side of the line, in px:
 *  past the links (12px tall) by a long way. Each column is held short of
 *  the words near it as well (see `room`). */
const REACH = 26;
/** The canvas's height, and where the line runs through it. Matches .cb-wave. */
const HEIGHT = 60;
const MID = HEIGHT / 2;
/** The space a bar leaves round a word, across and up or down, in px. */
const PAD_X = 3;
const PAD_Y = 3;
/** How often the words are measured again while the song plays, in ms: a
 *  name settles out of its scramble after the bars have started. */
const REMEASURE_MS = 400;
/** The words the bars keep clear of: the row's own labels, and the line of
 *  labels above it. */
const WORDS = '.cb-name, .cb-sub, .cb-top';
const ABOVE = '.cb-meta > span';
/** Room either side of a link the bars leave clear, in px. */
const CLEAR = 3;
/** A meter's ballistics, in ms: how fast a bar rises to a louder band, and
 *  falls from a quieter one. */
const ATTACK_MS = 12;
const RELEASE_MS = 170;
/** A peak hangs this long, then falls at this much of the reach per ms. */
const PEAK_HOLD_MS = 380;
const PEAK_FALL = 0.0011;
/** How often the analyzer reads the song afresh, in ms. Between reads each
 *  band wobbles a little, as a real one does. */
const READ_MS = 45;
const WOBBLE = 0.28;
/** Where a guest who would rather nothing moved sees the song stopped: a
 *  few bars into the drop. */
const STILL_AT_MS = 6000;
/** On the slam the whole spectrum lands this much louder than it plays,
 *  and settles over about this long. */
const BURST = 1.1;
const BURST_MS = 520;
/** The colour runs down the chain one link per this many ms (--cb-step), and
 *  a stretch of line takes it once its links are about halfway there. */
const LIT_STEP_MS = 120;
const LIT_SETTLE_MS = 400;

/** `at`: its place between links, for when the colour reaches it. `up` and
 *  `down`: the room it has above and below the line before a word. */
type Column = { x: number; at: number; up: number; down: number };
type Layout = {
  w: number;
  cols: Column[];
  segs: [number, number][];
  marks: HTMLElement[];
  /** The band each column, then each mark, shows: columns first. */
  hz: Float32Array;
};

export function useChainWave({
  on,
  lit,
  still,
  joined,
  row,
  canvas,
  nodes,
  marks,
  slammed,
}: {
  /** Paid or lit: the song is playing. */
  on: boolean;
  /** The chain's colour has landed: the line takes it, top link first. */
  lit: boolean;
  /** Reduced motion: one frame of the song, held. */
  still: boolean;
  /** Which nodes are in: the bars run only between two that are. */
  joined: boolean[];
  row: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;
  nodes: RefObject<(HTMLDivElement | null)[]>;
  marks: RefObject<(HTMLSpanElement | null)[]>;
  /** The colour is landing by the reveal's slam (ChainBar.tsx): the whole
   *  line takes it at once, and the song bursts again, as it did when it
   *  started. */
  slammed?: RefObject<boolean>;
}) {
  // When the song started, kept while it plays so a change to the chain
  // (a name, the colour) carries on in the same song rather than restarting.
  const start = useRef<number | null>(null);
  // When the colour landed, and the line's colour just before it.
  const litAt = useRef<number | null>(null);
  const before = useRef('');
  const last = useRef('');
  // When the reveal's slam hit the song, for its burst.
  const burstAt = useRef<number | null>(null);
  const joinedKey = joined.map(Number).join('');

  useLayoutEffect(() => {
    if (!on) {
      start.current = null;
      litAt.current = null;
      burstAt.current = null;
      return;
    }
    const cv = canvas.current;
    const rw = row.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !rw || !ctx) return;
    const now = () => performance.now();
    // A song starting now bursts as it starts: the slam's own burst is for
    // one already playing.
    const playing = start.current !== null;
    if (start.current === null) start.current = now();
    if (lit && litAt.current === null && !still) {
      if (slammed?.current) {
        // Landed everywhere at once: long past any column's turn.
        litAt.current = -Infinity;
        if (playing) burstAt.current = now();
      } else {
        litAt.current = now();
        before.current = last.current;
      }
    }
    if (!lit) litAt.current = null;

    let layout: Layout = { w: 0, cols: [], segs: [], marks: [], hz: new Float32Array(0) };
    // What the song is doing in each band now, what each bar shows, and
    // each bar's peak and when it was set. Columns first, then marks.
    let target = new Float32Array(0);
    let shown = new Float32Array(0);
    let peak = new Float32Array(0);
    let peakAt = new Float32Array(0);
    let dpr = 1;

    const measure = () => {
      const ns = nodes.current;
      const ms = marks.current;
      const centre = (i: number) => {
        const n = ns[i];
        return n ? n.offsetLeft + n.offsetWidth / 2 : 0;
      };
      const half = (i: number) => (ms[i]?.offsetWidth ?? 26) / 2;
      dpr = Math.min(3, window.devicePixelRatio || 1);
      const snap = (x: number) => Math.round(x * dpr) / dpr;
      const cols: Column[] = [];
      const mids: number[] = [];
      const segs: [number, number][] = [];
      for (let i = 0; i + 1 < joined.length; i++) {
        if (!joined[i] || !joined[i + 1]) continue;
        const ca = centre(i);
        const cb = centre(i + 1);
        const a = ca + half(i) + CLEAR;
        const b = cb - half(i + 1) - CLEAR;
        if (b - a < BAR_W) continue;
        segs.push([snap(a), snap(b)]);
        const count = Math.floor((b - a + PITCH - BAR_W) / PITCH);
        const lead = (b - a - (count * PITCH - (PITCH - BAR_W))) / 2;
        for (let c = 0; c < count; c++) {
          const x = snap(a + lead + c * PITCH);
          const mid = x + BAR_W / 2;
          cols.push({ x, at: i + (mid - ca) / (cb - ca || 1), up: MID - 1, down: MID - 1 });
          mids.push(mid);
        }
      }
      // The analyzer runs from the first bar to the last: the lowest band
      // at the left end of the chain, the highest at the right.
      const lo = segs.length ? segs[0][0] : 0;
      const hi = segs.length ? segs[segs.length - 1][1] : 1;
      const place = (x: number) => (x - lo) / (hi - lo || 1);
      const els: HTMLElement[] = [];
      const markX: number[] = [];
      ms.forEach((el, i) => {
        if (el && joined[i]) {
          els.push(el);
          markX.push(centre(i));
        }
      });
      const hz = new Float32Array(cols.length + els.length);
      mids.forEach((x, i) => (hz[i] = bandHz(place(x))));
      markX.forEach((x, i) => (hz[cols.length + i] = bandHz(place(x))));
      const w = rw.clientWidth;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(HEIGHT * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(HEIGHT * dpr);
      }
      layout = { w, cols, segs, marks: els, hz };
      room();
      if (target.length !== hz.length) {
        target = new Float32Array(hz.length);
        shown = new Float32Array(hz.length);
        peak = new Float32Array(hz.length);
        peakAt = new Float32Array(hz.length);
      }
    };

    /** How far each column can reach above and below the line before it
     *  meets a word, measured where the words are now. */
    const room = () => {
      const box = cv.getBoundingClientRect();
      if (!box.width || !box.height) return;
      // The slam scales the chain for a moment: measure in its own px.
      const kx = box.width / (layout.w || box.width);
      const ky = box.height / HEIGHT;
      const words = [
        ...rw.querySelectorAll<HTMLElement>(WORDS),
        ...(rw.parentElement?.querySelectorAll<HTMLElement>(ABOVE) ?? []),
      ]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => ({
          left: (r.left - box.left) / kx - PAD_X,
          right: (r.right - box.left) / kx + PAD_X,
          top: (r.top - box.top) / ky - PAD_Y,
          bottom: (r.bottom - box.top) / ky + PAD_Y,
        }));
      for (const c of layout.cols) {
        let up = MID - 1;
        let down = MID - 1;
        for (const r of words) {
          if (r.right <= c.x || r.left >= c.x + BAR_W) continue;
          if (r.bottom <= MID) up = Math.min(up, MID - r.bottom);
          else if (r.top >= MID) down = Math.min(down, r.top - MID);
        }
        c.up = Math.max(1, up);
        c.down = Math.max(1, down);
      }
    };

    /** Read the song at `t` into the bars, `dt` ms after the last read. */
    const read = (t: number, dt: number, held: boolean) => {
      // The music itself when it is playing; the drawn song when it is not.
      if (held || !liveSpectrum(layout.hz, target)) spectrum(t, layout.hz, target);
      const tick = Math.floor(t / READ_MS);
      const rise = 1 - Math.exp(-dt / ATTACK_MS);
      const fall = Math.exp(-dt / RELEASE_MS);
      for (let i = 0; i < target.length; i++) {
        // The wobble of a real analyzer between reads, the same for a band
        // all through one read.
        const v = held ? target[i] : target[i] * (1 - WOBBLE / 2 + WOBBLE * grain(tick * 977 + i, 1));
        if (held) shown[i] = v;
        else shown[i] = v > shown[i] ? shown[i] + (v - shown[i]) * rise : Math.max(v, shown[i] * fall);
        if (shown[i] >= peak[i]) {
          peak[i] = shown[i];
          peakAt[i] = t;
        } else if (t - peakAt[i] > PEAK_HOLD_MS) {
          peak[i] = Math.max(shown[i], peak[i] - PEAK_FALL * dt);
        }
      }
    };

    const draw = (t: number, clock: number, held: boolean) => {
      const burst =
        1 +
        BURST * Math.exp(-Math.max(0, t) / BURST_MS) +
        (burstAt.current === null ? 0 : BURST * Math.exp(-Math.max(0, clock - burstAt.current) / BURST_MS));
      const colour = getComputedStyle(cv).color;
      last.current = colour;
      const fading = litAt.current !== null ? clock - litAt.current : null;
      const old = before.current || colour;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, layout.w, HEIGHT);
      // The line itself, faintly, so the chain still reads as one when the
      // song is quiet.
      ctx.globalAlpha = 0.4;
      ctx.fillStyle = colour;
      for (const [a, b] of layout.segs) ctx.fillRect(a, MID - 1, b - a, 2);
      layout.cols.forEach((c, i) => {
        const v = shown[i];
        const h = Math.max(1, v * REACH * burst);
        const up = Math.min(c.up, h);
        const down = Math.min(c.down, h);
        ctx.fillStyle =
          fading !== null && fading < c.at * LIT_STEP_MS + LIT_SETTLE_MS ? old : colour;
        ctx.globalAlpha = 0.45 + 0.55 * v;
        ctx.fillRect(c.x, MID - up, BAR_W, up + down);
        // The peak, a sliver above the bar and below it, once it stands
        // clear of the bar, and only where there is room for it.
        if (held) return;
        const p = peak[i] * REACH * burst;
        if (p <= h + 1.5) return;
        ctx.globalAlpha = 0.35 + 0.4 * peak[i];
        if (p + 1 <= c.up) ctx.fillRect(c.x, MID - p - 1, BAR_W, 1);
        if (p + 1 <= c.down) ctx.fillRect(c.x, MID + p, BAR_W, 1);
      });
      ctx.globalAlpha = 1;
      // Each link swells with the band behind it.
      const off = layout.cols.length;
      layout.marks.forEach((el, i) => el.style.setProperty('--e', shown[off + i].toFixed(3)));
    };

    measure();
    if (still) {
      const hold = () => {
        read(STILL_AT_MS, 0, true);
        draw(STILL_AT_MS, now(), true);
      };
      hold();
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
        measure();
        hold();
      }) : null;
      ro?.observe(rw);
      return () => ro?.disconnect();
    }

    let raf = 0;
    let prev = -1;
    let measured = 0;
    const frame = () => {
      const clock = now();
      const t = clock - (start.current ?? clock);
      if (clock - measured > REMEASURE_MS) {
        measured = clock;
        room();
      }
      // A hidden tab stops frames; the first one back must not count the gap.
      const dt = prev < 0 ? 16 : Math.min(100, t - prev);
      prev = t;
      read(t, dt, false);
      draw(t, clock, false);
      raf = requestAnimationFrame(frame);
    };
    frame();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(rw);
    const held = marks.current.slice();
    return () => {
      cancelAnimationFrame(raf);
      ro?.disconnect();
      held.forEach((el) => el?.style.removeProperty('--e'));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, lit, still, joinedKey, joined.length]);
}
