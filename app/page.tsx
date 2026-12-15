'use client';

import { useEffect, useRef, useState } from 'react';
import TicketForm from '@/components/TicketForm';
import {
  BLANK,
  L,
  Line,
  Progress,
  Screen,
  useTypewriter,
} from '@/components/Terminal';
import { INTRO_MS, Logo } from '@/components/Logo';
import {
  FALLBACK,
  reducedMotion,
  DENIALS,
  FAULT_LINES,
  FULL_LINES,
  DEAD_LINES,
  VERIFY_PROMPT,
  emailPrompt,
  RECOVER_PROMPT,
  accessPrompt,
  CLAIM_NAME_PROMPT,
  stepPlan,
  stepNumber,
  nodeRevealLines,
  ticketLines,
  addressLines,
  revealLines,
  CONFIRM_DECLINE,
  DECLINED_LINES,
  namePromptLines,
  mergeInvites,
  nextInvite,
  inviteSummary,
  inviteStep,
  payoffLines,
  sentLines,
  afterSendLines,
  type Settings,
  type Invite,
  type Session,
  type StepKey,
  type Step,
} from './cards';

// Pause before the keyboard rises on its own, so the prompt can be read first.
const KEYBOARD_DELAY_MS = 1000;

type Phase =
  | 'boot'
  | 'code'
  | 'decision'
  | 'confirmDecline'
  | 'name'
  | 'email'
  | 'emailConfirm'
  | 'recover'
  | 'ticket'
  | 'invitee'
  | 'verify'
  | 'claimname'
  | 'end';


