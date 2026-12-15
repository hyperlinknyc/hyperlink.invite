'use client';

import { useEffect, useRef, useState } from 'react';
import dynamicImport from 'next/dynamic';
import TicketForm from '@/components/TicketForm';
import {
  BLANK,
  L,
  LOGO,
  Line,
  Progress,
  Screen,
  useTypewriter,
} from '@/components/Terminal';
import { INTRO_MS, Logo } from '@/components/Logo';
import { DEFAULTS } from '@/lib/defaults';
import type { ChainColor } from '@/lib/config';

const EVENT_NAME = 'HYPERLINK';
// Pause before the keyboard rises on its own, so the prompt can be read first.
const KEYBOARD_DELAY_MS = 1000;

// TicketForm is imported statically. It was lazy, which bought a smaller
// first load and cost the one thing this step cannot afford: a chunk that
// never arrives renders nothing, and nothing is exactly what a guest sees
// when the form is broken. Stripe.js itself is still fetched at runtime by
// loadStripe, and only when the form actually mounts, so the heavy part of
// this is still not paid for by an edition that charges nothing.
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

// Event copy is served by /api/status so it can be changed from the admin
// console without a redeploy. DEFAULTS is only the fallback if that fetch
// fails — the terminal should still read correctly during an outage.
type Settings = {
  edition: string;
  eventDate: string;
  eventTime: string;
  hood: string;
  /** Door terms. Optional: a session saved before they existed lacks them. */
  cover?: string;
  bar?: string;
  igHandle: string;
  igUrl: string;
  hasCalendar?: boolean;
  /** True when a ticket has to be bought, which adds a step to the agenda. */
  tickets?: boolean;
  /** 'off' | 'link' | 'embedded' — see lib/tickets.ts. */
  ticketMode?: string;
  /** The same two for the sandbox. A test key sells to the demo world only,
   *  so the two worlds can be in different modes at once. */
  demoTickets?: boolean;
  demoTicketMode?: string;
  /** Where the ticket is bought when the form is not mounting here. */
  ticketUrl?: string;
  /** True when guest mail is configured, which changes what the closing
   *  screen is allowed to claim about missing the story. */
  guestMail?: boolean;
};

const FALLBACK: Settings = {
  edition: DEFAULTS.edition,
  eventDate: DEFAULTS.eventDate,
  eventTime: DEFAULTS.eventTime,
  hood: DEFAULTS.hood,
  cover: DEFAULTS.cover,
  bar: DEFAULTS.bar,
  igHandle: DEFAULTS.igHandle,
  igUrl: DEFAULTS.igUrl,
};

/** One of the guest's invitations, as /api/invites and /api/accept return it. */
type Invite = {
  slot: number;
  code: string;
  status: 'unused' | 'accepted' | 'declined' | 'dead';
  /** Who the guest addressed it to, once they have named someone. */
  invitedName?: string | null;
  /** Declined and not yet replaced, so one new code can be minted for it. */
  reissuable?: boolean;
  /** Local only: this browser has handed it to the share sheet. The server
   *  cannot know whether a message was actually sent. */
  shared?: boolean;
};

type Session = {
  code: string;
  name: string;
  position: number;
  /** How full the room was when they got in — what the guest is shown. */
  seat?: number;
  capacity: number;
  /** Their invitations by slot. Empty when they took the final seat. */
  invites: Invite[];
  /** Room sealed as of the last thing the server told us. Stops the screen
   *  offering a replacement that would be born dead. */
  full?: boolean;
  /** Sessions saved by the one-invite build carry this instead of `invites`;
   *  the restore path trades it for the real list from /api/invites. */
  childCode?: string | null;
  demo?: boolean;
  /** The world's epoch when they got in; a purge changes it. Absent on sessions saved before epochs. */
  epoch?: string;
  settings?: Settings;
  /** Set once at least one invitation has been handed to the share sheet —
   *  the gate on printing the closing screen. */
  inviteSent?: boolean;
  /** Carried over from one-invite sessions; superseded by `invites`. */
  invitedName?: string;
  /** Their chain's colour, as the accept response returned it. */
  chain?: ChainColor | null;
  /** Set when the sign-off first prints, so the mark only travels once. */
  chainRevealed?: boolean;
  /** The address they left. Kept so a restored session can show it back on
   *  the confirmation rather than asking a second time. */
  email?: string;
  /** Set once the ticket has settled, so a returning guest is never asked to
   *  pay for a seat they have already paid for. */
  ticketPaid?: boolean;
};

const reducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;


const DENIALS = [
  'ACCESS DENIED.',
  'ACCESS DENIED. THE NODE REMEMBERS.',
  'ACCESS DENIED. THIS ATTEMPT HAS BEEN LOGGED.',
];

// Shown when the backend is unreachable — never blame the guest's code.
const FAULT_LINES: Line[] = [
  L('CARRIER FAULT — THE NODE DID NOT ANSWER', 'warn'),
  L('YOUR CODE IS INTACT', 'dim'),
  L('WAIT AND TRANSMIT AGAIN', 'dim'),
];

const FULL_LINES: Line[] = [
  L('CAPACITY REACHED.', 'warn'),
  L('THE ROOM IS SEALED'),
  L('ALL OUTSTANDING CODES'),
  L('HAVE BEEN TERMINATED.'),
  BLANK,
  L('// NODE CLOSED', 'dim'),
];

