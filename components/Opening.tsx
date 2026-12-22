'use client';

import { useEffect, useRef, useState } from 'react';
import { INTRO_MS, Logo } from './Logo';

/** The steel opening: the mark flickers up as it always has, two steel chains
 *  swing in and slam onto it, and the hit sets off every chain colour. True black behind, so it sits on the
 *  page's own. Cached for a year (next.config.mjs): a new cut needs a new
 *  file name. */
const SRC = '/opening/steel-1.mp4';

/** Where a guest who has seen it comes in: chain already locked, the last
 *  colours, out. There is a keyframe here, so the seek is instant. */
const REPEAT_FROM_S = 1.4;

/** How long the film gets to start before the drawn mark plays instead. */
const START_WAIT_MS = 800;

/** Slack past the film's own length before a stalled one is given up on. */
const STALL_MS = 700;

const SEEN_KEY = 'hl_opening_seen';

function seenBefore(): boolean {
  try {
    return !!(localStorage.getItem(SEEN_KEY) || localStorage.getItem('hl_session'));
  } catch {
    return false;
  }
}

/**
 * Mounted from the server's HTML, idle, so the film is already downloading
 * while the page's code loads. `run` starts it; `onDone` is called once, when
 * whatever played has finished. A phone that will not play it (Low Power
 * Mode refuses, a slow line has not got it yet) gets the drawn logo's
 * opening, so nobody is left on a black screen.
 */
export function Opening({ run, onDone }: { run: boolean; onDone: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const [show, setShow] = useState<'none' | 'film' | 'drawn'>('none');

  useEffect(() => {
    const v = ref.current;
    if (!run || !v) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    let state: 'waiting' | 'film' | 'drawn' = 'waiting';

    const finish = () => {
      if (over) return;
      over = true;
      clearTimeout(timer);
      v.pause();
      setShow('none');
      doneRef.current();
    };
    const drawn = () => {
      if (over || state !== 'waiting') return;
      state = 'drawn';
      clearTimeout(timer);
      v.pause();
      setShow('drawn');
      timer = setTimeout(finish, INTRO_MS);
    };
    const playing = () => {
      if (over || state !== 'waiting') return;
      state = 'film';
      clearTimeout(timer);
      setShow('film');
      try {
        localStorage.setItem(SEEN_KEY, '1');
      } catch {}
      const left = (v.duration || 2.6) - v.currentTime;
      timer = setTimeout(finish, left * 1000 + STALL_MS);
    };

    v.addEventListener('playing', playing);
    v.addEventListener('ended', finish);
    timer = setTimeout(drawn, START_WAIT_MS);
    // React does not write `muted` into the HTML, and phones only autoplay
    // a film they know is silent.
    v.muted = true;
    v.currentTime = seenBefore() ? REPEAT_FROM_S : 0;
    v.play().catch(drawn);

    return () => {
      over = true;
      clearTimeout(timer);
      v.pause();
      v.removeEventListener('playing', playing);
      v.removeEventListener('ended', finish);
    };
  }, [run]);

  return (
    <>
      <video
        ref={ref}
        className={`opening${show === 'film' ? ' on' : ''}`}
        src={SRC}
        muted
        playsInline
        preload="auto"
        disablePictureInPicture
        aria-hidden="true"
        tabIndex={-1}
      />
      {show === 'drawn' && <Logo glitch />}
    </>
  );
}