export default function Home() {
  const { done, current, busy, typeLines, print, skip } = useTypewriter();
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
  const goStep = (key: StepKey) =>
    setProgress({
      step: stepNumber(key, finalSeatRef.current, ticketsOn()),
      total: stepPlan(finalSeatRef.current, ticketsOn()).length,
    });
  // After the opening logo comes a gate. Phones only raise the keyboard from
  // code inside a tap, so this tap — dressed as answering the incoming call —
  // is where the input takes focus. It stays mounted and focused, with its
  // keyboard held back until a prompt actually needs an answer.
  const [gate, setGate] = useState(false);
  const [intro, setIntro] = useState(false);
  // True once a prompt has waited a moment with no keyboard on screen, on a
  // touch device: the guest may not know the screen itself is the way in.
  const [hintReady, setHintReady] = useState(false);
  const [keyboardUp, setKeyboardUp] = useState(false);
  const answerRef = useRef<() => void>(() => {});
  const inputRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef('');
  const sessionRef = useRef<Session | null>(null);
  // Set once the ticket is settled, so a returning guest is not asked twice.
  const paidRef = useRef(false);
  // Held across the address prompt: the reveal is printed on the far side of
  // it, so what the payoff needs has to survive the phase change.
  // Held between typing an address and confirming it.
  const pendingEmailRef = useRef('');
  const payoffRef = useRef<{ animate: boolean; minted: Invite[] }>({
    animate: false,
    minted: [],
  });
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
  const revealedRef = useRef(false);
  const invitedNameRef = useRef<string | null>(null);
  // True when the guest would take the last seat: nobody left to invite.
  const finalSeatRef = useRef(false);
  const last4Ref = useRef('');

  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://hyperlink.nyc';

  // ── boot sequence ──────────────────────────────────────────────
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    (async () => {
      const statusP = fetch('/api/status').then((r) => r.json()).catch(() => null);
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
          await typeLines([
            L('*** CHAIN PREVIEW — DEV ONLY. ***', 'warn'),
            L('*** NO CODE WAS SPENT. ***', 'warn'),
            ...(chain
              ? // A short hold: the preview is for looking at colours, not reading.
                afterSendLines(settingsRef.current, chain, !reducedMotion(), 1500)
              : [
                  BLANK,
                  L(`NO CHAIN CALLED ${want.toUpperCase()}. TRY:`),
                  ...CHAIN_PALETTE.map((c) => L(`  /?chainPreview=${c.name}`, 'dim')),
                ]),
          ]);
          setPhase('end');
          return;
        }
      }

      // The mark powers on first, alone and centred on the screen — flash,
      // tear, lock in — so the page reads as a real, branded thing before
      // anything is asked of the guest or any code starts to print.
      if (!reducedMotion()) {
        setIntro(true);
        await new Promise<void>((r) => setTimeout(r, INTRO_MS));
        setIntro(false);
        await new Promise<void>((r) => setTimeout(r, 350)); // a beat of black
      }

      // Then the line rings, and the guest picks up (see `gate` above).
      setGate(true);
      await answered;
      setGate(false);
      const status = await statusP;
      if (status?.settings) settingsRef.current = status.settings;

      // Returning guest: restore their minted code from this device.
      let saved: Session | null = null;
      try {
        saved = JSON.parse(localStorage.getItem('hl_session') ?? 'null');
      } catch {}

      // Share links arrive as /?c=CODE.
      const c = new URLSearchParams(window.location.search).get('c');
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

        // The browser cannot know what happened to those codes while this
        // guest was away — accepted, declined, killed, or the room sealing.
        // Ask, so the board they come back to is true. A node that does not
        // answer leaves the saved copy in place rather than showing nothing.
        const fresh = await api('/api/invites', { code: saved.code });
        if (fresh?.result === 'ok' && Array.isArray(fresh.invites)) {
          saved.invites = mergeInvites(saved.invites, fresh.invites as Invite[]);
          saved.full = !!fresh.full;
        }
        saveSession();

        // The final seat mints nothing, so its sign-off is the whole screen.
        const closed = saved.invites.length === 0;
        const animate = closed || saved.inviteSent ? claimChainReveal() : false;
        await typeLines(payoffLines(saved, true, closed ? animate : false));

        if (closed) {
          setPhase('end');
          return;
        }

        // Someone who already sent one has seen the closing screen. Print it
        // again so a returning guest still has the date, the Instagram link
        // and their chain — but above whatever they still have to do, so the
        // live task is the thing nearest the input line.
        if (saved.inviteSent) {
          revealedRef.current = true;
          await typeLines(
            afterSendLines(saved.settings ?? FALLBACK, saved.chain, animate)
          );
        }
        await presentStep();
        return;
      }

      // Only seal the door for someone arriving empty-handed. A code in hand
      // gets validated on its own terms — that's what keeps demo codes usable
      // after the real party has filled, and a real code still hears 'full'.
      if (status?.full && !c) {
        await typeLines(FULL_LINES);
        setPhase('end');
        return;
      }

      // No boot chatter: the first thing printed is the invitation itself. A
      // link already carries its code, so it just opens; otherwise ask for it.
      await typeLines(
        c
          ? [L('OPENING YOUR INVITATION ...', 'dim')]
          : accessPrompt(settingsRef.current)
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

  const normalize = (v: string) => v.toUpperCase().replace(/[^A-Z0-9]/g, '');

  // The last-4 check travels with every code lookup and with the accept,
  // so a forwarded link cannot be redeemed by whoever happens to hold it.
  async function submitCode(value: string) {
    print([L(`> ${value.toUpperCase()}`, 'dim')]);
    const res = await api('/api/code', { code: value, last4: last4Ref.current });
    if (res?.result === 'needname') {
      codeRef.current = normalize(value);
      await typeLines(CLAIM_NAME_PROMPT);
      setPhase('claimname');
    } else if (res?.result === 'wrongname') {
      await typeLines([
        L('THAT IS NOT THE NAME ON THIS INVITATION.', 'warn'),
        L('IT WAS MEANT FOR SOMEONE ELSE', 'dim'),
      ]);
    } else if (res?.result === 'needverify') {
      codeRef.current = normalize(value);
      await typeLines(VERIFY_PROMPT);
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
      await typeLines(addressLines(res.address ?? { state: 'sealed' }));
      setPhase('end');
    } else if (res?.result === 'dead') {
      await typeLines(DEAD_LINES);
      await typeLines(accessPrompt(settingsRef.current));
    } else if (res?.result === 'full') {
      await typeLines(FULL_LINES);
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
      await typeLines([L(msg, 'warn'), ...accessPrompt(settingsRef.current)]);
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
      await typeLines(CLAIM_NAME_PROMPT);
      setPhase('claimname');
    } else if (res?.result === 'wrongphone' || res?.result === 'needverify') {
      last4Ref.current = '';
      await typeLines([
        L('THAT IS NOT THE PHONE THIS WAS SENT TO.', 'warn'),
        L('THIS INVITATION BELONGS TO SOMEONE ELSE', 'dim'),
      ]);
    } else if (res?.result === 'yours') {
      await typeLines(addressLines(res.address ?? { state: 'sealed' }));
      setPhase('end');
    } else if (res?.result === 'dead') {
      await typeLines(DEAD_LINES);
      setPhase('code');
    } else if (res?.result === 'full') {
      await typeLines(FULL_LINES);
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
      await typeLines(addressLines(res.address ?? { state: 'sealed' }));
      setPhase('end');
    } else if (res?.result === 'dead') {
      await typeLines(DEAD_LINES);
      setPhase('code');
    } else if (res?.result === 'full') {
      await typeLines(FULL_LINES);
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
      goStep('name');
      await typeLines(namePromptLines(
          settingsRef.current,
          invitedNameRef.current,
          finalSeatRef.current
        ));
      setPhase('name');
    } else if (['DECLINE', 'D', 'NO', 'N'].includes(v)) {
      await typeLines(CONFIRM_DECLINE);
      setPhase('confirmDecline');
    } else {
      await typeLines([L('UNRECOGNIZED — ACCEPT OR DECLINE. THERE IS NO MAYBE.')]);
    }
  }

  async function submitConfirmDecline(value: string) {
    const v = value.toUpperCase();
    print([L(`> ${v}`, 'dim')]);
    if (['ACCEPT', 'A', 'YES', 'Y'].includes(v)) {
      await typeLines([L('RECONSIDERED. WISE.', 'dim')]);
      goStep('name');
      await typeLines(namePromptLines(
          settingsRef.current,
          invitedNameRef.current,
          finalSeatRef.current
        ));
      setPhase('name');
      return;
    }
    if (['DECLINE', 'D'].includes(v)) {
      const res = await api('/api/decline', { code: codeRef.current });
      if (res?.result === 'error') {
        // Nothing was burned — keep them here rather than dead-ending them.
        await typeLines(FAULT_LINES);
        return;
      }
      setProgress(null);
      await typeLines(res?.result === 'declined' ? DECLINED_LINES : DEAD_LINES);
      setPhase('end');
      return;
    }
    await typeLines([
      L('TYPE DECLINE TO CONFIRM,'),
      L('OR ACCEPT TO RECONSIDER'),
    ]);
  }

  function saveSession() {
    const s = sessionRef.current;
    if (!s) return;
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
  }) {
    await typeLines(
      nodeRevealLines(
        Array.isArray(res.lineage) ? res.lineage : [],
        Number(res.depth ?? 0),
        Number(res.network ?? 0)
      )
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
    await typeLines(
      revealLines(
        res.spotsRemaining,
        res.capacity,
        cfg,
        !!res.demo,
        res.invitedName
      )
    );
  }

  async function submitEmail(value: string) {
    const typed = value.trim();
    print([L(`> ${typed}`, 'dim')]);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(typed) || typed.length > 254) {
      await typeLines([L('THAT IS NOT AN ADDRESS I CAN REACH.', 'warn')]);
      return;
    }
    // Checked before it is sent, because this address is the only way back to
    // a guest who has not paid, and a typo in it is silent — nothing bounces
    // to them, and the first they would know is never hearing from us again.
    pendingEmailRef.current = typed;
    await typeLines([
      BLANK,
      L(`CONFIRM  ${typed.toUpperCase()}`),
      BLANK,
      { spans: [{ t: '[ CONFIRM ]', act: 'email-confirm', cls: 'cta' }] },
      {
        spans: [
          { t: 'OR ', cls: 'dim' },
          { t: '[ RETYPE ]', act: 'email-retype' },
        ],
      },
    ]);
    setPhase('emailConfirm');
  }

  /** The address is confirmed; send it and move on. */
  async function sendEmail() {
    const typed = pendingEmailRef.current;
    if (!typed) return;
    await typeLines([L('TRANSMITTING ...', 'dim')]);
    const res = await api('/api/email', {
      code: codeRef.current,
      email: typed,
    });
    if (res?.result !== 'ok') {
      // Nothing is burned by a failed address — keep them on the prompt.
      await typeLines(FAULT_LINES);
      setPhase('email');
      return;
    }
    const sess = sessionRef.current;
    const { animate, minted } = payoffRef.current;
    if (sess) {
      sess.email = typed;
      saveSession();
    }
    goStep(minted.length === 0 ? 'follow' : 'invite');
    if (sess) await typeLines(payoffLines(sess, false, animate));
    if (minted.length === 0) setPhase('end');
    else await presentStep();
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
    await typeLines([
      BLANK,
      L('IF THAT ADDRESS IS ON THE LIST,'),
      L('THE WAY BACK IN IS ON ITS WAY.'),
      L('CHECK YOUR SPAM FOLDER.', 'dim'),
      BLANK,
      ...accessPrompt(settingsRef.current),
    ]);
    setPhase('code');
  }

  async function submitInvitee(value: string) {
    const who = value.trim().replace(/\s+/g, ' ');
    print([L(`> ${who}`, 'dim')]);
    if (who.length < 1) {
      await typeLines([L('GIVE ME A NAME', 'warn')]);
      return;
    }
    const sess = sessionRef.current;
    const slot = pendingSlotRef.current;
    const inv = sess?.invites.find((i) => i.slot === slot);
    if (!sess || !inv) return;

    await typeLines([L('PREPARING THE INVITATION ...', 'dim')]);
    const res = await api('/api/invite', { code: inv.code, name: who });

    if (res?.result === 'error' || res?.result === 'ratelimited') {
      await typeLines(FAULT_LINES);
      setPhase('end');
      return;
    }
    if (res?.result !== 'named') {
      // That code died under them — a kill, or the room sealing. Re-read the
      // whole set rather than guessing which.
      await typeLines([L('THAT CODE IS NO LONGER LIVE.', 'warn')]);
      await refreshInvites();
      setPhase('end');
      return;
    }

    const named = String(res.invitedName ?? who);
    inv.invitedName = named;
    messagesRef.current.set(slot, res.message ?? '');
    saveSession();

    if (res.alreadyNamed) {
      await typeLines([
        L(`ALREADY ADDRESSED TO ${named.toUpperCase()}. THAT STANDS.`, 'warn'),
      ]);
    }

    setPhase('end');
    await typeLines([
      ...sentLines(named, slot),
      ...inviteStep(inv, sess.invites.length),
    ]);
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
  async function presentStep(lead: Line[] = []) {
    const sess = sessionRef.current;
    if (!sess) return;
    const step = nextInvite(sess.invites, !!sess.full);

    if (!step) {
      if (lead.length) await typeLines(lead);
      if (sess.invites.length) {
        await typeLines([
          ...inviteSummary(sess.invites),
          ...(sess.full
            ? [L('THE ROOM SEALED — NOTHING LEFT TO SEND.', 'dim'), BLANK]
            : []),
        ]);
      }
      // Not unconditional: the ticket step is still waiting on the guest.
      const waiting = await revealAfterSend();
      if (!waiting) setPhase('end');
      return;
    }

    const naming = step.status === 'unused' && !step.invitedName;
    if (naming) {
      pendingSlotRef.current = step.slot;
      setPhase('invitee');
    } else {
      setPhase('end');
    }
    await typeLines([
      ...lead,
      ...inviteSummary(sess.invites),
      ...inviteStep(step, sess.invites.length),
    ]);
  }

  /**
   * Re-read the invitations from the server and reprint the board.
   *
   * The server is the only thing that knows an invitee has accepted or
   * declined since this screen was drawn, so every action that could have
   * raced one ends here.
   */
  async function refreshInvites(opts: { print?: boolean } = {}): Promise<void> {
    const sess = sessionRef.current;
    if (!sess) return;
    const res = await api('/api/invites', { code: sess.code });
    if (res?.result !== 'ok' || !Array.isArray(res.invites)) return;
    sess.invites = mergeInvites(sess.invites, res.invites as Invite[]);
    sess.full = !!res.full;
    saveSession();
    if (opts.print !== false) {
      await presentStep();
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
        inv.shared = true;
        sess.inviteSent = true;
        saveSession();
        print([L(`INVITE ${slot} SENT.`, 'dim')]);
      } catch {
        // Dismissing the sheet lands here too, so stay neutral. Nothing is
        // marked sent, so the same invitation stays in front of them.
        print([L('NOT SENT YET — TAP AGAIN WHEN READY', 'dim')]);
        return;
      }
    } else {
      // No share sheet (desktop, some in-app browsers) — fall back to copy.
      await copyInvitation(slot);
      inv.shared = true;
      sess.inviteSent = true;
      saveSession();
    }
    await advance();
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
  async function advance() {
    const sess = sessionRef.current;
    if (!sess) return;
    const more = nextInvite(sess.invites, !!sess.full);
    await presentStep(
      more
        ? [
            BLANK,
            L('ONE DOWN. ONE TO GO —', 'dim'),
            L('THEN INSTAGRAM, AND YOU ARE DONE.', 'dim'),
            BLANK,
          ]
        : []
    );
  }

  /** Mint the one replacement a declined slot is owed. */
  async function reissueSlot(slot: number) {
    const sess = sessionRef.current;
    if (!sess) return;
    await typeLines([L(`MINTING A REPLACEMENT FOR INVITE ${slot} ...`, 'dim')]);
    const res = await api('/api/reissue', { code: sess.code, slot });

    if (res?.result === 'reissued') {
      sess.invites = mergeInvites(sess.invites, res.invites as Invite[]);
      saveSession();
      await presentStep([
        L(
          res.alreadyLive
            ? `INVITE ${slot} WAS ALREADY REPLACED.`
            : `INVITE ${slot} REPLACED.`
        ),
        BLANK,
      ]);
      return;
    }
    if (res?.result === 'full') {
      sess.full = true;
      saveSession();
      await presentStep([L('THE ROOM SEALED BEFORE YOU COULD REFILL IT.', 'warn')]);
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
      const animate = minted.length ? false : claimChainReveal();
      saveSession();
      // The address is asked for before the reveal prints rather than after:
      // it holds the payoff back by one prompt, and it leaves the sign-off
      // path below untouched — the final seat still closes out in payoffLines.
      payoffRef.current = { animate, minted };
      goStep('email');
      await typeLines(emailPrompt(cfgNow()));
      setPhase('email');
    } else if (res?.result === 'full') {
      setProgress(null);
      await typeLines([
        L('THE LAST SPOT WAS TAKEN', 'warn'),
        L('WHILE YOU HESITATED.', 'warn'),
        ...FULL_LINES,
      ]);
      setPhase('end');
    } else if (res?.result === 'yours') {
      await typeLines(addressLines(res.address ?? { state: 'sealed' }));
      setPhase('end');
    } else if (res?.result === 'dead') {
      setProgress(null);
      await typeLines(DEAD_LINES);
      setPhase('end');
    } else if (res?.result === 'badname') {
      await typeLines([L('GIVE ME SOMETHING TO PUT ON THE LIST', 'warn')]);
    } else if (res?.result === 'wrongphone') {
      setProgress(null);
      await typeLines([L('THIS INVITATION BELONGS TO SOMEONE ELSE.', 'warn')]);
      setPhase('end');
    } else if (res?.result === 'ratelimited') {
      await typeLines([L('TOO MANY ATTEMPTS — COOL DOWN', 'warn')]);
    } else {
      // Includes 'error' — stay on the name prompt so they can retransmit.
      await typeLines(FAULT_LINES);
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
  async function onAct(act: string) {
    if (act === 'accept' && (phase === 'decision' || phase === 'confirmDecline')) {
      // Take focus back inside the tap. The step after this one asks them to
      // type their name, and iOS only raises a keyboard from a real user
      // gesture — focusing here is silent (inputMode is still 'none') and
      // the keyboard comes up when that flips to 'text' for the prompt.
      inputRef.current?.focus({ preventScroll: true });
      submit('ACCEPT');
      return;
    }
    if (act === 'email-confirm' && phase === 'emailConfirm') {
      await sendEmail();
      return;
    }
    if (act === 'email-retype' && phase === 'emailConfirm') {
      await typeLines(emailPrompt(cfgNow()));
      setPhase('email');
      return;
    }
    if (act === 'recover' && phase === 'code') {
      await typeLines(RECOVER_PROMPT);
      setPhase('recover');
      return;
    }
    if (act === 'ticket' && phase === 'ticket') {
      const s = settingsRef.current;
      // Link mode cannot confirm anything: the sale happens on someone else's
      // page, so the node stays unclaimed until it is reconciled against their
      // Stripe export. Saying otherwise on screen would be a guess.
      if (s.ticketMode === 'link' && s.ticketUrl) {
        window.open(s.ticketUrl, '_blank', 'noopener,noreferrer');
        print([L('TICKET PAGE OPENED IN A NEW TAB', 'dim')]);
      }
      await closingScreen();
      return;
    }
    if (act === 'decline' && phase === 'decision') {
      submit('DECLINE');
      return;
    }
    if (act === 'confirm-decline' && phase === 'confirmDecline') {
      submit('DECLINE');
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
    if (verb === 'share') {
      await shareInvite(slot);
      return;
    }
    if (verb === 'copy') {
      await copyInvitation(slot);
      const sess = sessionRef.current;
      if (sess) {
        const inv = sess.invites.find((i) => i.slot === slot);
        if (inv) inv.shared = true;
        sess.inviteSent = true;
        saveSession();
      }
      await advance();
      return;
    }
    if (verb === 'reissue') {
      await reissueSlot(slot);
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
  async function revealAfterSend(): Promise<boolean> {
    if (revealedRef.current) return false;
    revealedRef.current = true;
    // The ticket comes between sending and the sign-off: after the invitations
    // because a forwarded code is worth more than a card, and before the
    // closing screen because the chain colour settles there — paying is what
    // the colour is on the far side of.
    if (sessionRef.current?.ticketPaid) paidRef.current = true;
    if (cfgNow().tickets && !paidRef.current) {
      goStep('ticket');
      await typeLines(ticketLines(cfgNow()));
      setPhase('ticket');
      return true;
    }
    await closingScreen();
    return false;
  }

  /**
   * The ticket came good.
   *
   * Guarded, because both the browser's confirmation and the webhook can
   * report it and the screen must only move on once. The phase drops to 'end'
   * first so the card form unmounts before the sign-off prints over it.
   */
  async function onTicketPaid() {
    if (paidRef.current) return;
    paidRef.current = true;
    const sess = sessionRef.current;
    if (sess) {
      sess.ticketPaid = true;
      saveSession();
    }
    setPhase('end');
    print([L('PAYMENT CONFIRMED', 'dim')]);
    await closingScreen();
  }

  /** The Instagram requirement, the date and the sign-off that settles the
   *  chain colour. Reached once the ticket step is done with, or straight away
   *  when nothing is being sold. */
  async function closingScreen() {
    goStep('follow');
    const animate = claimChainReveal();
    const sess = sessionRef.current;
    await typeLines(
      afterSendLines(
        settingsRef.current,
        sess?.chain,
        animate,
        undefined,
        sess?.ticketPaid
          ? { position: sess.seat ?? sess.position, email: sess.email }
          : undefined
      )
    );
  }

  /** Clipboard, with the raw text printed on screen if that is refused too. */
  async function copyInvitation(slot: number) {
    const text = messagesRef.current.get(slot);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      print([L('COPIED — PASTE IT INTO A MESSAGE TO THEM', 'dim')]);
    } catch {
      print([
        L('CLIPBOARD REFUSED — SEND THIS BY HAND:', 'warn'),
        ...text.split('\n').map((line) => L(line, 'dim')),
      ]);
    }
  }

  const awaiting =
    !busy &&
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

  // Raise the keyboard whenever the terminal is waiting for input, after a
  // short pause so the prompt text can be read first. The input already holds
  // focus from the opening tap; going from inputMode 'none' to a real mode is
  // what brings the keyboard up. The focus() covers a lost focus.
  useEffect(() => {
    if (!awaiting) return;
    const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), KEYBOARD_DELAY_MS);
    return () => clearTimeout(t);
  }, [awaiting, phase]);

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
  const hint = awaiting && typing && hintReady && !keyboardUp ? 'TAP ANYWHERE TO TYPE' : null;

  return (
    <>
    {/* Opening glitch: the mark alone, dead centre, before any text. */}
    <div
      className={`intro${gate || intro ? ' on' : ''}`}
      aria-hidden={!gate}
      onClick={
        gate
          ? () => {
              // Inside the tap: takes focus (no keyboard yet — see inputMode)
              // so the input can raise it later without another tap.
              inputRef.current?.focus({ preventScroll: true });
              answerRef.current();
            }
          : undefined
      }
    >
      {gate && (
        <div className="gate">
          <div className="line">YOU HAVE AN INVITATION.</div>
          <div className="line gate-cta">[ TAP TO ANSWER ]</div>
        </div>
      )}
      {intro && <Logo glitch />}
    </div>
    <Screen
      done={done}
      current={current}
      inputLine={awaiting ? { prompt, value: input } : null}
      hint={hint}
      progress={progress}
      onAct={onAct}
      freeze={phase === 'ticket'}
      onSubmit={awaiting ? () => submit(input) : undefined}
      onTap={() => {
        skip();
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
      {phase === 'ticket' && cfgNow().ticketMode !== 'link' ? (
        <div style={{ margin: '4px 0 28px' }}>
          <TicketForm
            code={codeRef.current}
            email={sessionRef.current?.email ?? null}
            onPaid={onTicketPaid}
            onMessage={(t) => print([L(t, 'warn')])}
          />
        </div>
      ) : null}

      {/* Always mounted so focus (and the open keyboard) survives between
          prompts; typing is ignored while the terminal is busy. */}
      <input
          ref={inputRef}
          className="ghost"
          value={awaiting ? input : ''}
          onChange={(e) => {
            if (!awaiting) return;
            setInput(freeText ? e.target.value : e.target.value.toUpperCase());
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && awaiting) submit(input);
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
          autoComplete={
            phase === 'name' || phase === 'claimname'
              ? 'name'
              : phase === 'email' || phase === 'recover'
                ? 'email'
                : 'off'
          }
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-label={phase}
        />
    </Screen>
    </>
  );
}