const DEAD_LINES: Line[] = [
  L('KEY REJECTED.', 'warn'),
  L('THIS CODE HAS ALREADY BEEN SPENT'),
  L('— OR BURNED'),
  L('ONE CODE. ONE HOLDER. ONE CHANCE.'),
  L('THE LINK IS DEAD.', 'dim'),
  BLANK,
];

/* 42 characters is the capacity of the log column at 414px, but a 360px phone
   holds 41 and wraps the last dash onto a line of its own — two stray dashes
   under the event block. 40 fits every width measured, and anything longer
   soft-wraps to column 0 and loses its indent, which is what the
   hand-breaking elsewhere on this screen exists to prevent. */
const RULE: Line = L('─'.repeat(40), 'dim');

/** The date row, omitted entirely while the date is still to be settled. */
function dateLine(s: Settings): Line[] {
  const parts = [s.eventDate, s.eventTime].filter((p) => p && p.trim());
  return parts.length ? [L(parts.join(' // '))] : [];
}

/** The closing detail rows. One 65-character line before — well past the
 *  42 the column can hold — so it is split, and the date is dropped entirely
 *  while it is still to be settled. */
function closingDetails(cfg: Settings): Line[] {
  const when = [cfg.eventDate, cfg.eventTime].filter((p) => p && p.trim());
  return [
    ...(when.length ? [L(when.join(' // '))] : []),
    L(`${cfg.hood} // ${cfg.bar || FALLBACK.bar}`),
  ];
}

function boxAround(code: string): Line[] {
  const inner = `   ${code}   `;
  return [
    L(`┌${'─'.repeat(inner.length)}┐`),
    { spans: [{ t: '│' }, { t: inner }, { t: '│' }] },
    L(`└${'─'.repeat(inner.length)}┘`),
  ];
}

// The first thing a guest must do: say what to do, and where the code lives.
const ACCESS_PROMPT: Line[] = [
  L('ENTER YOUR ACCESS CODE'),
  L('TYPE IT BELOW — IT CAME WITH YOUR INVITE', 'dim'),
];

const VERIFY_PROMPT: Line[] = [
  BLANK,
  L('THIS INVITATION WAS SENT TO ONE PHONE.'),
  L('ENTER THE LAST 4 DIGITS OF YOUR PHONE'),
  L('NUMBER TO PROVE IT REACHED THE RIGHT'),
  L('PERSON'),
  L('IF YOU CANNOT VALIDATE IT,', 'dim'),
  L('THIS INVITE IS NOT YOURS.', 'dim'),
  BLANK,
];

/**
 * The address prompt.
 *
 * Names what arrives rather than what the address is for: a receipt is a
 * concrete thing a guest expects to be sent, where "the way back in" is a
 * problem they have not had yet. An address given for a reason is given more
 * readily than one given to a form.
 *
 * It no longer claims nothing else is sent. The unpaid-ticket reminder
 * already breaks that promise, and a line a guest can catch you out on costs
 * more than the reassurance it buys.
 *
 * What it promises depends on what is configured. Stripe's receipt goes to
 * this address when the charge is made here, so that line holds in embedded
 * mode and nowhere else; the
 * node link only arrives once guest mail is set up, and claiming it otherwise
 * would be the same bluff the closing screen used to make about missing the
 * story. Nothing emailed is a ticket — the door reads a name off a list.
 */
function emailPrompt(cfg: Settings): Line[] {
  // Embedded only, not merely "a ticket exists". In link mode the sale happens
  // on the seller's page and Stripe mails the receipt to whatever address the
  // guest typed there — we never see it, and receipt_email is ours to set only
  // when the charge is ours to make.
  const paying = cfg.ticketMode === 'embedded';
  const mail = !!cfg.guestMail;
  const lines: Line[] = [BLANK];

  // The address is deliberately not mentioned. It arrives here as a fallback,
  // but advertising that at the prompt tells a guest they need not follow —
  // and the follow is the only thing holding the room's one real secret.
  if (paying && mail) {
    lines.push(L('YOUR RECEIPT COMES HERE.'));
    lines.push(L('IT IS ALSO HOW YOU GET BACK IN.'));
  } else if (paying) {
    lines.push(L('YOUR RECEIPT COMES HERE.'));
  } else if (mail) {
    lines.push(L('THIS IS HOW YOU GET BACK IN.'));
  } else {
    lines.push(L('THIS IS HOW WE REACH YOU.'));
  }

  lines.push(BLANK);
  return lines;
}

/**
 * For a guest who has lost their code.
 *
 * The reason this exists: the general link on the Instagram story lands people
 * here with no code and, often, no session — Instagram opens links in its own
 * webview, which is a separate cookie jar from the browser they accepted in.
 * Their code is in a text thread they may never find again, so the address
 * they left is the only thing that can identify them.
 */
const RECOVER_PROMPT: Line[] = [
  BLANK,
  L('THE ADDRESS YOU LEFT WHEN YOU ACCEPTED.'),
  L('WE SEND THE WAY BACK IN.', 'dim'),
  BLANK,
];

const LOST_CODE_LINE: Line = {
  spans: [{ t: '[ LOST YOUR CODE? ]', act: 'recover', cls: 'dim' }],
};

