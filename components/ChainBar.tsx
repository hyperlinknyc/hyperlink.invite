'use client';

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';

import type { ChainBar } from './lines';
import { chainBarLabel, countdown, reducedMotion } from '@/app/cards';
import { chainEvent, chargeOf, heldBack, liveSpan, sparkPath, type ChainEvent } from './chainMotion';
import { useChainWave } from './chainWave';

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

// ── timing ───────────────────────────────────────────────────────────

/** How fast a spark runs along the line, in px per ms. */
const SPARK_SPEED = 0.4;
const SPARK_MIN_MS = 420;
const SPARK_MAX_MS = 1100;
/** Before the arrival spark: the invitation card lands first. */
const ARRIVE_DELAY_MS = 650;
/** Before the others: the card that answers the step swaps in first, and a
 *  spark that runs during the swap is a spark nobody sees. */
const STEP_DELAY_MS = 300;
/** The colour moves on one link per this many ms. Matches --cb-step in CSS. */
const LIT_STEP_MS = 120;
/** The slam's wind-up: the chain draws in before it hits. */
const SLAM_WIND_MS = 420;
/** The hit travels out from the guest's link one link per this many ms. */
const SLAM_STEP_MS = 45;

const OFF_WHITE = '230, 230, 227';

/** Whether to animate at all: not for reduced motion, nor where the browser
 *  cannot run the animations (the change then simply lands). */
const canMove = () =>
  typeof window !== 'undefined' &&
  typeof Element.prototype.animate === 'function' &&
  !reducedMotion();

/** "#4a90d9" → "74, 144, 217", for rgba() in keyframes. */
function rgb(hex: string): string {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.replace(/./g, (c) => c + c) : h;
  const n = parseInt(full, 16);
  return Number.isFinite(n) ? `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}` : OFF_WHITE;
}

// ── the name, decoded in ─────────────────────────────────────────────

const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#/<>*+';

/**
 * Text that, when a placeholder gives way to the real thing, scrambles
 * through terminal glyphs and resolves left to right — the way a name
 * arrives over the wire. The first text it is given simply shows: only a
 * change is news.
 */
function Decode({ text }: { text: string }) {
  const [shown, setShown] = useState(text);
  const was = useRef(text);
  useLayoutEffect(() => {
    if (was.current === text) return;
    const from = was.current.trim();
    was.current = text;
    if (!text.trim() || (from && from !== '?') || reducedMotion()) {
      setShown(text);
      return;
    }
    const frames = 10;
    let f = 0;
    const scramble = () =>
      text
        .split('')
        .map((ch, i) =>
          ch === ' ' || i < Math.floor((f / frames) * text.length)
            ? ch
            : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]
        )
        .join('');
    setShown(scramble());
    const id = window.setInterval(() => {
      f += 1;
      if (f >= frames) {
        window.clearInterval(id);
        setShown(text);
      } else setShown(scramble());
    }, 36);
    return () => window.clearInterval(id);
  }, [text]);
  return <>{shown}</>;
}

// ── the bar ──────────────────────────────────────────────────────────

type Node = {
  key: string;
  name: string;
  sub: string;
  kind: 'up' | 'you' | 'pick' | 'more';
  /** Part of the chain: someone in, or someone named. The line between two
   *  joined links is drawn solid; a line to an empty link stays faint. */
  joined: boolean;
};

function nodesOf(b: ChainBar): Node[] {
  return [
    ...(b.more ? [{ key: 'more', name: '', sub: '', kind: 'more' as const, joined: true }] : []),
    ...b.above.map((a, i) => ({
      key: `up${i}`,
      name: a.name,
      sub: `#${a.position}`,
      kind: 'up' as const,
      joined: true,
    })),
    { key: 'you', name: 'YOU', sub: b.you ? `#${b.you}` : '', kind: 'you' as const, joined: b.you !== null },
    ...b.picks.map((p, i) => ({
      key: `pick${i}`,
      name: p ? p.toUpperCase() : '?',
      sub: p ? 'INVITED' : 'YOUR PICK',
      kind: 'pick' as const,
      joined: !!p,
    })),
  ];
}

/**
 * The chain, just above the card: the people above the guest by first name,
 * the guest, and the people they get to bring — who fill in as they are
 * named. The guest's own link carries the time their code has left
 * until they accept, and their number after.
 *
 * Never one steady colour before the chain's own is revealed on the last
 * cards — off-white until they accept, then only the invite's colour, which
 * moves through every chain colour (globals.css) — and then theirs runs down
 * every link from the top: the bar never gives it away. Everything that
 * moves is described in chainMotion.ts.
 */
