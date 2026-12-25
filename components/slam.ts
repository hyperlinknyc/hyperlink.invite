// The slam, as both of its moments share it: the ticket hitting the chain bar
// (ChainBar.tsx) and the chain's colour landing on the mark (Logo.tsx). One
// wind-up, one jolt, one flash, one thud, so the two read as the same kind of
// event. Browser-only: nothing here runs at import time.

/** The wind-up: drawn in and dimmed for a breath before the hit. */
export const SLAM_WIND_MS = 420;
/** Slow to start, gathering into the hit. */
export const SLAM_WIND_EASING = 'cubic-bezier(0.55, 0, 0.9, 0.45)';

/** The jolt through everything on screen, card and all. */
export function jolt(el: Element | null | undefined, delay = 0): Animation | undefined {
  if (typeof el?.animate !== 'function') return undefined;
  return el.animate(
    [
      { transform: 'none' },
      { transform: 'translate(-7px, 5px)', offset: 0.08 },
      { transform: 'translate(6px, -4px)', offset: 0.2 },
      { transform: 'translate(-4px, 3px)', offset: 0.34 },
      { transform: 'translate(3px, -2px)', offset: 0.5 },
      { transform: 'translate(-1px, 1px)', offset: 0.7 },
      { transform: 'none' },
    ],
    { duration: 600, delay, easing: 'ease-out' }
  );
}

/**
 * The screen flashing in `tint`, brightest at (x, y) in viewport px. Unseen
 * until it fires. The caller takes `el` away once it is over.
 */
export function flash(
  x: number,
  y: number,
  tint: string,
  delay = 0
): { el: HTMLElement; anim: Animation } {
  const el = document.createElement('div');
  el.className = 'cb-flash';
  el.style.background = `radial-gradient(circle at ${x}px ${y}px, ${tint} 0%, color-mix(in srgb, ${tint} 35%, transparent) 22%, transparent 70%)`;
  document.body.appendChild(el);
  const anim = el.animate([{ opacity: 0 }, { opacity: 0.55, offset: 0.06 }, { opacity: 0 }], {
    duration: 900,
    delay,
    easing: 'ease-out',
    fill: 'backwards',
  });
  return { el, anim };
}

/** A thud in the hand, where the phone can. */
export function thud(): void {
  try {
    navigator.vibrate?.([40, 30, 110]);
  } catch {
    // Not everywhere, and never required.
  }
}

// ── the colour reveal, beat by beat ──────────────────────────────────
// The mark (Logo.tsx) keeps the reveal's clock; the chain bar above the card
// (ChainBar.tsx), when there is one, follows it: the same colours, the same
// wind-up, the hit on the same frame. Told by event rather than props,
// because the two sit in different parts of the page and the mark's clock
// is its own (time on screen only).

/**
 *  step   the run shows this colour now
 *  wind   the wind-up starts: the hit is SLAM_WIND_MS away
 *  hit    the slam, onto this colour — the guest's chain's
 *  off    the reveal stopped short of the hit (the card was left)
 */
export type RevealBeat =
  | { phase: 'step'; hex: string }
  | { phase: 'wind' }
  | { phase: 'hit'; hex: string }
  | { phase: 'off' };

const REVEAL = 'hl:reveal';

export function sendReveal(beat: RevealBeat): void {
  window.dispatchEvent(new CustomEvent<RevealBeat>(REVEAL, { detail: beat }));
}

/** Listen for the reveal's beats. Returns the way to stop listening. */
export function onReveal(fn: (beat: RevealBeat) => void): () => void {
  const h = (e: Event) => fn((e as CustomEvent<RevealBeat>).detail);
  window.addEventListener(REVEAL, h);
  return () => window.removeEventListener(REVEAL, h);
}

/** The yes: the screen flashes, a ring goes out and everything on it jolts,
 *  `delay` ms from now (the music's next beat). Takes itself away. */
export function acceptSlam(delay: number): void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const tint = '#e6e6e3';
  const x = window.innerWidth / 2;
  const y = window.innerHeight / 2;
  const gone = (el: HTMLElement, anim: Animation) => {
    const off = () => el.remove();
    anim.finished.then(off, off);
  };
  const f = flash(x, y, tint, delay);
  gone(f.el, f.anim);
  const ring = document.createElement('span');
  ring.className = 'logo-shock';
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  ring.style.color = tint;
  document.body.appendChild(ring);
  gone(
    ring,
    ring.animate(
      [
        { transform: 'translate(-50%, -50%) scale(0.5)', opacity: 1 },
        { transform: 'translate(-50%, -50%) scale(9)', opacity: 0 },
      ],
      { duration: 760, delay, easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)', fill: 'backwards' }
    )
  );
  jolt(document.querySelector('.log'), delay);
  setTimeout(thud, delay);
}
