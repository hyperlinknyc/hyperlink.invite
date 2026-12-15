'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { ChainColor } from '@/lib/config';
import { Logo } from './Logo';

// One visual line of terminal output, built from spans so parts of a line
// can be links or tappable [ACTIONS].
export type Span = { t: string; href?: string; act?: string; cls?: string };
/** `logo: true` renders the mark instead of text — it has no characters, so
 *  it appears at once and takes the paragraph beat that follows a blank. */
export type Line = {
  spans: Span[];
  cls?: string;
  logo?: boolean;
  /** Logo only: the chain colour it settles on, and whether it travels there
   *  from the brand green or simply starts there. */
  chain?: ChainColor;
  animate?: boolean;
  /** Logo only: ms it holds the brand green before it moves. */
  hold?: number;
  /** Logo only: play the power-on flash-and-glitch as it appears. */
  glitch?: boolean;
  /** Logo only: called once it has reached the chain colour. */
  onSettled?: () => void;
  /** Inline colour for the whole line. Only the chain label uses it. */
  color?: string;
  /** Not a line: hold here until this resolves. Tapping does not cut it short
   *  — it is the logo's moment, and the label must not land before it ends. */
  wait?: Promise<void>;
};

export const L = (t: string, cls?: string): Line => ({ spans: [{ t }], cls });
export const BLANK: Line = { spans: [{ t: '' }] };
export const LOGO: Line = { spans: [{ t: '' }], logo: true };
export const GLITCH_LOGO: Line = { spans: [{ t: '' }], logo: true, glitch: true };

