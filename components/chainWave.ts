'use client';

import { useLayoutEffect, useRef, type RefObject } from 'react';

import { grain, songLevel } from './chainMotion';

// ── the waveform ─────────────────────────────────────────────────────
// After the ticket, the line between the links is drawn as the waveform of
// the song in chainMotion.ts: thin bars either side of the line, the way an
// audio file looks. It reads like one: earlier on the left, later on the
// right, the whole chain one stretch of the track scrolling left as it
// plays, passing behind each link and out the other side. The left channel
// is drawn above the line and the right below, so a bar is lopsided the way
// real audio is. Each link swells with whatever part of the song is passing
// through it.

/** How fast the song scrolls along the line, in px per ms: a beat apart is
 *  about 44px, so the chain holds a couple of bars. */
const ROLL = 0.09;
/** A bar every this many px: two drawn, one clear. */
const PITCH = 3;
const BAR_W = 2;
/** The song a bar shows: one sliver per bar's width of roll. */
const SLICE_MS = PITCH / ROLL;
/** The furthest a bar reaches either side of the line, in px: short of the
 *  words above the chain, and of the names below, which sit under the
 *  links rather than the lines. */
const REACH = 11;
/** The canvas's height, and where the line runs through it. Matches .cb-wave. */
const HEIGHT = 26;
const MID = HEIGHT / 2;
/** Room either side of a link the waveform leaves clear, in px. */
const CLEAR = 3;
/** Where a guest who would rather nothing moved sees the song stopped: a
 *  few bars into the drop. */
const STILL_AT_MS = 6000;
/** On the slam the whole track lands this much louder than it plays, and
 *  settles over about this long. */
const BURST = 1.1;
const BURST_MS = 520;
/** The colour runs down the chain one link per this many ms (--cb-step), and
 *  a stretch of line takes it once its links are about halfway there. */
const LIT_STEP_MS = 120;
const LIT_SETTLE_MS = 400;

/** `ms`: how far ahead of the left end of the chain this point is in the
 *  song. `at`: its place between links, for when the colour reaches it. */
type Column = { x: number; ms: number; at: number };
type Mark = { el: HTMLElement; ms: number };
type Layout = { w: number; cols: Column[]; segs: [number, number][]; marks: Mark[] };

export function useChainWave({
  on,
  lit,
  still,
  joined,
  row,
  canvas,
  nodes,
  marks,
}: {
  /** Paid or lit: the song is playing. */
  on: boolean;
  /** The chain's colour has landed: the line takes it, top link first. */
  lit: boolean;
  /** Reduced motion: one frame of the song, held. */
  still: boolean;
  /** Which nodes are in: the waveform runs only between two that are. */
  joined: boolean[];
  row: RefObject<HTMLDivElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;
  nodes: RefObject<(HTMLDivElement | null)[]>;
  marks: RefObject<(HTMLSpanElement | null)[]>;
}) {
  // When the song started, kept while it plays so a change to the chain
  // (a name, the colour) carries on in the same song rather than restarting.
  const start = useRef<number | null>(null);
  // When the colour landed, and the line's colour just before it.
  const litAt = useRef<number | null>(null);
  const before = useRef('');
  const last = useRef('');
  const joinedKey = joined.map(Number).join('');

  useLayoutEffect(() => {
    if (!on) {
      start.current = null;
      litAt.current = null;
      return;
    }
    const cv = canvas.current;
    const rw = row.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !rw || !ctx) return;
    const now = () => performance.now();
    if (start.current === null) start.current = now();
    if (lit && litAt.current === null && !still) {
      litAt.current = now();
      before.current = last.current;
    }
    if (!lit) litAt.current = null;

    let layout: Layout = { w: 0, cols: [], segs: [], marks: [] };
    let dpr = 1;

    const measure = () => {
      const ns = nodes.current;
      const ms = marks.current;
      const centre = (i: number) => {
        const n = ns[i];
        return n ? n.offsetLeft + n.offsetWidth / 2 : 0;
      };
      const half = (i: number) => (ms[i]?.offsetWidth ?? 26) / 2;
      // The playhead: the left end of the waveform is the song now, and
      // each px to the right is that much further into it.
      const first = joined.findIndex((j, i) => j && joined[i + 1]);
      const origin = first < 0 ? 0 : centre(first) + half(first) + CLEAR;
      const ahead = (x: number) => Math.max(0, x - origin) / ROLL;
      dpr = Math.min(3, window.devicePixelRatio || 1);
      const snap = (x: number) => Math.round(x * dpr) / dpr;
      const cols: Column[] = [];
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
          // Its place between the two links, for when the colour reaches it.
          const at = i + (mid - ca) / (cb - ca || 1);
          cols.push({ x, ms: ahead(mid), at });
        }
      }
      const out: Mark[] = [];
      ms.forEach((el, i) => {
        if (el && joined[i]) out.push({ el, ms: ahead(centre(i)) });
      });
      const w = rw.clientWidth;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(HEIGHT * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(HEIGHT * dpr);
      }
      layout = { w, cols, segs, marks: out };
    };

    // Both channels, for a link: it swells with the song as a whole.
    const level = (ms: number) => (songLevel(ms, -1) + songLevel(ms, 1)) / 2;
    // A bar's half for one channel. Drawn a little louder than the level,
    // the way a waveform view fills out a mastered track.
    const reach = (v: number, g: number, burst: number) =>
      Math.min(MID - 1, Math.max(1, Math.pow(v, 0.8) * (0.45 + 0.55 * g) * REACH * burst));

    const draw = (t: number, clock: number) => {
      const burst = 1 + BURST * Math.exp(-Math.max(0, t) / BURST_MS);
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
      for (const c of layout.cols) {
        // Each bar shows the sliver of song at its place on the track. A
        // sliver is a bar's width of scroll, so the track steps left one
        // bar at a time and every sliver keeps its shape as it goes.
        const slice = Math.floor((t + c.ms) / SLICE_MS);
        const l = songLevel(slice * SLICE_MS, -1);
        const r = songLevel(slice * SLICE_MS, 1);
        const up = reach(l, grain(slice, -1), burst);
        const down = reach(r, grain(slice, 1), burst);
        ctx.globalAlpha = 0.45 + 0.55 * Math.max(l, r);
        ctx.fillStyle =
          fading !== null && fading < c.at * LIT_STEP_MS + LIT_SETTLE_MS ? old : colour;
        ctx.fillRect(c.x, MID - up, BAR_W, up + down);
      }
      ctx.globalAlpha = 1;
    };

    measure();
    if (still) {
      draw(STILL_AT_MS, now());
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => {
        measure();
        draw(STILL_AT_MS, now());
      }) : null;
      ro?.observe(rw);
      return () => ro?.disconnect();
    }

    let raf = 0;
    const frame = () => {
      const clock = now();
      const t = clock - (start.current ?? clock);
      draw(t, clock);
      // Each link swells with the part of the song passing through it.
      for (const m of layout.marks) {
        m.el.style.setProperty('--e', level(t + m.ms).toFixed(3));
      }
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
