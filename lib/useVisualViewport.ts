'use client';

import { useEffect } from 'react';

/**
 * Keep --vvh in step with the VISUAL viewport.
 *
 * iOS does not shrink the layout viewport for the on-screen keyboard, so a
 * `position: fixed` full-height element keeps its full height and the
 * keyboard simply covers the bottom of it. Anything down there — an input,
 * a button — becomes unreachable, and because the page itself does not
 * scroll there is no way to bring it back.
 *
 * Every screen built on .crt needs this, not just the guest terminal.
 */
export function useVisualViewportHeight(): void {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      // Leave no stale height behind: a value measured on this screen, with
      // this screen's keyboard open, would otherwise be inherited by the
      // next one, which has no listener to correct it.
      document.documentElement.style.removeProperty('--vvh');
    };
  }, []);
}