/**
 * The access prompt, with the recovery offer only where recovery can actually
 * do something. Offering it with no mail configured would send a guest down a
 * path that ends in nothing arriving, which is worse than not offering it.
 */
function accessPrompt(cfg: Settings): Line[] {
  return cfg.guestMail ? [...ACCESS_PROMPT, BLANK, LOST_CODE_LINE] : ACCESS_PROMPT;
}

const CLAIM_NAME_PROMPT: Line[] = [
  BLANK,
  L('THIS INVITATION HAS A NAME ON IT.'),
  L('TYPE YOUR FIRST NAME TO OPEN IT'),
  L('WE WILL NOT TELL YOU WHOSE', 'dim'),
  L('YOU EITHER KNOW OR YOU DO NOT.', 'dim'),
  BLANK,
];

// Marks a demo run so a sandbox pass is never mistaken for the real thing.
const DEMO_BANNER: Line[] = [
  L('*** SIMULATION — DEMO WORLD ***', 'warn'),
  L('*** NOT THE REAL GUEST LIST ***', 'warn'),
  BLANK,
];

/**
 * The guest's path, in order — the one place it is written down. The printed
 * agenda, the pinned strip's total and the step every transition reports all
 * read from this, so inserting a step renumbers them together instead of
 * leaving three hardcoded counts to drift apart.
 *
 * The final seat has nobody to bring, so theirs is one step shorter.
 */
export type StepKey = 'accept' | 'name' | 'email' | 'invite' | 'ticket' | 'follow';

type Step = { key: StepKey; label: string };

function stepPlan(finalSeat: boolean, tickets: boolean): Step[] {
  return [
    { key: 'accept', label: 'ACCEPT THE INVITE' },
    { key: 'name', label: 'PUT YOUR NAME ON THE LIST' },
    { key: 'email', label: 'LEAVE AN EMAIL' },
    ...(finalSeat ? [] : [{ key: 'invite' as const, label: 'BRING TWO PEOPLE' }]),
    ...(tickets ? [{ key: 'ticket' as const, label: 'GET YOUR TICKET' }] : []),
    { key: 'follow', label: 'FOLLOW US ON INSTAGRAM' },
  ];
}

/** 1-based position of a step, for the pinned strip. 0 if it is not in play. */
function stepNumber(key: StepKey, finalSeat: boolean, tickets: boolean): number {
  return stepPlan(finalSeat, tickets).findIndex((s) => s.key === key) + 1;
}

/**
 * What the next minute holds, shown once on the invitation screen. No full
 * stops in the list itself; the single one is saved for the last line. The
 * estimate moves with the length: once a card has to come out, a minute is
 * a promise the flow cannot keep, and understating it then springing a
 * payment reads worse than quoting the longer number up front.
 */
function agendaLines(finalSeat: boolean, tickets: boolean): Line[] {
  const steps = stepPlan(finalSeat, tickets);
  const howLong = tickets ? 'ABOUT TWO MINUTES' : 'ABOUT A MINUTE';
  return [
    L(`${steps.length} STEPS — ${howLong}`),
    ...steps.map((t, i) => L(`  ${i + 1}  ${t.label}`)),
    L("THAT'S IT.", 'dim'),
  ];
}

/** "1 HOP" reads wrong as "1 HOPS", and a seed is not a hop from anything. */
function hops(depth: number): string {
  if (depth <= 0) return 'ORIGIN OF THIS CHAIN';
  return `${depth} HOP${depth === 1 ? '' : 'S'} FROM ORIGIN`;
}

/**
 * The chain drawn as a line, origin on the left.
 *
 * Elided in the middle once it outgrows the column, keeping the origin and the
 * two nodes nearest the holder — the near hops are the ones they have any
 * chance of recognising, and a chain long enough to need eliding is a chain
 * worth showing as long.
 */
function lineageLine(lineage: number[]): string {
  const pad = (p: number) => String(p).padStart(3, '0');
  const YOU = '[ YOU ]';
  if (lineage.length === 0) return `${YOU} ─ ORIGIN`;
  const full = ['ORIGIN', ...lineage.slice(1).map(pad), YOU].join(' ─ ');
  if (full.length <= 34) return full;
  return ['ORIGIN', '···', ...lineage.slice(-2).map(pad), YOU].join(' ─ ');
}

/**
 * What the terminal traces before the invitation itself: the chain this code
 * descends from, how far it runs, and how many are already in.
 *
 * No colour anywhere, and nothing here encodes one — a chain's colour still
 * waits for a successful accept. The node number says ASSIGNED ON ACCEPT
 * rather than UNASSIGNED: a position is only written when a seat is taken, so
 * the wording names what does the assigning instead of reporting an absence.
 * It is the one number on this screen that would be theirs.
 */
function nodeRevealLines(
  lineage: number[],
  depth: number,
  network: number
): Line[] {
  return [
    BLANK,
    L('> VERIFYING ············ OK', 'dim'),
    BLANK,
    L('  TRACING THIS LINK'),
    BLANK,
    L(`  ${lineageLine(lineage)}`),
    BLANK,
    L('  NODE         ASSIGNED ON ACCEPT', 'dim'),
    L(`  DEPTH        ${hops(depth)}`, 'dim'),
    L(`  NETWORK      ${network} NODES ACTIVE`, 'dim'),
    BLANK,
    L('> FIND THE OTHERS.'),
  ];
}

