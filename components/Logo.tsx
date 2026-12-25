'use client';

import { useLayoutEffect, useRef } from 'react';
import { CHAIN_PALETTE, type ChainColor } from '@/lib/config';
import { cssColorToOklch, hexToOklch, hexToRgb, oklchToRgb } from '@/lib/oklch';
import { SLAM_WIND_EASING, SLAM_WIND_MS, flash, jolt, sendReveal, thud } from './slam';
import { msToDrop } from './soundtrack';

/** How long it holds the accent once it appears, so the guest sees where
 *  the colour starts. Counted, like everything in the reveal, in time the
 *  page is actually on screen. */
export const CHAIN_HOLD_MS = 400;

/** Then it runs through every chain's colour, fast, for this long, drawing
 *  in over the last SLAM_WIND_MS of it, and slams onto theirs. This plus
 *  CHAIN_HOLD_MS is the whole reveal, 1.3s: the name, and the card's button,
 *  wait for the slam. */
export const CHAIN_CYCLE_MS = 900;

/** One colour per this many ms while it runs: three laps of the palette. */
const CYCLE_STEP_MS = 55;

/** How far it draws in for the wind-up, and punches out on the hit. Less
 *  than a chain link's 1.75 (ChainBar.tsx): the mark is most of the card's
 *  width already. */
const DRAWN = 0.8;
const PUNCH = 1.4;

/** The opening sequence: the mark flashes up plain and holds, glitches through
 *  every chain colour, then goes away. Times in ms; the page waits for all of
 *  it. */
export const INTRO_FLASH_MS = 1000;
export const INTRO_GLITCH_MS = 1600;
export const INTRO_MS = INTRO_FLASH_MS + INTRO_GLITCH_MS + 120;

/** Halo strength while the mark still shows the accent. It is not a link,
 *  and a bright glow beside a link in the same colour read as two things to
 *  tap, so it waits at a low glow and powers up to the chain's own as the
 *  colour changes. */
const SUBDUED_GLOW = 0.4;

/** The plain accent the terminal starts in: the off-white of the text, as
 *  --cb-tint is before any colour mixes in (globals.css). */
const PLAIN = '#e6e6e3';

// The halo from .logo in globals.css as [blur px, alpha]. A chain's `glow`
// scales the alphas, so the darker hues can be lifted to read on black.
const HALO = [
  [6, 0.75],
  [18, 0.35],
  [40, 0.18],
] as const;

function paint(el: SVGSVGElement, [r, g, b]: number[], glow: number, bright = 1) {
  el.style.color = `rgb(${r}, ${g}, ${b})`;
  el.style.filter = [
    bright === 1 ? '' : `brightness(${bright.toFixed(3)})`,
    ...HALO.map(
      ([px, a]) =>
        `drop-shadow(0 0 ${px}px rgba(${r}, ${g}, ${b}, ${Math.min(1, a * glow).toFixed(3)}))`
    ),
  ]
    .filter(Boolean)
    .join(' ');
}

/** Take a one-moment element away once its animation is over, or stopped. */
function gone(el: HTMLElement, anim: Animation) {
  anim.finished.then(
    () => el.remove(),
    () => el.remove()
  );
}

/**
 * The HYPERLINK mark: two chain links joined by a bar.
 *
 * Drawn as SVG rather than shipped as an image so it stays sharp on every
 * screen, weighs nothing, and takes its colour and glow from CSS. The
 * horizontal banding recreates the scanline texture of the original artwork.
 *
 * Given a chain, it holds the accent it finds for `hold`, then glitches
 * through every chain's colour, draws in, and slams onto that chain's —
 * once, the way the ticket slams onto the chain bar (slam.ts). `animate`
 * false (reduced motion, or a guest coming back to a screen they have already
 * seen) starts it at the final colour with no travel. `onSettled` fires on
 * the hit.
 *
 * To use the real PNG instead, drop it at public/logo.png and swap this
 * component's body for <img src="/logo.png" className="logo" alt="" />.
 */
