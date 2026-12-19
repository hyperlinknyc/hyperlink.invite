'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Logo } from './Logo';

import {
  BLANK,
  GLITCH_LOGO,
  L,
  LOGO,
  type ChainBar,
  type Line,
  type Progress,
  type Span,
  type TicketView,
} from './lines';
import { chainBarLabel, countdown } from '@/app/cards';

export { BLANK, GLITCH_LOGO, L, LOGO };
export type { ChainBar, Line, Progress, Span, TicketView };

/** Seconds until `deadline`, ticking once a second while there is one. */
function useSecondsLeft(deadline: number | null): number | null {
  const left = () => (deadline === null ? null : Math.max(0, (deadline - Date.now()) / 1000));
  const [secs, setSecs] = useState(left);
  useEffect(() => {
    setSecs(left());
    if (deadline === null) return;
    const id = window.setInterval(() => {
      const now = left();
      setSecs(now);
      if (now === 0) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline]);
  return secs;
}

/**
 * The chain, just above the card: the people above the guest by first name,
 * the guest, and the people they get to bring — who fill in as they are
 * named. The guest's own link carries the time their code has left
 * until they accept, and their number after.
 *
 * Off-white and grey until the chain's colour is revealed on the last cards,
 * then every link turns that colour at once: the bar never gives it away.
 */
function ChainBarView({ bar }: { bar: ChainBar }) {
  const secs = useSecondsLeft(bar.you === null ? bar.deadline : null);
  const lit = bar.lit?.hex;
  type Node = { key: string; name: string; sub: string; kind: 'up' | 'you' | 'pick' | 'more' };
  const nodes: Node[] = [
    ...(bar.more ? [{ key: 'more', name: '', sub: '', kind: 'more' as const }] : []),
    ...bar.above.map((a, i) => ({
      key: `up${i}`,
      name: a.name,
      sub: `#${a.position}`,
      kind: 'up' as const,
    })),
    { key: 'you', name: 'YOU', sub: bar.you ? `#${bar.you}` : '', kind: 'you' as const },
    ...bar.picks.map((p, i) => ({
      key: `pick${i}`,
      name: p ? p.toUpperCase() : '?',
      sub: p ? 'INVITED' : 'YOUR PICK',
      kind: 'pick' as const,
    })),
  ];
  return (
    <div
      className={`chainbar${lit ? ' lit' : ''}${secs !== null ? ' timed' : ''}`}
      style={lit ? ({ '--chain': lit } as React.CSSProperties) : undefined}
      role="img"
      aria-label={chainBarLabel(bar, secs)}
    >
      <div className="cb-meta" aria-hidden="true">
        <span>YOUR CHAIN</span>
        {bar.open !== null && <span>{`${bar.open} OF ${bar.capacity} SPOTS LEFT`}</span>}
      </div>
      <div className="cb-row" aria-hidden="true">
        {nodes.map((n) => (
          <div
            key={n.key}
            className={`cb-node ${n.kind}${n.kind === 'pick' && n.name !== '?' ? ' named' : ''}`}
          >
            <span className="cb-top">
              {n.kind === 'you' && secs !== null && (
                <>
                  <span className="cb-clock" />
                  {countdown(secs)}
                </>
              )}
            </span>
            {n.kind === 'more' ? <span className="cb-dots">···</span> : <span className="cb-link" />}
            <span className="cb-name">{n.name}</span>
            <span className="cb-sub">{n.sub || '\u00a0'}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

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

/**
 * How a card's lines reach the screen. There is no typing any more: the card
 * pops up empty first, and then its words fade in, paragraph by paragraph, a
 * beat apart.
 * Character-by-character typing turned fifteen cards into a lot of waiting,
 * and a whole card at once with nothing to soften it read as a slide deck.
 * A soft glow, no movement, is the middle: it still feels lit from behind,
 * like the screen it is, and it is never fast or swimmy.
 */
/** The card comes up on its own first; its words start fading in this long
 *  after, once it has landed (the pop in globals.css takes this long). */
const CARD_LEAD_MS = 280;
/** Between one paragraph's glow and the next. */
const PARA_STEP_MS = 90;
/** Paragraphs after this many come in with the last one, so a long card is
 *  never still arriving while the guest is reading it. */
const PARA_STEPS_MAX = 5;
/** How long after the last paragraph starts the card counts as up: the
 *  CONTINUE button and the input line wait this long, so they arrive with
 *  the copy rather than ahead of it. */
const SETTLE_MS = 260;

const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export function useTypewriter() {
  const [done, setDoneState] = useState<Line[]>([]);
  /** Lines pinned to the foot of the card, under its input line: they stay
   *  below whatever the card adds as the guest answers. */
  const [foot, setFoot] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  /** Bumped by clear(). The Screen keys the card on it, so a new card is a
   *  fresh mount — its glow plays, and nothing (a logo mid-animation
   *  included) carries over from the card before. */
  const [cardId, setCardId] = useState(0);
  const skipRef = useRef(false);
  /** Which card a reveal belongs to. One whose card has been cleared stops
   *  where it is rather than landing on the next one. */
  const genRef = useRef(0);
  /** `done` as of the last update, readable outside a render. */
  const doneRef = useRef<Line[]>([]);
  /** Keys for revealed lines; see Line.uid. */
  const uidRef = useRef(0);
  /** Set by clear(): the next lines are the card's first, so they wait for
   *  the card to land. Anything added after (an answer, a read-back) is
   *  added to a card that is already up, and comes straight in. */
  const freshRef = useRef(false);

  const setDone = useCallback((next: (d: Line[]) => Line[]) => {
    doneRef.current = next(doneRef.current);
    setDoneState(doneRef.current);
  }, []);

  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  /**
   * Bring lines onto the card. Everything up to a `wait` lands at once, each
   * paragraph a beat after the one before; a `wait` (the mark settling on the
   * chain's colour) holds the rest back until it resolves, and they glow in
   * after it. Resolves once the lines have settled, or as soon as the card
   * has been cleared. A tap (skip) ends the settle early, never a wait.
   *
   * Still called typeLines: every step in the flow says what to show through
   * it, and none of them cares how it arrives.
   *
   * `foot` lines are added to the card's foot, under its input line, and
   * glow in after these.
   */
  const typeLines = useCallback(async (lines: Line[], o: { foot?: Line[] } = {}) => {
    const gen = genRef.current;
    const stale = () => genRef.current !== gen;
    setBusy(true);
    skipRef.current = false;
    let batch: Line[] = [];
    let para = 0;
    let last = 0;
    let lead = freshRef.current ? CARD_LEAD_MS : 0;
    freshRef.current = false;
    const flush = () => {
      if (!batch.length) return;
      const out = batch;
      batch = [];
      setDone((d) => [...d, ...out]);
    };
    const tag = (line: Line): Line => {
      const blank = !line.logo && !line.ticket && line.spans.every((sp) => sp.t === '');
      // The mark and the ticket bring their own entrance; text glows in.
      const enter =
        line.logo || line.ticket ? undefined : lead + Math.min(para, PARA_STEPS_MAX) * PARA_STEP_MS;
      if (enter !== undefined) last = Math.max(last, enter);
      if (blank) para++;
      return { ...line, enter, uid: ++uidRef.current };
    };
    for (const line of lines) {
      if (stale()) return;
      if (line.wait) {
        flush();
        await line.wait;
        if (stale()) return;
        // What follows the wait is its own moment: it starts from the top,
        // on a card that is long since up.
        para = 0;
        lead = 0;
        continue;
      }
      batch.push(tag(line));
    }
    flush();
    if (o.foot?.length && !stale()) {
      const pinned = o.foot.filter((l) => !l.wait).map(tag);
      setFoot((f) => [...f, ...pinned]);
    }
    if (!skipRef.current && !prefersReducedMotion()) {
      const until = Date.now() + last + SETTLE_MS;
      while (Date.now() < until && !skipRef.current && !stale()) await sleep(30);
    }
    if (!stale()) setBusy(false);
  }, [setDone]);

  /** Append lines instantly (no animation); `foot` as in typeLines. */
  const print = useCallback(
    (lines: Line[], o: { foot?: Line[] } = {}) => {
      const still = (l: Line) => ({ ...l, enter: undefined, uid: ++uidRef.current });
      setDone((d) => [...d, ...lines.map(still)]);
      if (o.foot?.length) setFoot((f) => [...f, ...o.foot!.map(still)]);
    },
    [setDone]
  );
  /**
   * Put new lines in the card's foot. A line that is already there, word for
   * word and link for link, stays as it is; one that changed (a link coming
   * alive) mounts fresh and glows in where it stands.
   */
  const refoot = useCallback((next: Line[]) => {
    const same = (a: Line, b: Line) =>
      a.cls === b.cls &&
      a.spans.length === b.spans.length &&
      a.spans.every(
        (sp, i) =>
          sp.t === b.spans[i].t &&
          sp.href === b.spans[i].href &&
          sp.act === b.spans[i].act &&
          sp.cls === b.spans[i].cls
      );
    setFoot((cur) => {
      const left = [...cur];
      return next.map((line) => {
        const at = left.findIndex((was) => same(was, line));
        if (at >= 0) return left.splice(at, 1)[0];
        return { ...line, enter: 0, uid: ++uidRef.current };
      });
    });
  }, []);
  /** Cut the settle short (tap-to-skip). */
  const skip = useCallback(() => {
    skipRef.current = true;
  }, []);
  /** Empty the screen for the next card, stopping anything still arriving. */
  const clear = useCallback(() => {
    genRef.current++;
    skipRef.current = false;
    freshRef.current = true;
    setDone(() => []);
    setFoot([]);
    setBusy(false);
    setCardId((c) => c + 1);
  }, [setDone]);
  /** Drop everything after the first n lines of this card (its foot stays). */
  const truncate = useCallback(
    (n: number) => setDone((d) => (d.length > n ? d.slice(0, n) : d)),
    [setDone]
  );
  /** How many lines the card holds right now, not counting its foot. */
  const count = useCallback(() => doneRef.current.length, []);

  return { done, foot, busy, cardId, typeLines, print, refoot, skip, clear, truncate, count };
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
  cursor,
  onAct,
}: {
  line: Line;
  cursor?: boolean;
  onAct?: (act: string) => void;
}) {
  // Revealed lines glow in, a paragraph at a time (see useTypewriter); the
  // delay rides in a custom property so the CSS keeps the whole animation.
  const glow = line.enter !== undefined;
  const style: React.CSSProperties & { '--enter'?: string } = {};
  if (line.color) style.color = line.color;
  if (glow) style['--enter'] = `${line.enter}ms`;
  return (
    <div
      className={`line ${line.cls ?? ''}${glow ? ' in' : ''}`}
      style={line.color || glow ? style : undefined}
    >
      {line.spans.map((s, i) => (
        <SpanView key={i} s={s} onAct={onAct} />
      ))}
      {cursor && <span className="cursor" />}
    </div>
  );
}

/** Which wallet this phone has. Both on a desktop, where either may be used. */
function walletOf(): 'apple' | 'google' | 'both' {
  const ua = navigator.userAgent;
  if (/android/i.test(ua)) return 'google';
  // iPadOS reports itself as a Mac; a touch screen gives it away.
  if (/iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) {
    return 'apple';
  }
  return 'both';
}

/**
 * In-app browsers (Instagram, Facebook, TikTok, Snapchat, LINE) are where a
 * guest who came from a story or a DM lands. Some of them cannot hand a pass
 * to the wallet, so under the wallet button they are pointed at the QR.
 */
function inAppBrowser(): boolean {
  return /Instagram|FBAN|FBAV|FB_IAB|musical_ly|TikTok|Snapchat|\bLine\//i.test(navigator.userAgent);
}

/**
 * The guest's ticket, and the ways to keep it.
 *
 * Where a wallet is set up for this phone, the wallet is the ticket: its
 * button leads, and the QR sits under it, smaller, as the backup (the same
 * code the pass carries, so either one scans). With no wallet, the QR is the
 * ticket, at full size, ringed in their chain's colour.
 *
 * Saving the QR goes through the share sheet, whose "Save Image" puts it in
 * Photos; iOS only opens that straight from a tap, so the image is fetched as
 * soon as the block is up and handed over on the tap. Where there is no share
 * sheet, or the image is not in yet, the link opens the image itself, to be
 * long-pressed and saved.
 */
/** After ADD TO APPLE WALLET: how often, and for how long, to ask whether it landed. */
const WALLET_POLL_MS = 2_500;
const WALLET_POLL_FOR_MS = 3 * 60_000;

function TicketBlock({ t }: { t: TicketView }) {
  const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(t.qr)}`;
  const ref = encodeURIComponent(t.ref);
  const imageUrl = `/api/pass/image?t=${ref}`;
  const fileRef = useRef<File | null>(null);
  const [wallet, setWallet] = useState<'apple' | 'google' | 'both' | null>(null);
  const [inApp, setInApp] = useState(false);
  // In Apple Wallet: known when the card opens, or reported by the phone
  // seconds after the guest taps Add (lib/walletService.ts). Safari's add
  // sheet closes without a word to the page, so this is the confirmation.
  const [added, setAdded] = useState(!!t.appleAdded);
  const [justAdded, setJustAdded] = useState(false);
  const pollUntil = useRef(0);

  useEffect(() => {
    if (added || !t.wallet.apple) return;
    let gone = false;
    const check = async () => {
      if (gone || Date.now() > pollUntil.current || document.visibilityState !== 'visible') return;
      try {
        const r = await fetch(`/api/pass/status?t=${ref}`, { cache: 'no-store' });
        const j = await r.json();
        if (!gone && j?.apple) {
          setAdded(true);
          setJustAdded(true);
        }
      } catch {
        // No signal: the next tick asks again.
      }
    };
    const id = window.setInterval(() => void check(), WALLET_POLL_MS);
    const back = () => void check();
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    return () => {
      gone = true;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('focus', back);
    };
  }, [added, ref, t.wallet.apple]);

  useEffect(() => {
    setWallet(walletOf());
    setInApp(inAppBrowser());
    if (typeof navigator.canShare !== 'function') return;
    let gone = false;
    fetch(imageUrl)
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!gone && b) fileRef.current = new File([b], 'hyperlink-ticket.png', { type: 'image/png' });
      })
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [imageUrl]);

  const save = (e: React.MouseEvent) => {
    e.stopPropagation();
    const file = fileRef.current;
    // A touch screen only: on a computer the image opening in a tab is the
    // better save, and some desktop share sheets cannot save at all.
    const touch = window.matchMedia?.('(pointer: coarse)').matches;
    if (!file || !touch || !navigator.canShare?.({ files: [file] })) return; // the link opens it
    e.preventDefault();
    navigator.share({ files: [file] }).catch((err: unknown) => {
      if ((err as { name?: string })?.name !== 'AbortError') window.open(imageUrl, '_blank');
    });
  };

  const apple = t.wallet.apple && wallet !== 'google';
  const google = t.wallet.google && wallet !== 'apple';
  const walletFirst = apple || google;
  return (
    <div
      className={`ticket${walletFirst ? ' wallet-first' : ''}`}
      style={{ '--chain': t.hex } as React.CSSProperties}
    >
      {walletFirst && (
        <div className="ticket-wallets" aria-live="polite" onClick={(e) => e.stopPropagation()}>
          {/* Opened in place: Safari lays "Add to Apple Wallet" over the page
              and the guest is back here after. Still a link once added: it
              opens the pass again. */}
          {apple && (
            <a
              className={`ticket-btn wallet${added ? ' added' : ''}${justAdded ? ' just' : ''}`}
              href={`/api/pass/apple?t=${ref}`}
              onClick={() => {
                if (!added) pollUntil.current = Date.now() + WALLET_POLL_FOR_MS;
              }}
            >
              {added ? '✓ ADDED TO APPLE WALLET' : 'ADD TO APPLE WALLET'}
            </a>
          )}
          {google && (
            <a className="ticket-btn wallet" href={`/api/pass/google?t=${ref}`} target="_blank" rel="noopener">
              ADD TO GOOGLE WALLET
            </a>
          )}
          {inApp && !added && (
            <div className="line dim ticket-note">{"IF YOUR WALLET DOESN'T OPEN, SAVE THE QR BELOW"}</div>
          )}
        </div>
      )}
      <div className="ticket-qr">
        <img src={src} alt="Your ticket's QR code. Show it at the door." />
      </div>
      {!walletFirst && <div className="line ticket-note">SHOW THIS AT THE DOOR</div>}
      {t.demo && <div className="line warn ticket-note">DEMO TICKET · NOT VALID ON THE NIGHT</div>}
      <div className="ticket-actions" onClick={(e) => e.stopPropagation()}>
        <a className="ticket-btn" href={imageUrl} target="_blank" rel="noopener" onClick={save}>
          {walletFirst ? 'SAVE QR TO PHOTOS' : 'SAVE TO PHOTOS'}
        </a>
      </div>
      {/* Last, so the wallet reads as the first choice and the QR as the spare. */}
      {walletFirst && <div className="line ticket-note ticket-backup">BACKUP QR · SAME TICKET</div>}
    </div>
  );
}

/** Moving further than this between press and release is a scroll, not a tap. */
const TAP_SLOP_PX = 10;
/** Held longer than this, a press is someone reading, not tapping. */
const HOLD_MS = 250;

/** Which way a card leaves: on to the next (left), back (right), or a fade. */
export type ExitDir = 'left' | 'right' | 'fade';

/**
 * Buttons that move between cards. pointerdown is kept from taking focus,
 * so the hidden input keeps it and the next prompt can raise the keyboard
 * without a tap of its own; the click does the work.
 */
function NavButton({
  className,
  onPress,
  children,
}: {
  className: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className={`nav-btn ${className}`}
      onPointerDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        onPress();
      }}
    >
      {children}
    </button>
  );
}

export function Screen({
  done,
  foot,
  cardId,
  inputLine,
  hint,
  progress,
  chain,
  onAct,
  onTap,
  onSubmit,
  children,
  ghost,
  freeze = false,
  more = false,
  onContinue,
  continueLabel,
  onBack,
  leaving = null,
  arrive = 'glow',
  demo = false,
  banner,
}: {
  done: Line[];
  /** Pinned to the foot of the card, under the input line and the children. */
  foot?: Line[];
  /** Changes once per card. Keys the card, so each one mounts fresh. */
  cardId: number;
  /** When non-null, render an input line: prompt + typed value + cursor. */
  inputLine: { prompt: string; value: string } | null;
  /** Shown under the input line when the guest may not realise they can type. */
  hint?: string | null;
  /** First-time path only. Null for returning guests and dead ends. */
  progress?: Progress | null;
  /** The guest's chain, pinned above the steps. Shown only with them. */
  chain?: ChainBar | null;
  onAct?: (act: string) => void;
  /** A tap on the card itself. While it is still typing, that shows the
   *  whole card; moving on is the CONTINUE button's job. */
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
  /** The card has finished and is waiting: the CONTINUE button shows. */
  more?: boolean;
  /** What the CONTINUE button does. */
  onContinue?: () => void;
  /** In place of CONTINUE on the button, keeping the arrow. */
  continueLabel?: string;
  /** Present only on the cards that can go back. */
  onBack?: (() => void) | null;
  /** The card is on its way out, and which way. */
  leaving?: ExitDir | null;
  /** How the next card comes in: with the phosphor glow, or quietly (a
   *  change of state within one step, or a card already read). */
  arrive?: 'glow' | 'soft';
  /** The sandbox: an amber edge round every card. */
  demo?: boolean;
  /** Lines pinned under the progress strip, outside the card. */
  banner?: Line[] | null;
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
  const footRef = useRef(0);
  footRef.current = foot?.length ?? 0;

  const showInput = () => {
    const el = logRef.current;
    if (!el || freezeRef.current || !inputRef.current) return;
    // With lines pinned under the input, the bottom of the card is not where
    // the typing is: bring the input line itself into view, and the row
    // under it (the hint, or SKIP), and no further.
    const live = footRef.current ? el.querySelector<HTMLElement>('.line.live') : null;
    if (live) {
      const box = el.getBoundingClientRect();
      const r = live.getBoundingClientRect();
      const below = r.bottom + r.height;
      if (below > box.bottom) el.scrollTop += below - box.bottom;
      else if (r.top < box.top) el.scrollTop -= box.top - r.top;
      return;
    }
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 1) return;
    el.scrollTop = el.scrollHeight;
  };

  useLayoutEffect(() => {
    if (logRef.current) logRef.current.scrollTop = 0;
  }, [cardId]);

  useEffect(showInput, [inputLine !== null, inputLine?.value, done.length, foot?.length, hint]);

  // Track the visual viewport so the terminal shrinks above the on-screen
  // keyboard instead of hiding the prompt behind it.
  //
  // And follow it when iOS slides it down the page. Focusing a field the
  // keyboard is about to cover — the card number inside Stripe's frame, which
  // this page cannot move — makes iOS slide the visible area down to show it.
  // The screen is fixed to the top of the page, so it stayed behind: the guest
  // saw the screen's bottom edge, then black where the card field was. Now the
  // screen moves down with the slide (--vvt), and the log scrolls on by the
  // same amount, so the field stays exactly where iOS put it on the glass —
  // in view, above the keyboard — with the screen around it. When the
  // keyboard goes, both come back.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    /** How far the screen has been moved down to follow the slide. */
    let shift = 0;
    /** Log scroll still to apply: the log may lack room until it shrinks. */
    let owed = 0;
    const sync = () => {
      document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
      // A pinch-zoom also moves the visible area; that one is the guest's own.
      const next = Math.abs(vv.scale - 1) > 0.01 ? 0 : Math.max(0, Math.round(vv.offsetTop));
      if (next !== shift) {
        document.documentElement.style.setProperty('--vvt', `${next}px`);
        owed += next - shift;
        shift = next;
      }
      const el = logRef.current;
      if (owed && el) {
        const before = el.scrollTop;
        el.scrollTop = before + owed;
        owed -= el.scrollTop - before;
      }
      // Back at the top: nothing left to make up, whatever could not be.
      if (shift === 0) owed = 0;
      showInput();
    };
    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      document.documentElement.style.removeProperty('--vvh');
      document.documentElement.style.removeProperty('--vvt');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── telling a tap from a scroll ───────────────────────────────────
  // Cards used to be thrown like a dating-app deck. Guests never found the
  // gesture, so every way on is a button now. A tap on the card is still
  // read, but only to show the rest of a card that is typing; a press that
  // moved (a scroll) or lingered (someone reading) is not a tap at all.
  const pressRef = useRef<{ x: number; y: number; at: number; id: number } | null>(null);
  const notTapRef = useRef(false);

  const startPress = (e: React.PointerEvent) => {
    pressRef.current = { x: e.clientX, y: e.clientY, at: Date.now(), id: e.pointerId };
    notTapRef.current = false;
  };
  const endPress = (e: React.PointerEvent) => {
    const p = pressRef.current;
    if (!p || p.id !== e.pointerId) return;
    pressRef.current = null;
    const moved = Math.hypot(e.clientX - p.x, e.clientY - p.y);
    notTapRef.current = Date.now() - p.at > HOLD_MS || moved > TAP_SLOP_PX;
  };
  const cancelPress = () => {
    // The browser took the gesture over (a scroll): it was not a tap.
    if (pressRef.current) notTapRef.current = true;
    pressRef.current = null;
  };

  const exitCls =
    leaving === 'left' ? ' out-left' : leaving === 'right' ? ' out-right' : leaving === 'fade' ? ' out' : '';

  return (
    <div
      className={`crt${demo ? ' demo' : ''}`}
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
        {/* Just above the card and centred with it, so the two read as one. */}
        {progress && chain && <ChainBarView bar={chain} />}
        {/* Nothing until the first card: an empty card is a bare outlined
            bar, and it showed for a beat before the invitation screen. */}
        {cardId > 0 && (
          <div className="deck">
            <div key={cardId} className={`card arrive-${arrive}${exitCls}`}>
              {done.map((line, i) => {
                const key = line.uid ?? `i${i}`;
                return line.ticket ? (
                  <TicketBlock key={key} t={line.ticket} />
                ) : line.logo ? (
                  <Logo
                    key={key}
                    chain={line.chain}
                    animate={line.animate}
                    hold={line.hold}
                    glitch={line.glitch}
                    onSettled={line.onSettled}
                  />
                ) : (
                  <LineView key={key} line={line} onAct={onAct} />
                );
              })}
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
              {foot?.map((line, i) => (
                <LineView key={line.uid ?? `f${i}`} line={line} onAct={onAct} />
              ))}
              {/* The way on, and the way back where there is one, as real
                  buttons at the foot of the card. BACK shows as soon as the
                  card does; CONTINUE once it has finished typing. */}
              {(more || onBack) && (
                <div className="nav" role="group" aria-label="Card navigation">
                  {onBack && (
                    <NavButton className="nav-back" onPress={onBack}>
                      <span aria-hidden="true">‹ </span>BACK
                    </NavButton>
                  )}
                  {more && (
                    <NavButton className="nav-next" onPress={() => onContinue?.()}>
                      {continueLabel ?? 'CONTINUE'}
                      <span className="nav-arrow" aria-hidden="true">
                        ›
                      </span>
                    </NavButton>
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