/**
 * The last thing asked of a guest, and the only one that costs them money.
 *
 * Deliberately plain: a cover charge arriving at the end of a flow built on
 * mystery is the one place obscurity would read as a trick rather than a
 * tease, so the amount and the consequence are stated flatly. The warn colour
 * is on the consequence, not the price — the price is a fact, the locked
 * address is the thing they can still get wrong.
 *
 * It used to say the spot was not held. That was a bluff: unpaid seats are
 * flagged, never revoked, so that a card failing at 1am does not quietly cost
 * someone their place. The address gate is the consequence that actually
 * exists, so it is the one worth stating.
 */
function ticketLines(s: Settings): Line[] {
  const linkOut = s.ticketMode === 'link';
  return [
    BLANK,
    L('ONE THING LEFT.'),
    BLANK,
    L(`  COVER: ${s.cover || FALLBACK.cover}`),
    BLANK,
    L('THE ADDRESS COMES WITH THE TICKET.'),
    L('NOTHING ELSE UNLOCKS IT.', 'warn'),
    BLANK,
    ...(linkOut
      ? [
          { spans: [{ t: '[ GET YOUR TICKET ]', act: 'ticket', cls: 'cta' }] },
          BLANK,
          L('OPENS OUTSIDE THIS TERMINAL.', 'dim'),
        ]
      : [L('CARD DETAILS BELOW.', 'dim')]),
  ];
}

/**
 * What a guest sees when they come back with their own code.
 *
 * The refusals are kept apart on purpose: someone who is early, someone who
 * has not paid and someone for whom nothing has been written down yet each
 * have to do something different, and one shared "not yet" would send all
 * three to Instagram to work out which they are.
 */
function addressLines(a: { state: string; address?: string; at?: string }): Line[] {
  if (a.state === 'open') {
    return [
      BLANK,
      L('YOU ARE ON THE LIST.'),
      BLANK,
      ...String(a.address ?? '')
        .split('\n')
        .map((l) => L(`  ${l.toUpperCase()}`)),
      BLANK,
      L('DO NOT POST IT.', 'warn'),
      L('BRING THE PEOPLE YOU SENT CODES TO.', 'dim'),
      BLANK,
    ];
  }
  if (a.state === 'unpaid') {
    return [
      BLANK,
      L('YOU ARE ON THE LIST.'),
      L('YOUR TICKET IS NOT PAID.', 'warn'),
      BLANK,
      L('THE ADDRESS COMES WITH THE TICKET.'),
      L('PAY AND COME BACK HERE.', 'dim'),
      BLANK,
    ];
  }
  if (a.state === 'early') {
    return [
      BLANK,
      L('YOU ARE ON THE LIST.'),
      BLANK,
      L('THE ADDRESS IS NOT OUT YET.'),
      ...(a.at ? [L(`IT DROPS ${String(a.at).replace('T', ' ')}`, 'dim')] : []),
      L('COME BACK HERE THEN.', 'dim'),
      BLANK,
    ];
  }
  return [
    BLANK,
    L('YOU ARE ON THE LIST.'),
    BLANK,
    L('THE ADDRESS IS NOT SET YET.'),
    L('COME BACK HERE CLOSER TO THE NIGHT.', 'dim'),
    BLANK,
  ];
}

