// Every screen's copy, as pure line builders. Nothing here touches React or
// the browser at import time, so the tests can read the copy directly.
import { BLANK, L, LOGO, type Line, type TicketView } from '@/components/lines';
import { DEFAULTS } from '@/lib/defaults';
import { INVITES_PER_GUEST, type ChainColor } from '@/lib/config';
import { dollars } from '@/lib/tierMath';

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
  /** A sliding scale is on sale: the guest picks a tier before paying.
   *  Embedded mode only — a link-out sells at the seller's own prices. */
  ticketTiers?: boolean;
  /** True when guest mail is configured, which changes what the closing
   *  screen is allowed to claim about missing the story. */
  guestMail?: boolean;
  /** Spots left are said only at this many or fewer — see spotsLeftShown.
   *  Optional: a session saved before it existed lacks it. */
  spotsShownAt?: number;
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
  /** A guest declined a code in this slot at some point: it came back to
   *  the inviter, and may since hold its replacement. */
  returned?: boolean;
  /** The decline shown is the expiry sweep's: nobody opened it in time. */
  expired?: boolean;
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
  /** The node holds an address for them, though this device never saw it:
   *  a session rebuilt from the node rather than saved here. */
  emailOnFile?: boolean;
  /** The Instagram handle they gave, bare (no @). */
  instagram?: string;
  /** The node holds a handle for them, though this device never saw it.
   *  Also set when they chose no Instagram: either way it is not asked again. */
  instagramOnFile?: boolean;
  /** They have no Instagram and chose to go on without: the closing card
   *  points them at their own link instead of the follow. */
  noInstagram?: boolean;
  /** Rebuilt from the node on a device that had no session saved. */
  fromNode?: boolean;
  /** Set once the ticket has settled, so a returning guest is never asked to
   *  pay for a seat they have already paid for. */
  ticketPaid?: boolean;
};

/**
 * The spots left, or null while there are too many for the number to help.
 *
 * "194 OF 200 SPOTS LEFT" tells a guest the room is empty; "18 SPOTS LEFT"
 * tells them to stop sitting on their invitations. So every place a guest
 * would see the count asks here first, and says it only once it is at or
 * under SHOW LEFT in /admin. The capacity rides with the count and never
 * goes without it: early, next to a seat number, it does the subtraction
 * ("GUEST 06 OF 200" is 194 left); late, "18 OF 200" says the room is
 * nearly full. Missing (an outage, an old saved session), the seed default
 * applies. At or over the capacity, it is always said.
 */
export function spotsLeftShown(left: number, showAt: number | undefined): number | null {
  const at = typeof showAt === 'number' && Number.isFinite(showAt) ? showAt : DEFAULTS.spotsShownAt;
  return left <= at ? left : null;
}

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

/** Ahead of the address prompt, for a returning guest who left before it. */
export function resumeEmailLead(name: string): Line[] {
  return [
    L('SESSION RESTORED FROM LOCAL BUFFER', 'dim'),
    BLANK,
    L(`WELCOME BACK, ${name}.`),
    L('ONE THING WAS LEFT UNFINISHED.'),
  ];
}

/**
 * Whether the address is asked for in the card form rather than on a card of
 * its own. Embedded sales only: the form is right here and Stripe sends the
 * receipt to it, so the address goes where the receipt does and the flow
 * loses a step. In link mode the sale is on the seller's page, which we never
 * see, and with nothing on sale there is no form at all — both still ask here.
 */
export function emailAtCheckout(cfg: Settings): boolean {
  return cfg.ticketMode === 'embedded';
}

/**
 * The address prompt, on a night with no card form to carry it (see
 * emailAtCheckout). The Instagram handle used to follow it on the same card;
 * it is asked on the last card now, beside the follow it is for.
 */
export function emailPrompt(cfg: Settings): Line[] {
  return [
    BLANK,
    L(cfg.guestMail ? 'THIS IS HOW YOU GET BACK IN.' : 'THIS IS HOW WE REACH YOU.'),
    BLANK,
  ];
}

/**
 * Where their link lives, on the last card of a guest with no Instagram.
 * Their own link — the one the invite came in, the one in the calendar
 * event, the one in the email — opens on the address once it drops. Each
 * place is named only where it really is: the calendar only with a datetime
 * set, the email only with guest mail configured.
 */
function linkHomes(cfg: Settings): Line[] {
  const homes: Line[] = [];
  if (cfg.hasCalendar) homes.push(L('THE CALENDAR INVITE CARRIES IT.', 'dim'));
  if (cfg.guestMail) homes.push(L('IT IS IN YOUR EMAIL TOO.', 'dim'), L('CHECK YOUR SPAM FOLDER.', 'dim'));
  if (!homes.length) homes.push(L('IT IS THE ONE YOUR INVITE CAME IN.', 'dim'));
  return homes;
}

/**
 * The address read back before it is sent: a typo in it is silent, since a
 * wrong address never bounces to the guest. (It once read the handle back
 * too, when both were asked on one card; a handle passed in is still shown.)
 */
