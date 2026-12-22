'use client';

import { useEffect, useRef, useState } from 'react';
import { INTRO_MS, Logo } from './Logo';

/** The steel opening: the mark flickers up as it always has, two steel chains
 *  swing in and slam onto it, and the hit sets off every chain colour. Played
 *  whole every time: the slam is the point. True black behind, so it sits on
 *  the page's own. Cached for a year (next.config.mjs): a new cut needs a new
 *  file name. */
const SRC = '/opening/steel-3.mp4';

/** The same film as a moving picture, for a browser that refuses to start a
 *  video by itself (Low Power Mode, Safari's Auto-Play setting). Pictures are
 *  never refused. Only fetched when needed. */
const STILL_SRC = '/opening/steel-3.webp';
const FILM_MS = 3730;

/** How long the film gets to start before the drawn mark plays instead. */
const START_WAIT_MS = 1800;

/** Slack past the film's own length before a stalled one is given up on. */
const STALL_MS = 700;

/**
 * Mounted from the server's HTML, idle, so the film is already downloading
 * while the page's code loads. `run` starts it; `onDone` is called once, when
 * whatever played has finished. A browser that refuses it gets the same
 * film as a picture; a line too slow for either gets the drawn logo's
 * opening, so nobody is left on a black screen.
 */
export function Opening({ run, onDone }: { run: boolean; onDone: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const [show, setShow] = useState<'none' | 'film' | 'picture' | 'drawn'>('none');
  const [picture, setPicture] = useState<string | null>(null);
  const pictureShownRef = useRef<() => void>(() => {});

  useEffect(() => {
    const v = ref.current;
    if (!run || !v) return;
    let over = false;
    let timer: ReturnType<typeof setTimeout>;
    let state: 'waiting' | 'film' | 'picture' | 'drawn' = 'waiting';
    let url: string | null = null;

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
    // Refused: same film, as a picture. It gets the same time
    // to arrive, so a line too slow for it falls through to the drawn mark.
    const refused = async () => {
      if (over || state !== 'waiting') return;
      clearTimeout(timer);
      timer = setTimeout(drawn, START_WAIT_MS);
      try {
        const res = await fetch(STILL_SRC);
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        if (over || state !== 'waiting') return;
        // A fresh address each time, so it starts from its first frame.
        url = URL.createObjectURL(blob);
        pictureShownRef.current = () => {
          if (over || state !== 'waiting') return;
          state = 'picture';
          clearTimeout(timer);
          setShow('picture');
          timer = setTimeout(finish, FILM_MS);
        };
        setPicture(url);
      } catch {
        drawn();
      }
    };
    const playing = () => {
      if (over || state !== 'waiting') return;
      state = 'film';
      clearTimeout(timer);
      setShow('film');
      const left = (v.duration || 3.7) - v.currentTime;
      timer = setTimeout(finish, left * 1000 + STALL_MS);
    };

    v.addEventListener('playing', playing);
    v.addEventListener('ended', finish);
    timer = setTimeout(drawn, START_WAIT_MS);
    // React does not write `muted` into the HTML, and phones only autoplay
    // a film they know is silent.
    v.muted = true;
    v.currentTime = 0;
    v.play().catch(refused);

    return () => {
      over = true;
      clearTimeout(timer);
      v.pause();
      v.removeEventListener('playing', playing);
      v.removeEventListener('ended', finish);
      if (url) URL.revokeObjectURL(url);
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
      {picture && show !== 'drawn' && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          className={`opening${show === 'picture' ? ' on' : ''}`}
          src={picture}
          alt=""
          onLoad={() => pictureShownRef.current()}
          onError={() => setPicture(null)}
        />
      )}
      {show === 'drawn' && <Logo glitch />}
    </>
  );
}