function revealLines(
  spotsRemaining: number,
  capacity: number,
  s: Settings,
  demo: boolean,
  invitedName?: string | null
): Line[] {
  return [
    L('KEY ACCEPTED, DECRYPTING INVITATION ...', 'dim'),
    BLANK,
    // Named by whoever sent it, so the recipient can tell at a glance
    // whether this was meant for them or reached them by accident.
    ...(invitedName
      ? [
          L(`WELCOME, ${invitedName.toUpperCase()}`),
          L('SOMEONE SAVED YOU A SPOT.'),
          BLANK,
        ]
      : []),
    ...(demo ? DEMO_BANNER : []),
    /* The event details are the one thing a guest actually needs to carry
       away, and they were rendering at the same weight as the surrounding
       machine chatter. Fenced off with rules, and the two lines nobody needs
       to read twice dropped to `dim`, so edition, date and place are the
       brightest lines on the screen. Colour cannot do this job here — `warn`
       is danger only and `cta` belongs to Instagram. */
    RULE,
    L(`${EVENT_NAME} — ${s.edition}`),
    // What the night is, in two beats: how it travels, then how it feels.
    // Kept under the 38-character column limit.
    L("A PARTY YOU CAN'T SEARCH FOR"),
    L('LOSE THE SIGNAL. FOLLOW THE SOUND.'),
    // Both halves can be blank while a date is still being settled; joining
    // them unconditionally would render a bare " // ".
    ...dateLine(s),
    L(s.hood),
    RULE,
    L(`COVER: ${s.cover || FALLBACK.cover} // BAR: ${s.bar || FALLBACK.bar}`, 'dim'),
    L(`CAPACITY: ${capacity} // SPOTS OPEN: ${spotsRemaining}`, 'dim'),
    L('DJ + ADDRESS: REVEALED ON INSTAGRAM', 'dim'),
    BLANK,
    ...agendaLines(spotsRemaining === 1, !!s.tickets),
    BLANK,
    L('KEEP READING', 'dim'),
    BLANK,
    /* Punctuation rule for this block, because it was unreadable without one:
       every sentence ends in a full stop, and a line without one is a
       sentence still in progress that the next line finishes. Previously the
       stops fell wherever a line happened to end — "BRING TWO PEOPLE" with
       no stop, "A FEW DAYS AFTER" with no stop, then a new sentence starting
       mid-indent — so there was no way to tell a wrapped line from a new
       thought, and the em dashes spanning three lines made it worse. No
       sentence here may end anywhere but the end of its last line. */
    L('THE RULES:'),
    L('1. THIS CODE ADMITS YOU. ONLY YOU.'),
    // Two invites now, not one. "PICK THE ONE YOU WANT BESIDE YOU" was left
    // over from the single-invite flow and contradicted the line above it.
    L('2. ACCEPT, AND YOU GET TWO INVITES.'),
    L('   NAME THE TWO YOU WANT BESIDE YOU,'),
    L('   THEN SEND BOTH CODES STRAIGHT'),
    L('   FROM YOUR PHONE.'),
    // A term of entry, so it sits with the other terms rather than arriving
    // as a surprise at the door. Body text, not warn — amber is danger only.
    // Hand-broken to stay under the column: a soft-wrapped line drops to
    // column 0 and loses its indent, which is how "ONLY," once escaped the
    // margin. Keep every line here at 38 characters or fewer.
    L('3. PHONE CAMERAS SEALED AT THE DOOR.'),
    L('   WE SHOOT ON DISPOSABLES.'),
    L("   THE PHOTOS GO UP ON HYPERLINK'S"),
    L('   INSTAGRAM STORIES, A FEW DAYS'),
    L('   AFTER THE PARTY.'),
    L('   NOT INTO IT? LET THE DOOR KNOW.'),
    // Sits inside the numbered terms rather than on a screen of its own: the
    // [ACCEPT] tap is the acceptance, so anything we intend to hold someone
    // to at the door has to be above that tap, not after it.
    L('4. RESPECT THE SPACE AND EACH OTHER.'),
    L('   RACISM, SEXISM, HOMOPHOBIA AND'),
    L('   TRANSPHOBIA GET YOU REMOVED.'),
    L('   NO WARNING, NO REFUND.'),
    L('5. DECLINE, AND THIS CODE DIES.', 'warn'),
    // "PERMANENTLY" keeps its beat as a one-word sentence; as the tail of an
    // em-dash clause broken across three lines it just read as a fragment.
    L('   PERMANENTLY. IT WILL NEVER OPEN', 'warn'),
    L('   AGAIN, FOR YOU OR FOR ANYONE.', 'warn'),
    L('   YOUR SPOT GOES BACK IN THE POOL.', 'warn'),
    BLANK,
    L('THE CHAIN IS THE GUEST LIST.'),
    L('YOU ARE HOLDING A LINK.'),
    // A norm, not a rule, so it sits outside the numbered block. The pair is
    // deliberate: one line retires the job, the other retires performing for
    // the room. Matched construction so it reads as a single statement.
    L('NOBODY CARES WHAT YOU DO OUT THERE'),
    L('NOBODY CARES WHAT YOU DO IN HERE.'),
    BLANK,
    // Two taps, no typing. This is a yes or no, and making someone raise a
    // keyboard to spell ACCEPT was the one place the terminal's conceit cost
    // the guest something. Stacked rather than side by side so neither is a
    // mis-tap away from the other on a phone.
    { spans: [{ t: '[ACCEPT]', act: 'accept', cls: 'cta' }] },
    {
      spans: [
        { t: 'OR ', cls: 'dim' },
        { t: '[DECLINE]', act: 'decline' },
        { t: ' — AND THIS CODE DIES', cls: 'dim' },
      ],
    },
  ];
}

const CONFIRM_DECLINE: Line[] = [
  BLANK,
  L('FINAL WARNING.', 'warn'),
  L('DECLINING KILLS THIS CODE — PERMANENTLY', 'warn'),
  L('THERE IS NO SECOND INVITATION.'),
  BLANK,
  // The way out comes first and keeps the button, so the easy tap is the
  // recoverable one. Burning the code needs its own deliberate second tap,
  // and it is not dressed up as the thing to do.
  { spans: [{ t: '[ACCEPT INSTEAD]', act: 'accept', cls: 'cta' }] },
  {
    spans: [
      { t: 'OR ', cls: 'dim' },
      { t: '[BURN IT]', act: 'confirm-decline' },
      { t: ' — THERE IS NO UNDO', cls: 'dim' },
    ],
  },
];

const DECLINED_LINES: Line[] = [
  BLANK,
  L('UNDERSTOOD.'),
  L('CODE TERMINATED'),
  L('THE CHAIN CLOSES AROUND THE GAP'),
  L('FORGET THE DATE. FORGET THE NEIGHBORHOOD.'),
  L('NONE OF THIS WAS REAL.'),
  BLANK,
  L('// CARRIER LOST', 'dim'),
  BLANK,
  LOGO,
  BLANK,
];

/**
 * Name first, deliberately. The Instagram link is the only thing on the whole
 * flow that navigates away, and anyone who taps it mid-accept never comes back
 * to finish — no name, no seat, while believing they are in. So the requirement
 * is stated here in plain text and the tappable link waits until the end, once
 * their place is actually secured.
 */
