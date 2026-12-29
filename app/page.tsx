'use client';

import { useEffect, useRef, useState } from 'react';
import TicketForm, { type Paid, warmTicketDesk } from '@/components/TicketForm';
import { INVITES_PER_GUEST, type ChainColor } from '@/lib/config';
import {
  BLANK,
  L,
  Line,
  Progress,
  Screen,
  useTypewriter,
  type ChainBar,
  type ExitDir,
  type TicketView,
} from '@/components/Terminal';
import { lineText } from '@/components/lines';
import { Opening } from '@/components/Opening';
import { SoundButton } from '@/components/SoundButton';
import { acceptSlam } from '@/components/slam';
import {
  chainSound,
  hasTicketDrop,
  leaveTicket,
  msToBeat,
  playAccent,
  playAdlib,
  preloadSound,
  READING,
  readingCue,
  setLayers,
  settleSound,
  soundReady,
  startSound,
  ticketBuild,
  ticketLeadIn,
  unlockSound,
  warmTicketSound,
} from '@/components/soundtrack';
import {
  FALLBACK,
  reducedMotion,
  DENIALS,
  FAULT_LINES,
  FULL_LINES,
  DEAD_LINES,
  VERIFY_PROMPT,
  emailPrompt,
  emailAtCheckout,
  resumeEmailLead,
  noInstagramClosingLines,
  contactConfirmLines,
  unpaidTicketLines,
  inviteeConfirmLines,
  nameConfirmLines,
  alreadySentLines,
  copiedLines,
  RECOVER_PROMPT,
  accessPrompt,
  accessFoot,
  welcomeBackElsewhere,
  welcomeBackLines,
  CLAIM_NAME_PROMPT,
  stepPlan,
  stepNumber,
  nodeRevealLines,
  spotsLeftShown,
  ticketLines,
  guestTicketLines,
  addressLines,
  pitchLines,
  planLines,
  rulesLines,
  acceptLines,
  DEMO_BANNER,
  trimBlank,
  confirmDeclineLines,
  declinedLines,
  sendBackMessage,
  namePromptLines,
  mergeInvites,
  nextInvite,
  returnedSlot,
  reopenedLines,
  resentLines,
  backDoneLines,
  backNothingLines,
  isExtraInvite,
  inviteSummary,
  inviteStep,
  payoffLines,
  sentLines,
  doneLines,
  finalDoneLines,
  paidLines,
  signOff,
  ticketCardLines,
  instagramLines,
  type Settings,
  type Invite,
  type Session,
  type StepKey,
  type Step,
} from './cards';

// Pause before the keyboard rises on its own, so the prompt can be read first.
const KEYBOARD_DELAY_MS = 1000;
/** How long the Trace card holds before the invitation comes in. It used to
 *  type out first, which was most of its reading time; it lands whole now,
 *  so the hold carries all of it. */
const TRACE_MS = 2800;
/** Longer when it ends on the guest's name, which comes in late. */
const TRACE_NAMED_MS = 3700;
/** How long the chain card stays once its colour has landed. */
const CHAIN_AUTO_MS = 2600;
/** On the colour card's button: there is one more card, and it matters. */
const LAST_STEP_LABEL = 'TO THE LAST STEP';
/** On the colour card's button when the ticket card comes next. */
const TICKET_LABEL = 'MY TICKET';
/** How long the colour card waits on the ticket before going on without it. */
const TICKET_WAIT_MS = 2500;

type Phase =
  | 'boot'
  | 'code'
  | 'decision'
  | 'confirmDecline'
  | 'name'
  | 'nameConfirm'
  | 'email'
  | 'emailConfirm'
  | 'recover'
  | 'ticket'
  | 'invitee'
  | 'inviteeConfirm'
  | 'verify'
  | 'claimname'
  | 'end';

/** The steps each tappable answer belongs to. A button can be on screen
 *  before its step is: the line it sits on is still typing, and the step only
 *  takes the answer once its lines are down. */
const ACT_PHASES: Record<string, readonly Phase[]> = {
  accept: ['decision', 'confirmDecline'],
  decline: ['decision'],
  'confirm-decline': ['confirmDecline'],
  'name-confirm': ['nameConfirm'],
  'name-retype': ['nameConfirm'],
  'email-confirm': ['emailConfirm'],
  'email-retype': ['emailConfirm'],
  'invitee-confirm': ['inviteeConfirm'],
  'invitee-retype': ['inviteeConfirm'],
  recover: ['code'],
  ticket: ['ticket'],
};


/** How handing the note back to the inviter went. */
type SendBackOutcome = 'sent' | 'dismissed' | 'copied' | 'shown';

/** The token in a /back link: 128 bits, as 32 hex characters. Picked here,
 *  by the browser declining, so the message can be written inside the tap
 *  before the decline has answered; the decline stores it. */