export function ChainBarView({ bar }: { bar: ChainBar }) {
  const secs = useSecondsLeft(bar.you === null ? bar.deadline : null);
  // What an event in flight keeps back until its spark lands.
  const [held, setHeld] = useState<Partial<ChainBar> | null>(null);
  // An event is playing: the light that runs the line steps aside for it.
  const [flying, setFlying] = useState(false);
  // The event to play once it is on screen, and the bar it was read from.
  const [cue, setCue] = useState<{ ev: ChainEvent; bar: ChainBar } | null>(null);
  // Read during render, not after: a name held back in an effect would
  // already have reached the links below, which start decoding it.
  const [seen, setSeen] = useState<ChainBar | null>(null);
  if (bar !== seen) {
    setSeen(bar);
    const ev = chainEvent(seen, bar);
    if (ev) {
      const moving = canMove();
      setHeld(moving ? heldBack(ev, bar) : null);
      setCue(moving ? { ev, bar } : null);
      setFlying(moving);
    }
  }
  const view: ChainBar = held ? { ...bar, ...held } : bar;
  const lit = view.lit?.hex;
  const charge = chargeOf(view);
  const nodes = nodesOf(view);
  const span = liveSpan(view);
  const inSpan = (i: number) => !!span && i >= span.from && i <= span.to;
  // Paid, or lit: the line is a song's waveform (chainWave.ts).
  const beat = charge === 'paid' || charge === 'lit';

  const barRef = useRef<HTMLDivElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  const markRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const nodeRefs = useRef<(HTMLDivElement | null)[]>([]);
  const sparkRef = useRef<HTMLSpanElement>(null);
  const waveRef = useRef<HTMLCanvasElement>(null);
  const timers = useRef<number[]>([]);
  const anims = useRef<Animation[]>([]);
  // Things made for one moment (the slam's rings and flash), taken away after.
  const extras = useRef<HTMLElement[]>([]);

  const stop = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    anims.current.forEach((a) => a.cancel());
    anims.current = [];
    extras.current.forEach((el) => el.remove());
    extras.current = [];
  };
  useEffect(() => stop, []);

  // Before paint, so a link that forms on arrival is hidden from the first
  // frame. A new cue cancels whatever the last one had left to do.
  useLayoutEffect(() => {
    stop();
    if (cue)
      play(cue.ev, cue.bar, () => {
        setHeld(null);
        setFlying(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cue]);

  // Where the light turns round: the two ends of the live stretch, measured,
  // because the links share the row by flex and a name can widen nothing
  // but the row itself. Again whenever the row changes size.
  const spanFrom = span?.from ?? -1;
  const spanTo = span?.to ?? -1;
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row || spanFrom < 0) return;
    const place = () => {
      const x = (i: number) => {
        const n = nodeRefs.current[i];
        return n ? n.offsetLeft + n.offsetWidth / 2 : 0;
      };
      row.style.setProperty('--sa', `${x(spanFrom)}px`);
      row.style.setProperty('--sb', `${x(spanTo)}px`);
    };
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place);
    ro.observe(row);
    return () => ro.disconnect();
  }, [spanFrom, spanTo, nodes.length]);

  useChainWave({
    on: beat,
    lit: !!lit,
    still: typeof window !== 'undefined' && reducedMotion(),
    you: nodes.findIndex((n) => n.kind === 'you'),
    joined: nodes.map((n) => n.joined),
    row: rowRef,
    canvas: waveRef,
    nodes: nodeRefs,
    marks: markRefs,
  });

  /** Run the spark for one event, and land it. */
  function play(ev: ChainEvent, b: ChainBar, land: () => void) {
    const marks = markRefs.current;
    const xs = nodeRefs.current.map((n) => (n ? n.offsetLeft + n.offsetWidth / 2 : 0));
    const { from, to } = sparkPath(ev, b);
    const colour = ev.kind === 'lit' && b.lit ? rgb(b.lit.hex) : OFF_WHITE;
    const delay = ev.kind === 'arrive' ? ARRIVE_DELAY_MS : ev.kind === 'lit' ? 0 : STEP_DELAY_MS;
    const add = (a: Animation | undefined) => a && anims.current.push(a);

    // When the spark reaches each link on its way. The colour keeps a fixed
    // step per link, so it lands where the CSS stagger puts it; everything
    // else runs at one speed, so a longer chain is a longer run.
    const span = Math.abs(xs[to] - xs[from]);
    const dur =
      ev.kind === 'lit'
        ? (to - from) * LIT_STEP_MS
        : from === to
          ? 0
          : Math.min(SPARK_MAX_MS, Math.max(SPARK_MIN_MS, span / SPARK_SPEED));
    const at = (i: number) =>
      delay +
      (ev.kind === 'lit'
        ? (i - from) * LIT_STEP_MS
        : span === 0
          ? 0
          : (dur * Math.abs(xs[i] - xs[from])) / span);

    const spark = sparkRef.current;
    if (spark && dur > 0) {
      // The colour's own spark carries it; any other takes the invite's
      // colour of the moment from the CSS.
      spark.style.color = ev.kind === 'lit' ? `rgb(${colour})` : '';
      // Through each link at the moment `at` gives it.
      const path: Keyframe[] = [];
      for (let i = from; i <= to; i++) {
        path.push({ transform: `translateX(${xs[i]}px)`, offset: (at(i) - delay) / dur });
      }
      add(spark.animate(rising(path), { duration: dur, delay, easing: 'linear' }));
      // In over the first stretch, out as it lands: the link takes over.
      add(
        spark.animate(
          [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.88 }, { opacity: 0 }],
          { duration: dur, delay }
        )
      );
    }

    // Each link it passes brightens as it goes by.
    for (let i = from + 1; i < to; i++) {
      add(
        marks[i]?.animate(
          [
            { filter: 'brightness(1)' },
            { filter: 'brightness(2.3)', offset: 0.3 },
            { filter: 'brightness(1)' },
          ],
          { duration: 420, delay: at(i) - 60 }
        )
      );
    }

    // The slam winds up before it lands.
    const hit = at(to) + (ev.kind === 'paid' ? SLAM_WIND_MS : 0);
    const target = marks[to];
    if (ev.kind === 'grow' && target) {
      // A new link forms where the spark lands; hidden until then.
      add(
        nodeRefs.current[to]?.animate(
          [
            { opacity: 0, transform: 'scale(0.4)' },
            { opacity: 1, transform: 'scale(1.12)', offset: 0.6 },
            { opacity: 1, transform: 'scale(1)' },
          ],
          { duration: 480, delay: hit, easing: 'ease-out', fill: 'backwards' }
        )
      );
    }

    if (ev.kind === 'lit') {
      // The colour itself is CSS, staggered by --i; the guest's own link
      // closes again as it arrives there.
      const you = (b.more ? 1 : 0) + b.above.length;
      add(clasp(marks[you], at(you) + 200, colour, false));
    } else if (ev.kind === 'paid') {
      // Their link takes the hardest punch of all; no clasp over it.
      slam(b, xs, delay, hit, add);
    } else {
      add(clasp(target, hit, colour, ev.kind === 'arrive'));
    }
    timers.current.push(window.setTimeout(land, hit));

    if (ev.kind === 'name' && ev.last) {
      // Whole: every link answers, top to bottom, a beat after the last one
      // closes.
      marks.forEach((m, i) =>
        add(
          m?.animate(
            [
              { filter: 'brightness(1)', transform: 'scale(1)' },
              { filter: 'brightness(2.1)', transform: 'scale(1.14)', offset: 0.35 },
              { filter: 'brightness(1)', transform: 'scale(1)' },
            ],
            { duration: 460, delay: hit + 380 + i * 70, easing: 'ease-out' }
          )
        )
      );
    }
  }

  /**
   * The ticket: the biggest moment the bar has. The chain draws in and dims
   * for a breath; then it hits — the guest's link first and outward from
   * there link by link, a ring blasting off their link across the chain,
   * the screen flashing in the invite's colour, the whole card taking the
   * jolt — and the song bursts out of their link on the impact (the
   * waveform starts as `paid` lands, at `hit`).
   */
  function slam(
    b: ChainBar,
    xs: number[],
    delay: number,
    hit: number,
    add: (a: Animation | undefined) => void
  ) {
    const marks = markRefs.current;
    const you = (b.more ? 1 : 0) + b.above.length;
    const tint = (sparkRef.current && getComputedStyle(sparkRef.current).color) || `rgb(${OFF_WHITE})`;
    const wind = hit - delay;

    marks.forEach((m, i) => {
      if (!m) return;
      // Drawn in, held until the hit reaches this link, then punched out.
      const reach = Math.abs(i - you) * SLAM_STEP_MS;
      add(
        m.animate(
          [
            { transform: 'scale(1)', filter: 'brightness(1)' },
            { transform: 'scale(0.78)', filter: 'brightness(0.5)', offset: wind / (wind + reach) },
            { transform: 'scale(0.78)', filter: 'brightness(0.5)' },
          ],
          { duration: wind + reach, delay, easing: 'cubic-bezier(0.55, 0, 0.9, 0.45)' }
        )
      );
      add(
        m.animate(
          [
            { transform: 'scale(0.78)', filter: 'brightness(0.5)' },
            { transform: 'scale(1.75)', filter: 'brightness(3.4)', offset: 0.09 },
            { transform: 'scale(0.9)', filter: 'brightness(1.6)', offset: 0.32 },
            { transform: 'scale(1.12)', filter: 'brightness(1.5)', offset: 0.52 },
            { transform: 'scale(1)', filter: 'brightness(1)' },
          ],
          { duration: 820, delay: hit + reach, easing: 'ease-out' }
        )
      );
    });

    // The bar lifts on the wind-up and comes down hard.
    add(
      barRef.current?.animate(
        [
          { transform: 'none' },
          { transform: 'translateY(3px) scale(0.97)', offset: wind / (wind + 640) },
          { transform: 'translateY(-7px) scale(1.07)', offset: (wind + 50) / (wind + 640) },
          { transform: 'translateY(4px) scale(0.985)', offset: (wind + 170) / (wind + 640) },
          { transform: 'translateY(-2px) scale(1.01)', offset: (wind + 320) / (wind + 640) },
          { transform: 'none' },
        ],
        { duration: wind + 640, delay, easing: 'ease-out' }
      )
    );
    // The line dims with the chain, then flares.
    add(
      rowRef.current?.animate(
        [
          { filter: 'brightness(1)' },
          { filter: 'brightness(0.45)', offset: wind / (wind + 1000) },
          { filter: 'brightness(3)', offset: (wind + 30) / (wind + 1000) },
          { filter: 'brightness(1)' },
        ],
        { duration: wind + 1000, delay, easing: 'ease-out' }
      )
    );
    // The jolt goes through everything on screen, card and all.
    add(
      barRef.current?.closest('.log')?.animate(
        [
          { transform: 'none' },
          { transform: 'translate(-7px, 5px)', offset: 0.08 },
          { transform: 'translate(6px, -4px)', offset: 0.2 },
          { transform: 'translate(-4px, 3px)', offset: 0.34 },
          { transform: 'translate(3px, -2px)', offset: 0.5 },
          { transform: 'translate(-1px, 1px)', offset: 0.7 },
          { transform: 'none' },
        ],
        { duration: 600, delay: hit, easing: 'ease-out' }
      )
    );

    // Two rings off their link, the second a moment behind the first.
    const row = rowRef.current;
    if (row) {
      [0, 110].forEach((lag, n) => {
        const ring = document.createElement('span');
        ring.className = 'cb-shock';
        ring.style.left = `${xs[you]}px`;
        row.appendChild(ring);
        extras.current.push(ring);
        add(
          ring.animate(
            [
              { transform: 'translate(-50%, -50%) scale(0.3)', opacity: n ? 0.6 : 1 },
              { transform: `translate(-50%, -50%) scale(${n ? 9 : 15})`, opacity: 0 },
            ],
            // Unseen until it fires: the ring's own style is transparent.
            { duration: n ? 900 : 760, delay: hit + lag, easing: 'cubic-bezier(0.1, 0.7, 0.3, 1)' }
          )
        );
      });
    }

    // The screen flashes, brightest where their link is.
    const box = marks[you]?.getBoundingClientRect();
    if (box) {
      const flash = document.createElement('div');
      flash.className = 'cb-flash';
      flash.style.background = `radial-gradient(circle at ${box.left + box.width / 2}px ${
        box.top + box.height / 2
      }px, ${tint} 0%, color-mix(in srgb, ${tint} 35%, transparent) 22%, transparent 70%)`;
      document.body.appendChild(flash);
      extras.current.push(flash);
      add(
        flash.animate([{ opacity: 0 }, { opacity: 0.55, offset: 0.06 }, { opacity: 0 }], {
          duration: 900,
          delay: hit,
          easing: 'ease-out',
          fill: 'backwards',
        })
      );
    }

    // A thud in the hand, where the phone can.
    timers.current.push(
      window.setTimeout(() => {
        try {
          navigator.vibrate?.([40, 30, 110]);
        } catch {
          // Not everywhere, and never required.
        }
      }, hit)
    );
    // Gone once it is over.
    timers.current.push(
      window.setTimeout(() => {
        extras.current.forEach((el) => el.remove());
        extras.current = [];
      }, hit + 1200)
    );
  }

  return (
    <div
      ref={barRef}
      className={`chainbar${lit ? ' lit' : ''}${secs !== null ? ' timed' : ''}${flying ? ' flying' : ''}${beat ? ' wave' : ''}`}
      data-charge={charge}
      style={lit ? ({ '--chain': lit } as React.CSSProperties) : undefined}
      role="img"
      aria-label={chainBarLabel(bar, secs)}
    >
      <div className="cb-meta" aria-hidden="true">
        <span>YOUR CHAIN</span>
        {bar.open !== null && <span>{`${bar.open} OF ${bar.capacity} SPOTS LEFT`}</span>}
      </div>
      <div className="cb-row" ref={rowRef} aria-hidden="true">
        {span && !beat && <span className="cb-shuttle" />}
        {beat && <canvas className="cb-wave" ref={waveRef} />}
        <span className="cb-spark" ref={sparkRef} />
        {nodes.map((n, i) => {
          const cls = [
            'cb-node',
            n.kind,
            n.kind === 'pick' && n.joined ? 'named' : '',
            n.kind === 'you' && view.paid ? 'paid' : '',
            // On the live stretch, and which of its lines are too.
            inSpan(i) ? 'hot' : '',
            inSpan(i) && i > span!.from ? 'hl' : '',
            inSpan(i) && i < span!.to ? 'hr' : '',
            // The line to each neighbour is solid only when both ends are in.
            i > 0 && n.joined && nodes[i - 1].joined ? 'lin' : '',
            i < nodes.length - 1 && n.joined && nodes[i + 1].joined ? 'rin' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <div
              key={n.key}
              ref={(el) => {
                nodeRefs.current[i] = el;
              }}
              className={cls}
              style={{ '--i': i } as React.CSSProperties}
            >
              <span className="cb-top">
                {n.kind === 'you' && secs !== null && (
                  <>
                    <span className="cb-clock" />
                    {countdown(secs)}
                  </>
                )}
              </span>
              {n.kind === 'more' ? (
                <span
                  className="cb-dots"
                  ref={(el) => {
                    markRefs.current[i] = el;
                  }}
                >
                  ···
                </span>
              ) : (
                <span
                  className="cb-link"
                  ref={(el) => {
                    markRefs.current[i] = el;
                  }}
                />
              )}
              <span className="cb-name">
                {n.kind === 'pick' ? <Decode text={n.name} /> : n.name}
              </span>
              <span className="cb-sub">
                {n.kind === 'you' ? <Decode text={n.sub || '\u00a0'} /> : n.sub || '\u00a0'}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * A link closing: it swells, flashes and settles, with a ring that opens
 * off it. Softer for the arrival, where nothing has closed yet — the chain
 * has only reached them.
 */
function clasp(
  el: HTMLElement | null | undefined,
  delay: number,
  colour: string,
  soft: boolean
): Animation | undefined {
  if (!el) return undefined;
  const peak = soft ? 1.16 : 1.32;
  return el.animate(
    [
      { transform: 'scale(1)', filter: 'brightness(1)', boxShadow: `0 0 0 0 rgba(${colour}, 0.6)` },
      {
        transform: `scale(${peak})`,
        filter: `brightness(${soft ? 1.5 : 2.2})`,
        boxShadow: `0 0 0 2px rgba(${colour}, 0.45)`,
        offset: 0.28,
      },
      { transform: 'scale(0.95)', offset: 0.62 },
      { transform: 'scale(1)', filter: 'brightness(1)', boxShadow: `0 0 0 ${soft ? 6 : 9}px rgba(${colour}, 0)` },
    ],
    { duration: soft ? 700 : 600, delay, easing: 'ease-out' }
  );
}

/**
 * Keyframes whose offsets run 0 to 1 and never go backwards — the browser
 * refuses a set that does, which rounding could otherwise produce.
 */
function rising(frames: Keyframe[]): Keyframe[] {
  let last = 0;
  return frames.map((f, i) => {
    let o = i === 0 ? 0 : i === frames.length - 1 ? 1 : Math.min(1, Math.max(0, Number(f.offset)));
    if (o < last) o = last;
    last = o;
    return { ...f, offset: o };
  });
}