function namePromptLines(
  cfg: Settings,
  invitedName?: string | null,
  finalSeat = false
): Line[] {
  return [
    BLANK,
    // The one moment the terminal drops its register. Everything up to here
    // has been withholding and formal on purpose; answering the commitment
    // with 'COMMITMENT LOGGED.' met the warmest beat in the flow with a filing
    // receipt. Three plain words are the payoff for the cold gate.
    L('YOU ARE IN.'),
    BLANK,
    // Whoever invited them already typed a first name. Asking for the whole
    // name again wastes the one fact we have — and echoing it back doubles
    // as a quiet check that the invite reached the right person.
    ...(invitedName
      ? [
          L(`${invitedName.toUpperCase()} — AND YOUR LAST NAME?`),
          L('FIRST AND LAST: YOUR FULL NAME IS THE NAME', 'dim'),
          L('ON THE LIST', 'dim'),
        ]
      : [
          L('TYPE YOUR FULL NAME'),
          L('FIRST AND LAST', 'dim'),
          L('THIS IS THE NAME ON THE LIST', 'dim'),
          L('NOTHING ELSE IS.', 'dim'),
        ]),
    BLANK,
    // The final seat has nobody to invite, so their one next step is Instagram.
    ...(finalSeat
      ? [L('(NEXT STEP: FOLLOW US ON INSTAGRAM)', 'dim')]
      : [
          L('(NEXT STEPS: INVITE TWO PEOPLE, THEN', 'dim'),
          L(' FOLLOW US ON INSTAGRAM)', 'dim'),
        ]),
    BLANK,
  ];
}

/** Why Instagram is required, shown only once the guest is safely on the list. */
/**
 * Why the follow matters, and when the address lands.
 *
 * The closing warning changes shape depending on whether mail can reach them.
 * "You will not know where" was true when Instagram was the only channel; with
 * an address on file it is a bluff, and it sits two lines above a note saying a
 * confirmation was emailed — a guest who spots that stops believing the rest
 * of the screen. So where mail is configured the line becomes an order of
 * arrival rather than a threat.
 */
function instagramNote(cfg: Settings): Line[] {
  const mailBackup = !!cfg.guestMail;
  return [
    {
      spans: [
        { t: 'THE ' },
        { t: 'HYPERLINK INSTAGRAM', href: cfg.igUrl },
        { t: ' IS PRIVATE.' },
      ],
    },
    L('REQUEST TO FOLLOW AND WE LET YOU IN'),
    L('FOLLOWING IS MANDATORY.'),
    L('THE ADDRESS IS THE ONLY THING WE'),
    L('HOLD BACK — WE POST IT THERE, SEEN'),
    L('ONLY BY PEOPLE WE APPROVED'),
    L('IT DROPS 48 HOURS BEFORE.'),
    ...(mailBackup
      ? [L('STORY FIRST, EMAIL AFTER.', 'dim')]
      : [
          L('IF YOU ARE NOT FOLLOWING WHEN IT', 'warn'),
          L('DROPS, YOU WILL NOT KNOW WHERE.', 'warn'),
        ]),
  ];
}

/**
 * The Instagram link: printed after the mark has
 * settled on the chain's colour. It is the one thing here that leaves the
 * page, so a guest sees their colour before they can reach it. The
 * instruction sits directly above it, so there is no guessing what to tap.
 */
function instagramLink(cfg: Settings): Line[] {
  return [
    L('TAP THE GREEN LINK TO FOLLOW'),
    {
      spans: [{ t: '>> OPEN INSTAGRAM <<', href: cfg.igUrl, cls: 'cta' }],
    },
  ];
}

/** The calendar link, offered only when there is a real datetime behind it. */
function calendarLink(cfg: Settings): Line[] {
  return cfg.hasCalendar
    ? [{ spans: [{ t: '>> ADD TO CALENDAR <<', href: '/api/ical', cls: 'cta' }] }]
    : [];
}

/**
 * Fold a fresh server list into what this browser holds.
 *
 * The server is authoritative about everything except `shared`, which only
 * this device knows — it is whether the share sheet was opened, and no
 * request carries that. So the server's row wins on status and name, and the
 * local flag survives, but only while the slot still holds the same code: a
 * replacement minted for a declined slot is a different invitation and has
 * not been sent to anyone.
 */
function mergeInvites(local: Invite[], fresh: Invite[]): Invite[] {
  return fresh.map((f) => {
    const was = local.find((l) => l.slot === f.slot);
    return { ...f, shared: was?.code === f.code ? was.shared : false };
  });
}

const SLOT_WORD = ['NO', 'ONE', 'TWO', 'THREE', 'FOUR'];

/** "TWO" for 2. Falls back to the digit if the allowance ever grows past the
 *  words — the copy is hand-set for a phone column, not generated. */
function countWord(n: number): string {
  return SLOT_WORD[n] ?? String(n);
}

/**
 * The invitation the guest should deal with right now, or null when there is
 * nothing left to do.
 *
 * Slots are worked in order, and exactly one is ever live on screen. An
 * unsent invitation comes first; a declined slot waiting on a replacement
 * counts as work too, so a guest who comes back to a decline is handed that
 * rather than being shown a dead end.
 */