export function contactConfirmLines(c: {
  email?: string;
  instagram?: string;
  /** They chose to go without: said back as NONE, so it is confirmed too. */
  noInstagram?: boolean;
}): Line[] {
  return [
    BLANK,
    L('CONFIRM'),
    ...(c.email ? [L(`  EMAIL      ${c.email.toUpperCase()}`)] : []),
    ...(c.instagram
      ? [L(`  INSTAGRAM  @${c.instagram.toUpperCase()}`)]
      : c.noInstagram
        ? [L('  INSTAGRAM  NONE')]
        : []),
    BLANK,
    {
      spans: [
        { t: '[ CONFIRM ]', act: 'email-confirm', cls: 'cta' },
        { t: '  ' },
        { t: '[ RETYPE ]', act: 'email-retype', cls: 'btn2' },
      ],
    },
  ];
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

/** The code prompt. The recovery offer is not part of it: it goes under the
 *  input line (accessFoot). */
export function accessPrompt(): Line[] {
  return ACCESS_PROMPT;
}

/**
 * Under the code entry line: the recovery offer, only where recovery can
 * actually do something. Offering it with no mail configured would send a
 * guest down a path that ends in nothing arriving.
 */
export function accessFoot(cfg: Settings): Line[] {
  return cfg.guestMail ? [BLANK, LOST_CODE_LINE] : [];
}

/**
 * /back — the link a guest who declined texts to whoever invited them — on
 * the phone the inviter accepted on, where their session is saved: welcomed
 * back by name, then straight to their board, where the freed slot waits as
 * a new code. No code to type.
 */
export function welcomeBackLines(name: string): Line[] {
  const who = name.trim().split(/\s+/)[0]?.toUpperCase() ?? '';
  return [
    BLANK,
    L(who ? `WELCOME BACK, ${who}.` : 'WELCOME BACK.'),
    L('AN INVITE YOU SENT CAME BACK TO YOU.'),
    BLANK,
    L("IT'S YOURS TO GIVE AGAIN.", 'dim'),
    L('NAME SOMEONE NEW AND SEND IT.', 'dim'),
  ];
}

/**
 * /back somewhere their session isn't saved — another browser, another
 * phone. The link can't sign them in by itself: the guest who declined
 * sent it, so it carries nothing of the inviter's. Their own link can, and
 * the node mails it to them when the invite comes back (inviteBackMail in
 * lib/guestmail.ts); or the code, which still opens their node here.
 */
export function welcomeBackElsewhere(cfg: Settings): Line[] {
  return [
    BLANK,
    L('WELCOME BACK.'),
    L('AN INVITE YOU SENT CAME BACK TO YOU.'),
    BLANK,
    ...(cfg.guestMail
      ? [L('YOUR LINK IS IN YOUR EMAIL. IT OPENS'), L('YOUR NODE — NO CODE NEEDED.'), L('CHECK YOUR SPAM FOLDER.', 'dim'), BLANK]
      : []),
    ...accessPrompt(),
  ];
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

export function stepPlan(finalSeat: boolean, tickets: boolean, emailInForm = false): Step[] {
  return [
    { key: 'accept', label: 'ACCEPT THE INVITE' },
    { key: 'name', label: 'PUT YOUR NAME ON THE LIST' },
    // Not a step of its own where the card form asks for it (emailAtCheckout).
    ...(emailInForm ? [] : [{ key: 'email' as const, label: 'LEAVE AN EMAIL' }]),
    ...(finalSeat ? [] : [{ key: 'invite' as const, label: 'BRING TWO PEOPLE' }]),
    ...(tickets ? [{ key: 'ticket' as const, label: 'GET YOUR TICKET' }] : []),
    // Still the last card, and still worth doing, but a suggestion now.
    { key: 'follow', label: 'FOLLOW US ON INSTAGRAM (SUGGESTED)' },
  ];
}

/** 1-based position of a step, for the pinned strip. 0 if it is not in play. */
export function stepNumber(
  key: StepKey,
  finalSeat: boolean,
  tickets: boolean,
  emailInForm = false
): number {
  return stepPlan(finalSeat, tickets, emailInForm).findIndex((s) => s.key === key) + 1;
}

/**
 * What the next minute holds, shown once on the invitation screen. No full
 * stops in the list itself; the single one is saved for the last line. The
 * estimate moves with the length: once a card has to come out, a minute is
 * a promise the flow cannot keep, and understating it then springing a
 * payment reads worse than quoting the longer number up front.
 */
export function agendaLines(finalSeat: boolean, tickets: boolean, emailInForm = false): Line[] {
  const steps = stepPlan(finalSeat, tickets, emailInForm);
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
 * The chain above a guest by first name, for the trace card: the two nearest
 * people, with ··· when it runs on above them. Each name is cut to 8 so the
 * longest line still fits the 38-column card with its indent.
 */
export function chainNamesLine(above: { name: string }[], more: boolean): string {
  const YOU = '[ YOU ]';
  if (above.length === 0) return `${YOU} ─ ORIGIN`;
  const names = above.map((a) => a.name.slice(0, 8));
  return [...(more ? ['···'] : []), ...names, YOU].join(' ─ ');
}

/** Time left on a code, ticking: 71:42:09, or 4D 03H past 99 hours. */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const two = (n: number) => String(n).padStart(2, '0');
  if (h > 99) return `${Math.floor(h / 24)}D ${two(h % 24)}H`;
  return `${two(h)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

/** The chain bar for a screen reader, in one sentence that does not tick. */
export function chainBarLabel(b: {
  above: { name: string }[];
  more: boolean;
  you: number | null;
  picks: (string | null)[];
  open: number | null;
  capacity: number;
}, secondsLeft: number | null): string {
  const cap = (n: string) => n.charAt(0) + n.slice(1).toLowerCase();
  const parts = [
    ...(b.more ? ['others before'] : []),
    ...b.above.map((a) => cap(a.name)),
    b.you ? `you, number ${b.you}` : 'you',
    ...b.picks.map((p) => (p ? cap(p) : 'your pick')),
  ];
  const left =
    secondsLeft === null
      ? ''
      : ` Your invite expires in about ${Math.max(1, Math.round(secondsLeft / 3600))} hours.`;
  const room = b.open === null ? '' : ` ${b.open} of ${b.capacity} spots left.`;
  return `Your chain: ${parts.join(', ')}.${room}${left}`;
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
  /** How many are in. Null while the room is too empty for the number to
   *  help (see spotsLeftShown), and the line is left out. */
  network: number | null,
  /** The people above by first name, when the node sent them: the chain is
   *  drawn with names, which mean something, rather than seat numbers. */
  names?: { above: { name: string }[]; more: boolean }
): Line[] {
  const chain =
    names && (names.above.length || lineage.length === 0)
      ? chainNamesLine(names.above, names.more)
      : lineageLine(lineage);
  return [
    BLANK,
    L('> VERIFYING ············ OK', 'dim'),
    BLANK,
    L('  TRACING THIS LINK'),
    BLANK,
    L(`  ${chain}`),
    BLANK,
    L('  NODE         ASSIGNED ON ACCEPT', 'dim'),
    L(`  DEPTH        ${hops(depth)}`, 'dim'),
    ...(network === null ? [] : [L(`  NETWORK      ${network} NODES ACTIVE`, 'dim')]),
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
  // A sliding scale: the guest picks what they can give, from the tiers the
  // ticket desk lists under this copy. One price is still said flatly.
  const tiered = !linkOut && !!s.ticketTiers;
  return [
    BLANK,
    L('ONE THING LEFT.'),
    BLANK,
    ...(tiered
      ? [L('PAY WHAT YOU CAN — PICK ONE BELOW.'), L('THE CHEAPER TICKETS ARE LIMITED.', 'dim')]
      : [L(`  COVER: ${s.cover || FALLBACK.cover}`)]),
    BLANK,
    L('THE ADDRESS IS FOR TICKETHOLDERS.'),
    L('NOTHING ELSE UNLOCKS IT.', 'warn'),
    BLANK,
    ...(linkOut
      ? [
          { spans: [{ t: '[ GET YOUR TICKET ]', act: 'ticket', cls: 'cta' }] },
          BLANK,
          L('OPENS OUTSIDE THIS TERMINAL.', 'dim'),
        ]
      : tiered
        ? []
        : // The address is the card form's first field now.
          [L('EMAIL AND CARD DETAILS BELOW.', 'dim')]),
  ];
}

/** The ticket card once a guest list code is on the seat: nothing about
 *  paying, which no longer applies. The free ticket is offered under it. */
export function guestTicketLines(): Line[] {
  return [
    BLANK,
    L('ONE THING LEFT.'),
    BLANK,
    L('THE ADDRESS IS FOR TICKETHOLDERS.'),
    BLANK,
  ];
}

/** The ticket card for a guest who came back with their own code unpaid. */
export function unpaidTicketLines(s: Settings): Line[] {
  // ticketLines opens on BLANK, ONE THING LEFT., BLANK — said differently here.
  return [L('YOU ARE ON THE LIST.'), L('YOUR TICKET IS NOT PAID.', 'warn'), ...ticketLines(s).slice(2)];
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

/**
 * The invitation, as the cards it is read in. One screen used to carry all of
 * this, about forty lines that scrolled past before [ACCEPT]; nothing in it
 * changed, it was only cut where a reader would draw breath.
 *
 * Card 3: the invitation itself — who it is for, who saved the spot, and
 * what holding it means. The event itself (edition, date, place) waits for
 * the decision card, so it is on screen when they answer.
 */
export function invitationLines(
  invitedName?: string | null,
  /** The first name of whoever sent it, when known: it says who saved the
   *  spot rather than SOMEONE. */
  sender?: string | null
): Line[] {
  const saved = sender
    ? `${sender.toUpperCase().slice(0, 20)} SAVED YOU A SPOT.`
    : 'SOMEONE SAVED YOU A SPOT.';
  return [
    L('KEY ACCEPTED, DECRYPTING INVITATION ...', 'dim'),
    BLANK,
    // Named by whoever sent it, so the recipient can tell at a glance
    // whether this was meant for them or reached them by accident.
    ...(invitedName
      ? [L(`WELCOME, ${invitedName.toUpperCase()}`), L(saved), BLANK]
      : sender
        ? [L(saved), BLANK]
        : []),
    L('THE CHAIN IS THE GUEST LIST.'),
    L('YOU ARE HOLDING A LINK.'),
    // A norm, not a rule, so it sits outside the numbered block. Matched
    // construction so the pair reads as a single statement.
    L('NOBODY CARES WHAT YOU DO OUT THERE'),
    L('NOBODY CARES WHAT YOU DO IN HERE.'),
  ];
}

/**
 * Card 3b: the pitch. Straight after the invitation, before any terms: what
 * makes this night unlike any other, and so worth a ticket: how you get in
 * (only by a code, which only a guest can send: the ticket intent refuses
 * anything else, and rule 1 admits the code's holder alone), who that puts in
 * the room, and what nobody is doing. Nothing about the music, which speaks
 * for itself, and nothing on it that is not true of the night. No head
 * count: the capacity is only ever said beside the spots left
 * (spotsLeftShown), on the card after this.
 *
 * It ends on the invite, the one way in either way. No price: the plan card
 * straight after says the cover, and the ticket card shows the scale, so a
 * price here would only be said three times.
 */
export function pitchLines(s: Settings): Line[] {
  return [
    // Titled like THE RULES: two cards on, and in the words of THE ROOM IS
    // SEALED: everything under it is who is in the room and how they got in.
    L('THE ROOM:'),
    BLANK,
    // A free night has no tickets to speak of, public or not.
    ...(s.tickets ? [L('NO PUBLIC TICKETS.')] : []),
    L('EVERYONE INSIDE WAS CHOSEN BY'),
    L('SOMEONE ALREADY INSIDE, SO NOBODY'),
    L('THERE IS A STRANGER TO EVERYONE.'),
    BLANK,
    // The camera seal is said here only: the rules card leaves it to this
    // one, which is also on screen before the tap.
    L('PHONE CAMERAS SEALED AT THE DOOR.'),
    L('THE ONLY CAMERAS ARE DISPOSABLES.'),
    BLANK,
    L('YOUR INVITE IS THE ONLY WAY IN.'),
  ];
}

/** Card 4: the door terms, then what the next minute holds. */
export function planLines(spotsRemaining: number, capacity: number, s: Settings): Line[] {
  const open = spotsLeftShown(spotsRemaining, s.spotsShownAt);
  return [
    L(`COVER: ${s.cover || FALLBACK.cover} // BAR: ${s.bar || FALLBACK.bar}`, 'dim'),
    ...(open === null ? [] : [L(`CAPACITY: ${capacity} // SPOTS OPEN: ${open}`, 'dim')]),
    L('DJ: ON INSTAGRAM // ADDRESS: YOUR LINK', 'dim'),
    BLANK,
    ...agendaLines(spotsRemaining === 1, !!s.tickets, emailAtCheckout(s)),
  ];
}

/*
 * Punctuation rule for the rules, because they were unreadable without one:
 * every sentence ends in a full stop, and a line without one is a sentence
 * still in progress that the next line finishes. Hand-broken to stay under
 * the column: a soft-wrapped line drops to column 0 and loses its indent.
 * Keep every line here at 38 characters or fewer.
 */

/**
 * Card 5: the rules, on one card. They sit above [ACCEPT] on purpose: the tap
 * is the acceptance, so anything we intend to hold someone to at the door has
 * to have been on screen before it. Body text, not warn — amber is danger only.
 *
 * Only what no other card says. The camera seal is THE ROOM's (pitchLines),
 * also before the tap; how the two invites are named and sent is the invite
 * step's, and the agenda just above lists it as BRING TWO PEOPLE.
 */
export function rulesLines(): Line[] {
  return [
    L('THE RULES:'),
    L('1. THIS CODE ADMITS YOU. ONLY YOU.'),
    L('2. ACCEPT, AND YOU GET TWO INVITES.'),
    // Public: said here, because the tap below is the agreement.
    L('3. DISPOSABLE PHOTOS GO ON OUR PUBLIC'),
    L('   INSTAGRAM STORIES A FEW DAYS AFTER.'),
    L('   NOT INTO IT? LET THE DOOR KNOW.'),
    L('4. RESPECT THE SPACE AND EACH OTHER.'),
    L('   RACISM, SEXISM, HOMOPHOBIA AND'),
    L('   TRANSPHOBIA GET YOU REMOVED.'),
    L('   NO WARNING, NO REFUND.'),
  ];
}

/**
 * Card 6: the decision, with the night itself right above it — edition,
 * date, place — so a guest can tell whether they can make it on the screen
 * where they answer, rather than finding out after. What declining costs is
 * spelled out on the confirmation, where it is needed.
 */
export function acceptLines(s: Settings): Line[] {
  return [
    /* `warn` is danger only and `cta` belongs to Instagram, so weight comes
       from the rules and from dimming everything around them. */
    RULE,
    L(`${EVENT_NAME} — ${s.edition}`),
    // What the night is, in two beats: how it travels, then how it feels.
    L("A PARTY YOU CAN'T SEARCH FOR"),
    L('LOSE THE SIGNAL. FOLLOW THE SOUND.'),
    // Both halves can be blank while a date is still being settled.
    ...dateLine(s),
    L(s.hood),
    RULE,
    BLANK,
    // The answer is a button. ACCEPT is lit; DECLINE is framed but not lit,
    // and only asks — the code burns on the confirmation after it.
    {
      spans: [
        { t: '[ACCEPT]', act: 'accept', cls: 'cta' },
        { t: ' OR ', cls: 'dim' },
        { t: '[DECLINE]', act: 'decline', cls: 'btn2' },
      ],
    },
    L('— AND THIS CODE DIES', 'dim'),
  ];
}

export const CONFIRM_DECLINE: Line[] = [
  BLANK,
  L('FINAL WARNING.', 'warn'),
  L('DECLINING KILLS THIS CODE — PERMANENTLY', 'warn'),
  // What used to be rule 5, moved to where it is actually decided.
  L('IT WILL NEVER OPEN AGAIN,', 'warn'),
  L('FOR YOU OR FOR ANYONE.', 'warn'),
  L('YOUR SPOT GOES BACK IN THE POOL.', 'warn'),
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
 * The decline confirmation, for a guest someone invited. Their invitation is
 * not lost by saying no: the slot goes back to whoever sent it (the inviter
 * can mint one replacement into it), so the warning says where it goes
 * instead of that it dies. The code itself still closes for good — a code
 * that stayed open after a no could be forwarded, or taken back.
 *
 * The one big button sends it back, named for the inviter: one tap closes
 * the code and opens the guest's messages with the note for them (page.tsx).
 * Accepting instead stays, smaller, for anyone who changes their mind. A
 * seed, which nobody sent, keeps CONFIRM_DECLINE.
 */
export function confirmDeclineLines(inviter: string | null): Line[] {
  if (!inviter?.trim()) return CONFIRM_DECLINE;
  const who = inviter.trim().toUpperCase();
  return [
    BLANK,
    L('FINAL WARNING.', 'warn'),
    L('DECLINING CLOSES THIS CODE FOR GOOD.', 'warn'),
    L('IT WILL NEVER OPEN AGAIN FOR YOU.', 'warn'),
    L(`YOUR INVITE GOES BACK TO ${who},`),
    L('TO GIVE TO SOMEONE ELSE.'),
    BLANK,
    // What they came here to do is the big button, by name, so nobody who
    // can't make it taps ACCEPT by mistake and ends up holding the invite.
    { spans: [{ t: `>> SEND YOUR INVITE BACK TO ${who} <<`, act: 'confirm-decline', cls: 'cta' }] },
    L('CLOSES THIS CODE AND OPENS YOUR MESSAGES', 'dim'),
    BLANK,
    {
      spans: [
        { t: 'CHANGED YOUR MIND? ', cls: 'dim' },
        { t: '[ACCEPT INSTEAD]', act: 'accept' },
      ],
    },
  ];
}

/**
 * After the no, for a guest someone invited: the invitation is the
 * inviter's again, and they should hear so from the guest: the node only
 * mails them if no text went (lib/backMail.ts). So the card's one action is to
 * send it back, the same way it came: from the guest's own phone, through
 * the share sheet, where the thread it arrived in sits first. A seed keeps
 * DECLINED_LINES.
 */
export function declinedLines(inviter: string | null): Line[] {
  if (!inviter?.trim()) return DECLINED_LINES;
  const who = inviter.trim().toUpperCase();
  return [
    BLANK,
    L('UNDERSTOOD. THIS CODE IS CLOSED.'),
    L(`THE INVITE GOES BACK TO ${who},`),
    L('TO GIVE TO SOMEONE ELSE.', 'dim'),
    BLANK,
    { spans: [{ t: `>> SEND INVITE BACK TO ${who} <<`, act: 'sendback', cls: 'cta' }] },
    L('OPENS YOUR MESSAGES — PICK THEM THERE', 'dim'),
    BLANK,
    LOGO,
    BLANK,
  ];
}

/**
 * The text a guest who declined sends back to whoever invited them. In the
 * guest's voice, like the invitation it answers, and the link goes last for
 * the same reason (see inviteMessage in lib/sms.ts: iOS draws the preview
 * card only for a lone URL at the very end).
 *
 * The link is the site at /back, nothing more: the same terminal, with a
 * share card of its own that tells the inviter the invite came back and to
 * send it to someone else (app/back). Opened on the inviter's own phone it
 * restores their session, and their board offers the freed slot as a new
 * code. It must never carry anything of the inviter's — their node link
 * would hand the guest who declined the key to the inviter's place — and
 * the declined code is dead, so it would only confuse.
 */
export function sendBackMessage(origin: string, token?: string | null): string {
  return [
    `can't make this one — giving my invite back to you.`,
    `it's yours to send to someone else.`,
    ``,
    `${origin.replace(/\/+$/, '')}/back${token ? `?t=${token}` : ''}`,
  ].join('\n');
}

/**
 * Name first, deliberately. The Instagram link is the only thing on the whole
 * flow that navigates away, and anyone who taps it mid-accept never comes back
 * to finish — no name, no seat, while believing they are in. So the requirement
 * is stated here in plain text and the tappable link waits until the end, once
 * their place is actually secured.
 */
export function namePromptLines(
  cfg: Settings,
  invitedName?: string | null
): Line[] {
  // No "(NEXT STEPS: …)" footer: the progress strip already says it.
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
  ];
}

/**
 * Why the follow is worth it, on the last card.
 *
 * It was mandatory: the story was where the address dropped, and the copy
 * said so with a warning. It is a suggestion now, and the account is public,
 * so the address is never posted there: it reaches every guest at their own
 * invite link (after the ticket, on a ticketed night), and the story only
 * says when it is out. The card sells the follow on what really is there
 * first: the DJ reveal and the night's photos.
 */
export function instagramNote(cfg: Settings): Line[] {
  return [
    {
      spans: [{ t: 'THE ' }, { t: 'HYPERLINK INSTAGRAM', href: cfg.igUrl }, { t: ' GETS THE DJ' }],
    },
    L("REVEAL AND THE NIGHT'S PHOTOS FIRST."),
    L('THE ADDRESS DROPS 48 HOURS BEFORE,', 'dim'),
    L('AT YOUR INVITE LINK. THE STORY SAYS', 'dim'),
    L('WHEN IT IS OUT.', 'dim'),
  ];
}

/**
 * The Instagram link, under a word that says it is a suggestion. It is the
 * one thing here that leaves the page, so it comes last, after the colour.
 * The instruction sits directly above it, so there is no guessing what to tap.
 */
export function instagramLink(cfg: Settings): Line[] {
  return [
    L('SUGGESTED: FOLLOW US ON INSTAGRAM', 'next'),
    { spans: [{ t: '>> OPEN INSTAGRAM <<', href: cfg.igUrl, cls: 'cta' }] },
  ];
}

/**
 * For a guest who chose no Instagram back when the handle was asked for: the
 * address reaches them where it reaches everyone, at their invite link, only
 * without the story to say it is out. Where that link lives, and goodbye.
 * It closes their last card (noInstagramClosingLines).
 */
export function handleSkippedLines(cfg: Settings): Line[] {
  return [
    L('NO INSTAGRAM? NO PROBLEM.'),
    L('48 HOURS BEFORE, OPEN YOUR INVITE'),
    L('LINK AGAIN. THE ADDRESS WILL BE THERE.'),
    ...linkHomes(cfg),
    BLANK,
    SIGN_OFF,
  ];
}

/**
 * The calendar link, offered only when there is a real datetime behind it.
 * With the guest's code, the event it adds carries that code: the reminder
 * on their phone is also the way back in, long after the text it came in
 * has scrolled away.
 */
export function calendarLink(cfg: Settings, code?: string, last = false): Line[] {
  const href = code ? `/api/ical?c=${encodeURIComponent(code)}` : '/api/ical';
  // Guests read past a bare button and tapped on; the line above it says
  // why to tap. With their code the event carries it, and their link, so
  // that is the reason given. (Links are no longer green: they take the
  // chain's colour, so the line no longer names one.)
  const ask: Line[] = code
    ? last
      ? [L('LAST STEP: YOUR CODE BACK IN', 'next'), L('IS SAVED IN THE CALENDAR.', 'next')]
      : [L('YOUR CODE BACK IN IS SAVED', 'next'), L('IN THE CALENDAR.', 'next')]
    : [L(last ? 'LAST STEP: SAVE THE DATE.' : 'SAVE THE DATE.', 'next')];
  return cfg.hasCalendar
    ? [...ask, { spans: [{ t: '>> ADD TO CALENDAR <<', href, cls: 'cta' }] }]
    : [];
}

/**
 * Card 15 for a guest with no Instagram. The calendar takes the place of the
 * follow as the last step, because for them it is what carries the way to
 * the address: the event holds their own link, and their link opens on the
 * address once it drops. Without a calendar there is no step to take, only
 * the instruction.
 */
export function noInstagramClosingLines(cfg: Settings, code?: string): Line[] {
  return [
    ...calendarLink(cfg, code, true),
    ...(cfg.hasCalendar ? [BLANK] : []),
    ...handleSkippedLines(cfg),
  ];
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
export function nextInvite(
  invites: Invite[],
  full: boolean,
  only: number | null = null
): Invite | null {
  // `only` holds the screen to one slot: the one that came back, on /back.
  const sorted = invites
    .filter((i) => only === null || i.slot === only)
    .sort((a, b) => a.slot - b.slot);
  return (
    sorted.find((i) => i.status === 'unused' && !i.shared) ??
    (full ? null : sorted.find((i) => i.status === 'declined' && i.reissuable)) ??
    null
  );
}

/** The Done card's head on /back. Only the invitation that came back was
 *  resent, so "all out" may not be true: it says who has that one now. */
export function resentLines(who?: string | null): Line[] {
  return [L(who ? `${who.toUpperCase()} HAS YOUR INVITE NOW.` : 'YOUR INVITE IS OUT AGAIN.')];
}

/** The end of a /back link opened without the inviter's own session. That
 *  one invitation is all the link reaches, so everything else is pointed
 *  at, not shown. `head` says how it stands: resentLines, or why there was
 *  nothing to send. */
export function backDoneLines(head: Line[]): Line[] {
  return [
    ...head,
    BLANK,
    L('YOUR TICKET, THE ADDRESS AND THE', 'dim'),
    L('REST ARE AT YOUR OWN INVITE LINK.', 'dim'),
    BLANK,
    LOGO,
  ];
}

/** A /back link with nothing left to send. */
export function backNothingLines(full: boolean): Line[] {
  return full
    ? [L('THE ROOM SEALED — NOTHING LEFT TO SEND.')]
    : [L('THAT INVITE IS ALREADY BACK OUT.')];
}

/** Over the naming card on /back, where the new code is minted unasked. */
export function reopenedLines(who?: string | null): Line[] {
  return [
    L(who ? `${who.toUpperCase()}'S SPOT IS OPEN AGAIN.` : 'THE SPOT IS OPEN AGAIN.'),
    BLANK,
  ];
}

/**
 * The slot that came back, for /back: the first one a guest declined that
 * still has something to do. It is either waiting on a new code, or
 * holding a replacement that has not gone out yet. Null when nothing came
 * back, or it has already been sent on again.
 */
export function returnedSlot(invites: Invite[], full: boolean): number | null {
  const back = invites.filter((i) => i.returned || i.status === 'declined');
  return nextInvite(back, full)?.slot ?? null;
}

/** How a finished or in-flight invitation reads in the summary. One line. */
export function inviteStatusLine(inv: Invite): Line {
  const tag = `INVITE ${inv.slot}`;
  const who = inv.invitedName ? inv.invitedName.toUpperCase() : null;
  if (inv.status === 'accepted') {
    return L(`${tag} // ${who ? `${who} IS IN` : 'CLAIMED'}`);
  }
  if (inv.status === 'declined' && inv.expired) {
    return L(`${tag} // ${who ? `${who} NEVER OPENED IT` : 'EXPIRED'}`, 'warn');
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
/**
 * Under the guest's own name prompt, once a name is typed. It goes on the
 * door list as typed, and accepting cannot be taken back, so it is read back
 * before anything is sent.
 */
export function nameConfirmLines(name: string): Line[] {
  return [
    BLANK,
    L(`CONFIRM  ${name.toUpperCase()}`),
    L('THIS GOES ON THE DOOR LIST,', 'dim'),
    L('SO CHECK THE SPELLING.', 'dim'),
    BLANK,
    {
      spans: [
        { t: '[ CONFIRM ]', act: 'name-confirm', cls: 'cta' },
        { t: '  OR ', cls: 'dim' },
        { t: '[ RETYPE ]', act: 'name-retype', cls: 'btn2' },
      ],
    },
  ];
}

/**
 * Under the naming prompt, once a name is typed. The name is the challenge
 * the invitee answers to get in, so it is read back before it is bound.
 */
export function inviteeConfirmLines(who: string): Line[] {
  return [
    BLANK,
    L(`CONFIRM  ${who.toUpperCase()}`),
    L('THEY WILL TYPE THIS NAME TO GET IN,', 'dim'),
    L('SO SPELL IT THE WAY THEY DO.', 'dim'),
    BLANK,
    {
      spans: [
        { t: '[ CONFIRM ]', act: 'invitee-confirm', cls: 'cta' },
        { t: '  OR ', cls: 'dim' },
        { t: '[ RETYPE ]', act: 'invitee-retype', cls: 'btn2' },
      ],
    },
  ];
}

/** Under a send card on a session rebuilt from the node: it may have gone. */
export function alreadySentLines(slot: number): Line[] {
  return [
    BLANK,
    { spans: [{ t: '[ALREADY SENT IT]', act: `sent:${slot}`, cls: 'btn2' }] },
  ];
}

/**
 * After [COPY IT]. A copy is not a send: the card holds until they say it
 * went. `byHand` is the message itself, for when the clipboard refused.
 */
export function copiedLines(inv: Invite, total: number, byHand?: string): Line[] {
  const who = inv.invitedName ? inv.invitedName.toUpperCase() : 'THEM';
  return [
    L(`INVITE ${inv.slot} OF ${total}`),
    ...(byHand
      ? [
          L('CLIPBOARD REFUSED — SEND THIS BY HAND:', 'warn'),
          ...byHand.split('\n').map((t) => L(t, 'dim')),
        ]
      : [L(`COPIED. PASTE IT TO ${who},`), L('THEN COME BACK.')]),
    BLANK,
    { spans: [{ t: '>> I SENT IT <<', act: `sent:${inv.slot}`, cls: 'cta' }] },
    BLANK,
    {
      spans: [
        { t: '[COPY AGAIN]', act: `copy:${inv.slot}`, cls: 'btn2' },
        { t: '  OR ', cls: 'dim' },
        { t: '[SHARE]', act: `share:${inv.slot}`, cls: 'btn2' },
      ],
    },
    BLANK,
  ];
}

/** An invitation past the allowance: one a paid ticket tier came with. */
export const isExtraInvite = (inv: { slot: number }) => inv.slot > INVITES_PER_GUEST;

export function inviteStep(inv: Invite, total: number): Line[] {
  const who = inv.invitedName ? inv.invitedName.toUpperCase() : null;
  // The extra one says where it came from, whenever it comes up — straight
  // after paying, or on a visit days later — so it never reads as a glitch
  // in a flow that has told them two is every one they get. A ticket that
  // came with two extras says "AN", so neither reads as the only one.
  const extras = total - INVITES_PER_GUEST;
  const head: Line[] = [
    L(`INVITE ${inv.slot} OF ${total}`),
    ...(isExtraInvite(inv)
      ? [L(`${extras > 1 ? 'AN' : 'THE'} EXTRA ONE YOUR TICKET EARNED.`, 'dim')]
      : []),
  ];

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
      ...head,
      L('WHO ARE YOU BRINGING?'),
      L('TYPE THEIR FIRST NAME — THAT IS ENOUGH', 'dim'),
      BLANK,
    ];
  }

  return [
    ...head,
    L(`ADDRESSED TO ${who}.`),
    BLANK,
    { spans: [{ t: `>> SEND TO ${who} <<`, act: `share:${inv.slot}`, cls: 'cta' }] },
    L('OPENS YOUR OWN MESSAGES — PICK THEM', 'dim'),
    L('FROM YOUR CONTACTS', 'dim'),
    BLANK,
    {
      spans: [
        { t: 'OR ', cls: 'dim' },
        { t: '[COPY IT]', act: `copy:${inv.slot}`, cls: 'btn2' },
        { t: ' AND SEND IT YOURSELF', cls: 'dim' },
      ],
    },
    BLANK,
  ];
}

export function payoffLines(s: Session, restored = false): Line[] {
  // The demo world is marked by the screen's amber outline now, not by a
  // banner typed into every card.
  const head: Line[] = restored
    ? [
        L(s.fromNode ? 'SESSION RESTORED FROM THE NODE' : 'SESSION RESTORED FROM LOCAL BUFFER', 'dim'),
        BLANK,
        L(`YOU ARE ALREADY IN THE CHAIN, ${s.name}.`),
      ]
    : [L(`${s.name} — LOGGED.`)];

  // Occupancy, not the chain position. `position` never reuses a number, so
  // once anyone is removed it runs ahead of how full the room actually is —
  // showing it would read as "GUEST 45 OF 40".
  // Their guest number always; "OF" the capacity only once few are left
  // behind them. Alone, being early reads as being in on something; out of
  // 200, it reads as an empty room — until it reads as a full one.
  const taken = s.seat ?? s.position;
  const behind = spotsLeftShown(Math.max(0, s.capacity - taken), s.settings?.spotsShownAt);
  const seat: Line[] = [
    L(
      `GUEST ${String(taken).padStart(2, '0')}` +
        (behind === null ? '' : ` OF ${s.capacity} — ${behind} SPOTS REMAIN BEHIND YOU`)
    ),
    BLANK,
  ];

  // No invitations minted means they took the last seat and the chain ends
  // with them. Keyed off the slot list, not the old single childCode, which
  // is absent on every new session and would send everyone down this branch.
  // The rest of their closing is finalDoneLines and the cards after it.
  if (s.invites.length === 0) {
    return [
      ...head,
      ...seat,
      L('YOU TOOK THE FINAL SPOT.', 'warn'),
      L('THE CHAIN ENDS WITH YOU'),
      L('NO FURTHER INVITATIONS EXIST.'),
    ];
  }

  const n = s.invites.length;
  // Anything already addressed or decided means this is not a first look, so
  // the "you are owed two" framing would be wrong — the board is the news.
  const touched = s.invites.some(
    (i) => i.status !== 'unused' || i.invitedName
  );
  const lead: Line[] = touched
    ? [L('YOUR INVITATIONS STAND AS FOLLOWS.'), BLANK, ...inviteSummary(s.invites)]
    : [
        L('YOU ARE NOW A LINK IN THE CHAIN'),
        L(`YOU ARE OWED ${countWord(n)} INVITATIONS.`),
        BLANK,
        L('ONE CODE EACH. ONE PERSON EACH.'),
        L('WE WILL DO THEM ONE AT A TIME.'),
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

/*
 * Everything after the send, as the last cards. Held back until they have
 * actually sent, so each card carries one thing — and so the Instagram link,
 * the only thing here that leaves the page, comes last of all.
 *
 *   doneLines       card 13  what they have done, and when the night is
 *   signOff         card 14  the mark settling on the chain's colour
 *   instagramLines  card 15  the follow, why it matters, and goodbye
 *
 * A bought ticket confirms itself on the ticket card (paidLines), before any
 * of these, so card 13 stays one screen.
 */

/** The reminder both closing paths carry. A guest reaches exactly one of
 *  them, so it still shows once each. */
const CAMERA_LINES: Line[] = [
  L('PHONE CAMERAS SEALED AT THE DOOR.'),
  L('WE SHOOT ON DISPOSABLES — STORIES LATER'),
];

/** "BOTH INVITATIONS ARE OUT." for the usual two; a guest whose ticket came
 *  with an extra one has three out, and is told so. */
function allOut(n: number): Line {
  if (n === 1) return L('YOUR INVITATION IS OUT.');
  if (n === 2) return L('BOTH INVITATIONS ARE OUT.');
  return L(`ALL ${countWord(n)} INVITATIONS ARE OUT.`);
}

/** Card 13. `code` is the guest's own, for the calendar event; `count`, how
 *  many invitations they held. */
export function doneLines(
  cfg: Settings,
  code?: string,
  count: number = INVITES_PER_GUEST,
  /** No Instagram: the calendar moves to their last card, as its step. */
  noInstagram = false,
  /** In place of "all out", where that would not be true: see resentLines. */
  head?: Line[]
): Line[] {
  return [
    ...(head ?? [allOut(count), L('THAT IS EVERY ONE YOU GET.')]),
    BLANK,
    ...CAMERA_LINES,
    BLANK,
    ...closingDetails(cfg),
    ...(noInstagram ? [] : calendarLink(cfg, code)),
  ];
}

/** Card 13 for the final seat, who had nobody to send. */
export function finalDoneLines(cfg: Settings, code?: string, noInstagram = false): Line[] {
  return [
    ...CAMERA_LINES,
    BLANK,
    ...closingDetails(cfg),
    ...(noInstagram ? [] : calendarLink(cfg, code)),
  ];
}

/**
 * The ticket card once the charge has settled. Last line dim: the address is
 * the thing worth fixing a typo over, and this is the last moment doing so is
 * free.
 */
export function paidLines(paid: {
  position?: number;
  email?: string;
  /** The tier they chose, on a sliding scale. */
  tier?: { name: string; price: number } | null;
  /** The disposable camera, in cents, if they added one. */
  camera?: number | null;
  /** The card processing fee they paid on top, in cents, if any. Listed, so
   *  the lines add up to what their card was charged. */
  cardFee?: number | null;
  /** Extra invitations the tier came with, minted and waiting to be sent. */
  extraInvites?: number;
}): Line[] {
  const camera = paid.camera && paid.camera > 0 ? paid.camera : 0;
  const fee = paid.cardFee && paid.cardFee > 0 ? paid.cardFee : 0;
  const extra = paid.extraInvites && paid.extraInvites > 0 ? paid.extraInvites : 0;
  return [
    // A free ticket (the guest list) with nothing added was not a payment.
    L(paid.tier && !paid.tier.price && !camera ? '> TICKET CONFIRMED' : '> PAYMENT CONFIRMED', 'dim'),
    BLANK,
    ...(paid.position
      ? [L(`  NODE #${String(paid.position).padStart(3, '0')} · CONFIRMED`)]
      : []),
    ...(paid.tier ? [L(`  ${paid.tier.name} · ${paid.tier.price ? dollars(paid.tier.price) : 'FREE'}`, 'dim')] : []),
    ...(camera ? [L(`  + DISPOSABLE CAMERA · ${dollars(camera)}`, 'dim')] : []),
    ...(fee ? [L(`  + CARD PROCESSING FEE · ${dollars(fee)}`, 'dim')] : []),
    ...(extra ? [L(`  + ${countWord(extra)} MORE INVITE${extra === 1 ? '' : 'S'}`, 'dim')] : []),
    ...(paid.position || paid.tier || camera || fee || extra ? [BLANK] : []),
    // Said here, the one moment they are certainly reading: where to collect
    // the camera (the door list marks who bought one), and that the tap leads
    // to the extra invitation. One paragraph, so all of it fits one screen.
    ...(camera || extra
      ? [
          ...(camera ? [L('YOUR CAMERA IS WAITING AT THE DOOR.')] : []),
          ...(extra ? [L(extra === 1 ? 'YOUR EXTRA INVITE IS NEXT.' : 'YOUR EXTRA INVITES ARE NEXT.')] : []),
          BLANK,
        ]
      : []),
    ...(paid.email
      ? [
          L(`CONFIRMATION SENT TO ${paid.email.toUpperCase()}`, 'dim'),
          L('CHECK YOUR SPAM FOLDER.', 'dim'),
        ]
      : []),
  ];
}

/** The goodbye, on the card that really is the last one. */
export const SIGN_OFF: Line = L('SEE YOU IN THE DARK.');

/**
 * Card 15: the follow, suggested, what it is for, and goodbye. Nothing is
 * asked: the account is public, so there are no follow requests to match a
 * handle against, and one more thing to type at the very end loses guests.
 */
export function instagramLines(cfg: Settings, mailed = false): Line[] {
  // The one screen every guest with a handle ends on, so the spam reminder
  // is here; only where a mail really went.
  const mail =
    mailed && cfg.guestMail
      ? [
          ...(cfg.hasCalendar
            ? [L('YOUR LINK IS IN YOUR EMAIL AND', 'dim'), L('CALENDAR INVITE. CHECK SPAM.', 'dim')]
            : [L('YOUR LINK IS IN YOUR EMAIL.', 'dim'), L('CHECK SPAM OR JUNK.', 'dim')]),
        ]
      : [];
  // With the note there, no blank before the sign-off: a small phone has no
  // row to spare, and the sign-off is bright against the dim lines.
  return [...instagramLink(cfg), BLANK, ...instagramNote(cfg), BLANK, ...mail, SIGN_OFF];
}

/** Leading and trailing blanks are the old log's paragraph breaks; a card
 *  has edges instead, so they go. Waits and the logo are kept. */
export function trimBlank(lines: Line[]): Line[] {
  const empty = (l: Line) =>
    !l.logo && !l.wait && !l.ticket && l.spans.every((sp) => sp.t === '');
  let a = 0;
  let b = lines.length;
  while (a < b && empty(lines[a])) a++;
  while (b > a && empty(lines[b - 1])) b--;
  return lines.slice(a, b);
}

/**
 * The mark and the chain's name. With a chain, the mark turns to its colour,
 * then the name types beneath it — so colour is never the only signal. The
 * typewriter holds here until the colour has settled, and the Instagram link
 * prints after it, so the link cannot be reached before the reveal is seen.
 * Without a chain (a session saved before chains had colours) it stays the
 * brand green, as before.
 */
export function signOff(
  chain?: ChainColor | null,
  animate = false,
  hold?: number,
  /** The guest, by the name on the list: typed under the chain's name. */
  name?: string,
  /** A ticket card follows this one, so the next thing is the ticket, not
   *  the last step. */
  ticketNext = false
): Line[] {
  // This card used to open on SEE YOU IN THE DARK, and guests took it for the
  // end and closed the page with Instagram still to come. The goodbye now
  // closes the Instagram card, and this one says plainly that a step is left.
  const head: Line[] = [BLANK, L('// EVERY LINK LEADS TO ANOTHER', 'dim'), BLANK];
  const next = L(ticketNext ? 'YOUR TICKET ›' : 'ONE LAST STEP ›', 'next');
  const who = name ? [nameLine(name)] : [];
  if (!chain) return [...head, LOGO, BLANK, ...who, ...(who.length ? [BLANK] : []), next];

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
    chainLabel(chain),
    // Their own name under their chain's: the colour is theirs.
    ...who,
    BLANK,
    next,
  ];
}

/** "// VIOLET CHAIN", in the chain's colour. */
export function chainLabel(chain: { name: string; hex: string }): Line {
  return { spans: [{ t: `// ${chain.name} CHAIN` }], cls: 'chain-label', color: chain.hex };
}

/** The guest's full name, as it is on the list and on their ticket. */
export function nameLine(name: string): Line {
  return L(name.trim().replace(/\s+/g, ' ').toUpperCase(), 'ticket-name');
}

/** The ticket block itself: the QR code the door scans, and ways to keep it. */
export function ticketLine(t: TicketView): Line {
  return { spans: [], ticket: t };
}

/**
 * The ticket card. After the reveal, the same chain and name with the ticket
 * under them: the wallet button first where a wallet is set up, the QR the
 * door scans as its backup (see TicketBlock in components/Terminal.tsx). On the night they show this, the door scans it, and the scan says
 * which wristband to hand over.
 *
 * Its own card rather than more lines on the reveal: the reveal moves on by
 * itself once the colour lands (guests used to stop there), and a ticket
 * needs a guest to stay long enough to save it. Coming from the reveal, it
 * still says a step is left; opened on its own, it is the end.
 */
export function ticketCardLines(
  t: TicketView,
  who: { name: string; chain?: { name: string; hex: string } | null },
  after: 'reveal' | 'alone' = 'reveal'
): Line[] {
  return [
    ...(who.chain ? [chainLabel(who.chain)] : []),
    nameLine(who.name),
    ticketLine(t),
    ...(after === 'reveal' ? [BLANK, L('ONE LAST STEP ›', 'next')] : []),
  ];
}
