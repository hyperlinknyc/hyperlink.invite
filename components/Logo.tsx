'use client';

import { useLayoutEffect, useRef } from 'react';
import { CHAIN_PALETTE, type ChainColor } from '@/lib/config';
import { colorPath, cssColorToOklch, hexToOklch, hexToRgb, oklabDistance, oklchToRgb } from '@/lib/oklch';

/** How long the mark takes to travel from the accent to a chain colour. */
export const CHAIN_TRANSITION_MS = 1600;

/** How long it holds the accent once it appears, so the guest sees where
 *  the colour starts. Counted in time the page is actually on screen. This plus
 *  CHAIN_TRANSITION_MS is the whole reveal, 2s, and it is also how long a guest
 *  waits for the Instagram link, which prints only after the colour settles. */
export const CHAIN_HOLD_MS = 400;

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

// Sine in-out: it never rushes. A cubic spends most of the transition at the
// ends and then changes the colour in a sudden middle moment.
const easeInOut = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;

/**
 * The HYPERLINK mark: two chain links joined by a bar.
 *
 * Drawn as SVG rather than shipped as an image so it stays sharp on every
 * screen, weighs nothing, and takes its colour and glow from CSS. The
 * horizontal banding recreates the scanline texture of the original artwork.
 *
 * Given a chain, it holds the accent it finds for `hold`, then turns to that
 * chain's colour — once. `animate` false (reduced motion, or a guest coming
 * back to a screen they have already seen) starts it at the final colour with
 * no travel. `onSettled` fires when it reaches the final colour.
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
    const probe = document.createElement('span');
    probe.style.color = 'var(--green)';
    (wrapRef.current ?? document.body).appendChild(probe);
    const shown = getComputedStyle(probe).color;
    probe.remove();
    const from = cssColorToOklch(shown) ?? hexToOklch(PLAIN);
    const to = hexToOklch(chain.hex);
    // Already showing this colour (the accent had cycled onto it): no hue
    // to travel, so one brightness pulse over the same span instead.
    const pulse = oklabDistance(from, to) < 0.03;
    const path = colorPath(from, to);
    // Before the first frame, so the mark never shows its full glow for an
    // instant and then drops.
    paint(el, oklchToRgb(from), SUBDUED_GLOW);

    // Time only counts while the page is on screen. Frames stop in a hidden
    // tab, so the first one back reports a huge gap; capping each step keeps a
    // guest who tapped away to Instagram from returning to a finished change.
    let elapsed = 0;
    let last = -1;
    let raf = 0;
    const frame = (now: number) => {
      elapsed += last < 0 ? 0 : Math.min(now - last, 100);
      last = now;
      const t = Math.min(1, Math.max(0, elapsed - hold) / CHAIN_TRANSITION_MS);
      // Still holding: the subdued accent painted above stays as it is.
      if (t === 0) {
        raf = requestAnimationFrame(frame);
        return;
      }
      const k = easeInOut(t);
      const glow = SUBDUED_GLOW + (chain.glow - SUBDUED_GLOW) * k;
      if (pulse) {
        // Rises and falls with zero slope at both ends: eased in and out.
        const swell = (1 - Math.cos(2 * Math.PI * t)) / 2;
        paint(el, finalRgb, glow * (1 + 0.9 * swell), 1 + 0.35 * swell);
      } else {
        paint(el, oklchToRgb(path(k)), glow);
      }
      if (t < 1) raf = requestAnimationFrame(frame);
      else settle();
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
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