function nextInvite(invites: Invite[], full: boolean): Invite | null {
  const sorted = [...invites].sort((a, b) => a.slot - b.slot);
  return (
    sorted.find((i) => i.status === 'unused' && !i.shared) ??
    (full ? null : sorted.find((i) => i.status === 'declined' && i.reissuable)) ??
    null
  );
}

/** How a finished or in-flight invitation reads in the summary. One line. */
function inviteStatusLine(inv: Invite): Line {
  const tag = `INVITE ${inv.slot}`;
  const who = inv.invitedName ? inv.invitedName.toUpperCase() : null;
  if (inv.status === 'accepted') {
    return L(`${tag} // ${who ? `${who} IS IN` : 'CLAIMED'}`);
  }
  if (inv.status === 'declined') {
    return L(`${tag} // ${who ? `${who} PASSED` : 'DECLINED'}`, 'warn');
  }
  if (inv.status === 'dead') return L(`${tag} // BURNED`, 'dim');
  if (inv.shared) return L(`${tag} // SENT TO ${who ?? 'THEM'}`);
  if (who) return L(`${tag} // READY FOR ${who}`);
  return L(`${tag} // NOT SENT YET`, 'dim');
}

/**
 * Where every invitation stands. Shown only once something has actually
 * happened to one — on a fresh accept there is nothing to report and the
 * guest should see a single instruction, not a table of empties.
 */
function inviteSummary(invites: Invite[]): Line[] {
  const touched = invites.some(
    (i) => i.status !== 'unused' || i.invitedName || i.shared
  );
  if (!touched) return [];
  return [RULE, ...invites.map(inviteStatusLine), RULE, BLANK];
}

/**
 * The one invitation in front of the guest, and the single action it offers.
 *
 * Never more than one button on screen. The flow before this point carries
 * one instruction at a time and that is what makes it work on a phone; two
 * live invitations side by side turned the payoff into a choice.
 */
function inviteStep(inv: Invite, total: number): Line[] {
  const who = inv.invitedName ? inv.invitedName.toUpperCase() : null;
  const head = L(`INVITE ${inv.slot} OF ${total}`);

  if (inv.status === 'declined') {
    return [
      L(`${who ?? 'THEY'} PASSED — THAT CODE IS DEAD.`, 'warn'),
      L('YOU GET ONE REPLACEMENT FOR IT.'),
      BLANK,
      { spans: [{ t: '[GET A NEW CODE]', act: `reissue:${inv.slot}`, cls: 'cta' }] },
      BLANK,
    ];
  }

  // No button here on purpose. Naming is something they type, and a button
  // that only re-asks the question already on screen reads as a dead tap.
  // The one button in this step is the send, once there is someone to send
  // to — which is also the only moment a button is the right shape, because
  // the OS share sheet has to open inside a tap.
  if (!who) {
    return [
      head,
      L('WHO ARE YOU BRINGING?'),
      L('TYPE THEIR FIRST NAME — THAT IS ENOUGH', 'dim'),
      BLANK,
    ];
  }

  return [
    head,
    L(`ADDRESSED TO ${who}.`),
    BLANK,
    { spans: [{ t: `>> SEND TO ${who} <<`, act: `share:${inv.slot}`, cls: 'cta' }] },
    L('OPENS YOUR OWN MESSAGES — PICK THEM', 'dim'),
    L('FROM YOUR CONTACTS', 'dim'),
    BLANK,
    {
      spans: [
        { t: 'OR ', cls: 'dim' },
        { t: '[COPY IT]', act: `copy:${inv.slot}` },
        { t: ' AND SEND IT YOURSELF', cls: 'dim' },
      ],
    },
    BLANK,
  ];
}

function payoffLines(s: Session, restored = false, animateChain = false): Line[] {
  // A restored session carries the latest copy the node gave it.
  const cfg = s.settings ?? FALLBACK;
  const head: Line[] = [
    ...(s.demo ? DEMO_BANNER : []),
    ...(restored
      ? [
          L('SESSION RESTORED FROM LOCAL BUFFER', 'dim'),
          BLANK,
          L(`YOU ARE ALREADY IN THE CHAIN, ${s.name}.`),
        ]
      : [L(`${s.name} — LOGGED.`)]),
  ];

  // Occupancy, not the chain position. `position` never reuses a number, so
  // once anyone is removed it runs ahead of how full the room actually is —
  // showing it would read as "GUEST 45 OF 40".
  const taken = s.seat ?? s.position;
  const seat: Line[] = [
    L(
      `GUEST ${String(taken).padStart(2, '0')} OF ${s.capacity} — ` +
        `${Math.max(0, s.capacity - taken)} SPOTS REMAIN BEHIND YOU`
    ),
    BLANK,
  ];

  // No invitations minted means they took the last seat and the chain ends
  // with them. Keyed off the slot list, not the old single childCode, which
  // is absent on every new session and would send everyone down this branch.
  if (s.invites.length === 0) {
    return [
      ...head,
      ...seat,
      L('YOU TOOK THE FINAL SPOT.', 'warn'),
      L('THE CHAIN ENDS WITH YOU'),
      L('NO FURTHER INVITATIONS EXIST.'),
      BLANK,
      // Repeated on the screen guests come back to.
      L('PHONE CAMERAS SEALED AT THE DOOR.'),
      L('WE SHOOT ON DISPOSABLES — STORIES LATER'),
      BLANK,
      ...closingDetails(cfg),
      ...calendarLink(cfg),
      // The mark and chain name come before the Instagram link, never after;
      // the Instagram explainer follows the link.
      ...signOff(s.chain, animateChain),
      ...instagramLink(cfg),
      BLANK,
      ...instagramNote(cfg),
      BLANK,
    ];
  }

  const n = s.invites.length;
  // Anything already addressed or decided means this is not a first look, so
  // the "you are owed two" framing would be wrong — the board is the news.
  const touched = s.invites.some(
    (i) => i.status !== 'unused' || i.invitedName
  );
  const lead: Line[] = touched
    ? [L('YOUR INVITATIONS STAND AS FOLLOWS.'), BLANK]
    : [
        L('YOU ARE NOW A LINK IN THE CHAIN'),
        L(`YOU ARE OWED ${countWord(n)} INVITATIONS.`),
        BLANK,
        L('ONE CODE EACH. ONE PERSON EACH.'),
        L('WE WILL DO THEM ONE AT A TIME.'),
        BLANK,
      ];
  return [...head, ...seat, ...lead];
}

