'use client';

import { soundMs } from './soundtrack';
import { useEffect, useRef, useState } from 'react';
import { INTRO_MS, Logo } from './Logo';

/** The opening: the mark builds a piece at a time (the dash, the left half,
 *  the right half), slams together on the track's drop, the chain slides in
 *  from both sides and takes a colour a beat, and it ends on a white hit that
 *  dissolves into the first card. Timed to the track's 135 BPM (see
 *  soundtrack.ts: FILM_SLAM_S). A tap skips it.
 *
 *  It is a pack of pictures drawn onto a canvas here, not a <video>: browsers
 *  refuse, delay or hide videos that start by themselves, and each did it
 *  differently. The pack is a count, that many sizes (all uint32, little
 *  endian), then that many WebP pictures, each a tall phone screen. Cached for
 *  a year (next.config.mjs): a new cut needs a new file name. */
const SRC = '/opening/chain-22.bin';
const FPS = 30;

/** Frames in hand before it starts: enough to ride out a hiccup. */
const LEAD = 24;
/** Frames decoded ahead of the one showing. All of them at once is ~400MB. */
const AHEAD = 8;
/** How long it gets to start before the drawn mark plays instead. */
const START_WAIT_MS = 1800;
/** How long one frame may hold, mid-film, before the opening is cut short. */
const STALL_MS = 1500;

type Pic = ImageBitmap | HTMLImageElement;
type Reel = { count: number; frames: Blob[]; failed: boolean };

/** Fills `reel` as the bytes land, so a slow line can start before the end. */
async function load(reel: Reel, signal: AbortSignal) {
  try {
    const res = await fetch(SRC, { signal });
    if (!res.ok || !res.body) throw new Error(String(res.status));
    const reader = res.body.getReader();
    let buf = new Uint8Array(1 << 20);
    let have = 0;
    let sizes: number[] | null = null;
    let at = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (have + value.length > buf.length) {
        const more = new Uint8Array(Math.max(buf.length * 2, have + value.length));
        more.set(buf.subarray(0, have));
        buf = more;
      }
      buf.set(value, have);
      have += value.length;
      const dv = new DataView(buf.buffer);
      if (!sizes) {
        if (have < 4) continue;
        const n = dv.getUint32(0, true);
        at = 4 + n * 4;
        if (have < at) continue;
        sizes = Array.from({ length: n }, (_, i) => dv.getUint32(4 + i * 4, true));
        reel.count = n;
      }
      while (reel.frames.length < sizes.length && at + sizes[reel.frames.length] <= have) {
        const size = sizes[reel.frames.length];
        reel.frames.push(new Blob([buf.slice(at, at + size)], { type: 'image/webp' }));
        at += size;
      }
    }
    if (!reel.count || reel.frames.length < reel.count) throw new Error('short');
  } catch {
    reel.failed = true;
  }
}

async function decode(blob: Blob): Promise<Pic> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {}
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const drop = (p?: Pic) => {
  if (p && 'close' in p) p.close();
};

/**
 * Mounted from the server's HTML, idle, so the film is already downloading
 * while the guest looks at black. `run` starts it; `onDone` is called once,
 * when whatever played has finished. A line too slow for it gets the drawn
 * logo's opening, so nobody is left on a black screen.
 */
