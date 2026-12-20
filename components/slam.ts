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