export function Logo({
  chain,
  animate = false,
  hold = CHAIN_HOLD_MS,
  glitch = false,
  onSettled,
}: {
  chain?: ChainColor;
  animate?: boolean;
  hold?: number;
  glitch?: boolean;
  onSettled?: () => void;
}) {
  const ref = useRef<SVGSVGElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const settledRef = useRef(onSettled);
  settledRef.current = onSettled;

  // Layout effect, so a mark that starts at its final colour is never
  // painted in the accent for a frame first.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !chain) return;
    const finalRgb = hexToRgb(chain.hex);
    const settle = () => {
      paint(el, finalRgb, chain.glow);
      settledRef.current?.();
    };
    const still =
      !animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still) {
      settle();
      return;
    }

    // Wherever the mark sits, the colour it is showing right now: the plain
    // off-white, or the invite's colour as it stands once the chain is
    // charging (--green follows it; see "the invite's colour" in
    // globals.css).
    const wrap = wrapRef.current;
    const probe = document.createElement('span');
    probe.style.color = 'var(--green)';
    (wrap ?? document.body).appendChild(probe);
    const shown = getComputedStyle(probe).color;
    probe.remove();
    const from = cssColorToOklch(shown) ?? hexToOklch(PLAIN);
    // Before the first frame, so the mark never shows its full glow for an
    // instant and then drops.
    paint(el, oklchToRgb(from), SUBDUED_GLOW);

    // The run: every chain's colour in turn from the one after theirs, laps
    // over, never theirs on the step before the hit — the slam is the change.
    const n = CHAIN_PALETTE.length;
    const steps = Math.ceil(CHAIN_CYCLE_MS / CYCLE_STEP_MS);
    const mine = Math.max(0, CHAIN_PALETTE.findIndex((c) => c.hex === chain.hex));
    const shift = steps % n === 0 ? 1 : 0;
    const colourAt = (j: number) => CHAIN_PALETTE[(mine + 1 + j + shift) % n];
    const css = (c: ChainColor) => `rgb(${hexToRgb(c.hex).join(', ')})`;
    const moves = !!wrap && typeof wrap.animate === 'function';

    let windUp: Animation | undefined;
    // The chain bar follows these beats (slam.ts); `landed` once it has had
    // the hit, so a card left mid-run can tell it to stand down.
    let wound = false;
    let landed = false;
    const cleanWrap = () => {
      windUp?.cancel();
      wrap?.classList.remove('logo-glitching');
    };

    // The hit, as the ticket's: their colour at full glow, the mark punched
    // out of the draw-in, rings off it, the screen flashing in the colour,
    // the whole screen jolted, a thud. What it leaves behind takes itself
    // away, so a tap straight on to the next card does not cut it short.
    const hit = () => {
      cleanWrap();
      // Before settling: settling lights the chain bar, which slams rather
      // than running the colour down the chain once it has had the hit.
      landed = true;
      sendReveal({ phase: 'hit', hex: chain.hex });
      settle();
      if (!moves || !wrap) return;
      // Lit by a burst of its own colour rather than brightness alone: the
      // palette is pale, and the chain bar's brightness(3.4) turns any of it
      // white, so the hit would land white and only then turn theirs.
      const burst = (b: number, px: number) =>
        `brightness(${b}) drop-shadow(0 0 ${px}px ${chain.hex})`;
      wrap.animate(
        [
          { transform: `scale(${DRAWN})`, filter: burst(0.5, 0) },
          { transform: `scale(${PUNCH})`, filter: burst(1.35, 26), offset: 0.09 },
          { transform: 'scale(0.92)', filter: burst(1.15, 14), offset: 0.32 },
          { transform: 'scale(1.06)', filter: burst(1.1, 8), offset: 0.52 },
          { transform: 'scale(1)', filter: burst(1, 0) },
        ],
        { duration: 820, easing: 'ease-out' }
      );
      const box = el.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      // Two rings, the second a moment behind the first.
      [0, 110].forEach((lag, k) => {
        const ring = document.createElement('span');
        ring.className = 'logo-shock';
        ring.style.left = `${x}px`;
        ring.style.top = `${y}px`;
        ring.style.color = chain.hex;
        document.body.appendChild(ring);
        gone(
          ring,
          ring.animate(
            [
              { transform: 'translate(-50%, -50%) scale(0.5)', opacity: k ? 0.6 : 1 },
              { transform: `translate(-50%, -50%) scale(${k ? 7 : 11})`, opacity: 0 },
            ],
            {
              duration: k ? 900 : 760,
              delay: lag,
              easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)',
              fill: 'backwards',
            }
          )
        );
      });
      const f = flash(x, y, chain.hex);
      gone(f.el, f.anim);
      jolt(wrap.closest('.log'));
      thud();
    };

    // Keep the colour run at CHAIN_CYCLE_MS. When the reveal drop is
    // scheduled, hold the current colour until that run will land on it.
    const dropWait = msToDrop();
    const holdMs =
      dropWait !== null && dropWait > CHAIN_CYCLE_MS ? dropWait - CHAIN_CYCLE_MS : hold;

    // Time only counts while the page is on screen. Frames stop in a hidden
    // tab, so the first one back reports a huge gap; capping each step keeps a
    // guest who tapped away to Instagram from returning to a finished change.
    let elapsed = 0;
    let last = -1;
    let raf = 0;
    let step = -1;
    const frame = (now: number) => {
      elapsed += last < 0 ? 0 : Math.min(now - last, 100);
      last = now;
      const t = elapsed - holdMs;
      // Still holding: the subdued accent painted above stays as it is.
      if (t < 0) {
        raf = requestAnimationFrame(frame);
        return;
      }
      if (t >= CHAIN_CYCLE_MS) {
        hit();
        return;
      }
      const j = Math.min(steps - 1, Math.floor(t / CYCLE_STEP_MS));
      if (j !== step) {
        step = j;
        const c = colourAt(j);
        paint(el, hexToRgb(c.hex), c.glow);
        sendReveal({ phase: 'step', hex: c.hex });
        // The glitch's ghost edges, from further round the palette.
        wrap?.style.setProperty('--g1', css(colourAt(j + 2)));
        wrap?.style.setProperty('--g2', css(colourAt(j + 4)));
      }
      if (t < CHAIN_CYCLE_MS - SLAM_WIND_MS) {
        wrap?.classList.add('logo-glitching');
      } else if (!wound) {
        wound = true;
        sendReveal({ phase: 'wind' });
      }
      if (wound && !windUp && moves && wrap) {
        // The wind-up: the glitch stops, the colours keep running, and the
        // mark draws in and dims for a breath, as the chain does for the
        // ticket. Held drawn in until the hit.
        wrap.classList.remove('logo-glitching');
        windUp = wrap.animate(
          [
            { transform: 'scale(1)', filter: 'brightness(1)' },
            { transform: `scale(${DRAWN})`, filter: 'brightness(0.5)' },
          ],
          { duration: SLAM_WIND_MS, easing: SLAM_WIND_EASING, fill: 'forwards' }
        );
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      cleanWrap();
      if (step >= 0 && !landed) sendReveal({ phase: 'off' });
    };
  }, [chain, animate, hold]);

  // Opening sequence. Three beats: flash up and hold plain, in the off-white
  // the first card opens in, glitch through every chain colour, go away.
  useLayoutEffect(() => {
    const el = ref.current;
    const wrap = wrapRef.current;
    if (!glitch || !el || !wrap) return;
    const colors = CHAIN_PALETTE.map((c) => ({ rgb: hexToRgb(c.hex), glow: c.glow }));
    const css = (c: { rgb: number[] }) => `rgb(${c.rgb.join(', ')})`;
    paint(el, hexToRgb(PLAIN), SUBDUED_GLOW);
    wrap.classList.add('logo-flicker');
    let i = 0;
    const start = performance.now();
    const tick = () => {
      const t = performance.now() - start;
      if (t >= INTRO_FLASH_MS + INTRO_GLITCH_MS) {
        wrap.classList.remove('logo-glitching');
        wrap.classList.add('logo-gone');
        return;
      }
      if (t >= INTRO_FLASH_MS) {
        wrap.classList.add('logo-glitching');
        i += 1;
        const c = colors[i % colors.length];
        wrap.style.setProperty('--g1', css(colors[(i + 2) % colors.length]));
        wrap.style.setProperty('--g2', css(colors[(i + 4) % colors.length]));
        paint(el, c.rgb, c.glow);
      }
    };
    const id = setInterval(tick, 105);
    return () => clearInterval(id);
  }, [glitch]);

  return (
    <div ref={wrapRef} className="logo-wrap" aria-hidden="true">
      <svg
        ref={ref}
        className="logo"
        viewBox="0 0 200 120"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          {/* Scanlines, laid over the strokes only. */}
          <pattern
            id="hl-scan"
            width="4"
            height="4"
            patternUnits="userSpaceOnUse"
          >
            <rect width="4" height="4" fill="white" />
            <rect width="4" height="1.5" y="2.5" fill="black" opacity="0.55" />
          </pattern>
          <mask id="hl-scanmask">
            <rect width="200" height="120" fill="url(#hl-scan)" />
          </mask>
        </defs>

        <g
          mask="url(#hl-scanmask)"
          stroke="currentColor"
          strokeWidth="14"
          strokeLinecap="butt"
          strokeLinejoin="round"
        >
          {/* left link, open toward the middle */}
          <path d="M86 25 H58 A25 25 0 0 0 33 50 V70 A25 25 0 0 0 58 95 H86" />
          {/* right link, mirrored */}
          <path d="M114 25 H142 A25 25 0 0 1 167 50 V70 A25 25 0 0 1 142 95 H114" />
          {/* the bar that makes them one chain */}
          <path d="M79 60 H121" />
        </g>
      </svg>
    </div>
  );
}