export function Opening({
  run,
  onDone,
  onStart,
}: {
  run: boolean;
  onDone: () => void;
  /** The first picture is up: `drawn` when the logo stood in for the film. */
  onStart?: (drawn: boolean) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const reelRef = useRef<Reel | null>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const startRef = useRef(onStart);
  startRef.current = onStart;
  const [show, setShow] = useState<'none' | 'film' | 'drawn'>('none');

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const stop = new AbortController();
    const reel: Reel = { count: 0, frames: [], failed: false };
    reelRef.current = reel;
    void load(reel, stop.signal);
    return () => stop.abort();
  }, []);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!run || !canvas) return;
    let over = false;
    let raf = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pics = new Map<number, Pic>();
    const asked = new Set<number>();
    let broken = false;

    const finish = () => {
      if (over) return;
      over = true;
      cancelAnimationFrame(raf);
      pics.forEach(drop);
      pics.clear();
      setShow('none');
      doneRef.current();
    };
    const drawn = () => {
      cancelAnimationFrame(raf);
      setShow('drawn');
      startRef.current?.(true);
      timer = setTimeout(finish, INTRO_MS);
    };

    const ask = (from: number, reel: Reel) => {
      for (let i = from; i < Math.min(from + AHEAD, reel.frames.length); i++) {
        if (asked.has(i)) continue;
        asked.add(i);
        decode(reel.frames[i]).then(
          (p) => (over || i <= shown ? drop(p) : void pics.set(i, p)),
          () => (broken = true),
        );
      }
    };
    const paint = (p: Pic) => {
      if (!ctx) return;
      const { width: w, height: h } = canvas;
      // The canvas is screened over the page (globals.css), so the film's
      // black is the page, and no edge shows.
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(p, 0, 0, w, h);
      // The sides fade where the screen is wider than the film, or the
      // chains would end in mid-air.
      ctx.globalCompositeOperation = 'destination-out';
      const fade = (x1: number, y1: number, edge: number) => {
        const g = ctx.createLinearGradient(0, 0, x1, y1);
        g.addColorStop(0, '#000');
        g.addColorStop(edge, 'rgba(0,0,0,0)');
        g.addColorStop(1 - edge, 'rgba(0,0,0,0)');
        g.addColorStop(1, '#000');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      };
      if (window.innerWidth > canvas.clientWidth) fade(w, 0, 0.16);
    };

    // The clock only runs while the tab is on screen (rAF), and holds on a
    // frame that has not landed, so nothing is played unseen or skipped.
    let last = 0;
    let waited = 0;
    let held = 0;
    let clock = -1;
    let shown = -1;
    const tick = (now: number) => {
      if (over) return;
      const dt = last ? Math.min(100, now - last) : 0;
      last = now;
      const reel = reelRef.current;
      if (!ctx || !reel) return drawn();

      if (clock < 0) {
        waited += dt;
        ask(0, reel);
        const lead = reel.count > 0 && reel.frames.length >= Math.min(LEAD, reel.count);
        if (lead && pics.has(0)) {
          clock = 0;
          setShow('film');
          startRef.current?.(false);
        } else if (broken || reel.failed || waited > START_WAIT_MS) return drawn();
      } else {
        // With music, its clock leads: a slow phone drops frames to catch up
        // rather than running late for the rest of the film.
        clock = Math.max(clock + dt, soundMs() ?? 0);
        const want = Math.floor((clock * FPS) / 1000);
        if (want >= reel.count) return finish();
        ask(Math.max(shown + 1, want), reel);
        // The newest frame that is both due and ready.
        let next = want;
        while (next > shown && !pics.has(next)) next--;
        if (next === shown && want > shown) {
          held += dt;
          clock = ((shown + 1) * 1000) / FPS;
          if (broken || held > STALL_MS) return finish();
        }
        if (next > shown) {
          held = 0;
          paint(pics.get(next)!);
          for (let i = shown; i <= next; i++) {
            drop(pics.get(i));
            pics.delete(i);
          }
          shown = next;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);

    return () => {
      over = true;
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      pics.forEach(drop);
    };
  }, [run]);

  return (
    <>
      <link
        rel="preload"
        as="fetch"
        href={SRC}
        crossOrigin="anonymous"
        media="(prefers-reduced-motion: no-preference)"
      />
      <canvas
        ref={ref}
        className={`opening${show === 'film' ? ' on' : ''}`}
        width={720}
        height={1560}
        aria-hidden="true"
      />
      {show === 'drawn' && <Logo glitch />}
    </>
  );
}