// Shown once the invitation has been addressed. Deliberately ends on the
// send action and nothing else — sending is the only step that grows the
// chain, and intent is highest the second after they name someone.
function sentLines(invitedName: string, slot?: number): Line[] {
  return [
    BLANK,
    L(
      `INVITE ${slot ?? ''}`.trim() +
        ` PREPARED FOR ${invitedName.toUpperCase()}.`
    ),
    L('IT SENDS FROM YOUR OWN PHONE, SO IT', 'dim'),
    L('LANDS FROM A NUMBER THEY ALREADY KNOW', 'dim'),
    BLANK,
  ];
}

/**
 * Everything after the send. Held back until they have actually tapped it,
 * so the screen carries one instruction at a time — and so the Instagram
 * link, the only thing here that leaves the page, comes last.
 */
/**
 * The last screen, which doubles as the payment confirmation when a ticket was
 * bought. One screen rather than two: everything a confirmation owes a guest —
 * what they paid for, when it is, the calendar file, where the address comes
 * from — was already here, and a second screen would have repeated it.
 */
function afterSendLines(
  cfg: Settings,
  chain?: ChainColor | null,
  animateChain = false,
  hold?: number,
  paid?: { position?: number; email?: string }
): Line[] {
  return [
    BLANK,
    ...(paid
      ? [
          L('> PAYMENT CONFIRMED', 'dim'),
          BLANK,
          ...(paid.position
            ? [L(`  NODE #${String(paid.position).padStart(3, '0')} · CONFIRMED`)]
            : []),
          BLANK,
        ]
      : []),
    L('BOTH INVITATIONS ARE OUT.'),
    L('THAT IS EVERY ONE YOU GET.'),
    BLANK,
    // Same reminder on the other closing path. A guest reaches exactly one of
    // these two, so it still shows once each.
    L('PHONE CAMERAS SEALED AT THE DOOR.'),
    L('WE SHOOT ON DISPOSABLES — STORIES LATER'),
    BLANK,
    ...closingDetails(cfg),
    ...calendarLink(cfg),
    // The mark and chain name come before the Instagram link, never after;
      // the Instagram explainer follows the link.
    ...signOff(chain, animateChain, hold),
    ...instagramLink(cfg),
    BLANK,
    ...instagramNote(cfg),
    BLANK,
    // Last, and dim: the address is the thing worth fixing a typo over, and
    // this is the last moment doing so is free.
    ...(paid?.email
      ? [
          L(`CONFIRMATION SENT TO ${paid.email.toUpperCase()}`, 'dim'),
          L('CHECK YOUR SPAM FOLDER.', 'dim'),
          BLANK,
        ]
      : []),
  ];
}

/**
 * The mark and the chain's name. With a chain, the mark turns to its colour,
 * then the name types beneath it — so colour is never the only signal. The
 * typewriter holds here until the colour has settled, and the Instagram link
 * prints after it, so the link cannot be reached before the reveal is seen.
 * Without a chain (a session saved before chains had colours) it stays the
 * brand green, as before.
 */
function signOff(chain?: ChainColor | null, animate = false, hold?: number): Line[] {
  const head: Line[] = [
    BLANK,
    L('SEE YOU IN THE DARK.'),
    L('// EVERY LINK LEADS TO ANOTHER', 'dim'),
    BLANK,
  ];
  if (!chain) return [...head, LOGO, BLANK];

  // The name waits for the mark itself to finish, not for a timer: the mark's
  // clock stops while the page is hidden, so a timer would name the colour
  // before a guest who tapped away and came back had ever seen it change.
  let settled = () => {};
  const finished = animate
    ? new Promise<void>((resolve) => {
        settled = resolve;
      }).then(() => new Promise<void>((r) => setTimeout(r, 250)))
    : null;
  return [
    ...head,
    { ...LOGO, chain, animate, hold, onSettled: settled },
    ...(finished ? [{ spans: [], wait: finished }] : []),
    { spans: [{ t: `// ${chain.name} CHAIN` }], cls: 'chain-label', color: chain.hex },
    BLANK,
  ];
}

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
