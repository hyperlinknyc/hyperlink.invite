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
      <span className="progress-bar" aria-hidden="true">
        {'■'.repeat(step)}
        <span className="progress-off">{'□'.repeat(total - step)}</span>
      </span>
      <span aria-hidden="true">{`STEP ${step} OF ${total}`}</span>
      <span className="dim" aria-hidden="true">{`~${left} SEC LEFT`}</span>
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
/** A swipe right this far, and mostly sideways, goes back a card. */
const SWIPE_PX = 60;
/** Swipes that start this close to the left edge belong to the browser: iOS
 *  Safari and Instagram's webview both take them as back or close. */
const EDGE_PX = 24;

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
  fading = false,
  flash = false,
  demo = false,
  banner,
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
   *  keyed and faded, and the input must never be remounted or hidden, or
   *  iOS takes the keyboard away. */
  ghost?: React.ReactNode;
  /** Stop scrolling the view for the guest. Set while a form is on screen:
   *  the guest is filling something in, and a payment iframe loading its
   *  tabs must not pull the view about mid-keystroke. */
  freeze?: boolean;
  /** The card has finished and a tap moves on: show the ▼. */
  more?: boolean;
  /** Present only on the cards that can go back. */
  onBack?: (() => void) | null;
  /** The card is on its way out. */
  fading?: boolean;
  /** The brief phosphor flash between cards. */
  flash?: boolean;
  /** The sandbox: an amber outline round every card. */
  demo?: boolean;
  /** Lines pinned under the progress strip, outside the card. */
  banner?: Line[] | null;
}) {
  const logRef = useRef<HTMLDivElement>(null);

  // ── scrolling ──────────────────────────────────────────────────────
  //
  // The log used to follow every printed character, with a good deal of care
  // not to fight a guest dragging or a flick still settling. A card is short
  // and starts from an empty screen, so none of that is needed now: each card
  // opens at the top, and the only time the view moves on its own is to keep
  // the line being typed into visible — once the prompt is up, as they type,
  // and when the keyboard changes the height of the screen.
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
      // Leave no stale height behind. Navigating to another screen takes
      // this listener with it, so a height measured here — possibly with a
      // keyboard open — would otherwise be inherited by a screen with
      // nothing left to correct it.
      document.documentElement.style.removeProperty('--vvh');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── telling a tap from reading ────────────────────────────────────
  // A tap moves the card on, so it has to be a tap: a finger resting on the
  // screen is someone reading, and one that travelled is a scroll or a swipe.
  const pressRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const notTapRef = useRef(false);
  const HOLD_MS = 250;

  const startPress = (e: React.PointerEvent) => {
    pressRef.current = { x: e.clientX, y: e.clientY, at: Date.now() };
    notTapRef.current = false;
  };
  const endPress = (e: React.PointerEvent) => {
    const p = pressRef.current;
    if (!p) return;
    pressRef.current = null;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    notTapRef.current =
      Date.now() - p.at > HOLD_MS || Math.hypot(dx, dy) > TAP_SLOP_PX;
    if (
      onBack &&
      dx > SWIPE_PX &&
      Math.abs(dx) > 2 * Math.abs(dy) &&
      p.x > EDGE_PX
    ) {
      onBack();
    }
  };
  const cancelPress = () => {
    // The browser took the gesture over (a scroll): whatever it was, it was
    // not a tap.
    if (pressRef.current) notTapRef.current = true;
    pressRef.current = null;
  };

  return (
    <div
      className={`crt${demo ? ' demo' : ''}${flash ? ' flashing' : ''}`}
      onPointerDown={startPress}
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
        <div
          key={cardId}
          className={`card${fading ? ' out' : ''}`}
        >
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
                  className="act"
                  role="button"
                  tabIndex={0}
                  // pointerdown + preventDefault keeps focus on the hidden input,
                  // so the keyboard does not flap shut on every tap.
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onSubmit();
                  }}
                >
                  {'  [ENTER]'}
                </span>
              )}
            </div>
          )}
          {inputLine && hint && <div className="line live-hint">{hint}</div>}
          {children}
          {more && (
            <div className="line more" aria-label="Tap to continue">
              ▼
            </div>
          )}
        </div>
        {ghost}
      </div>
      <div className={`flash${flash ? ' on' : ''}`} aria-hidden="true" />
    </div>
  );
}