/** Where a first-time guest is in the flow: step n of total. */
export type Progress = { step: number; total: number };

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
  const [done, setDone] = useState<Line[]>([]);
  const [current, setCurrent] = useState<{ line: Line; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const skipRef = useRef(false);

  const sleep = (ms: number) =>
    new Promise<void>((r) => setTimeout(r, ms));

  /** Append lines with a typewriter reveal. Resolves when finished. */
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

  const typeLines = useCallback(async (lines: Line[]) => {
    setBusy(true);
    skipRef.current = false;
    for (const line of lines) {
      if (line.wait) {
        await line.wait;
        continue;
      }
      const total = line.spans.reduce((a, s) => a + s.t.length, 0);
      if (total > 0 && !skipRef.current) {
        for (let n = 1; n <= total; n++) {
          if (skipRef.current) break;
          setCurrent({ line, n });
          await sleep(CHAR_MS + Math.random() * CHAR_JITTER_MS);
        }
      }
      setCurrent(null);
      setDone((d) => [...d, line]);
      if (!skipRef.current) {
        // A blank line is a paragraph break; hold there, not on every line.
        await sleep(total === 0 ? PARA_PAUSE_MS : LINE_PAUSE_MS);
      }
    }
    setBusy(false);
  }, []);

  /** Append lines instantly (no animation). */
  const print = useCallback((lines: Line[]) => setDone((d) => [...d, ...lines]), []);
  /** Fast-forward the current batch (tap-to-skip). */
  const skip = useCallback(() => {
    skipRef.current = true;
  }, []);

  return { done, current, busy, typeLines, print, skip };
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

export function Screen({
  done,
  current,
  inputLine,
  hint,
  progress,
  onAct,
  onTap,
  onSubmit,
  children,
  freeze = false,
}: {
  done: Line[];
  current: { line: Line; n: number } | null;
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
  children?: React.ReactNode;
  /** Stop following the output. Set while a form is on screen: the guest is
   *  filling something in, not reading, and anything that changes the log's
   *  height — a payment iframe loading its tabs, a validation message — would
   *  otherwise pull the view to the bottom mid-keystroke. */
  freeze?: boolean;
}) {
  const logRef = useRef<HTMLDivElement>(null);
  // ── following the output, without fighting the reader ─────────────
  //
  // Three things can move this log: the copy printing, the guest dragging,
  // and iOS carrying that drag on as momentum after the finger is gone. The
  // first must never fight the other two, which is the whole problem here —
  // writing scrollTop on every printed character while a flick is still
  // settling is what reads as glitchy.
  //
  // So auto-scroll is suppressed for as long as the guest is touching the
  // screen OR the view is still moving under them, and only resumes once
  // scrolling has been quiet for a moment. Then the decision is made once,
  // from where they actually ended up: at the bottom, follow again; anywhere
  // above it, leave them there.
  const stickRef = useRef(true);
  /** A finger is on the screen. */
  const holdRef = useRef(false);
  /** The scroll event we are about to cause ourselves — not the guest. */
  const selfScrollRef = useRef(false);
  /** The view is moving under the guest: a drag, or momentum after it. */
  const movingRef = useRef(false);
  const idleRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** How long the view must be still before we call the scroll finished. */
  const SETTLE_MS = 180;
  /**
   * Within this far of the end counts as "at the bottom", and following
   * resumes. Deliberately about one line rather than four: anything looser
   * and letting go while reading your way down the last stretch hands the
   * view back and pulls you the rest of the way, which is the yank this
   * whole arrangement exists to avoid. Land on the end and it follows; stop
   * short of it and you keep the view.
   */
  const AT_END_PX = 24;

  const follow = () => {
    const el = logRef.current;
    if (!el) return;
    if (freeze) return;
    if (!stickRef.current || holdRef.current || movingRef.current) return;
    // Already there: assigning anyway is a redundant write every character,
    // and on iOS a redundant write mid-settle is visible as a stutter.
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 1) return;
    selfScrollRef.current = true;
    el.scrollTop = el.scrollHeight;
  };

  /** Scrolling has stopped. Decide once, from where they actually are. */
  const settle = () => {
    idleRef.current = null;
    movingRef.current = false;
    const el = logRef.current;
    if (el) {
      stickRef.current =
        el.scrollHeight - el.scrollTop - el.clientHeight < AT_END_PX;
    }
    follow();
  };

  const waitForStillness = () => {
    if (idleRef.current) clearTimeout(idleRef.current);
    idleRef.current = setTimeout(settle, SETTLE_MS);
  };

  const onScroll = () => {
    // Our own catch-up scroll is not the guest moving the view.
    if (selfScrollRef.current) {
      selfScrollRef.current = false;
      return;
    }
    movingRef.current = true;
    waitForStillness();
  };

  // Typing means they are back in the conversation, so follow again.
  useEffect(() => {
    stickRef.current = true;
  }, [inputLine?.value]);

  // Leaving a form hands the view back, but from wherever the guest left it
  // rather than snapping to the end.
  useEffect(() => {
    if (freeze) stickRef.current = false;
  }, [freeze]);

  useEffect(() => () => {
    if (idleRef.current) clearTimeout(idleRef.current);
  }, []);

  // ── holding still to read ──────────────────────────────────────────
  // A finger resting on the screen is someone reading, so the output stops
  // moving under them until it lifts — and then until whatever they flicked
  // has come to rest, rather than snatching the view back mid-momentum.
  const pressAtRef = useRef(0);
  const longPressRef = useRef(false);
  const HOLD_MS = 250;

  const startPress = () => {
    holdRef.current = true;
    longPressRef.current = false;
    pressAtRef.current = Date.now();
    if (idleRef.current) clearTimeout(idleRef.current);
  };
  const endPress = () => {
    if (!holdRef.current) return;
    longPressRef.current = Date.now() - pressAtRef.current > HOLD_MS;
    holdRef.current = false;
    // Not settle() directly: a flick keeps moving after the finger is gone,
    // and deciding now would hand the view back while it is still travelling.
    waitForStillness();
  };

  useEffect(follow);

  // Track the visual viewport so the terminal shrinks above the on-screen
  // keyboard instead of hiding the prompt behind it.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
      follow();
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
  }, []);

  return (
    <div
      className="crt"
      onPointerDown={startPress}
      onPointerUp={endPress}
      onPointerCancel={endPress}
      onPointerLeave={endPress}
      onClick={() => {
        // A long press is someone reading, not someone asking to skip ahead.
        if (longPressRef.current) {
          longPressRef.current = false;
          return;
        }
        onTap?.();
      }}
    >
      {progress && <ProgressStrip {...progress} />}
      <div className="log" ref={logRef} onScroll={onScroll}>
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
      </div>
    </div>
  );
}
