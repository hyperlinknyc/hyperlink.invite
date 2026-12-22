'use client';

import { useEffect, useRef, useState } from 'react';
import { INTRO_MS, Logo } from './Logo';

/** The steel opening: the mark flickers up as it always has, two steel chains
 *  swing in and slam onto it, and the hit sets off every chain colour. Played
 *  whole every time: the slam is the point. True black behind, so it sits on
 *  the page's own. Cached for a year (next.config.mjs): a new cut needs a new
 *  file name. */
const SRC = '/opening/steel-2.mp4';

/** How long the film gets to start before the drawn mark plays instead. */
const START_WAIT_MS = 800;

/** Slack past the film's own length before a stalled one is given up on. */
const STALL_MS = 700;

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
      const left = (v.duration || 3.1) - v.currentTime;
      timer = setTimeout(finish, left * 1000 + STALL_MS);
    };

    v.addEventListener('playing', playing);
    v.addEventListener('ended', finish);
    timer = setTimeout(drawn, START_WAIT_MS);
    // React does not write `muted` into the HTML, and phones only autoplay
    // a film they know is silent.
    v.muted = true;
    v.currentTime = 0;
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
