'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Logo } from './Logo';

import { BLANK, GLITCH_LOGO, L, LOGO, type Line, type Progress, type Span } from './lines';

export { BLANK, GLITCH_LOGO, L, LOGO };
export type { Line, Progress, Span };

/** Rough seconds left, by how many steps remain (this one included). */
const SECS_LEFT = [0, 10, 25, 40, 50];

/**
 * The pinned strip above the log. Steps are counted, not timed, so the bar
 * never moves backwards; the time is a fixed rough guess per step.
 */
function ProgressStrip({ step, total }: Progress) {
  const left = SECS_LEFT[Math.min(total - step + 1, SECS_LEFT.length - 1)];
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label="Invitation progress"
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={step}
      aria-valuetext={`Step ${step} of ${total}, about ${left} seconds left`}
    >
      <span className="progress-segs" aria-hidden="true">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`seg${i < step ? ' on' : ''}${i === step - 1 ? ' now' : ''}`} />
        ))}
      </span>
      <span className="progress-text" aria-hidden="true">
        <span>{`STEP ${step} OF ${total}`}</span>
        <span className="dim">{`~${left} SEC LEFT`}</span>
      </span>
    </div>
  );
}

export function useTypewriter() {
  const [done, setDoneState] = useState<Line[]>([]);
  const [current, setCurrent] = useState<{ line: Line; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  /** Bumped by clear(). The Screen keys the card on it, so a new card is a
   *  fresh mount — its fade-in plays, and nothing (a logo mid-animation
   *  included) carries over from the card before. */
  const [cardId, setCardId] = useState(0);
  const skipRef = useRef(false);
  /** Which card a typing loop belongs to. A loop whose card has been cleared
   *  stops where it is rather than typing onto the next one. */
  const genRef = useRef(0);
  /** `done` as of the last update, readable outside a render. */
  const doneRef = useRef<Line[]>([]);

  const setDone = useCallback((next: (d: Line[]) => Line[]) => {
    doneRef.current = next(doneRef.current);
    setDoneState(doneRef.current);
  }, []);

  const sleep = (ms: number) =>
    new Promise<void>((r) => setTimeout(r, ms));

  /**
   * Pacing. Characters land quickly — the reveal should feel like a machine
   * printing, not like waiting on someone to type. The rhythm comes instead
   * from a real beat at each blank line, which gives the eye somewhere to
   * rest and lets a paragraph be read before the next one starts.
   */
  const CHAR_MS = 5; // base per character
  const CHAR_JITTER_MS = 7; // keeps it from sounding mechanical
  const LINE_PAUSE_MS = 22; // between lines inside a paragraph
  const PARA_PAUSE_MS = 480; // at a blank line: one paragraph, one breath

  /** Append lines with a typewriter reveal. Resolves when finished, or as
   *  soon as the card it was typing onto has been cleared. */
  const typeLines = useCallback(async (lines: Line[]) => {
    const gen = genRef.current;
    const stale = () => genRef.current !== gen;
    setBusy(true);
    skipRef.current = false;
    for (const line of lines) {
      if (stale()) return;
      if (line.wait) {
        await line.wait;
        continue;
      }
      const total = line.spans.reduce((a, s) => a + s.t.length, 0);
      if (total > 0 && !skipRef.current) {
        for (let n = 1; n <= total; n++) {
          if (skipRef.current || stale()) break;
          setCurrent({ line, n });
          await sleep(CHAR_MS + Math.random() * CHAR_JITTER_MS);
        }
      }
      if (stale()) return;
      setCurrent(null);
      setDone((d) => [...d, line]);
      if (!skipRef.current) {
        // A blank line is a paragraph break; hold there, not on every line.
        await sleep(total === 0 ? PARA_PAUSE_MS : LINE_PAUSE_MS);
      }
    }
    if (!stale()) setBusy(false);
  }, [setDone]);

  /** Append lines instantly (no animation). */
  const print = useCallback(
    (lines: Line[]) => setDone((d) => [...d, ...lines]),
    [setDone]
  );
  /** Fast-forward the current batch (tap-to-skip). */
  const skip = useCallback(() => {
    skipRef.current = true;
  }, []);
  /** Empty the screen for the next card, stopping anything still typing. */
  const clear = useCallback(() => {
    genRef.current++;
    skipRef.current = false;
    setDone(() => []);
    setCurrent(null);
    setBusy(false);
    setCardId((c) => c + 1);
  }, [setDone]);
  /** Drop everything after the first n lines of this card. */
  const truncate = useCallback(
    (n: number) => setDone((d) => (d.length > n ? d.slice(0, n) : d)),
    [setDone]
  );
  /** How many lines the card holds right now. */
  const count = useCallback(() => doneRef.current.length, []);

  return { done, current, busy, cardId, typeLines, print, skip, clear, truncate, count };
}

function SpanView({ s, onAct }: { s: Span; onAct?: (act: string) => void }) {
  if (s.href) {
    // sms:/tel: must navigate in place. Handing them to a new tab leaves the
    // browser with a blank page it cannot route, and nothing opens at all.
    const external = /^https?:/i.test(s.href);
    return (
      <a
        className={s.cls}
        href={s.href}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        onClick={(e) => e.stopPropagation()}
      >
        {s.t}
      </a>
    );
  }
  if (s.act) {
    return (
      <span
        className={`act tap ${s.cls ?? ''}`}
        role="button"
        tabIndex={0}
        onClick={(e) => {
          e.stopPropagation();
          onAct?.(s.act!);
        }}
      >
        {s.t}
      </span>
    );
  }
  return <span className={s.cls}>{s.t}</span>;
}

function LineView({
  line,
  upto,
  cursor,
  onAct,
}: {
  line: Line;
  upto?: number;
  cursor?: boolean;
  onAct?: (act: string) => void;
}) {
  const spans: React.ReactNode[] = [];
  let left = upto ?? Infinity;
  for (let i = 0; i < line.spans.length && left > 0; i++) {
    const s = line.spans[i];
    const t = s.t.slice(0, left);
    left -= t.length;
    spans.push(<SpanView key={i} s={{ ...s, t }} onAct={onAct} />);
  }
  return (
    <div
      className={`line ${line.cls ?? ''}`}
      style={line.color ? { color: line.color } : undefined}
    >
      {spans}
      {cursor && <span className="cursor" />}
    </div>
  );
}

/** Moving further than this between press and release is a drag, not a tap. */
const TAP_SLOP_PX = 10;
/** How far a card must travel, or how fast, before letting go throws it. */
const FLING_PX = 90;
const FLING_VELOCITY = 0.6; // px per ms
/** Sideways before it counts as a drag at all; vertical wins otherwise. */
const DRAG_START_PX = 8;
/** A decision card is never flicked: it must be carried this far, past the
 *  point where its stamp locks in, and let go there. Short of it, it comes
 *  back — so a stray flick while scrolling cannot answer for the guest. */
const DECIDE_PX = 120;

export type SwipeDir = 'left' | 'right';
/** What letting go of a card does, by direction. A direction left out snaps
 *  the card back. `stamps` are the words that rise on the card as it is
 *  dragged that way — the decision card's ACCEPT and DECLINE. */
export type Swipe = {
  /** Return false to keep the card where it is (it springs back) — for an
   *  answer that changes the card rather than replacing it. */
  left?: () => void | boolean;
  right?: () => void | boolean;
  stamps?: { left?: string; right?: string };
  /** Shown under the card in place of the generic hint. */
  hint?: string;
  /** In place of "TAP OR SWIPE TO CONTINUE", keeping the arrow. */
  label?: string;
};

/** A phone is tapped and swiped; a computer is clicked and dragged. Read
 *  once: no device changes pointer mid-invitation. */
const COARSE =
  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
export const TAP_WORD = COARSE ? 'TAP' : 'CLICK';
export const SWIPE_WORD = COARSE ? 'SWIPE' : 'DRAG';

/** The one-time swipe nudge has been shown on this page. */
let nudgedOnce = false;

export function Screen({
  done,
  current,
  cardId,
  inputLine,
  hint,
  progress,
  onAct,
  onTap,
  onSubmit,
  children,
  ghost,
  freeze = false,
  more = false,
  onBack,
  leaving = null,
  arrive = 'glow',
  demo = false,
  banner,
  swipe = null,
}: {
  done: Line[];
  current: { line: Line; n: number } | null;
  /** Changes once per card. Keys the card, so each one mounts fresh. */
  cardId: number;
  /** When non-null, render an input line: prompt + typed value + cursor. */
  inputLine: { prompt: string; value: string } | null;
  /** Shown under the input line when the guest may not realise they can type. */
  hint?: string | null;
  /** First-time path only. Null for returning guests and dead ends. */
  progress?: Progress | null;
  onAct?: (act: string) => void;
  onTap?: () => void;
  /** Tapped confirm. iOS numeric keypads have no return key, so a visible
   *  control is the only way to submit a phone number or the last-4 code. */
  onSubmit?: () => void;
  /** Rendered inside the card, after its lines: the ticket form. */
  children?: React.ReactNode;
  /** The hidden input. Rendered outside the card on purpose: the card is
   *  keyed and animated, and the input must never be remounted or hidden, or
   *  iOS takes the keyboard away. */
  ghost?: React.ReactNode;
  /** Stop scrolling the view for the guest. Set while a form is on screen. */
  freeze?: boolean;
  /** The card has finished and a tap moves on. */
  more?: boolean;
  /** Present only on the cards that can go back. */
  onBack?: (() => void) | null;
  /** The card is on its way out, and which way. */
  leaving?: SwipeDir | 'fade' | null;
  /** How the next card comes in: with the phosphor glow, or quietly (a
   *  change of state within one step, or a card already read). */
  arrive?: 'glow' | 'soft';
  /** The sandbox: an amber edge round every card. */
  demo?: boolean;
  /** Lines pinned under the progress strip, outside the card. */
  banner?: Line[] | null;
  /** The card can be thrown. Null on cards that take typing or a form. */
  swipe?: Swipe | null;
}) {
  const logRef = useRef<HTMLDivElement>(null);
  const enterAtRef = useRef(0);

  // ── scrolling ──────────────────────────────────────────────────────
  // Each card opens at the top; the only time the view moves on its own is
  // to keep the line being typed into visible.
  const freezeRef = useRef(freeze);
  freezeRef.current = freeze;
  const inputRef = useRef(inputLine);
  inputRef.current = inputLine;

  const showInput = () => {
    const el = logRef.current;
    if (!el || freezeRef.current || !inputRef.current) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 1) return;
    el.scrollTop = el.scrollHeight;
  };

  useLayoutEffect(() => {
    if (logRef.current) logRef.current.scrollTop = 0;
  }, [cardId]);

  useEffect(showInput, [inputLine !== null, inputLine?.value, done.length, hint]);

  // Track the visual viewport so the terminal shrinks above the on-screen
  // keyboard instead of hiding the prompt behind it.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
      showInput();
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      document.documentElement.style.removeProperty('--vvh');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── the card in the hand ──────────────────────────────────────────
  //
  // A finger on the card can do three things: tap it (move on), hold it
  // (reading, so nothing happens), or drag it sideways. Dragged far or fast
  // enough it is thrown, as a dating app throws a face; short of that it
  // springs back. Vertical movement is left to the browser, so a long card
  // still scrolls.
  const pressRef = useRef<{ x: number; y: number; at: number; id: number } | null>(null);
  const notTapRef = useRef(false);
  const draggingRef = useRef(false);
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [thrown, setThrown] = useState<SwipeDir | null>(null);
  const [peek, setPeek] = useState<SwipeDir | null>(null);
  const HOLD_MS = 250;
  const deciding = !!swipe?.stamps;
  const armedRef = useRef(false);

  // A new card starts in the middle, untouched.
  useLayoutEffect(() => {
    setDx(0);
    setDragging(false);
    setThrown(null);
    setPeek(null);
    draggingRef.current = false;
    armedRef.current = false;
  }, [cardId]);

  // Before the guest answers, the decision card shows them which way is
  // which: it leans right under its yes stamp, then left under its no, then
  // settles. Once per card, after it has finished typing, and not at all for
  // reduced motion (the coloured directions under the card still say it).
  const peekedRef = useRef(-1);
  const typed = current === null;
  useEffect(() => {
    if (!deciding || !typed || peekedRef.current === cardId) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    peekedRef.current = cardId;
    const steps: [number, SwipeDir | null][] = [
      [450, 'right'],
      [1350, null],
      [1750, 'left'],
      [2650, null],
    ];
    const timers = steps.map(([ms, dir]) => window.setTimeout(() => setPeek(dir), ms));
    return () => {
      timers.forEach(clearTimeout);
      setPeek(null);
    };
  }, [deciding, typed, cardId]);

  // Guests tapped every reading card and never found the swipe. The first
  // reading card that finishes typing leans over and back once, as if
  // nudged, so the card reads as something that moves. Once per visit.
  useEffect(() => {
    if (deciding || !typed || !more || !swipe || nudgedOnce) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    nudgedOnce = true;
    const timers = [
      window.setTimeout(() => setPeek('right'), 500),
      window.setTimeout(() => setPeek(null), 1150),
    ];
    return () => {
      timers.forEach(clearTimeout);
      setPeek(null);
    };
  }, [deciding, typed, more, swipe, cardId]);

  const startPress = (e: React.PointerEvent) => {
    pressRef.current = { x: e.clientX, y: e.clientY, at: Date.now(), id: e.pointerId };
    notTapRef.current = false;
    draggingRef.current = false;
    setPeek(null);
  };
  const movePress = (e: React.PointerEvent) => {
    const p = pressRef.current;
    if (!p || p.id !== e.pointerId || !swipe || thrown) return;
    const mx = e.clientX - p.x;
    const my = e.clientY - p.y;
    if (!draggingRef.current) {
      if (Math.abs(mx) < DRAG_START_PX || Math.abs(mx) < Math.abs(my) * 1.5) return;
      draggingRef.current = true;
      setDragging(true);
    }
    setDx(mx);
    // The stamp locking in is felt as well as seen, where the phone can.
    const armed = deciding && Math.abs(mx) >= DECIDE_PX && !!swipe[mx > 0 ? 'right' : 'left'];
    if (armed && !armedRef.current) navigator.vibrate?.(12);
    armedRef.current = armed;
  };
  const endPress = (e: React.PointerEvent) => {
    const p = pressRef.current;
    if (!p) return;
    pressRef.current = null;
    const mx = e.clientX - p.x;
    const my = e.clientY - p.y;
    const ms = Math.max(1, Date.now() - p.at);
    notTapRef.current = ms > HOLD_MS || Math.hypot(mx, my) > TAP_SLOP_PX;
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    const dir: SwipeDir = mx > 0 ? 'right' : 'left';
    const act = swipe?.[dir];
    armedRef.current = false;
    const far = deciding
      ? Math.abs(mx) >= DECIDE_PX
      : Math.abs(mx) > FLING_PX || Math.abs(mx) / ms > FLING_VELOCITY;
    if (act && far) {
      setThrown(dir);
      if (act() === false) {
        setThrown(null);
        setDx(0);
      }
    } else {
      setDx(0);
    }
  };
  const cancelPress = () => {
    // The browser took the gesture over (a scroll): it was not a tap.
    if (pressRef.current) notTapRef.current = true;
    pressRef.current = null;
    if (draggingRef.current) {
      draggingRef.current = false;
      setDragging(false);
      setDx(0);
    }
    armedRef.current = false;
  };

  const out = thrown ?? (leaving === 'left' || leaving === 'right' ? leaving : null);
  const transform = out
    ? `translateX(${out === 'right' ? 130 : -130}vw) rotate(${out === 'right' ? 18 : -18}deg)`
    : dx
      ? `translateX(${dx}px) rotate(${dx / 22}deg)`
      : peek
        ? `translateX(${peek === 'right' ? 26 : -26}px) rotate(${peek === 'right' ? 1.6 : -1.6}deg)`
        : undefined;
  const leanDir: SwipeDir | null = dx ? (dx > 0 ? 'right' : 'left') : peek;
  const stamp =
    swipe?.stamps && leanDir ? { dir: leanDir, word: swipe.stamps[leanDir] } : null;
  // While carried, the stamp is a faint outline until the card is far enough
  // to answer; then it locks in solid. Letting go short of that is no answer.
  const armed = !!stamp && !!dx && Math.abs(dx) >= DECIDE_PX && !!swipe?.[stamp.dir];
  const stampOpacity = dx ? (armed ? 1 : 0.25 + 0.45 * Math.min(1, Math.abs(dx) / DECIDE_PX)) : 0.9;
  const swipeable = !!swipe && (!!swipe.left || !!swipe.right);

  return (
    <div
      className={`crt${demo ? ' demo' : ''}`}
      onPointerDown={startPress}
      onPointerMove={movePress}
      onPointerUp={endPress}
      onPointerCancel={cancelPress}
      onClick={() => {
        if (notTapRef.current) {
          notTapRef.current = false;
          return;
        }
        onTap?.();
      }}
    >
      {progress && <ProgressStrip {...progress} />}
      {banner && banner.length > 0 && (
        <div className="banner">
          {banner.map((line, i) => (
            <LineView key={i} line={line} />
          ))}
        </div>
      )}
      <div className="log" ref={logRef}>
        {/* Nothing until the first card: an empty card is a bare outlined
            bar, and it showed for a beat before the invitation screen. */}
        {cardId > 0 && (
        <div className={`deck${swipeable ? ' stacked' : ''}${swipe?.stamps ? ' decision' : ''}`}>
          <div className="stack s2" aria-hidden="true" />
          <div className="stack s1" aria-hidden="true" />
          <div
            key={cardId}
            className={`card arrive-${arrive}${leaving === 'fade' ? ' out' : ''}${
              out ? ' thrown' : ''
            }${dragging ? ' dragging' : ''}${peek && !dx ? ' peeking' : ''}`}
            style={transform ? { transform } : undefined}
          >
            {stamp?.word && (
              <div
                className={`stamp stamp-${stamp.dir}${armed ? ' armed' : ''}${dx ? '' : ' preview'}`}
                style={{ opacity: stampOpacity }}
                aria-hidden="true"
              >
                {stamp.word}
              </div>
            )}
            {onBack && (
              <div className="line back">
                <span
                  className="act dim"
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation();
                    onBack();
                  }}
                >
                  {'[ ‹ BACK ]'}
                </span>
              </div>
            )}
            {done.map((line, i) =>
              line.logo ? (
                <Logo
                  key={i}
                  chain={line.chain}
                  animate={line.animate}
                  hold={line.hold}
                  glitch={line.glitch}
                  onSettled={line.onSettled}
                />
              ) : (
                <LineView key={i} line={line} onAct={onAct} />
              )
            )}
            {current && <LineView line={current.line} upto={current.n} cursor />}
            {inputLine && (
              <div className="line live">
                <span>{inputLine.prompt}</span>
                <span>{inputLine.value}</span>
                <span className="cursor" />
                {onSubmit && (
                  <span
                    className="act enter-btn"
                    role="button"
                    // pointerdown + preventDefault keeps focus on the hidden input,
                    // so the keyboard does not flap shut on every tap. The click
                    // is the fallback for a browser that drops the pointerdown;
                    // whichever comes first sends it, once.
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      enterAtRef.current = Date.now();
                      onSubmit();
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (Date.now() - enterAtRef.current > 800) onSubmit();
                    }}
                  >
                    ENTER ↵
                  </span>
                )}
              </div>
            )}
            {inputLine && hint && <div className="line live-hint">{hint}</div>}
            {children}
            {(more || swipe?.hint || swipe?.stamps) && (
              <div className="more" role="note">
                {swipe?.stamps ? (
                  // Which way is which, in the stamps' own colours.
                  <span className="decide">
                    {swipe.stamps.left && <span className="decide-left">‹ {swipe.stamps.left}</span>}
                    <span className="decide-mid">{SWIPE_WORD}</span>
                    {swipe.stamps.right && <span className="decide-right">{swipe.stamps.right} ›</span>}
                  </span>
                ) : swipe?.hint ? (
                  swipe.hint
                ) : (
                  <>
                    <span className="more-label">
                      {swipe?.label ??
                        (swipeable ? `${TAP_WORD} OR ${SWIPE_WORD} TO CONTINUE` : `${TAP_WORD} TO CONTINUE`)}
                    </span>
                    <span className="more-arrow" aria-hidden="true">
                      ›
                    </span>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
        )}
        {ghost}
      </div>
    </div>
  );
}