function newBackToken(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** What /api/back answers: the one invitation a /back link reaches. */
type BackAnswer = {
  result: string;
  mine?: boolean;
  inviter: string;
  slot: number;
  was: string | null;
  full: boolean;
  demo?: boolean;
  invites: Invite[];
  /** How many invitations the inviter holds in all. */
  total?: number;
};

export default function Home() {
  const { done, foot, busy, cardId, typeLines, print, skip, clear, truncate, count } =
    useTypewriter();
  const [phase, setPhaseState] = useState<Phase>('boot');
  const phaseRef = useRef<Phase>('boot');
  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseState(p);
  };
  const [input, setInput] = useState('');
  // Step n of total for a first-time guest; null everywhere else (returning
  // guests, declined or dead codes), so the strip never shows for them.
  const [progress, setProgress] = useState<Progress | null>(null);
  // The guest's chain, pinned above the strip, and shown only with it.
  const [chainBar, setChainBar] = useState<ChainBar | null>(null);
  // The chain's colour, once the reveal lands it: every accent on screen
  // takes it, chain bar or none (a guest back on another visit has none).
  const [litHex, setLitHex] = useState<string | null>(null);
  /**
   * The settings as they apply to the world this guest is actually in.
   *
   * Everything but the ticket fields is shared, so this swaps only those two.
   * It exists because a test key is embedded in the sandbox and off in the
   * live room, and the terminal has to show whichever is true for the code in
   * front of it rather than for the install.
   */
  const cfgNow = (): Settings => {
    const c = settingsRef.current;
    return demoRef.current
      ? { ...c, tickets: c.demoTickets, ticketMode: c.demoTicketMode }
      : c;
  };
  const ticketsOn = () => !!cfgNow().tickets;
  /** Start the ticket desk loading while its card types: see warmTicketDesk.
   *  The same test as the form's mount, so nothing is fetched for a desk
   *  that is not going to open here. */
  const warmDesk = () => {
    const s = cfgNow();
    if (s.ticketMode !== 'link') {
      warmTicketDesk(codeRef.current, !!s.ticketTiers);
      void warmTicketSound();
    }
  };
  // The strip is for a first pass only; a returning guest never sees it,
  // even when the steps they are dealt carry on from where they left off.
  const goStep = (key: StepKey) =>
    !restoredRef.current &&
    setProgress({
      step: stepNumber(key, finalSeatRef.current, ticketsOn(), emailAtCheckout(cfgNow())),
      total: stepPlan(finalSeatRef.current, ticketsOn(), emailAtCheckout(cfgNow())).length,
    });
  // After the opening logo comes a gate. Phones only raise the keyboard from
  // code inside a tap, so this tap — dressed as answering the incoming call —
  // is where the input takes focus. It stays mounted and focused, with its
  // keyboard held back until a prompt actually needs an answer.
  const [gate, setGate] = useState(false);
  // Opened at /back: the inviter, coming back for an invite that came back.
  // The ring at the door says so instead of announcing an invitation.
  const [cameBack, setCameBack] = useState(false);
  // 'ready' until it plays (the film is loading), 'on' while it does, 'over'
  // once it has, which takes it off the page.
  const [intro, setIntro] = useState<'ready' | 'on' | 'over'>('ready');
  const [sound, setSound] = useState(false);
  const introDoneRef = useRef<() => void>(() => {});
  /** The film's last light, left over the first card (not after a skip). */
  const [afterglow, setAfterglow] = useState(false);
  const drawnRef = useRef(false);
  // When the film began, so the tap that answered cannot also skip it.
  const filmAtRef = useRef(Infinity);
  // True once a prompt has waited a moment with no keyboard on screen, on a
  // touch device: the guest may not know the screen itself is the way in.
  const [hintReady, setHintReady] = useState(false);
  const [keyboardUp, setKeyboardUp] = useState(false);
  const answerRef = useRef<() => void>(() => {});
  const inputRef = useRef<HTMLInputElement>(null);
  const contactRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef('');
  const sessionRef = useRef<Session | null>(null);
  // Set once the ticket is settled, so a returning guest is not asked twice.
  const paidRef = useRef(false);
  // Opened at /back: the link a guest who declined sends their inviter.
  const onBackRef = useRef(false);
  // Opened from the mail about an unopened invitation (/n/<token>?nudge).
  const nudgeRef = useRef(false);
  // On /back, the one slot that came back. Everything that picks the next
  // invitation is held to it, so the inviter resends that one alone; any
  // other invitation still unsent waits for an ordinary visit.
  const backSlotRef = useRef<number | null>(null);
  // The token a /back link came with, and whether this visit runs on it
  // alone: opened somewhere the inviter has no session, it reaches that one
  // invitation and nothing is saved on this browser.
  const backTokenRef = useRef<string | null>(null);
  const scopedRef = useRef(false);
  // How many invitations the inviter holds, for "INVITE 1 OF 2": a link on
  // its own knows only the one slot.
  const backTotalRef = useRef(0);
  const held = (sess: Session) =>
    scopedRef.current ? backTotalRef.current || sess.invites.length : sess.invites.length;
  // The token for the link this guest texts back when they decline.
  const declineTokenRef = useRef<string | null>(null);
  const declineToken = () => (declineTokenRef.current ??= newBackToken());
  // Held across the address prompt: the reveal is printed on the far side of
  // it, so what the payoff needs has to survive the phase change.
  // Held between typing an address and confirming it.
  const pendingEmailRef = useRef('');
  /** Lines on the contact card before anything was typed into it. RETYPE
   *  goes back to here, dropping the answer and its read-back. */
  const contactBaseRef = useRef(0);
  const payoffRef = useRef<{ minted: Invite[] }>({ minted: [] });
  const denialsRef = useRef(0);
  const submittingRef = useRef(false);
  // The same guard, but as state, because it has to reach the render: while a
  // submit is in flight the input line must not draw at all.
  const [submitting, setSubmitting] = useState(false);
  const bootedRef = useRef(false);
  const settingsRef = useRef<Settings>(FALLBACK);
  const demoRef = useRef(false);
  const pendingPhoneRef = useRef('');
  const handoffRef = useRef('');
  // The invitation text per slot, as /api/invite built it. Not persisted:
  // it is rebuilt by naming, and a returning guest re-taps [SEND AGAIN].
  const messagesRef = useRef<Map<number, string>>(new Map());
  // Which invitation the 'invitee' prompt is currently naming.
  const pendingSlotRef = useRef(0);
  const claimNameRef = useRef('');
  /** The full name read back on the confirm card, sent once it is confirmed. */
  const pendingNameRef = useRef('');
  const revealedRef = useRef(false);
  /** This visit picked up a saved session rather than a fresh accept. */
  const restoredRef = useRef(false);
  /** The restore stopped to ask for the address; the board comes after it. */
  const pendingResumeRef = useRef(false);
  /** The ticket card came from typing their own code: once paid, the
   *  address is what they came for, not the closing cards. */
  const addressAfterPayRef = useRef(false);
  /** Held between typing an invitee's name and confirming it. */
  const pendingInviteeRef = useRef('');
  const invitedNameRef = useRef<string | null>(null);
  // Who sent this invitation, by first name: the nearest name above them on
  // the chain. Null for a seed. A decline sends the invite back to them.
  const inviterRef = useRef<string | null>(null);
  // The note to the inviter, opened by the tap that declined: how it went,
  // once the card saying the code is closed is up.
  const sendingBackRef = useRef<Promise<SendBackOutcome> | null>(null);
  // True when the guest would take the last seat: nobody left to invite.
  const finalSeatRef = useRef(false);
  const last4Ref = useRef('');

  // ── cards ──────────────────────────────────────────────────────
  //
  // Each step is its own card: the screen clears, flashes, fades in, types,
  // and waits. Everything in the flow below still decides WHAT to show; this
  // is only HOW it reaches the screen, so the flow keeps its order, its calls
  // and its phases exactly.
  /** A card has finished typing and a tap moves on (the ▼). */
  const [more, setMore] = useState(false);
  /** Between cards: no input line may draw while one card fades into the next. */
  const [switching, setSwitching] = useState(false);
  /** The card on screen ends in a typed answer. The phase alone cannot say
   *  so: it is set as a step's card finishes, and during the Trace card and
   *  the invitation the phase is still the code prompt's. */
  const [inputCard, setInputCard] = useState(false);
  /** The card on its way out, and which way it goes. */
  const [leaving, setLeaving] = useState<ExitDir | null>(null);
  /** How the next card comes in: the phosphor glow, or quietly. */
  const [arrive, setArrive] = useState<'glow' | 'soft'>('glow');
  /** The words on the CONTINUE button, where a card wants its own. */
  const [continueLabel, setContinueLabel] = useState<string | undefined>(undefined);
  /** Which way the card on screen leaves when it next goes: on to the next
   *  card to the left, back to the right, or simply faded. */
  const exitRef = useRef<ExitDir | null>(null);
  /** The latest onAct, for handlers made before a render that changed it. */
  const actRef = useRef<(act: string) => void>(() => {});
  /** The back control, on the cards that have one. */
  const [backFn, setBackFn] = useState<(() => void) | null>(null);
  /** The sandbox: amber outline throughout, banner on the first cards. */
  const [demoWorld, setDemoWorld] = useState(false);
  const [banner, setBanner] = useState(false);
  /** Resolves the card that is waiting on a tap. */
  const tapRef = useRef<(() => void) | null>(null);
  /** The card on screen takes a tap while it is still coming up as "next". */
  const tapAheadRef = useRef(false);
  /** That tap came. */
  const earlyTapRef = useRef(false);
  /** Bumped by every card, so a card overtaken mid-transition stands down. */
  const cardSeqRef = useRef(0);
  const shownRef = useRef(false);
  /** How many lines the card's own copy takes. Echoes and errors print below
   *  it and are dropped at the next attempt, so a card never piles up. */
  const baseRef = useRef(0);

  const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

  /**
   * Wait for the tap that moves on, or for `ms` if given (the Trace card is
   * the one card that moves by itself). A newer card replacing this one
   * leaves the wait unresolved, which is what stands it down.
   */
  function waitTap(ms?: number, show = !ms): Promise<void> {
    return new Promise<void>((resolve) => {
      let t: ReturnType<typeof setTimeout> | undefined;
      const go = () => {
        if (tapRef.current !== go) return;
        if (t) clearTimeout(t);
        tapRef.current = null;
        setMore(false);
        resolve();
      };
      tapRef.current = go;
      if (ms) t = setTimeout(go, ms);
      if (show) setMore(true);
    });
  }

  /** Move on from a waiting card, leaving the way it went. The focus is taken
   *  back inside the gesture, silently, so a prompt on the next card can
   *  raise the keyboard without a tap of its own. */
  function advanceBy(dir: 'left' | 'right') {
    if (!tapRef.current) return;
    exitRef.current = dir;
    if (phaseRef.current !== 'ticket') inputRef.current?.focus({ preventScroll: true });
    tapRef.current();
  }

  type CardOpts = {
    /** 'tap': ▼ and wait. 'auto': move on by itself (Trace). Otherwise the
     *  card ends in an input or an action, which moves things on itself. */
    advance?: 'tap' | 'auto';
    /** The card ends in a typed answer: leave the keyboard where it is. */
    input?: boolean;
    /** Already read once: print it whole, and come in quietly. */
    instant?: boolean;
    /** A change of state within one step (naming → sending): no glow. */
    flash?: boolean;
    back?: () => void;
    /** With 'tap': also move on by itself this long after the card is up. */
    autoMs?: number;
    /** A tap while the card is still coming up counts as moving on, not
     *  only as "show it all" — for a card whose wait is not typing. */
    tapAhead?: boolean;
    /** In place of CONTINUE on the button at the foot of the card. */
    label?: string;
    /** Called once the copy is on screen, before any wait for a tap. */
    onShown?: () => void;
    /** Pinned under the input line: what the guest answers lands above it. */
    foot?: Line[];
  };

  /**
   * Show one card. Resolves once it is on screen and, for a 'tap' card, once
   * the guest has moved on. Resolves false if a newer card took over first —
   * the caller then has nothing more to do.
   */
  async function showCard(lines: Line[], o: CardOpts = {}): Promise<boolean> {
    // The music follows where they are: each card brings in what the steps
    // behind it have earned, a returning guest's included.
    const at = sessionRef.current;
    if (at) {
      if (at.chainRevealed) setLayers(3);
      else {
        setLayers(at.inviteSent ? 2 : 1);
        if (at.ticketPaid && ticketsOn() && cfgNow().ticketMode !== 'link' && !addressAfterPayRef.current)
          ticketBuild('receipt');
      }
    }
    const me = ++cardSeqRef.current;
    const stale = () => cardSeqRef.current !== me;
    tapAheadRef.current = !!o.tapAhead;
    earlyTapRef.current = false;
    tapRef.current = null;
    setMore(false);
    setBackFn(null);
    setContinueLabel(undefined);
    setSwitching(true);

    // Out: a fade, drifting a touch left for CONTINUE and right for BACK, so
    // the button reads as having moved it.
    const exit = exitRef.current ?? 'fade';
    exitRef.current = null;
    if (shownRef.current && !reducedMotion()) {
      setLeaving(exit);
      await sleep(exit === 'fade' ? 180 : 200);
      if (stale()) return false;
    }
    shownRef.current = true;
    // In: the whole card glows in, softly and without moving — the flash
    // between cards — or quietly, for a card already read or a change of
    // state inside one step.
    setArrive(o.instant || o.flash === false ? 'soft' : 'glow');
    clear();
    setLeaving(null);
    setInputCard(!!o.input);
    // A card with nothing to type takes the keyboard away: iOS only closes
    // one by blurring, and a keyboard left up hides the ▼ and the buttons.
    // The tap that leaves the card takes focus back silently, so the next
    // prompt can still raise it.
    if (!o.input) inputRef.current?.blur();
    if (o.back) {
      const back = o.back;
      setBackFn(() => back);
    }

    const body = trimBlank(lines);
    if (o.instant) print(body, { foot: o.foot });
    else await typeLines(body, { foot: o.foot });
    if (stale()) return false;
    baseRef.current = count();
    setSwitching(false);
    if (o.label) setContinueLabel(o.label);
    o.onShown?.();

    if (o.advance && !(o.tapAhead && earlyTapRef.current)) {
      await waitTap(
        o.autoMs ?? (o.advance === 'auto' ? TRACE_MS : undefined),
        o.advance === 'tap'
      );
      if (stale()) return false;
    }
    tapAheadRef.current = false;
    return true;
  }

  /** Set once the guest has accepted or declined: there is no going back
   *  into the invitation after that, even from a back tap already in flight. */
  const deckClosedRef = useRef(false);
  /** A returning guest who has seen the closing cards sees them again, but
   *  after whatever they still have to do. */
  const closingOwedRef = useRef(false);
  /** Set while the guest sends the extra invitation their ticket tier came
   *  with: once it is out, the closing cards follow, as they would have
   *  straight after the paid card. */
  const extraClosingRef = useRef(false);
  /** The invitation board, once it has been on screen this visit. */
  const summaryShownRef = useRef(false);
  /** Where the invitations stand, held across the ticket for the Done card. */
  const closingBoardRef = useRef<Line[]>([]);
  /** Link-mode ticket: opened once, so the cards move on once. */
  const ticketOpenedRef = useRef(false);
  const ticketShownRef = useRef(false);

  /**
   * Cards 3–6, the only stretch with a way back. Nothing here calls the
   * server or changes the step — the code has been checked already — so
   * going back is only ever a redraw. Resolves the first time the last card
   * (the decision) is on screen.
   */
  function runDeck(deck: Line[][], onCard?: (i: number) => void): Promise<void> {
    deckClosedRef.current = false;
    let seen = -1;
    return new Promise<void>((reached) => {
      const go = async (i: number) => {
        if (deckClosedRef.current) return;
        const last = i === deck.length - 1;
        const instant = i <= seen;
        onCard?.(i);
        const ok = await showCard(deck[i], {
          advance: last ? undefined : 'tap',
          instant,
          back:
            i > 0
              ? () => {
                  exitRef.current = 'right';
                  void go(i - 1);
                }
              : undefined,
          // The decision card ends in its own two buttons, ACCEPT and
          // DECLINE, so it has a BACK but no CONTINUE.
          onShown: () => {
            seen = Math.max(seen, i);
            if (last) reached();
          },
        });
        if (ok && !last) void go(i + 1);
      };
      void go(0);
    });
  }

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://hyperlink.rsvp';

  // ── boot sequence ──────────────────────────────────────────────
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    (async () => {
      // Listen through the real mixer on a preview, without touching a
      // session, an invitation, Stripe or even the status endpoint.
      // NEXT_PUBLIC_SOUNDCHECK is set only for the separate preview host.
      const soundcheck =
        (process.env.NEXT_PUBLIC_VERCEL_ENV === 'preview' ||
          process.env.NEXT_PUBLIC_SOUNDCHECK === '1' ||
          process.env.NODE_ENV === 'development') &&
        new URLSearchParams(window.location.search).get('soundcheck') === '1';
      const statusP = soundcheck ? null : fetch('/api/status').then((r) => r.json()).catch(() => null);
      const answered = new Promise<void>((r) => {
        answerRef.current = r;
      });

      // Dev-only: /?chainPreview=BLUE plays the closing screen in that chain's
      // colour without spending a code. NODE_ENV is inlined at build time, so
      // a production build strips this branch and the palette import with it.
      if (process.env.NODE_ENV !== 'production') {
        const want = new URLSearchParams(window.location.search).get('chainPreview');
        if (want) {
          const status = await statusP;
          if (status?.settings) settingsRef.current = status.settings;
          const { CHAIN_PALETTE, chainColor } = await import('@/lib/config');
          const chain = chainColor(want.toUpperCase());
          const cfg = settingsRef.current;
          const head = [
            L('*** CHAIN PREVIEW — DEV ONLY. ***', 'warn'),
            L('*** NO CODE WAS SPENT. ***', 'warn'),
            BLANK,
          ];
          if (chain) {
            // A short hold: the preview is for looking at colours, not reading.
            await showCard([...head, ...doneLines(cfg)], { advance: 'tap' });
            const sign = signOff(chain, !reducedMotion(), 1500, 'YOUR FULL NAME');
            const logo = sign.find((l) => l.logo);
            if (logo) {
              const settled = logo.onSettled;
              logo.onSettled = () => {
                settled?.();
                setLitHex(chain.hex);
              };
            }
            await showCard(sign, { advance: 'tap', label: LAST_STEP_LABEL });
            await showCard(instagramLines(cfg));
          } else {
            await showCard([
              ...head,
              L(`NO CHAIN CALLED ${want.toUpperCase()}. TRY:`),
              ...CHAIN_PALETTE.map((c) => L(`  /?chainPreview=${c.name}`, 'dim')),
            ]);
          }
          setPhase('end');
          return;
        }

        // Dev-only: /?chainBarPreview (or =PINK, any chain) walks the chain
        // bar through every moment it reacts to — the invitation reaching
        // them, accepting, naming each guest, paying, the colour — one tap
        // apiece, without spending a code or needing a card form.
        const barWant = new URLSearchParams(window.location.search).get('chainBarPreview');
        if (barWant !== null) {
          const { chainColor } = await import('@/lib/config');
          const chain = chainColor((barWant || 'BLUE').toUpperCase()) ?? chainColor('BLUE');
          const say = (...t: string[]) => t.map((s, i) => L(s, i ? 'dim' : undefined));
          const step = async (n: number, lines: Line[]) => {
            setProgress({ step: n, total: 6 });
            await showCard(lines, { advance: 'tap', flash: false });
          };
          setChainBar({
            above: [
              { name: 'RYAN', position: 4 },
              { name: 'KERA', position: 9 },
            ],
            more: true,
            you: null,
            deadline: Date.now() + 47 * 3600 * 1000,
            picks: [null, null],
            open: 38,
            capacity: 120,
            lit: null,
            paid: false,
          });
          await step(1, [
            L('*** CHAIN BAR PREVIEW — DEV ONLY. ***', 'warn'),
            BLANK,
            ...say('AN INVITATION, OPEN.', 'THE CHAIN REACHES YOU, AND WAITS.'),
          ]);
          setChainBar((c) => c && { ...c, you: 23, deadline: null });
          await step(2, say('ACCEPTED.', 'A LIGHT PASSES BETWEEN KERA AND YOU.'));
          setChainBar((c) => c && { ...c, picks: ['Maya', null] });
          await step(3, say('FIRST GUEST NAMED.', 'MAYA JOINS THE RUN. HOTTER.'));
          setChainBar((c) => c && { ...c, picks: ['Maya', 'Jordan'] });
          await step(4, say('SECOND GUEST NAMED.', 'THE WHOLE CHAIN RUNS. HOTTER STILL.'));
          setChainBar((c) => c && { ...c, paid: true });
          await step(5, say('TICKET PAID.', 'THE SLAM, THEN THE SONG: 129 BPM.'));
          // The most a tier gives ($35: two more), so the fullest the bar gets.
          setChainBar((c) => c && { ...c, picks: [...c.picks, null, null] });
          await step(5, say('A TIER THAT CAME WITH TWO EXTRA INVITES.', 'TWO NEW LINKS FORM ON THE END.'));
          setChainBar((c) => c && { ...c, picks: [...c.picks.slice(0, -2), 'Sam', null] });
          await step(5, say('THE FIRST EXTRA NAMED.', 'THE SONG REACHES THEM TOO.'));
          setChainBar((c) => c && { ...c, picks: [...c.picks.slice(0, -1), 'Lee'] });
          await step(5, say('THE SECOND EXTRA NAMED.', 'THE WHOLE CHAIN, AT ITS LONGEST.'));
          setProgress({ step: 6, total: 6 });
          const sign = signOff(chain, !reducedMotion(), 1500, 'YOUR FULL NAME');
          const logo = sign.find((l) => l.logo);
          if (logo && chain) {
            const settled = logo.onSettled;
            logo.onSettled = () => {
              settled?.();
              setChainBar((c) => c && { ...c, lit: chain });
              setLitHex(chain.hex);
            };
          }
          await showCard(sign, { advance: 'tap', autoMs: CHAIN_AUTO_MS, label: LAST_STEP_LABEL });
          setPhase('end');
          return;
        }
      }

      preloadSound();

      // /back is the link a guest who declined texts to whoever invited
      // them: the same terminal, opened to welcome the inviter back.
      const onBack = window.location.pathname.replace(/\/+$/, '') === '/back';
      onBackRef.current = onBack;
      setCameBack(onBack);

      // First the line rings, and the guest picks up (see `gate` above). The
      // tap is also what lets the phone play the music under the opening.
      setGate(true);
      await answered;
      setGate(false);
      setSound(true);

      // Then the mark, alone and centred on the screen:
      // the halves slam shut, the chain locks in, every colour takes a beat.
      if (reducedMotion()) {
        setIntro('over');
        void startSound(true);
      } else {
        await soundReady();
        await new Promise<void>((r) => {
          introDoneRef.current = r;
          setIntro('on');
        });
        setIntro('over');
      }
      settleSound();

      if (soundcheck) {
        void warmTicketSound();
        const check = (text: string, label: string, onShown?: () => void) =>
          showCard([L('// SOUND CHECK · PREVIEW', 'dim'), BLANK, L(text)], { advance: 'tap', label, instant: true, onShown });
        // The same cues, in the same order, as the invite. In the invite
        // the Trace card gives the bass a few seconds to itself.
        await check('TRACE · INTRO, THEN BASS ALONE', 'PICKED YOU');
        const reading: Line[][] = [
          pitchLines(),
          planLines(12, 40, FALLBACK),
          rulesLines(),
          acceptLines(FALLBACK).filter((line) => !line.spans.some((span) => span.act)),
        ];
        const next = ['PLAN', 'RULES', 'DECISION', 'ACCEPT'];
        for (let i = 0; i < reading.length; i++) {
          readingCue(READING[i]);
          await showCard(
            [L('// SOUND CHECK · PREVIEW', 'dim'), BLANK, ...reading[i]],
            { advance: 'tap', label: next[i], instant: true }
          );
        }
        setLayers(1);
        await check('ACCEPT · SYNTHS IN', 'CONFIRM NAME');
        playAccent('name');
        await check('NAME CONFIRMED · SYNTH ACCENT', 'I SENT IT');
        playAccent('first-send');
        setLayers(2);
        await check('FIRST INVITE · DRUM FILL', 'SEND SECOND INVITE');
        playAccent('second-send');
        await check('SECOND INVITE · VOCAL ADLIB', 'OPEN CHECKOUT');
        playAdlib();
        await check('PAY SCREEN · VOCAL LOOP', 'SIMULATE PAYMENT', () => ticketBuild('checkout'));
        ticketBuild('receipt');
        await check('PAYMENT CONFIRMED · MELATONIN', 'CALENDAR');
        ticketLeadIn(true, true);
        await check('CALENDAR · LAST 8 MELATONIN BARS', 'REVEAL CHAIN');
        const { chainColor } = await import('@/lib/config');
        const chain = chainColor('BLUE');
        setProgress({ step: 6, total: 6 });
        setChainBar({
          above: [
            { name: 'RYAN', position: 4 },
            { name: 'KERA', position: 9 },
          ],
          more: true,
          you: 23,
          deadline: null,
          picks: ['Maya', 'Jordan'],
          open: 38,
          capacity: 120,
          lit: null,
          paid: true,
        });
        const fullDrop = hasTicketDrop();
        const ms = chain ? chainSound() : null;
        if (!chain || ms === null) {
          setLayers(3);
          await check('SOUND NOT READY OR MUTED.', 'REPLAY');
        } else {
          const sign = signOff(chain, !reducedMotion(), undefined, 'YOUR FULL NAME');
          const logo = sign.find((l) => l.logo);
          if (logo) {
            const settled = logo.onSettled;
            logo.onSettled = () => {
              settled?.();
              setChainBar((c) => c && { ...c, lit: chain });
              setLitHex(chain.hex);
            };
          }
          const end = L(fullDrop ? 'CHAIN REVEAL · 1:41 · PLAYS OUT TO 2:38, THEN SILENCE' : 'CHAIN REVEAL · STEM FALLBACK', 'dim');
          if (!(await showCard([...sign, BLANK, end], { advance: 'tap', tapAhead: true, label: 'REPLAY' }))) return;
        }
        window.location.reload();
        return;
      }

      const status = await statusP;
      if (status?.settings) settingsRef.current = status.settings;

      // Returning guest: restore their minted code from this device.
      let saved: Session | null = null;
      try {
        saved = JSON.parse(localStorage.getItem('hl_session') ?? 'null');
      } catch {}

      // Share links arrive as /?c=CODE.
      const c = new URLSearchParams(window.location.search).get('c');
      nudgeRef.current = new URLSearchParams(window.location.search).has('nudge');
      const t = new URLSearchParams(window.location.search).get('t');
      backTokenRef.current = onBack && t && /^[a-f0-9]{32}$/.test(t) ? t : null;
      const linkCode = c ? c.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';

      // A link to some other code wins over the saved session: they came to
      // use that code. The saved session stays on the device untouched until
      // the new code is actually accepted (which overwrites it), so a guest
      // who just peeks at a friend's link doesn't lose their own seat.
      // Their own child code is the exception — that is still them.
      const ownCode = (c: string) =>
        c === saved?.code ||
        c === saved?.childCode ||
        !!saved?.invites?.some((i) => i.code === c);
      if (saved?.code && linkCode && !ownCode(linkCode)) {
        saved = null;
      }

      // Never trust the local copy blindly. A purge, revoke or kill happens on
      // the server and cannot reach this device, so ask before replaying it.
      // A node that doesn't answer isn't proof of anything: keep the session.
      if (saved?.code) {
        const worldChanged =
          !!saved.epoch && !!status?.epoch && saved.epoch !== status.epoch;
        const check = worldChanged
          ? { result: 'gone' }
          : await api('/api/session', { code: saved.code, epoch: saved.epoch });
        if (check?.result === 'gone') {
          try {
            localStorage.removeItem('hl_session');
          } catch {}
          saved = null;
        }
      }

      // A /back link carries a token for the one invitation that came back
      // (see /api/back). On the inviter's own browser it only says which
      // slot; anywhere else it is the way in, to that slot alone, and any
      // session saved here is left as it is.
      const bv: BackAnswer | null = backTokenRef.current
        ? await api('/api/back', { t: backTokenRef.current, code: saved?.code })
        : null;
      if (bv?.result === 'ok' && !bv.mine) {
        await scopedBack(bv);
        return;
      }

      if (saved?.code) {
        // Replay with the event details as they stand now — the date and the
        // neighbourhood are edited from admin after people accept. The copy
        // saved at accept time only stands in when the node did not answer.
        if (status?.settings) saved.settings = status.settings;

        // A session saved by the one-invite build carries a single childCode
        // and no slot list. Seed slot 1 from it so there is something to draw
        // if the node cannot be reached; the fetch below replaces it with the
        // truth, including the second invitation they are now owed.
        if (!Array.isArray(saved.invites)) {
          saved.invites = saved.childCode
            ? [
                {
                  slot: 1,
                  code: saved.childCode,
                  status: 'unused',
                  invitedName: saved.invitedName ?? null,
                  shared: !!saved.inviteSent,
                },
              ]
            : [];
        }
        sessionRef.current = saved;
        restoredRef.current = true;
        // Everything after this speaks for that code — the ticket form charges
        // against it, and the address is saved against it.
        codeRef.current = saved.code;

        // The browser cannot know what happened to those codes while this
        // guest was away — accepted, declined, killed, or the room sealing.
        // Ask, so the board they come back to is true. A node that does not
        // answer leaves the saved copy in place rather than showing nothing.
        const fresh = await api('/api/invites', { code: saved.code });
        if (fresh?.result === 'ok' && Array.isArray(fresh.invites)) {
          saved.invites = mergeInvites(saved.invites, fresh.invites as Invite[]);
          saved.full = !!fresh.full;
        }
        // And whether the ticket is paid: the node knows about a payment the
        // webhook or a reconciled sale settled while they were away, and this
        // device does not. Only ever learns "paid" from it — a node that does
        // not answer leaves the ticket owed, which is the side that can be
        // put right with a tap.
        const own = await api('/api/code', { code: saved.code });
        if (own?.result === 'yours' && own.unpaid === false && cfgNow().tickets) {
          saved.ticketPaid = true;
        }
        if (own?.result === 'yours' && typeof own.noInstagram === 'boolean') {
          saved.noInstagram = own.noInstagram;
        }
        saveSession();

        // Back for the invite that came back: welcomed by name, then
        // straight to that one invitation. If it has already gone out again,
        // this is an ordinary visit.
        const back = !onBack
          ? null
          : bv?.result === 'ok'
            ? nextInvite(saved.invites, !!saved.full, bv.slot)
              ? bv.slot
              : null
            : returnedSlot(saved.invites, !!saved.full);
        if (back !== null) {
          if (!(await showCard(welcomeBackLines(saved.name ?? ''), { advance: 'tap' }))) return;
          backSlotRef.current = back;
          await askEmailOrResume(saved);
          return;
        }

        // Asked to nudge: whatever is still unopened is put back in front of
        // them to send, though it went out once already.
        if (nudgeRef.current && saved.invites.some((i) => i.status === 'unused')) {
          saved.invites = saved.invites.map((i) => (i.status === 'unused' ? { ...i, shared: false } : i));
          await askEmailOrResume(saved);
          return;
        }

        // Once the address is out, it is what someone opening their own link
        // came for. This is the link in their calendar event and their
        // acceptance mail, and for a guest with no Instagram it is the only
        // way the address reaches them — but on the phone they accepted on,
        // the saved session used to replay the board and the closing cards
        // and never show it. Only a fresh browser typing the code got it.
        // A ticket still owed reads 'unpaid', not 'open', so paying still
        // comes first.
        if (own?.result === 'yours' && own.address?.state === 'open') {
          await showAddress(own.address, saved.code);
          return;
        }

        // A guest with no Instagram was told to open their invite link 48
        // hours before. ADDR DROP is set by hand and may not be 48 hours, so
        // if they come early they are told where it really stands — when it
        // drops, or that it is not set yet — before their board, instead of
        // a replay of the cards that ends on "OPEN IT AGAIN" with no time.
        if (
          own?.result === 'yours' &&
          saved.noInstagram &&
          (own.address?.state === 'early' || own.address?.state === 'sealed')
        ) {
          if (!(await showCard(addressLines(own.address), { advance: 'tap' }))) return;
        }

        // The address comes before anything else. It is asked for straight
        // after the name, so a guest who left in between was never asked —
        // and it is the only way back to someone who has not paid, and where
        // their receipt goes. The board follows once it is in.
        await askEmailOrResume(saved);
        return;
      }

      // Only seal the door for someone arriving empty-handed. A code in hand
      // gets validated on its own terms — that's what keeps demo codes usable
      // after the real party has filled, and a real code still hears 'full'.
      if (status?.full && !c && !onBack) {
        await showCard(FULL_LINES);
        setPhase('end');
        return;
      }

      // No boot chatter: the first thing printed is the invitation itself. A
      // link already carries its code, so it just opens; otherwise ask for it.
      await showCard(
        c
          ? [L('OPENING YOUR INVITATION ...', 'dim')]
          : onBack
            ? welcomeBackElsewhere(settingsRef.current)
            : accessPrompt(),
        { input: true, foot: accessFoot(settingsRef.current) }
      );
      setPhase('code');

      if (c) {
        const clean = linkCode.slice(0, 12);
        for (let i = 1; i <= clean.length; i++) {
          setInput(clean.slice(0, i));
          await new Promise((r) => setTimeout(r, 55));
        }
        await new Promise((r) => setTimeout(r, 350));
        submit(clean);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── submit handlers per phase ──────────────────────────────────
  async function submit(raw: string) {
    if (submittingRef.current) return;
    const value = raw.trim();
    if (!value) return;
    submittingRef.current = true;
    setSubmitting(true);
    setInput('');
    // The last attempt's echo and error go; the card's own copy stays.
    truncate(baseRef.current);
    try {
      const p = phaseRef.current; // ref, not closure state — boot autofill calls this
      if (p === 'code') await submitCode(value);
      else if (p === 'decision') await submitDecision(value);
      else if (p === 'confirmDecline') await submitConfirmDecline(value);
      else if (p === 'name') await submitName(value);
      else if (p === 'email') await submitEmail(value);
      else if (p === 'recover') await submitRecover(value);
      else if (p === 'invitee') await submitInvitee(value);
      else if (p === 'verify') await submitVerify(value);
      else if (p === 'claimname') await submitClaimName(value);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  /**
   * Their own code, already accepted: the address, or where it stands. A
   * ticket still owed comes first, whatever the address is doing — a guest
   * who left at the payment card and came back with their code must be able
   * to pay here, not be told to pay somewhere this screen never shows them.
   * Once it is paid, the address is asked for again.
   */
  async function showYours(
    res: {
      address?: { state: string; address?: string; at?: string };
      unpaid?: boolean;
      demo?: boolean;
      resume?: {
        name: string;
        position: number | null;
        capacity: number;
        chain: ChainColor | null;
        emailOnFile: boolean;
        instagramOnFile?: boolean;
        noInstagram?: boolean;
        epoch: string;
      };
    },
    code: string
  ) {
    setProgress(null);
    // Not finished — the ticket is still owed — on a device that kept no
    // session (another phone, Instagram's own browser, or the sandbox,
    // which is never saved). The node's copy is rebuilt into one and the
    // flow picks up as a restore would: their board, any invitation still
    // to send, the ticket, then the closing cards with their chain's colour
    // and the Instagram link.
    if ((res.unpaid || onBackRef.current || nudgeRef.current) && res.resume && code) {
      const r = res.resume;
      demoRef.current = !!res.demo;
      setDemoWorld(!!res.demo);
      const fresh = await api('/api/invites', { code });
      if (fresh?.result === 'ok' && Array.isArray(fresh.invites)) {
        const sess: Session = {
          code,
          name: r.name,
          position: r.position ?? 0,
          seat: r.position ?? undefined,
          capacity: r.capacity,
          invites: mergeInvites([], fresh.invites as Invite[]),
          full: !!fresh.full,
          demo: !!res.demo,
          epoch: r.epoch,
          settings: settingsRef.current,
          chain: r.chain ?? null,
          emailOnFile: r.emailOnFile,
          instagramOnFile: !!r.instagramOnFile,
          noInstagram: !!r.noInstagram,
          fromNode: true,
          ...(res.unpaid ? {} : { ticketPaid: true }),
        };
        // Opened from the link to the invite that came back — on /back it
        // is asked for even once they have paid. Welcomed by name, then
        // that one invitation. Nothing came back: on as before.
        const back = onBackRef.current ? returnedSlot(sess.invites, sess.full ?? false) : null;
        const nudged = nudgeRef.current && sess.invites.some((i) => i.status === 'unused');
        if (back !== null || res.unpaid || nudged) {
          sessionRef.current = sess;
          restoredRef.current = true;
          codeRef.current = code;
          saveSession();
          if (back !== null) {
            if (!(await showCard(welcomeBackLines(sess.name), { advance: 'tap' }))) return;
            backSlotRef.current = back;
          }
          await askEmailOrResume(sess);
          return;
        }
      }
      // The invitations could not be read: the ticket alone, as before.
    }
    if (res.unpaid && code) {
      codeRef.current = code;
      demoRef.current = !!res.demo;
      setDemoWorld(!!res.demo);
      addressAfterPayRef.current = true;
      warmDesk();
      // Already heard on the second invite unless they never sent one.
      playAdlib();
      if (!(await showCard(unpaidTicketLines(cfgNow())))) return;
      setPhase('ticket');
      return;
    }
    await showAddress(res.address ?? { state: 'sealed' }, code);
  }

  const normalize = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

  // The last-4 check travels with every code lookup and with the accept,
  // so a forwarded link cannot be redeemed by whoever happens to hold it.
  async function submitCode(value: string) {
    print([L(`> ${value.toUpperCase()}`, 'dim')]);
    const res = await api('/api/code', {
      code: value,
      last4: last4Ref.current,
      // A seat holder's own code on /back also brings their board, so the
      // invitation that came back can be resent from any device.
      ...(onBackRef.current ? { back: true } : {}),
      ...(nudgeRef.current ? { nudge: true } : {}),
    });
    if (res?.result === 'needname') {
      codeRef.current = normalize(value);
      await showCard(CLAIM_NAME_PROMPT, { input: true });
      setPhase('claimname');
    } else if (res?.result === 'wrongname') {
      await typeLines([
        L('THAT IS NOT THE NAME ON THIS INVITATION.', 'warn'),
        L('IT WAS MEANT FOR SOMEONE ELSE', 'dim'),
      ]);
    } else if (res?.result === 'needverify') {
      codeRef.current = normalize(value);
      await showCard(VERIFY_PROMPT, { input: true });
      setPhase('verify');
    } else if (res?.result === 'wrongphone') {
      await typeLines([
        L('THAT IS NOT THE PHONE THIS WAS SENT TO.', 'warn'),
        L('THIS INVITATION BELONGS TO SOMEONE ELSE', 'dim'),
      ]);
    } else if (res?.result === 'valid') {
      codeRef.current = res.code;
      demoRef.current = !!res.demo;
      invitedNameRef.current = res.invitedName ?? null;
      finalSeatRef.current = res.spotsRemaining === 1;
      goStep('accept');
      await showInvitation(res);
      setPhase('decision');
    } else if (res?.result === 'yours') {
      await showYours(res, normalize(value));
    } else if (res?.result === 'dead') {
      await showCard([...DEAD_LINES, ...accessPrompt()], {
        foot: accessFoot(settingsRef.current),
        input: true,
      });
    } else if (res?.result === 'full') {
      await showCard(FULL_LINES);
      setPhase('end');
    } else if (res?.result === 'ratelimited') {
      await typeLines([
        L('TOO MANY ATTEMPTS — TRACE INITIATED', 'warn'),
        L('COOL DOWN, TRY AGAIN LATER', 'dim'),
      ]);
    } else if (res?.result === 'error') {
      await typeLines(FAULT_LINES);
    } else {
      const msg = DENIALS[Math.min(denialsRef.current++, DENIALS.length - 1)];
      // The prompt is still on the card above; only the refusal is new.
      await typeLines([L(msg, 'warn')]);
    }
  }

  async function submitVerify(value: string) {
    const digits = value.replace(/\D/g, '');
    print([L(`> ${digits || value}`, 'dim')]);
    if (digits.length !== 4) {
      await typeLines([
        L('FOUR DIGITS — THE LAST 4 OF', 'warn'),
        L('YOUR PHONE NUMBER', 'warn'),
      ]);
      return;
    }
    last4Ref.current = digits;
    await typeLines([L('CHECKING ...', 'dim')]);
    const res = await api('/api/code', { code: codeRef.current, last4: digits });
    if (res?.result === 'valid') {
      demoRef.current = !!res.demo;
      invitedNameRef.current = res.invitedName ?? null;
      finalSeatRef.current = res.spotsRemaining === 1;
      goStep('accept');
      await showInvitation(res);
      setPhase('decision');
    } else if (res?.result === 'needname') {
      await showCard(CLAIM_NAME_PROMPT, { input: true });
      setPhase('claimname');
    } else if (res?.result === 'wrongphone' || res?.result === 'needverify') {
      last4Ref.current = '';
      await typeLines([
        L('THAT IS NOT THE PHONE THIS WAS SENT TO.', 'warn'),
        L('THIS INVITATION BELONGS TO SOMEONE ELSE', 'dim'),
      ]);
    } else if (res?.result === 'yours') {
      await showYours(res, codeRef.current);
    } else if (res?.result === 'dead') {
      await showCard([...DEAD_LINES, ...accessPrompt()], {
        foot: accessFoot(settingsRef.current),
        input: true,
      });
      setPhase('code');
    } else if (res?.result === 'full') {
      await showCard(FULL_LINES);
      setPhase('end');
    } else if (res?.result === 'ratelimited') {
      await typeLines([L('TOO MANY ATTEMPTS — COOL DOWN', 'warn')]);
    } else {
      await typeLines(FAULT_LINES);
    }
  }

  /**
   * The name challenge. Whoever sent this typed a first name; the recipient
   * has to produce it. Deliberately never shown beforehand — displaying it
   * would hand the answer to anyone holding the link.
   */
  async function submitClaimName(value: string) {
    const given = value.trim();
    print([L(`> ${given}`, 'dim')]);
    if (given.length < 1) {
      await typeLines([L('TYPE YOUR FIRST NAME', 'warn')]);
      return;
    }
    claimNameRef.current = given;
    await typeLines([L('CHECKING ...', 'dim')]);
    const res = await api('/api/code', {
      code: codeRef.current,
      last4: last4Ref.current,
      claimName: given,
    });
    if (res?.result === 'valid') {
      invitedNameRef.current = res.invitedName ?? null;
      finalSeatRef.current = res.spotsRemaining === 1;
      goStep('accept');
      demoRef.current = !!res.demo;
      await showInvitation(res);
      setPhase('decision');
    } else if (res?.result === 'wrongname' || res?.result === 'needname') {
      claimNameRef.current = '';
      await typeLines([
        L('THAT IS NOT THE NAME ON THIS INVITATION.', 'warn'),
        L('IT WAS MEANT FOR SOMEONE ELSE', 'dim'),
      ]);
    } else if (res?.result === 'yours') {
      await showYours(res, codeRef.current);
    } else if (res?.result === 'dead') {
      await showCard([...DEAD_LINES, ...accessPrompt()], {
        foot: accessFoot(settingsRef.current),
        input: true,
      });
      setPhase('code');
    } else if (res?.result === 'full') {
      await showCard(FULL_LINES);
      setPhase('end');
    } else if (res?.result === 'ratelimited') {
      await typeLines([L('TOO MANY ATTEMPTS — COOL DOWN', 'warn')]);
    } else {
      await typeLines(FAULT_LINES);
    }
  }

  async function submitDecision(value: string) {
    const v = value.toUpperCase();
    print([L(`> ${v}`, 'dim')]);
    if (['ACCEPT', 'A', 'YES', 'Y'].includes(v)) {
      acceptSlam(msToBeat());
      setLayers(1);
      goStep('name');
      await showCard(namePromptLines(settingsRef.current, invitedNameRef.current), {
        input: true,
      });
      setPhase('name');
    } else if (['DECLINE', 'D', 'NO', 'N'].includes(v)) {
      await showCard(confirmDeclineLines(inviterRef.current));
      setPhase('confirmDecline');
    } else {
      await typeLines([L('UNRECOGNIZED — ACCEPT OR DECLINE. THERE IS NO MAYBE.')]);
    }
  }

  async function submitConfirmDecline(value: string) {
    const v = value.toUpperCase();
    print([L(`> ${v}`, 'dim')]);
    if (['ACCEPT', 'A', 'YES', 'Y'].includes(v)) {
      acceptSlam(msToBeat());
      setLayers(1);
      goStep('name');
      await showCard(
        [
          L('RECONSIDERED. WISE.', 'dim'),
          ...namePromptLines(settingsRef.current, invitedNameRef.current),
        ],
        { input: true }
      );
      setPhase('name');
      return;
    }
    if (['DECLINE', 'D'].includes(v)) {
      const res = await api('/api/decline', { code: codeRef.current, back: declineToken() });
      if (res?.result === 'error') {
        // Nothing was burned — keep them here rather than dead-ending them.
        sendingBackRef.current = null;
        await typeLines(FAULT_LINES);
        return;
      }
      setProgress(null);
      await showCard(res?.result === 'declined' ? declinedLines(inviterRef.current) : DEAD_LINES);
      setPhase('end');
      const sending = sendingBackRef.current;
      sendingBackRef.current = null;
      if (sending && res?.result === 'declined') reportSendBack(await sending);
      return;
    }
    await typeLines([
      L('TYPE DECLINE TO CONFIRM,'),
      L('OR ACCEPT TO RECONSIDER'),
    ]);
  }

  function saveSession() {
    const s = sessionRef.current;
    // A /back link opened without their session: nothing of theirs is kept
    // on this browser, which may be someone else's.
    if (!s || scopedRef.current) return;
    // Everything that changes a guest's invitations saves the session, so
    // this is where the chain bar hears that someone was named — and that
    // the ticket is paid.
    setChainBar((c) =>
      c && {
        ...c,
        you: s.position ?? c.you,
        picks: s.invites.map((i) => i.invitedName ?? null),
        paid: !!s.ticketPaid,
      }
    );
    try {
      // A demo run must not overwrite a real guest's saved session.
      if (!s.demo) localStorage.setItem('hl_session', JSON.stringify(s));
    } catch {}
  }

  /**
   * Call as the sign-off is about to print. Returns whether the mark should
   * travel to the chain colour, and records that it has, so the transition
   * plays once per guest — a return visit shows the settled colour. Saved
   * before it plays, so leaving mid-transition still counts as seen.
   */
  function claimChainReveal(): boolean {
    const s = sessionRef.current;
    if (!s?.chain) return false;
    const animate = !s.chainRevealed && !reducedMotion();
    s.chainRevealed = true;
    saveSession();
    return animate;
  }

  // ── naming the people you get to bring ─────────────────────────
  /**
   * No phone number is asked for here on purpose. Nothing on the web can read
   * an iPhone's contacts, so demanding a number sends the inviter out to the
   * Contacts app — the same leak that loses people at the Instagram link.
   * They give a first name instead, and the OS share sheet acts as the contact
   * picker on the next tap.
   *
   * Each invitation is named separately, when they choose to spend it. Asking
   * for both names up front would make the second one a chore to get past
   * rather than a thing they wanted.
   */
  /**
   * The address. Required, because it is the only thing that reaches a guest
   * who has not paid yet — their code lives in a text thread we cannot see,
   * and Instagram opens links in its own webview, where a saved session does
   * not exist. Shape-checked only: the real test is whether mail arrives, and
   * rejecting an odd-looking but valid address at the prompt is worse than
   * accepting one that bounces.
   */
  /**
   * Print the trace and then the invitation. Every gate lands here — a bare
   * code, the last-4 check and the name challenge each used to carry their own
   * copy of this block, which is three places to forget a line.
   */
  async function showInvitation(res: {
    spotsRemaining: number;
    capacity: number;
    demo?: boolean;
    invitedName?: string | null;
    depth?: number;
    network?: number;
    lineage?: number[];
    above?: { name: string; position: number }[];
    more?: boolean;
    expiresIn?: number | null;
  }) {
    const above = Array.isArray(res.above) ? res.above : [];
    inviterRef.current = above.length ? above[above.length - 1].name : null;
    // Null while the room is too empty for its numbers to help: the bar, the
    // trace and the plan card then leave the count out, and the capacity
    // with it: it is only ever shown beside the count.
    const open = spotsLeftShown(res.spotsRemaining, settingsRef.current.spotsShownAt);
    // A fresh invitation: no colour is theirs yet.
    setLitHex(null);
    setChainBar({
      above,
      more: !!res.more,
      you: null,
      deadline:
        typeof res.expiresIn === 'number' ? Date.now() + res.expiresIn * 1000 : null,
      // The final seat brings nobody.
      picks: res.spotsRemaining === 1 ? [] : Array.from({ length: INVITES_PER_GUEST }, () => null),
      open,
      capacity: res.capacity,
      lit: null,
      paid: false,
    });
    // The sandbox is marked from here on: an amber edge round every card,
    // and the banner on the first two, where the guest is still deciding
    // what this is.
    setDemoWorld(!!res.demo);
    setBanner(!!res.demo);
    await showCard(
      nodeRevealLines(
        Array.isArray(res.lineage) ? res.lineage : [],
        Number(res.depth ?? 0),
        open === null ? null : Number(res.network ?? 0),
        { above, more: !!res.more },
        res.invitedName
      ),
      { advance: 'auto', autoMs: res.invitedName ? TRACE_NAMED_MS : undefined }
    );
    // Resolved from the response rather than the ref: this prints the agenda,
    // and a demo code's agenda has a ticket step in it when the live room's
    // does not. Reading the install's settings here would promise the wrong
    // number of steps.
    const cfg = res.demo
      ? {
          ...settingsRef.current,
          tickets: settingsRef.current.demoTickets,
          ticketMode: settingsRef.current.demoTicketMode,
        }
      : settingsRef.current;
    await runDeck(
      [
        // Who picked them (the nearest name above) and what the night is,
        // before any terms.
        pitchLines(above[above.length - 1]?.name, res.depth === 0),
        planLines(res.spotsRemaining, res.capacity, cfg),
        rulesLines(),
        // The night itself, beside the answer.
        acceptLines(cfg),
      ],
      (i) => {
        setBanner(!!res.demo && i === 0);
        // Drums from the pitch card on, and one more musical step on each
        // card after it. No extra visual hit.
        readingCue(READING[i]);
      }
    );
  }

  /**
   * The contact card: the address. Shape-checked, then read back before it
   * is sent — a typo in it is silent. Only asked here on a night with no
   * card form to carry it (emailAtCheckout); the handle is asked on the last
   * card now, under the follow it is for.
   */
  async function submitEmail(value: string) {
    const typed = value.trim();
    print([L(`> ${typed}`, 'dim')]);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(typed) || typed.length > 254) {
      await typeLines([L('THAT IS NOT AN ADDRESS I CAN REACH.', 'warn')]);
      return;
    }
    pendingEmailRef.current = typed;
    await typeLines(contactConfirmLines({ email: typed }));
    setPhase('emailConfirm');
  }

  /** Put the contact card up: the address prompt, under any welcome back. */
  async function askEmail(lead: Line[]) {
    pendingEmailRef.current = '';
    await showCard([...lead, ...emailPrompt(cfgNow())], { input: true });
    contactBaseRef.current = count();
    setPhase('email');
  }

  /**
   * A returning guest: the address first if it is missing and this is where
   * it is asked, then on. Where the card form asks for it, the ticket card
   * (if it is still owed) takes care of it. The handle is never asked here
   * any more: it is on the last card, which a returning guest sees again.
   */
  async function askEmailOrResume(saved: Session) {
    if (!emailAtCheckout(cfgNow()) && !saved.email && !saved.emailOnFile) {
      pendingResumeRef.current = true;
      await askEmail(resumeEmailLead(saved.name));
      return;
    }
    await resumeSession(saved);
  }

  /**
   * A /back link opened where the inviter has no session — another phone,
   * another browser, the guest who sent it. It reaches only the invitation
   * that came back: welcomed by name, its new code minted, named and sent.
   * Nothing is saved here and nothing else of theirs is shown.
   */
  async function scopedBack(v: BackAnswer) {
    scopedRef.current = true;
    backTotalRef.current = v.total ?? 0;
    demoRef.current = !!v.demo;
    setDemoWorld(!!v.demo);
    const sess: Session = {
      code: '',
      name: v.inviter,
      position: 0,
      capacity: 0,
      invites: mergeInvites([], v.invites),
      full: !!v.full,
      demo: !!v.demo,
      settings: settingsRef.current,
      chain: null,
      fromNode: true,
    };
    sessionRef.current = sess;
    backSlotRef.current = v.slot;
    if (!nextInvite(sess.invites, !!sess.full, v.slot)) {
      await showCard(backDoneLines(backNothingLines(!!sess.full)));
      setPhase('end');
      return;
    }
    if (!(await showCard(welcomeBackLines(v.inviter), { advance: 'tap' }))) return;
    if (sess.invites[0]?.status === 'declined') {
      await reissueSlot(v.slot, reopenedLines(v.was));
      return;
    }
    await presentStep();
  }

  /**
   * A returning guest, past the address: the board they come back to, then
   * whatever they still have to do, then the closing cards.
   */
  async function resumeSession(saved: Session) {
    // Back for the one that came back: no board, which would put the other
    // invitation in front of them too. A declined slot gets its new code
    // minted at once, so they open on naming someone.
    const back = backSlotRef.current;
    if (back !== null) {
      summaryShownRef.current = true;
      if (saved.inviteSent && !ticketOwed()) {
        revealedRef.current = true;
        closingOwedRef.current = true;
      }
      const slot = saved.invites.find((i) => i.slot === back);
      if (slot?.status === 'declined' && slot.reissuable && !saved.full) {
        await reissueSlot(back, reopenedLines(slot.invitedName));
      } else {
        await presentStep();
      }
      return;
    }

    // The board they come back to, as one card: who they are, where the
    // room stands, and where each invitation got to.
    const closed = saved.invites.length === 0;
    summaryShownRef.current = saved.invites.some(
      (i) => i.status !== 'unused' || !!i.invitedName
    );
    if (!(await showCard(payoffLines(saved, true), { advance: 'tap' }))) return;

    // The final seat mints nothing, so the ticket (if it is still owed)
    // and the closing cards are all that is left for them.
    if (closed) {
      const waiting = await revealAfterSend();
      if (!waiting) setPhase('end');
      return;
    }

    // Someone who already sent one has seen the closing cards. They see
    // them again — the date, their chain, the Instagram link — but after
    // whatever they still have to do, so the live task comes first and
    // the one link that leaves the page is still the last thing. A ticket
    // they left without paying for is part of what they still have to
    // do: it comes back, after the invitations, where it was before.
    if (saved.inviteSent && !ticketOwed()) {
      revealedRef.current = true;
      closingOwedRef.current = true;
    }
    await presentStep();
  }

  /** The address is confirmed; send it and move on. */
  async function sendEmail() {
    const typed = pendingEmailRef.current;
    if (!typed) return;
    // Printed, not typed: the node is asked at once.
    print([L('TRANSMITTING ...', 'dim')]);
    const res = await api('/api/email', { code: codeRef.current, email: typed });
    if (res?.result !== 'ok') {
      // Nothing is burned by a failed send — the answer comes off the card
      // and the prompt is put back, with the reason under it.
      truncate(contactBaseRef.current);
      baseRef.current = contactBaseRef.current;
      setPhase('email');
      await typeLines(
        res?.result === 'bademail' ? [L('THAT IS NOT AN ADDRESS I CAN REACH.', 'warn')] : FAULT_LINES
      );
      return;
    }
    const sess = sessionRef.current;
    if (!sess) return;
    sess.email = typed;
    saveSession();
    await afterContact(sess);
  }

  /**
   * Past the contact step, or straight here where there is none (the card
   * form asks for the address): the board, then the invitations.
   */
  async function afterContact(sess: Session) {
    if (pendingResumeRef.current) {
      // A returning guest who was missing only this: on to their board.
      pendingResumeRef.current = false;
      await resumeSession(sess);
      return;
    }
    const { minted } = payoffRef.current;
    goStep(minted.length === 0 ? 'follow' : 'invite');
    if (!(await showCard(payoffLines(sess), { advance: 'tap' }))) return;
    if (minted.length === 0) {
      // The final seat: nobody to bring, so on to the ticket — the agenda
      // promised it and the strip counts it — and then the closing cards.
      const waiting = await revealAfterSend();
      if (!waiting) setPhase('end');
    } else {
      await presentStep();
    }
  }

  /**
   * Answers identically whether or not the address is on the list.
   *
   * Saying "no such guest" would turn this into a way to ask whether a given
   * person is coming to a private party. The server is deliberately silent on
   * the same grounds, so the screen has nothing to report even if it wanted to.
   */
  async function submitRecover(value: string) {
    const typed = value.trim();
    print([L(`> ${typed}`, 'dim')]);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(typed)) {
      await typeLines([L('THAT IS NOT AN ADDRESS.', 'warn')]);
      return;
    }
    await typeLines([L('CHECKING ...', 'dim')]);
    await api('/api/recover', { email: typed });
    await showCard(
      [
        L('IF THAT ADDRESS IS ON THE LIST,'),
        L('THE WAY BACK IN IS ON ITS WAY.'),
        L('CHECK YOUR SPAM FOLDER.', 'dim'),
        BLANK,
        ...accessPrompt(),
      ],
      { input: true, foot: accessFoot(settingsRef.current) }
    );
    setPhase('code');
  }

  async function submitInvitee(value: string) {
    const who = value.trim().replace(/\s+/g, ' ');
    print([L(`> ${who}`, 'dim')]);
    if (who.length < 1) {
      await typeLines([L('GIVE ME A NAME', 'warn')]);
      return;
    }
    if (who.length > 40) {
      await typeLines([L('SHORTER — A FIRST NAME IS ENOUGH', 'warn')]);
      return;
    }
    // Checked before it is bound. The name is the challenge: whoever opens
    // this invitation has to type it, so a slip here locks out the very
    // person it was for, and once named it cannot be renamed.
    pendingInviteeRef.current = who;
    await typeLines(inviteeConfirmLines(who));
    setPhase('inviteeConfirm');
  }

  /** The name is confirmed: bind it to the invitation and show the send. */
  async function nameInvitee() {
    const who = pendingInviteeRef.current;
    const sess = sessionRef.current;
    const slot = pendingSlotRef.current;
    const inv = sess?.invites.find((i) => i.slot === slot);
    if (!who || !sess || !inv) return;

    print([L('PREPARING THE INVITATION ...', 'dim')]);
    const res = await api('/api/invite', { code: inv.code, name: who });

    // Nothing was bound. The naming prompt is dealt back first, and the
    // reason goes under it.
    const retry = async (why: Line[]) => {
      await showCard(inviteStep(inv, held(sess)), { input: true, flash: false });
      await typeLines(why);
      setPhase('invitee');
    };

    // A fault or a cool-down burns nothing: the prompt comes back, and the
    // next attempt clears this one's lines like any other retry.
    if (res?.result === 'ratelimited') {
      await retry([L('TOO MANY ATTEMPTS — COOL DOWN', 'warn')]);
      return;
    }
    if (res?.result === 'error' || !res) {
      await retry(FAULT_LINES);
      return;
    }
    if (res?.result === 'badname') {
      await retry([L('GIVE ME A NAME', 'warn')]);
      return;
    }
    if (res?.result !== 'named') {
      // That code died under them — a kill, or the room sealing. Re-read the
      // whole set rather than guessing which, and deal whatever is true now:
      // the next invitation, a replacement, or the closing cards. The phase
      // is left to that card; forcing it to 'end' here used to take the
      // input away from the very prompt it had just put up.
      const fresh = await refreshInvites({ print: false });
      if (!fresh) {
        // The node would not say what happened. Nothing has changed on this
        // device, so the same prompt is still the honest one.
        await retry(FAULT_LINES);
        return;
      }
      await presentStep([L('THAT CODE IS NO LONGER LIVE.', 'warn'), BLANK]);
      return;
    }

    const named = String(res.invitedName ?? who);
    inv.invitedName = named;
    messagesRef.current.set(slot, res.message ?? '');
    saveSession();

    // Same card, next state: the naming prompt gives way to the send. No
    // flash — this is still invite n, not a new step.
    setPhase('end');
    await showCard(
      [
        ...(res.alreadyNamed
          ? [L(`ALREADY ADDRESSED TO ${named.toUpperCase()}. THAT STANDS.`, 'warn')]
          : []),
        ...sentLines(named, slot),
        ...inviteStep(inv, held(sess)),
      ],
      { flash: false }
    );
  }

  /**
   * Show the one invitation the guest should deal with now, and put the
   * terminal into the mode it needs: naming takes the keyboard, sending
   * takes a tap. Printing and phase live together here because they must
   * never disagree — a prompt with no input line, or a button with the
   * keyboard up, are both dead ends.
   *
   * With nothing left to do, this is where the closing screen comes from.
   */
  async function presentStep(lead: Line[] = [], o: { flash?: boolean } = {}) {
    const sess = sessionRef.current;
    if (!sess) return;
    const step = nextInvite(sess.invites, !!sess.full, backSlotRef.current);

    if (!step && scopedRef.current) {
      // A /back link on its own: that one invitation was all it reached.
      const inv = sess.invites.find((i) => i.slot === backSlotRef.current);
      const sent = inv?.status === 'unused' && !!inv.shared;
      await showCard([
        ...lead,
        ...backDoneLines(sent ? resentLines(inv?.invitedName) : backNothingLines(!!sess.full)),
      ]);
      setPhase('end');
      return;
    }
    if (!step) {
      // Where every invitation got to belongs on the Done card, with the
      // rest of what they have done — unless the board they came back to
      // has just shown it.
      const board: Line[] = [
        ...(sess.invites.length && !summaryShownRef.current
          ? inviteSummary(sess.invites)
          : []),
        ...(sess.invites.length && sess.full
          ? [L('THE ROOM SEALED — NOTHING LEFT TO SEND.', 'dim'), BLANK]
          : []),
      ];
      if (closingOwedRef.current) {
        // A returning guest who has been through all this before.
        closingOwedRef.current = false;
        const parked = await closingCards(sess.settings ?? FALLBACK, { lead: [...lead, ...board] });
        if (!parked) setPhase('end');
        return;
      }
      if (extraClosingRef.current) {
        // The extra invitation a paid tier came with is out. The ticket is
        // behind them, so on to the closing cards rather than back to it.
        extraClosingRef.current = false;
        const parked = await closingScreen([...lead, ...board]);
        if (!parked) setPhase('end');
        return;
      }
      // Not unconditional: the ticket step is still waiting on the guest.
      const waiting = await revealAfterSend(lead, board);
      if (!waiting) setPhase('end');
      return;
    }

    const naming = step.status === 'unused' && !step.invitedName;
    // Named but not sent, and the text to send is gone — it lives only in
    // memory, so any return visit loses it and the send button had nothing
    // to hand over. Naming again with the same name is a no-op on the node
    // that gives the text back.
    const sending = step.status === 'unused' && !!step.invitedName;
    if (sending && !messagesRef.current.get(step.slot)) {
      const again = await api('/api/invite', {
        code: step.code,
        name: step.invitedName,
        // From the "still unopened" mail: a follow-up, not the same text.
        ...(nudgeRef.current ? { followUp: true } : {}),
      });
      if (again?.result === 'named' && again.message) {
        messagesRef.current.set(step.slot, String(again.message));
      }
    }
    if (naming) {
      pendingSlotRef.current = step.slot;
      setPhase('invitee');
    } else {
      setPhase('end');
    }
    await showCard(
      [
        ...lead,
        ...inviteStep(step, held(sess)),
        // Rebuilt from the node, this screen cannot know whether it went out
        // before. Someone who did send it should not have to send it twice
        // to get to the rest.
        ...(sending && sess.fromNode ? alreadySentLines(step.slot) : []),
      ],
      { input: naming, flash: o.flash }
    );
  }

  /**
   * Re-read the invitations from the server and reprint the board.
   *
   * The server is the only thing that knows an invitee has accepted or
   * declined since this screen was drawn, so every action that could have
   * raced one ends here.
   */
  async function refreshInvites(opts: { print?: boolean } = {}): Promise<boolean> {
    const sess = sessionRef.current;
    if (!sess) return false;
    const res = scopedRef.current
      ? await api('/api/back', { t: backTokenRef.current })
      : await api('/api/invites', { code: sess.code });
    if (res?.result !== 'ok' || !Array.isArray(res.invites)) return false;
    sess.invites = mergeInvites(sess.invites, res.invites as Invite[]);
    sess.full = !!res.full;
    saveSession();
    if (opts.print !== false) {
      await presentStep();
    }
    return true;
  }

  /**
   * Send a declined invitation back to whoever sent it, through the share
   * sheet like the invitations themselves: from the guest's own phone, where
   * the thread the invite came in on is first in line. Must run inside the
   * tap. The number it came from is not something a web page can read, and
   * the node keeps no number for the inviter, so the sheet is the picker.
   */
  async function sendBack() {
    const sending = startSendBack();
    if (!sending) return;
    const outcome = await sending;
    truncate(baseRef.current);
    reportSendBack(outcome);
  }

  /**
   * Open the share sheet with the note for the inviter — or, with no sheet,
   * copy it — and settle on how that went. Must be called inside the tap;
   * prints nothing, so the caller can print once the card it belongs under
   * is up. Null for a guest nobody sent.
   */
  function startSendBack(): Promise<SendBackOutcome> | null {
    if (!inviterRef.current) return null;
    const text = sendBackMessage(window.location.origin, declineToken());
    const nav = navigator as Navigator & {
      share?: (d: { text?: string }) => Promise<void>;
    };
    if (typeof nav.share === 'function') {
      return nav.share({ text }).then(
        () => 'sent' as const,
        // Dismissed, or refused: the button is still there.
        () => 'dismissed' as const
      );
    }
    // No share sheet (desktop, some in-app browsers): the clipboard, or
    // failing that the words themselves, to send by hand.
    return navigator.clipboard?.writeText
      ? navigator.clipboard.writeText(text).then(
          () => 'copied' as const,
          () => 'shown' as const
        )
      : Promise.resolve('shown' as const);
  }

  function reportSendBack(outcome: SendBackOutcome) {
    const who = inviterRef.current?.toUpperCase();
    if (!who) return;
    // Told by text, so the node need not mail them too (lib/backMail.ts).
    if (outcome === 'sent') void api('/api/decline/texted', { back: declineToken() });
    if (outcome === 'sent') print([L(`SENT BACK TO ${who}.`, 'dim')]);
    else if (outcome === 'dismissed') print([L('NOT SENT YET — TAP AGAIN WHEN READY', 'dim')]);
    else if (outcome === 'copied') print([L(`COPIED — PASTE IT TO ${who}`, 'dim')]);
    else {
      const text = sendBackMessage(window.location.origin, declineToken());
      print([L(`SEND THIS TO ${who}:`, 'dim'), ...text.split('\n').map((t) => L(t, 'dim'))]);
    }
  }

  /** Hand one invitation to the OS share sheet. Must run inside the tap. */
  async function shareInvite(slot: number) {
    const sess = sessionRef.current;
    const inv = sess?.invites.find((i) => i.slot === slot);
    const text = messagesRef.current.get(slot);
    if (!sess || !inv || !text) return;

    const nav = navigator as Navigator & {
      share?: (d: { text?: string }) => Promise<void>;
    };
    if (typeof nav.share === 'function') {
      try {
        // The link already sits inside `text`; passing `url` as well makes
        // some targets append it a second time.
        await nav.share({ text });
      } catch {
        // Dismissing the sheet lands here too, so stay neutral. Nothing is
        // marked sent, so the same invitation stays in front of them.
        truncate(baseRef.current);
        print([L('NOT SENT YET — TAP AGAIN WHEN READY', 'dim')]);
        return;
      }
      await confirmSent(sess, inv);
    } else {
      // No share sheet (desktop, some in-app browsers) — fall back to copy.
      await copyAndHold(slot);
    }
  }

  /** Native share and I SENT IT are the same win. Copying or dismissing
   *  the sheet earns nothing, and a replacement isn't a second guest. */
  async function confirmSent(sess: Session, inv: Invite) {
    if (inv.shared) return;
    const first = !sess.inviteSent;
    inv.shared = true;
    sess.inviteSent = true;
    saveSession();
    if (first) {
      playAccent('first-send');
      setLayers(2);
    } else if (
      !inv.returned && !isExtraInvite(inv) && !nudgeRef.current &&
      sess.invites.some(i => i !== inv && !isExtraInvite(i) && (i.shared || i.status === 'accepted'))
    ) {
      playAccent('second-send');
    }
    await advance([L(`INVITE ${inv.slot} SENT.`, 'dim'), BLANK]);
  }

  /**
   * Copy one invitation, or print it if the clipboard refuses, and stay on it.
   * Nothing is marked sent until they tap [I SENT IT]: a copy that is never
   * pasted must not read as an invitation out.
   */
  async function copyAndHold(slot: number) {
    const sess = sessionRef.current;
    const inv = sess?.invites.find((i) => i.slot === slot);
    const text = messagesRef.current.get(slot);
    if (!sess || !inv || !text) return;
    let byHand: string | undefined;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      byHand = text;
    }
    setPhase('end');
    const card = copiedLines(inv, held(sess), byHand);
    // Changed where it stands, from the card's own heading down: whatever is
    // above it stays put, and nothing fades or types out again.
    const at = done.findIndex((l) => lineText(l) === lineText(card[0]));
    if (at < 0) {
      await showCard(card, { flash: false, instant: true });
      return;
    }
    truncate(at);
    print(card[card.length - 1] === BLANK ? card.slice(0, -1) : card);
  }

  /**
   * Move to whatever comes next: the following invitation, or the closing
   * screen once they are all out.
   *
   * The Instagram step is the last thing in the flow by design, which means
   * a guest who sends one invitation and walks away has not seen it yet.
   * They get a one-line heads-up here so it is not a surprise, and the
   * closing screen prints in full whenever they come back.
   */
  async function advance(carry: Line[] = []) {
    const sess = sessionRef.current;
    if (!sess) return;
    const more = nextInvite(sess.invites, !!sess.full, backSlotRef.current);
    // The last one's "sent" needs no saying: the next card opens on the board
    // that says so.
    await presentStep(
      more
        ? [
            ...carry,
            L('ONE DOWN. ONE TO GO —', 'dim'),
            L(
              sess.noInstagram
                ? 'THEN ONE LAST CARD, AND YOU ARE DONE.'
                : 'THEN INSTAGRAM, AND YOU ARE DONE.',
              'dim'
            ),
            BLANK,
          ]
        : []
    );
  }

  /** Mint the one replacement a declined slot is owed. */
  async function reissueSlot(slot: number, said?: Line[]) {
    const sess = sessionRef.current;
    if (!sess) return;
    await typeLines([L(`MINTING A REPLACEMENT FOR INVITE ${slot} ...`, 'dim')]);
    const res = scopedRef.current
      ? await api('/api/back', { t: backTokenRef.current, mint: true })
      : await api('/api/reissue', { code: sess.code, slot });

    if (res?.result === 'reissued') {
      sess.invites = mergeInvites(sess.invites, res.invites as Invite[]);
      saveSession();
      // Still this slot's card: the replacement swaps in without a flash.
      await presentStep(
        said ?? [
          L(
            res.alreadyLive
              ? `INVITE ${slot} WAS ALREADY REPLACED.`
              : `INVITE ${slot} REPLACED.`
          ),
          BLANK,
        ],
        { flash: false }
      );
      return;
    }
    if (res?.result === 'full') {
      sess.full = true;
      saveSession();
      await presentStep([L('THE ROOM SEALED BEFORE YOU COULD REFILL IT.', 'warn'), BLANK]);
      return;
    }
    if (res?.result === 'notdeclined') {
      await typeLines([L('THAT SLOT IS NOT WAITING ON ANYTHING.', 'warn')]);
      await refreshInvites();
      return;
    }
    if (res?.result === 'ratelimited') {
      await typeLines([L('TOO MANY ATTEMPTS — COOL DOWN', 'warn')]);
      return;
    }
    await typeLines(FAULT_LINES);
  }

  async function submitName(value: string) {
    const typed = value.trim().replace(/\s+/g, ' ');
    print([L(`> ${typed}`, 'dim')]);
    // When the inviter supplied a first name we only asked for the surname,
    // so stitch the two together into the door-list entry.
    const invited = invitedNameRef.current;
    const name = invited ? `${invited} ${typed}`.trim() : typed;
    const floor = invited ? 1 : 2;
    if (typed.length < floor) {
      await typeLines([L('GIVE ME SOMETHING TO PUT ON THE LIST', 'warn')]);
      return;
    }
    if (name.length > 60) {
      await typeLines([
        L('SHORTER. THIS IS A DOOR LIST,', 'warn'),
        L('NOT A BIOGRAPHY.', 'warn'),
      ]);
      return;
    }
    // Read back before it is sent. It goes on the door list as typed, and
    // accepting cannot be taken back, so a slip here is one the guest is
    // stuck with at the door.
    pendingNameRef.current = name;
    await typeLines(nameConfirmLines(name));
    setPhase('nameConfirm');
  }

  /** The name is confirmed: accept the invitation under it. */
  async function acceptName() {
    const name = pendingNameRef.current;
    await typeLines([L('TRANSMITTING ...', 'dim')]);
    const res = await api('/api/accept', {
      code: codeRef.current,
      name,
      last4: last4Ref.current,
      claimName: claimNameRef.current,
    });
    if (res?.result === 'accepted') {
      const minted: Invite[] = Array.isArray(res.invites)
        ? (res.invites as { slot: number; code: string }[]).map((i) => ({
            slot: i.slot,
            code: i.code,
            status: 'unused' as const,
            invitedName: null,
          }))
        : [];
      const session: Session = {
        code: codeRef.current,
        name,
        position: res.position,
        seat: res.accepted ?? res.position,
        capacity: res.capacity,
        invites: minted,
        full: res.spotsRemaining === 0,
        demo: !!res.demo,
        epoch: res.epoch,
        settings: settingsRef.current,
        chain: res.chain ?? null,
      };
      sessionRef.current = session;
      saveSession();
      playAccent('name');
      if (ticketsOn() && cfgNow().ticketMode !== 'link') void warmTicketSound();
      // In: the clock on their code stops, and their number takes its place.
      setChainBar((c) =>
        c && {
          ...c,
          deadline: null,
          open: Number.isFinite(res.spotsRemaining)
            ? spotsLeftShown(res.spotsRemaining, settingsRef.current.spotsShownAt)
            : c.open,
          capacity: Number.isFinite(res.capacity) ? res.capacity : c.capacity,
        }
      );
      // The address is asked for before the reveal prints rather than after:
      // it holds the payoff back by one prompt, and it leaves the sign-off
      // path below untouched — the final seat still closes out in payoffLines.
      payoffRef.current = { minted };
      // Where the card form asks for the address, there is no contact card:
      // straight on to the board.
      if (emailAtCheckout(cfgNow())) {
        await afterContact(session);
      } else {
        goStep('email');
        await askEmail([]);
      }
    } else if (res?.result === 'full') {
      setProgress(null);
      await showCard([
        L('THE LAST SPOT WAS TAKEN', 'warn'),
        L('WHILE YOU HESITATED.', 'warn'),
        ...FULL_LINES,
      ]);
      setPhase('end');
    } else if (res?.result === 'yours') {
      await showYours(res, codeRef.current);
    } else if (res?.result === 'dead') {
      setProgress(null);
      await showCard(DEAD_LINES);
      setPhase('end');
    } else if (res?.result === 'badname') {
      // Back to the prompt: the name itself has to change.
      truncate(baseRef.current);
      await typeLines([L('GIVE ME SOMETHING TO PUT ON THE LIST', 'warn')]);
      setPhase('name');
    } else if (res?.result === 'wrongphone') {
      setProgress(null);
      await typeLines([L('THIS INVITATION BELONGS TO SOMEONE ELSE.', 'warn')]);
      setPhase('end');
    } else if (res?.result === 'ratelimited') {
      await typeLines([L('TOO MANY ATTEMPTS — COOL DOWN', 'warn')]);
      setPhase('nameConfirm');
    } else {
      // Includes 'error' — back on the confirm card, so [ CONFIRM ] sends
      // the same name again without retyping it.
      await typeLines(FAULT_LINES);
      setPhase('nameConfirm');
    }
  }

  // Returns { result: 'error' } when the node is unreachable or faulting, so
  // an outage never gets mistaken for a rejected code.
  async function api(path: string, body: unknown) {
    try {
      const r = await fetch(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok && r.status !== 429) return { result: 'error' };
      return await r.json();
    } catch {
      return { result: 'error' };
    }
  }

  // ── tappable [ACTIONS] ─────────────────────────────────────────
  // A button tapped while its line is still typing: the card is shown whole
  // at once and the tap is kept, rather than dropped, which reads as a button
  // that does nothing. The next step decides it: answered if that is the step
  // the button belongs to, forgotten otherwise — so a stale button tapped
  // mid-sentence can never fire later on its own.
  const queuedActRef = useRef<{ act: string; from: Phase } | null>(null);
  const onActRef = useRef(onAct);
  onActRef.current = onAct;
  useEffect(() => {
    const q = queuedActRef.current;
    if (!q || q.from === phase) return;
    queuedActRef.current = null;
    if (ACT_PHASES[q.act]?.includes(phase)) void onActRef.current(q.act);
  }, [phase]);

  async function onAct(act: string) {
    const steps = ACT_PHASES[act];
    if (steps && !steps.includes(phaseRef.current)) {
      if (busy) {
        queuedActRef.current = { act, from: phaseRef.current };
        skip();
      }
      return;
    }
    if (act === 'accept') {
      // Take focus back inside the tap. The step after this one asks them to
      // type their name, and iOS only raises a keyboard from a real user
      // gesture — focusing here is silent (inputMode is still 'none') and
      // the keyboard comes up when that flips to 'text' for the prompt.
      inputRef.current?.focus({ preventScroll: true });
      // No way back into the invitation once it is answered.
      deckClosedRef.current = true;
      submit('ACCEPT');
      return;
    }
    if (act === 'name-confirm') {
      // Inside the tap: the contact card after this asks them to type, and
      // iOS only raises a keyboard from a real tap. Silent for now —
      // inputMode is 'none' until that prompt is up.
      inputRef.current?.focus({ preventScroll: true });
      // Off the confirm step at once, so a second tap cannot send it twice.
      setPhase('end');
      await acceptName();
      return;
    }
    if (act === 'name-retype') {
      // Inside the tap, so iOS will raise the keyboard for the prompt.
      inputRef.current?.focus({ preventScroll: true });
      truncate(baseRef.current);
      setPhase('name');
      return;
    }
    if (act === 'email-confirm') {
      // Off the confirm step at once, so a second tap cannot send it twice.
      // A failed send puts them back on the prompt.
      setPhase('end');
      await sendEmail();
      return;
    }
    if (act === 'email-retype') {
      // Inside the tap, so iOS will raise the keyboard for the prompt.
      inputRef.current?.focus({ preventScroll: true });
      truncate(contactBaseRef.current);
      baseRef.current = contactBaseRef.current;
      setPhase('email');
      return;
    }
    if (act === 'invitee-confirm') {
      // Off the confirm step at once, so a second tap cannot bind it twice.
      setPhase('end');
      await nameInvitee();
      return;
    }
    if (act === 'invitee-retype') {
      // Inside the tap, so iOS will raise the keyboard for the prompt.
      inputRef.current?.focus({ preventScroll: true });
      truncate(baseRef.current);
      setPhase('invitee');
      return;
    }
    if (act === 'recover') {
      await showCard(RECOVER_PROMPT, { input: true });
      setPhase('recover');
      return;
    }
    if (act === 'ticket') {
      // The guest's own world: the sandbox can sell where the live room
      // does not, and the other way round.
      const s = cfgNow();
      // Link mode cannot confirm anything: the sale happens on someone else's
      // page, so the node stays unclaimed until it is reconciled against their
      // Stripe export. Saying otherwise on screen would be a guess.
      if (s.ticketMode === 'link' && s.ticketUrl) {
        window.open(s.ticketUrl, '_blank', 'noopener,noreferrer');
      }
      // A second tap reopens the page — a tab closed by mistake — but the
      // cards only move on once.
      if (ticketOpenedRef.current) return;
      ticketOpenedRef.current = true;
      if (s.ticketMode === 'link' && s.ticketUrl) {
        print([L('TICKET PAGE OPENED IN A NEW TAB', 'dim')]);
        // Came in with their own code: nothing follows. The address opens on
        // this same code once the payment has been reconciled.
        if (addressAfterPayRef.current) {
          setPhase('end');
          return;
        }
        // They are in another tab now. This card waits for them to come
        // back and tap, rather than moving on while nobody is looking.
        await waitTap();
      }
      await closingScreen(closingBoardRef.current);
      return;
    }
    if (act === 'decline') {
      deckClosedRef.current = true;
      submit('DECLINE');
      return;
    }
    if (act === 'confirm-decline') {
      // For a guest someone sent, the button says it sends the invite back,
      // so one tap does both: the share sheet has to open inside the tap, so
      // it goes first, and the code closes alongside it. How the sending
      // went is printed under the card that says the code is closed.
      sendingBackRef.current = startSendBack();
      submit('DECLINE');
      return;
    }
    if (act === 'sendback') {
      await sendBack();
      return;
    }

    // Everything below is per-invitation: `share:2`, `name:1`, and so on.
    const [verb, raw] = act.split(':');
    const slot = Number(raw);
    if (!slot) return;

    // The OS share sheet IS the contact picker. Nothing on the web can read
    // an iPhone's address book, but the sheet hands the message to Messages
    // or WhatsApp where the user picks the person from their real contacts.
    // It needs a user gesture, so it runs directly off this tap.
    //
    // Focus goes back to the hidden input first, still inside the tap: the
    // button would otherwise keep it, and the next invitation's prompt could
    // not raise the keyboard without another tap. It is silent — the input
    // asks for no keyboard until that prompt is up.
    if (verb === 'share') {
      inputRef.current?.focus({ preventScroll: true });
      await shareInvite(slot);
      return;
    }
    if (verb === 'copy') {
      inputRef.current?.focus({ preventScroll: true });
      await copyAndHold(slot);
      return;
    }
    if (verb === 'reissue') {
      await reissueSlot(slot);
      return;
    }
    if (verb === 'sent') {
      // As SEND does: the next invitation's prompt needs the keyboard.
      inputRef.current?.focus({ preventScroll: true });
      const sess = sessionRef.current;
      const inv = sess?.invites.find((i) => i.slot === slot);
      if (sess && inv) await confirmSent(sess, inv);
    }
  }

  /**
   * The Instagram requirement, date and sign-off, held back until they have
   * dealt with sending. Printed once — the send link stays live for a retry,
   * and tapping it again should not repeat the whole closing screen.
   */
  /**
   * Returns true when it has parked the flow on a step that is waiting for the
   * guest, so the caller must not close the terminal out from under it. The
   * caller used to set 'end' unconditionally on the next line, which printed
   * the ticket copy and then took the phase away again before the card form
   * could mount — the copy promised a form that the phase had already ruled
   * out.
   */
  /**
   * Whether the ticket card is still due: until it is known to be paid,
   * on this device or (asked on restore) by the node. Leaving at the payment
   * card, in either mode, brings it back next time.
   */
  function ticketOwed(): boolean {
    if (sessionRef.current?.ticketPaid) paidRef.current = true;
    return !!cfgNow().tickets && !paidRef.current;
  }

  async function revealAfterSend(lead: Line[] = [], board: Line[] = []): Promise<boolean> {
    if (revealedRef.current) return false;
    revealedRef.current = true;
    // The ticket comes between sending and the sign-off: after the invitations
    // because a forwarded code is worth more than a card, and before the
    // closing cards because the chain colour settles there — paying is what
    // the colour is on the far side of.
    if (ticketOwed()) {
      // The board waits for the Done card; the ticket card is about paying.
      closingBoardRef.current = board;
      goStep('ticket');
      // The desk's request and Stripe's script start now, while this card
      // types; the form itself still mounts only once the card is up.
      warmDesk();
      // Already heard on the second invite unless they never sent one.
      playAdlib();
      if (!(await showCard([...lead, ...ticketLines(cfgNow())]))) return true;
      // After the card is up, not before: the form lives inside the card, and
      // mounting it on the card that is leaving would start it twice.
      setPhase('ticket');
      return true;
    }
    return await closingScreen([...lead, ...board]);
  }

  /**
   * The ticket came good.
   *
   * Guarded, because both the browser's confirmation and the webhook can
   * report it and the screen must only move on once. The phase drops to 'end'
   * first so the card form unmounts. The confirmation is the ticket card's
   * own last state — what they paid for (the camera too, if they added one),
   * and where the receipt went — and a tap moves on to the closing cards.
   */
  async function onTicketPaid(paid?: Paid) {
    if (paidRef.current) return;
    paidRef.current = true;
    const sess = sessionRef.current;
    if (sess) {
      sess.ticketPaid = true;
      // The card form asks for the address now; it is theirs from here on,
      // and the paid card says where the receipt went.
      if (paid?.email) sess.email = paid.email;
      saveSession();
    }
    setPhase('end');
    // Switch on confirmation, before any receipt lookups. The question
    // and drop still wait for the chain reveal.
    ticketBuild('receipt');
    // A tier that comes with an extra invitation: the node minted it as the
    // payment settled, whichever way the news came. Read before the paid
    // card, so the card mentions it only when it is really there (a room
    // that sealed in the meantime has nobody left to invite).
    const extra = sess && !addressAfterPayRef.current ? await unsentExtraInvites() : 0;
    const ok = await showCard(
      paidLines({
        position: sess?.seat ?? sess?.position,
        email: sess?.email,
        tier: paid?.tier,
        camera: paid?.camera,
        cardFee: paid?.cardFee,
        extraInvites: extra,
      }),
      { advance: 'tap', flash: false }
    );
    if (!ok) return;
    if (extra > 0) {
      // Through the same invitation card as the first two — name them, send
      // it — and presentStep takes them on to the closing cards after.
      extraClosingRef.current = true;
      await presentStep();
      return;
    }
    if (addressAfterPayRef.current) {
      leaveTicket('receipt');
      const res = await api('/api/code', { code: codeRef.current, last4: last4Ref.current });
      if (res?.result === 'yours') {
        await showAddress(res.address ?? { state: 'sealed' }, codeRef.current);
      } else {
        await showCard(FAULT_LINES);
        setPhase('end');
      }
      return;
    }
    await closingScreen(closingBoardRef.current);
  }

  /** Re-read the invitations and count the extra ones not yet sent. */
  async function unsentExtraInvites(): Promise<number> {
    if (!(await refreshInvites({ print: false }))) return 0;
    const sess = sessionRef.current;
    if (!sess || sess.full) return 0;
    return sess.invites.filter((i) => isExtraInvite(i) && i.status === 'unused' && !i.shared).length;
  }

  /** The closing cards, for a first-time guest. Reached once the ticket step
   *  is done with, or straight away when nothing is being sold. Resolves
   *  true when left waiting on the handle prompt (see closingCards). */
  async function closingScreen(lead: Line[] = []): Promise<boolean> {
    goStep('follow');
    // The final seat minted nothing: its Done card says the chain ends here.
    const final = (sessionRef.current?.invites.length ?? 0) === 0;
    return closingCards(cfgNow(), { lead, final });
  }

  /**
   * Cards 13–15: what they have done and when the night is; the mark
   * settling on their chain's colour; then Instagram, last, because it is
   * the one thing here that leaves the page. The reveal is claimed only as
   * its card comes up, so a guest who leaves on the Done card still gets to
   * see the colour travel when they come back.
   *
   * Resolves true when it is left waiting on the guest — the handle prompt on
   * the last card, or a newer card that took over — so the caller must not
   * set the terminal to 'end' under it.
   */
  async function closingCards(
    cfg: Settings,
    o: { lead?: Line[]; final?: boolean } = {}
  ): Promise<boolean> {
    // The guest's own code rides along into the calendar event, so the
    // reminder on their phone is also the way back in.
    const code = sessionRef.current?.code;
    const held = sessionRef.current?.invites.length;
    // No Instagram: the calendar is their last step (it carries their link,
    // which is how the address reaches them), so it moves to the last card.
    const noInstagram = !!sessionRef.current?.noInstagram;
    // On /back only the one that came back was sent: say who has it, not
    // that every invitation is out.
    const back = backSlotRef.current;
    const head =
      back === null
        ? undefined
        : resentLines(sessionRef.current?.invites.find((i) => i.slot === back)?.invitedName);
    const done = o.final
      ? finalDoneLines(cfg, code, noInstagram)
      : doneLines(cfg, code, held || undefined, noInstagram, head);
    // The ticket is fetched while the Done card is read, so it is in hand by
    // the time the colour lands.
    const ticketP = ticketShownRef.current ? null : fetchTicket(code);
    const guest = sessionRef.current;
    // Only a paid guest whose colour is still to come hears the build.
    ticketLeadIn(
      (paidRef.current || !!guest?.ticketPaid) && ticketsOn() &&
        cfgNow().ticketMode !== 'link' && !addressAfterPayRef.current,
      !!guest?.chain && !guest.chainRevealed
    );
    if (!(await showCard([...(o.lead ?? []), ...done], { advance: 'tap' }))) return true;
    const ticket = await Promise.race([ticketP, sleep(TICKET_WAIT_MS).then(() => null)]);
    const animate = claimChainReveal();
    // The question and the 1:41 drop belong to this reveal, not to payment.
    // A restored or silent visit takes the whole track without the cue.
    if (animate) {
      if (chainSound() === null) setLayers(3);
    } else setLayers(3);
    // The bar lights up in the chain's colour as the mark arrives at it, and
    // their name types under the chain's.
    const name = ticket?.name ?? sessionRef.current?.name;
    const sign = signOff(sessionRef.current?.chain, animate, undefined, name, !!ticket);
    const chain = sessionRef.current?.chain ?? null;
    const logo = sign.find((l) => l.logo);
    if (logo && chain) {
      const settled = logo.onSettled;
      logo.onSettled = () => {
        settled?.();
        setChainBar((c) => c && { ...c, lit: chain });
        setLitHex(chain.hex);
        void api('/api/revealed', { code });
      };
    }
    // The button only appears once the label has typed, and the label
    // waits for the mark to settle — so this card cannot be left before the
    // colour has been seen.
    // It reads like an ending, and nothing can be tapped while the colour
    // travels, so guests took it for one and left before Instagram. It now
    // moves on by itself a beat after the colour lands, and a tap during the
    // change is taken as "next" rather than swallowed.
    if (
      !(await showCard(sign, {
        advance: 'tap',
        autoMs: CHAIN_AUTO_MS,
        tapAhead: true,
        label: ticket ? TICKET_LABEL : LAST_STEP_LABEL,
      }))
    ) {
      return true;
    }
    // The ticket, on a card of its own: it waits for the guest, since it is
    // there to be saved. No ticket (unpaid, or the node did not answer in
    // time) and they go straight on, as before.
    if (ticket) {
      const ok = await showCard(
        ticketCardLines(ticket.view, { name: ticket.name, chain: ticket.chain ?? chain }),
        { advance: 'tap', label: LAST_STEP_LABEL }
      );
      if (!ok) return true;
    }
    return followCard(cfg, code);
  }

  /**
   * Card 15: the follow, suggested, what it is for, and goodbye. Nothing is
   * asked: the account is public, so there are no follow requests to match a
   * handle against. A guest who chose no Instagram on an earlier visit (when
   * the handle was still asked for) keeps their own last card, with the
   * calendar as the step. Resolves true when left on the card.
   */
  async function followCard(cfg: Settings, code?: string): Promise<boolean> {
    const sess = sessionRef.current;
    setPhase('end');
    if (sess?.noInstagram) {
      return !(await showCard(noInstagramClosingLines(cfg, code)));
    }
    // Demo sends no mail.
    const mailed = !!sessionRef.current?.email && !demoRef.current;
    return !(await showCard(instagramLines(cfg, mailed)));
  }

  /**
   * The guest's ticket from the node: the QR code the door scans, and what the
   * image and wallet links need. Null when there is none to show — a ticket
   * still to pay for, a code that is not seated, or no answer.
   */
  async function fetchTicket(code?: string | null): Promise<{
    view: TicketView;
    name: string;
    chain: { name: string; hex: string } | null;
  } | null> {
    if (!code) return null;
    const res = await api('/api/pass', { code });
    if (res?.result !== 'ok' || typeof res.qr !== 'string') return null;
    return {
      view: {
        qr: res.qr,
        ref: String(res.ref),
        hex: res.chain?.hex ?? '#3ee63e',
        demo: !!res.demo,
        wallet: { apple: !!res.wallet?.apple, google: !!res.wallet?.google },
        appleAdded: !!res.inWallet?.apple,
      },
      name: String(res.name ?? ''),
      chain: res.chain ?? null,
    };
  }

  /**
   * Their own link, once they are in: the address (or where it stands), and
   * the ticket a tap away. This is what a guest opens on the night, so the
   * ticket is never more than one tap from the address.
   */
  async function showAddress(a: { state: string; address?: string; at?: string }, code?: string | null) {
    const ticket = await fetchTicket(code);
    const ok = await showCard(
      addressLines(a),
      ticket ? { advance: 'tap', label: 'SHOW MY TICKET' } : {}
    );
    if (ok && ticket) {
      void api('/api/revealed', { code });
      await showCard(ticketCardLines(ticket.view, { name: ticket.name, chain: ticket.chain }, 'alone'));
    }
    setPhase('end');
  }

  actRef.current = (act) => void onAct(act);

  const awaiting =
    !busy &&
    // Nor while one card gives way to the next, nor on a card that is not
    // asking for anything.
    !switching &&
    inputCard &&
    // Nothing is drawn, and no keystroke is accepted, while a submit is in
    // flight. Clearing the value is not enough on iOS: committing the line
    // can fire one more change event after the clear, which puts what they
    // typed straight back into the input — so for a frame their code appears
    // twice, once echoed into the log and once still sitting in the prompt.
    // onChange bails on !awaiting, so that late event now lands nowhere.
    !submitting &&
    // 'decision' and 'confirmDecline' are deliberately absent: they are
    // tap-only, so no input line and no keyboard for a yes or no.
    ['code', 'name', 'email', 'recover', 'invitee', 'verify', 'claimname'].includes(
      phase
    );
  const prompt =
    phase === 'name'
      ? invitedNameRef.current
        ? 'LAST NAME > '
        : 'FULL NAME > '
      : phase === 'invitee'
        ? 'THEIR FIRST NAME > '
        : phase === 'claimname'
          ? 'YOUR FIRST NAME > '
        : phase === 'verify'
          ? 'LAST 4 OF PHONE > '
          : phase === 'email' || phase === 'recover'
            ? 'EMAIL > '
            : '> ';

  // Free-text phases must not be force-uppercased.
  const numeric = phase === 'verify';
  const freeText =
    phase === 'name' ||
    phase === 'email' ||
    phase === 'recover' ||
    phase === 'invitee' ||
    phase === 'claimname' ||
    numeric;
  const inputType = numeric ? 'tel' : 'text';
  const contact: 'name' | 'email' | null = !awaiting
    ? null
    : phase === 'name' || phase === 'claimname'
      ? 'name'
      : phase === 'email' || phase === 'recover'
        ? 'email'
        : null;
  // What the phone should offer to fill. Ask for one part of a name and it
  // must offer that part only, never the whole thing.
  const autofill =
    contact !== 'name'
      ? 'email'
      : phase === 'claimname'
        ? 'given-name'
        : invitedNameRef.current
          ? 'family-name'
          : 'name';
  /** Send what is in the visible field. Still inside the tap, so the hidden
   *  field can take the keyboard over for whatever is asked next. */
  const submitContact = () => {
    if (!input.trim()) return;
    inputRef.current?.focus({ preventScroll: true });
    submit(input);
  };

  // Raise the keyboard whenever the terminal is waiting for input, after a
  // short pause so the prompt text can be read first. The input already holds
  // focus from the opening tap; going from inputMode 'none' to a real mode is
  // what brings the keyboard up. The focus() covers a lost focus.
  useEffect(() => {
    if (!awaiting) return;
    // A name or an email is typed into a real, visible field, so the phone
    // offers to fill it. It does that only when the guest's own tap focuses a
    // field, so on a phone the hidden one lets go and waits for that tap.
    if (contact && window.matchMedia('(pointer: coarse)').matches) {
      inputRef.current?.blur();
      return;
    }
    const field = contact ? contactRef : inputRef;
    const t = setTimeout(() => field.current?.focus({ preventScroll: true }), KEYBOARD_DELAY_MS);
    return () => clearTimeout(t);
  }, [awaiting, phase, contact]);

  /**
   * Put the keyboard away before a step the guest answers by tapping.
   *
   * Setting inputMode to 'none' is enough to keep a keyboard DOWN, which is
   * how the opening gate works — but on iOS it does not close one that is
   * already open. Only blurring does. Coming off the code prompt the
   * keyboard is up, so without this the accept screen arrives with a
   * keyboard over it and the first tap on [ACCEPT] is spent dismissing it.
   * That is the double tap.
   */
  useEffect(() => {
    if (phase === 'decision' || phase === 'confirmDecline') {
      inputRef.current?.blur();
    }
  }, [phase]);

  // Use the form's actual mount for both initial and returning checkouts.
  // Neither warming the desk nor a failed attempt starts the verse.
  const checkoutOpen = phase === 'ticket' && cfgNow().ticketMode !== 'link';
  useEffect(() => {
    if (!checkoutOpen || paidRef.current) return;
    ticketBuild('checkout');
    return () => leaveTicket('checkout');
  }, [checkoutOpen]);

  // The visual viewport shrinks when a phone keyboard is open.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => setKeyboardUp(window.innerHeight - vv.height > 120);
    sync();
    vv.addEventListener('resize', sync);
    return () => vv.removeEventListener('resize', sync);
  }, []);

  useEffect(() => {
    setHintReady(false);
    if (!awaiting) return;
    if (!window.matchMedia('(pointer: coarse)').matches) return; // desktop: no hint
    const t = setTimeout(() => setHintReady(true), KEYBOARD_DELAY_MS + 900);
    return () => clearTimeout(t);
  }, [awaiting, phase]);

  // Not on the accept/decline step: its own line already says tap or type.
  const typing = phase !== 'decision' && phase !== 'confirmDecline';
  const hint = awaiting && typing && !contact && hintReady && !keyboardUp ? 'TAP ANYWHERE TO TYPE' : null;

  return (
    <>
    {/* The opening: the mark alone, dead centre, before any text. */}
    <div
      className={`intro${gate || intro === 'on' ? ' on' : ''}`}
      aria-hidden={!gate}
      onClick={
        gate
          ? () => {
              // Inside the tap: takes focus (no keyboard yet — see inputMode)
              // so the input can raise it later without another tap.
              inputRef.current?.focus({ preventScroll: true });
              unlockSound();
              answerRef.current();
            }
          : intro === 'on'
            ? () => {
                if (performance.now() - filmAtRef.current < 700) return;
                inputRef.current?.focus({ preventScroll: true });
                introDoneRef.current();
              }
            : undefined
      }
    >
      {gate && (
        <div className="gate">
          <div className="line">{cameBack ? 'AN INVITE CAME BACK TO YOU.' : 'YOU HAVE AN INVITATION.'}</div>
          <div className="line gate-cta">{cameBack ? '[ TAP TO OPEN ]' : '[ TAP TO ANSWER ]'}</div>
          <div className="line gate-sound">BEST WITH SOUND ON</div>
        </div>
      )}
      {intro !== 'over' && (
        <Opening
          run={intro === 'on'}
          onDone={() => {
            if (!drawnRef.current) setAfterglow(true);
            introDoneRef.current();
          }}
          onStart={(drawn) => {
            filmAtRef.current = performance.now();
            drawnRef.current = drawn;
            void startSound(drawn);
          }}
        />
      )}
      {intro === 'on' && <div className="skip-cta">TAP TO SKIP</div>}
    </div>
    {sound && <SoundButton />}
    {afterglow && (
      <div className="afterglow" aria-hidden="true" onAnimationEnd={() => setAfterglow(false)} />
    )}
    <Screen
      done={done}
      foot={foot}
      inputLine={awaiting ? { prompt, value: input } : null}
      hint={hint}
      progress={progress}
      chain={chainBar}
      lit={litHex}
      onAct={onAct}
      freeze={phase === 'ticket'}
      onSubmit={awaiting ? (contact ? submitContact : () => submit(input)) : undefined}
      field={
        contact ? (
          <form
            className="contact-form"
            action="#"
            onSubmit={(e) => {
              e.preventDefault();
              submitContact();
            }}
          >
            <input
              ref={contactRef}
              key={autofill}
              className="contact-field"
              name={autofill}
              id={autofill}
              type={contact === 'email' ? 'email' : 'text'}
              autoComplete={autofill}
              autoCapitalize={contact === 'name' ? 'words' : 'none'}
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="go"
              aria-label={
                autofill === 'given-name'
                  ? 'first name'
                  : autofill === 'family-name'
                    ? 'last name'
                    : autofill === 'name'
                      ? 'full name'
                      : 'email'
              }
              value={input}
              onChange={(e) => setInput(e.target.value)}
              // Not the screen's tap, which would take the caret back.
              onClick={(e) => e.stopPropagation()}
            />
          </form>
        ) : undefined
      }
      cardId={cardId}
      more={more}
      onContinue={() => advanceBy('left')}
      continueLabel={continueLabel}
      onBack={backFn}
      leaving={leaving}
      arrive={arrive}
      demo={demoWorld}
      banner={banner ? DEMO_BANNER.slice(0, 2) : null}
      ghost={
        // Always mounted so focus (and the open keyboard) survives between
        // prompts and between cards; typing is ignored while the terminal is
        // busy. Passed separately so it sits outside the card, which fades
        // and remounts.
        //
        // In a form so the keyboard's own Go key submits it. A bare keydown
        // for Enter is not reliably sent by iOS keyboards, and a guest who
        // presses Go and sees nothing happen assumes the page is broken.
        <form
          className="ghost-form"
          action="#"
          onSubmit={(e) => {
            e.preventDefault();
            if (awaiting) submit(input);
            // A card waiting on CONTINUE: Enter is the button, for a
            // keyboard. The hidden input holds focus between prompts, so
            // its Enter lands here.
            else if (tapRef.current && !busy) advanceBy('left');
          }}
        >
        <input
          ref={inputRef}
          className="ghost"
          value={awaiting ? input : ''}
          onChange={(e) => {
            if (!awaiting) return;
            setInput(freeText ? e.target.value : e.target.value.toUpperCase());
          }}
          type={inputType}
          // 'none' keeps focus without a keyboard. It flips to the real mode
          // when a prompt needs an answer, which is what raises the keyboard.
          inputMode={
            awaiting
              ? numeric
                ? 'tel'
                : phase === 'email' || phase === 'recover'
                  ? 'email'
                  : 'text'
              : 'none'
          }
          autoCapitalize={
            phase === 'name' || phase === 'invitee' || phase === 'claimname'
              ? 'words'
              : freeText
                ? 'none'
                : 'characters'
          }
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-label={phase}
        />
        </form>
      }
      onTap={() => {
        // Still typing: a tap shows the whole card. Moving on is the
        // CONTINUE button's job, so a stray tap while reading never skips a
        // card — except on the colour card, where a tap during the change is
        // taken as "next" (tapAhead), since nothing else can be tapped then.
        if (busy) {
          skip();
          if (tapAheadRef.current) earlyTapRef.current = true;
          return;
        }
        // The ghost input sits at the end of the log, so focusing it is also a
        // request to scroll it into view — which is the whole log's height
        // away. preventScroll keeps the keyboard behaviour without the jump.
        //
        // Skipped outright once a form is on screen: a click lands on a card
        // field and bubbles up to here, and taking focus back would pull the
        // caret out of the field the guest just clicked into. Neither of these
        // phases has another typed prompt coming, so nothing needs the focus.
        if (phase === 'ticket' || phase === 'end') return;
        inputRef.current?.focus({ preventScroll: true });
      }}
    >
      {/* The card form, only while the ticket step is live and only when the
          sale is happening here rather than on the seller's own page. */}
      {/* The same condition ticketLines branches on, not a stricter one. It
          tested for 'embedded' exactly while the copy tested for "not link",
          so any state where the mode was missing or stale printed CARD DETAILS
          BELOW and then rendered nothing at all. Mounting it on the looser
          test means the worst case is a form that says why it cannot open,
          which is a thing a guest can act on. */}
      {checkoutOpen ? (
        <div style={{ margin: '4px 0 28px' }}>
          <TicketForm
            code={codeRef.current}
            email={sessionRef.current?.email ?? null}
            mailBack={!!cfgNow().guestMail}
            tiered={!!cfgNow().ticketTiers}
            onPaid={onTicketPaid}
            // The lines only, in place: a new card (clear) would remount this form.
            onGuestList={() => {
              truncate(0);
              print(trimBlank(guestTicketLines()));
              baseRef.current = count();
            }}
            onMessage={(t) => print([L(t, 'warn')])}
          />
        </div>
      ) : null}

    </Screen>
    </>
  );
}
