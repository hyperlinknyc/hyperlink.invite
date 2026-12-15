// Every screen's copy, as pure line builders. Nothing here touches React or
// the browser at import time, so the tests can read the copy directly.
import { BLANK, L, LOGO, type Line } from '@/components/lines';
import { DEFAULTS } from '@/lib/defaults';
import type { ChainColor } from '@/lib/config';

export const EVENT_NAME = 'HYPERLINK';

// Event copy is served by /api/status so it can be changed from the admin
// console without a redeploy. DEFAULTS is only the fallback if that fetch
// fails — the terminal should still read correctly during an outage.
export type Settings = {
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

export const FALLBACK: Settings = {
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
export type Invite = {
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

export type Session = {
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

export const reducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;


export const DENIALS = [
  'ACCESS DENIED.',
  'ACCESS DENIED. THE NODE REMEMBERS.',
  'ACCESS DENIED. THIS ATTEMPT HAS BEEN LOGGED.',
];

// Shown when the backend is unreachable — never blame the guest's code.
export const FAULT_LINES: Line[] = [
  L('CARRIER FAULT — THE NODE DID NOT ANSWER', 'warn'),
  L('YOUR CODE IS INTACT', 'dim'),
  L('WAIT AND TRANSMIT AGAIN', 'dim'),
];

export const FULL_LINES: Line[] = [
  L('CAPACITY REACHED.', 'warn'),
  L('THE ROOM IS SEALED'),
  L('ALL OUTSTANDING CODES'),
  L('HAVE BEEN TERMINATED.'),
  BLANK,
  L('// NODE CLOSED', 'dim'),
];

export const DEAD_LINES: Line[] = [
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
export const RULE: Line = L('─'.repeat(40), 'dim');

/** The date row, omitted entirely while the date is still to be settled. */
export function dateLine(s: Settings): Line[] {
  const parts = [s.eventDate, s.eventTime].filter((p) => p && p.trim());
  return parts.length ? [L(parts.join(' // '))] : [];
}

/** The closing detail rows. One 65-character line before — well past the
 *  42 the column can hold — so it is split, and the date is dropped entirely
 *  while it is still to be settled. */
export function closingDetails(cfg: Settings): Line[] {
  const when = [cfg.eventDate, cfg.eventTime].filter((p) => p && p.trim());
  return [
    ...(when.length ? [L(when.join(' // '))] : []),
    L(`${cfg.hood} // ${cfg.bar || FALLBACK.bar}`),
  ];
}

export function boxAround(code: string): Line[] {
  const inner = `   ${code}   `;
  return [
    L(`┌${'─'.repeat(inner.length)}┐`),
    { spans: [{ t: '│' }, { t: inner }, { t: '│' }] },
    L(`└${'─'.repeat(inner.length)}┘`),
  ];
}

// The first thing a guest must do: say what to do, and where the code lives.
export const ACCESS_PROMPT: Line[] = [
  L('ENTER YOUR ACCESS CODE'),
  L('TYPE IT BELOW — IT CAME WITH YOUR INVITE', 'dim'),
];

export const VERIFY_PROMPT: Line[] = [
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
export function emailPrompt(cfg: Settings): Line[] {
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
export const RECOVER_PROMPT: Line[] = [
  BLANK,
  L('THE ADDRESS YOU LEFT WHEN YOU ACCEPTED.'),
  L('WE SEND THE WAY BACK IN.', 'dim'),
  BLANK,
];

export const LOST_CODE_LINE: Line = {
  spans: [{ t: '[ LOST YOUR CODE? ]', act: 'recover', cls: 'dim' }],
};

/**
 * The access prompt, with the recovery offer only where recovery can actually
 * do something. Offering it with no mail configured would send a guest down a
 * path that ends in nothing arriving, which is worse than not offering it.
 */
export function accessPrompt(cfg: Settings): Line[] {
  return cfg.guestMail ? [...ACCESS_PROMPT, BLANK, LOST_CODE_LINE] : ACCESS_PROMPT;
}

export const CLAIM_NAME_PROMPT: Line[] = [
  BLANK,
  L('THIS INVITATION HAS A NAME ON IT.'),
  L('TYPE YOUR FIRST NAME TO OPEN IT'),
  L('WE WILL NOT TELL YOU WHOSE', 'dim'),
  L('YOU EITHER KNOW OR YOU DO NOT.', 'dim'),
  BLANK,
];

// Marks a demo run so a sandbox pass is never mistaken for the real thing.
export const DEMO_BANNER: Line[] = [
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

export type Step = { key: StepKey; label: string };

export function stepPlan(finalSeat: boolean, tickets: boolean): Step[] {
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
export function stepNumber(key: StepKey, finalSeat: boolean, tickets: boolean): number {
  return stepPlan(finalSeat, tickets).findIndex((s) => s.key === key) + 1;
}

/**
 * What the next minute holds, shown once on the invitation screen. No full
 * stops in the list itself; the single one is saved for the last line. The
 * estimate moves with the length: once a card has to come out, a minute is
 * a promise the flow cannot keep, and understating it then springing a
 * payment reads worse than quoting the longer number up front.
 */
export function agendaLines(finalSeat: boolean, tickets: boolean): Line[] {
  const steps = stepPlan(finalSeat, tickets);
  const howLong = tickets ? 'ABOUT TWO MINUTES' : 'ABOUT A MINUTE';
  return [
    L(`${steps.length} STEPS — ${howLong}`),
    ...steps.map((t, i) => L(`  ${i + 1}  ${t.label}`)),
    L("THAT'S IT.", 'dim'),
  ];
}

/** "1 HOP" reads wrong as "1 HOPS", and a seed is not a hop from anything. */
export function hops(depth: number): string {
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
export function lineageLine(lineage: number[]): string {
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
export function nodeRevealLines(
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
export function ticketLines(s: Settings): Line[] {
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
export function addressLines(a: { state: string; address?: string; at?: string }): Line[] {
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

export function revealLines(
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

export const CONFIRM_DECLINE: Line[] = [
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

export const DECLINED_LINES: Line[] = [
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
export function namePromptLines(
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
export function instagramNote(cfg: Settings): Line[] {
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
export function instagramLink(cfg: Settings): Line[] {
  return [
    L('TAP THE GREEN LINK TO FOLLOW'),
    {
      spans: [{ t: '>> OPEN INSTAGRAM <<', href: cfg.igUrl, cls: 'cta' }],
    },
  ];
}

/** The calendar link, offered only when there is a real datetime behind it. */
export function calendarLink(cfg: Settings): Line[] {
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
export function mergeInvites(local: Invite[], fresh: Invite[]): Invite[] {
  return fresh.map((f) => {
    const was = local.find((l) => l.slot === f.slot);
    return { ...f, shared: was?.code === f.code ? was.shared : false };
  });
}

export const SLOT_WORD = ['NO', 'ONE', 'TWO', 'THREE', 'FOUR'];

/** "TWO" for 2. Falls back to the digit if the allowance ever grows past the
 *  words — the copy is hand-set for a phone column, not generated. */
export function countWord(n: number): string {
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
export function nextInvite(invites: Invite[], full: boolean): Invite | null {
  const sorted = [...invites].sort((a, b) => a.slot - b.slot);
  return (
    sorted.find((i) => i.status === 'unused' && !i.shared) ??
    (full ? null : sorted.find((i) => i.status === 'declined' && i.reissuable)) ??
    null
  );
}

/** How a finished or in-flight invitation reads in the summary. One line. */
export function inviteStatusLine(inv: Invite): Line {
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
export function inviteSummary(invites: Invite[]): Line[] {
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
export function inviteStep(inv: Invite, total: number): Line[] {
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

export function payoffLines(s: Session, restored = false, animateChain = false): Line[] {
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
export function sentLines(invitedName: string, slot?: number): Line[] {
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
export function afterSendLines(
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
export function signOff(chain?: ChainColor | null, animate = false, hold?: number): Line[] {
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
