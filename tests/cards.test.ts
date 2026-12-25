// The copy, checked as cards. Two promises are kept here:
//
//  1. Splitting the terminal into cards changed no words except the ones
//     agreed: KEEP READING and the (NEXT STEPS) footers deleted, rule 5 moved
//     onto the decline confirmation, the address wording for ticketholders,
//     and the demo banner taken off the cards (the screen's amber outline and
//     a pinned banner mark the sandbox instead), and the two buttons put on
//     one line (the warning on the next). Since then: the swipe is gone and
//     those are real buttons again (same words), and the contact step
//     asks for the Instagram handle as well as the address, so its line in
//     the agenda names both. And the spots-left count, with the capacity
//     beside it, is said only once it is low (SHOW LEFT in /admin): the
//     fixture guest — number 7 of 40, 33 behind them — keeps their number
//     but not the rest of the line. Since then, too: following on Instagram
//     is a suggestion, not a requirement, and the handle is asked on the
//     last card under it, not on the contact card — so the contact step is
//     LEAVE AN EMAIL again, the follow step says (SUGGESTED), and where the
//     card form asks for the address (embedded sales) there is no contact
//     step at all and the steps after it move up one. Since then, too: the
//     rules are one card, with what the cards around them already say taken
//     out (RULES_NOW below). Everything else is checked
//     against tests/fixtures/copy-before.json, taken from the builders as
//     they stood before the split.
//  2. A card fits a phone. Cards are counted in rows at a 360px screen's
//     41 columns, against a budget of 12, with the few known overruns named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import * as C from '../app/cards';
import { L, lineText, type Line } from '../components/lines';
import { SETTINGS, CHAIN, session } from './fixtures/scenarios';

const before: Record<string, string[]> = JSON.parse(
  readFileSync(new URL('./fixtures/copy-before.json', import.meta.url), 'utf8')
);

const text = (ls: Line[]) =>
  ls.filter((l) => !l.wait).map((l) => (l.logo ? '<LOGO>' : lineText(l)));
/** Blank lines are spacing, not copy: a card's edges replace some of them. */
const words = (ls: string[]) => ls.filter((t) => t.trim() !== '');

const KEEP_READING = 'KEEP READING';
const RULE_5 = [
  '5. DECLINE, AND THIS CODE DIES.',
  '   PERMANENTLY. IT WILL NEVER OPEN',
  '   AGAIN, FOR YOU OR FOR ANYONE.',
  '   YOUR SPOT GOES BACK IN THE POOL.',
];
const BANNER = ['*** SIMULATION — DEMO WORLD ***', '*** NOT THE REAL GUEST LIST ***'];
const NEXT_STEPS = [
  '(NEXT STEP: FOLLOW US ON INSTAGRAM)',
  '(NEXT STEPS: INVITE TWO PEOPLE, THEN',
  ' FOLLOW US ON INSTAGRAM)',
];
/** The address wording, before → after, with tickets on only. */
const ADDRESS_SWAPS: [string, string][] = [
  ['THE ADDRESS COMES WITH THE TICKET.', 'THE ADDRESS IS FOR TICKETHOLDERS.'],
  ['HOLD BACK — WE POST IT THERE, SEEN', 'HOLD BACK — WE POST IT THERE FOR'],
  ['ONLY BY PEOPLE WE APPROVED', 'APPROVED TICKETHOLDERS ONLY.'],
];

/** Rule 3, as agreed since: the Instagram is public, and the rule the tap
 *  agrees to says so. Rewrapped to keep the column. */
const RULE_3_SWAPS: [string, string][] = [
  ['   INSTAGRAM STORIES, A FEW DAYS', '   PUBLIC INSTAGRAM STORIES, A FEW'],
  ['   AFTER THE PARTY.', '   DAYS AFTER THE PARTY.'],
  // The plan card, likewise: the address reaches guests at their link now.
  ['DJ + ADDRESS: REVEALED ON INSTAGRAM', 'DJ: ON INSTAGRAM // ADDRESS: YOUR LINK'],
];

/** The rules as two cards said them, with rule 3 as agreed above. */
const RULES_BEFORE = [
  'THE RULES:',
  '1. THIS CODE ADMITS YOU. ONLY YOU.',
  '2. ACCEPT, AND YOU GET TWO INVITES.',
  '   NAME THE TWO YOU WANT BESIDE YOU,',
  '   THEN SEND BOTH CODES STRAIGHT',
  '   FROM YOUR PHONE.',
  '3. PHONE CAMERAS SEALED AT THE DOOR.',
  '   WE SHOOT ON DISPOSABLES.',
  "   THE PHOTOS GO UP ON HYPERLINK'S",
  '   PUBLIC INSTAGRAM STORIES, A FEW',
  '   DAYS AFTER THE PARTY.',
  '   NOT INTO IT? LET THE DOOR KNOW.',
  '4. RESPECT THE SPACE AND EACH OTHER.',
  '   RACISM, SEXISM, HOMOPHOBIA AND',
  '   TRANSPHOBIA GET YOU REMOVED.',
  '   NO WARNING, NO REFUND.',
];

/** Agreed since: the rules fit one card. Out came what other cards before
 *  the tap already say: the camera seal and the disposables (THE ROOM card)
 *  and how the invites are named and sent (the agenda's BRING TWO PEOPLE,
 *  then the invite step). What the tap agrees to is unchanged: the photos,
 *  public, on the stories, a few days after; and rule 4 in full. */
const RULES_NOW = [
  'THE RULES:',
  '1. THIS CODE ADMITS YOU. ONLY YOU.',
  '2. ACCEPT, AND YOU GET TWO INVITES.',
  '3. DISPOSABLE PHOTOS GO ON OUR PUBLIC',
  '   INSTAGRAM STORIES A FEW DAYS AFTER.',
  '   NOT INTO IT? LET THE DOOR KNOW.',
  '4. RESPECT THE SPACE AND EACH OTHER.',
  '   RACISM, SEXISM, HOMOPHOBIA AND',
  '   TRANSPHOBIA GET YOU REMOVED.',
  '   NO WARNING, NO REFUND.',
];

function oneRulesCard(lines: string[]): string[] {
  const at = lines.indexOf(RULES_BEFORE[0]);
  if (at < 0) return lines;
  assert.deepEqual(lines.slice(at, at + RULES_BEFORE.length), RULES_BEFORE);
  return [...lines.slice(0, at), ...RULES_NOW, ...lines.slice(at + RULES_BEFORE.length)];
}

/** The ticket card, where the card form now asks for the address first. */
const FORM_LINE: [string, string] = ['CARD DETAILS BELOW.', 'EMAIL AND CARD DETAILS BELOW.'];

/** The agenda, as agreed since: the follow is a suggestion, and where the card
 *  form asks for the address the contact step goes and the rest move up. */
function agenda(lines: string[], emailInForm: boolean): string[] {
  const step = /^(\s+)(\d+)(\s+)/;
  let out = lines.map((t) => (step.test(t) && t.endsWith('FOLLOW US ON INSTAGRAM') ? `${t} (SUGGESTED)` : t));
  if (!emailInForm) return out;
  const at = out.findIndex((t) => step.test(t) && t.endsWith('LEAVE AN EMAIL'));
  if (at < 0) return out;
  out.splice(at, 1);
  for (let j = at; j < out.length && step.test(out[j]); j++) {
    out[j] = out[j].replace(step, (_, a, n, b) => `${a}${Number(n) - 1}${b}`);
  }
  out = out.map((t) => t.replace(/^(\d+) STEPS —/, (_, n) => `${Number(n) - 1} STEPS —`));
  return out;
}

/** The guest-number line, before → after, for the fixture's 33 left of 40:
 *  over the default SHOW LEFT of 25, so the count behind them goes, and the
 *  capacity with it. (The plan card's 12 and 1 left are under it: unchanged.) */
const QUIET_SEAT = /^(GUEST \d+) OF \d+ — \d+ SPOTS REMAIN BEHIND YOU$/;

/** Agreed since: the event block (edition, date, place, between its two
 *  rules) moved down onto the decision card, so a guest can tell whether
 *  they can make it on the screen where they answer. The chain's four lines
 *  took its place under the welcome. No words changed. */
const CHAIN_LINES = [
  'THE CHAIN IS THE GUEST LIST.',
  'NOBODY CARES WHAT YOU DO OUT THERE',
  'NOBODY CARES WHAT YOU DO IN HERE.',
];
/** The top of the card that is gone. */
const OPENED = /^(KEY ACCEPTED, DECRYPTING INVITATION \.\.\.|WELCOME, JO)$/;
function eventDown(lines: string[]): string[] {
  const rule = (t: string) => /^─+$/.test(t);
  const a = lines.findIndex(rule);
  const b = lines.findIndex((t, i) => i > a && rule(t));
  if (a < 0 || b < 0) return lines;
  const block = lines.slice(a, b + 1);
  const out = [...lines.slice(0, a), ...lines.slice(b + 1)];
  const chain = out.splice(out.indexOf(CHAIN_LINES[0]), CHAIN_LINES.length);
  assert.deepEqual(chain, CHAIN_LINES);
  // Agreed since: the card those lines were on is gone. The pitch opens the
  // invitation and says the chain itself; the welcome is on the trace.
  out.splice(out.indexOf('[ACCEPT] OR [DECLINE]'), 0, ...block);
  return out;
}

/** Agreed since: who saved the spot and holding a link moved to the WHY YOU
 *  GOT THIS card, so the invitation says neither. */
const MOVED = ['YOU ARE HOLDING A LINK.', 'SOMEONE SAVED YOU A SPOT.'];

/** The old copy with exactly the agreed changes applied. */
function agreed(old: string[], tickets: boolean, emailInForm = false): string[] {
  const gone = new Set([KEEP_READING, ...RULE_5, ...BANNER, ...NEXT_STEPS, ...MOVED]);
  const kept = words(old)
    .filter((t) => !gone.has(t))
    .map((t) => t.replace(QUIET_SEAT, '$1'))
    .map((t) => (t === FORM_LINE[0] ? FORM_LINE[1] : t))
    .map((t) => RULE_3_SWAPS.find(([from]) => from === t)?.[1] ?? t);
  const out = agenda(oneRulesCard(kept), emailInForm)
    .map((t) => {
      if (!tickets) return t;
      const swap = ADDRESS_SWAPS.find(([from]) => from === t);
      return swap ? swap[1] : t;
    });
  const accept = out.indexOf('[ACCEPT]');
  if (accept >= 0 && out[accept + 1]?.startsWith('OR [DECLINE]')) {
    const rest = out[accept + 1].slice('OR [DECLINE]'.length).trim();
    out.splice(accept, 2, '[ACCEPT] OR [DECLINE]', rest);
  }
  return out;
}

/** The last card as agreed now: the handle first, before the link (a guest
 *  who taps away to Instagram may not be back to type it), then the follow,
 *  suggested, and what it is for. The account is public, so the address is
 *  at their link and the story only says when. The goodbye follows once the
 *  handle is in or skipped. */
const FOLLOW_CARD = [
  // No handle asked: the account is public, so the link is live at once.
  'SUGGESTED: FOLLOW US ON INSTAGRAM',
  '>> OPEN INSTAGRAM <<',
  'THE HYPERLINK INSTAGRAM GETS THE DJ',
  "REVEAL AND THE NIGHT'S PHOTOS FIRST.",
  'THE ADDRESS DROPS 48 HOURS BEFORE,',
  'AT YOUR INVITE LINK. THE STORY SAYS',
  'WHEN IT IS OUT.',
  // The goodbye closes it, with nothing left to ask.
  'SEE YOU IN THE DARK.',
];

/** Agreed since: the goodbye moved off the colour card, and the colour card
 *  says a step is left, because guests read SEE YOU IN THE DARK as the end and
 *  closed the page before Instagram. The Instagram card itself is FOLLOW_CARD. */
function lastStep(old: string[], key: string): string[] {
  // The old Instagram card: its instruction, its link and its note.
  // (With tickets on, its note had the ticketholder wording swapped in.)
  const oldCard = new Set([
    'TAP THE GREEN LINK TO FOLLOW',
    '>> OPEN INSTAGRAM <<',
    ...words(before[`ig.${key}`]),
    ...ADDRESS_SWAPS.slice(1).map(([, to]) => to),
  ]);
  const tap = old.indexOf('TAP THE GREEN LINK TO FOLLOW');
  const out = old.filter((t, i) => t !== 'SEE YOU IN THE DARK.' && (i === tap || !oldCard.has(t)));
  const label = out.findIndex((t) => t.startsWith('// ') && t.endsWith(' CHAIN'));
  if (label >= 0) out.splice(label + 1, 0, 'ONE LAST STEP ›');
  const at = out.indexOf('TAP THE GREEN LINK TO FOLLOW');
  if (at >= 0) out.splice(at, 1, ...FOLLOW_CARD);
  const cal = out.indexOf('>> ADD TO CALENDAR <<');
  // Agreed since: the line above the calendar says their code back in is
  // saved there (the event carries it), instead of naming a green link.
  if (cal >= 0) out.splice(cal, 0, 'YOUR CODE BACK IN IS SAVED', 'IN THE CALENDAR.');
  return out;
}

for (const [key, s] of Object.entries(SETTINGS)) {
  const tickets = !!s.tickets;

  test(`invitation cards keep the copy (${key})`, () => {
    for (const named of [null, 'Jo']) {
      for (const demo of [false, true]) {
        for (const spots of [12, 1]) {
          const old = before[`reveal.${key}.${named ?? 'anon'}.${demo ? 'demo' : 'live'}.${spots}`];
          assert.ok(old, 'fixture present');
          const now = [
            ...C.planLines(spots, 40, s),
            ...C.rulesLines(),
            ...C.acceptLines(s),
          ];
          assert.deepEqual(
            words(text(now)),
            eventDown(agreed(old, tickets, C.emailAtCheckout(s))).filter((t) => !OPENED.test(t))
          );
        }
      }
    }
  });

  test(`name card keeps the copy, less the footer (${key})`, () => {
    for (const named of [null, 'Jo']) {
      for (const fin of [false, true]) {
        const old = before[`name.${key}.${named ?? 'anon'}.${fin}`];
        assert.deepEqual(words(text(C.namePromptLines(s, named))), agreed(old, tickets));
      }
    }
  });

  test(`ticket and Instagram copy tell one story (${key})`, () => {
    // The ticket card only ever shows with tickets on.
    assert.deepEqual(words(text(C.ticketLines(s))), agreed(before[`ticket.${key}`], true));
    // The follow is a suggestion: nothing on the card says it is required,
    // and the address is said to reach them at their link as well.
    const note = text(C.instagramNote(s)).join(' ');
    assert.doesNotMatch(note, /MANDATORY|REQUIRED|YOU WILL NOT KNOW/);
    assert.match(note, /AT YOUR INVITE LINK/);
    // The account is public: nothing says private, or that the address is
    // posted there — the story only says when it is out.
    assert.doesNotMatch(note, /PRIVATE|ON THE STORY/);
    if (tickets) {
      const all = [...text(C.ticketLines(s)), note].join(' ');
      assert.match(all, /TICKETHOLDERS/);
      assert.doesNotMatch(all, /PEOPLE WE APPROVED/);
    }
  });

  test(`closing cards keep the copy, in order (${key})`, () => {
    const cards = [
      ...C.doneLines(s, 'ABC234'),
      ...C.signOff(CHAIN, false),
      ...C.instagramLines(s),
    ];
    assert.deepEqual(words(text(cards)), lastStep(agreed(before[`after.${key}`], tickets), key));

    // Paid: the confirmation moved up onto the ticket card, so the same
    // lines arrive in a different order.
    const paid = [
      ...C.paidLines({ position: 7, email: 'sam@x.test' }),
      ...cards,
    ];
    assert.deepEqual(
      [...words(text(paid))].sort(),
      [...lastStep(agreed(before[`after.${key}.paid`], tickets), key)].sort()
    );
  });

  test(`final seat keeps the copy across its cards (${key})`, () => {
    for (const restored of [false, true]) {
      const sess = session({ invites: [], settings: s });
      const cards = [
        ...C.payoffLines(sess, restored),
        ...C.finalDoneLines(s, 'ABC234'),
        ...C.signOff(CHAIN, false),
        ...C.instagramLines(s),
      ];
      assert.deepEqual(
        words(text(cards)),
        lastStep(agreed(before[`final.${key}${restored ? '.restored' : ''}`], tickets), key)
      );
    }
  });
}

test('rule 5 now lives on the decline confirmation, said once', () => {
  const now = words(text(C.CONFIRM_DECLINE));
  const old = words(before.confirmDecline);
  // Everything the confirmation said, plus what rule 5 said that it did not.
  assert.deepEqual(
    now.filter((t) => !old.includes(t)),
    ['IT WILL NEVER OPEN AGAIN,', 'FOR YOU OR FOR ANYONE.', 'YOUR SPOT GOES BACK IN THE POOL.']
  );
  assert.deepEqual(old.filter((t) => !now.includes(t)), []);
  assert.equal(new Set(now).size, now.length, 'no line repeated');
  // And nowhere else.
  const deck = text([...C.rulesLines(), ...C.acceptLines(SETTINGS.off)]).join(' ');
  assert.doesNotMatch(deck, /POOL|NEVER OPEN|5\./);
});

test('the logged card keeps the copy, without the banner', () => {
  assert.deepEqual(words(text(C.payoffLines(session()))), agreed(before.payoff, false));
  assert.deepEqual(words(text(C.payoffLines(session({ demo: true })))), agreed(before['payoff.demo'], false));
  assert.deepEqual(
    words(text(C.payoffLines(session(), true))),
    agreed(before['payoff.restored'], false)
  );
});

// ── fitting a phone ──────────────────────────────────────────────────

const COLS = 41; // a 360px screen, per the RULE comment in app/cards.ts
const BUDGET = 12;
const LOGO_ROWS = 5;
/** The ticket block at 360px: a 200px QR code, its note, a row of buttons.
 *  With a wallet set up it is the wallet button, a note, a 150px QR and one
 *  button: about the same height (checked on an iPhone SE, 568px tall). */
const TICKET_ROWS = 13;

/** Rows a card takes at 360px: wrapped lines count twice, the mark as five. */
function rows(lines: Line[]): number {
  return C.trimBlank(lines)
    .filter((l) => !l.wait)
    .reduce(
      (n, l) =>
        n +
        (l.logo
          ? LOGO_ROWS
          : l.ticket
            ? TICKET_ROWS
            : Math.max(1, Math.ceil(lineText(l).length / COLS))),
      0
    );
}

const TICKET = {
  qr: '<svg/>',
  ref: 'r',
  hex: CHAIN.hex,
  demo: false,
  wallet: { apple: true, google: true },
};

const s = SETTINGS.embedded;
const inv = { slot: 1, code: 'AAA111', status: 'unused' as const };
const named = { ...inv, invitedName: 'Jo' };

/** Every card, by name, with the rows it is allowed. */
const CARDS: [string, Line[], number][] = [
  ['code', C.accessPrompt(), BUDGET - 2], // an input line and an error below
  ['trace', C.nodeRevealLines([1, 4, 9], 3, 120), BUDGET],
  [
    'trace, by name',
    C.nodeRevealLines([1, 4, 9], 3, 120, {
      above: [{ name: 'ALEXANDRIA' }, { name: 'MAXIMILIAN' }],
      more: true,
    }),
    BUDGET,
  ],
  [
    'trace, to a guest by name',
    C.nodeRevealLines([1, 4, 9], 3, 120, { above: [{ name: 'ALEXANDRIA' }], more: true }, 'A'.repeat(40)),
    BUDGET,
  ],
  ['pitch, sent by', C.pitchLines('ALEXANDRIA'), BUDGET],
  ['pitch, longest name', C.pitchLines('A'.repeat(30)), BUDGET],
  ['pitch', C.pitchLines(), BUDGET],
  ['plan', C.planLines(12, 40, s), BUDGET],
  ['rules', C.rulesLines(), BUDGET],
  ['accept', C.acceptLines(s), BUDGET],
  ['confirm decline', C.CONFIRM_DECLINE, BUDGET],
  ['confirm decline, invite goes back', C.confirmDeclineLines('ALEXANDRIA'), BUDGET],
  ['declined', C.DECLINED_LINES, BUDGET + 1],
  ['declined, send it back', C.declinedLines('ALEXANDRIA'), BUDGET + 1],
  ['welcome back', C.welcomeBackLines('Alexandria Rivera'), BUDGET],
  // An input line and an error below, like the code prompt it ends on.
  ['welcome back, elsewhere', C.welcomeBackElsewhere({ ...s, guestMail: true }), BUDGET - 2],
  ['welcome back, elsewhere, no mail', C.welcomeBackElsewhere({ ...s, guestMail: false }), BUDGET - 2],
  ['name', C.namePromptLines(s, null), BUDGET - 2],
  // "FIRST AND LAST: YOUR FULL NAME IS THE NAME" is 42 columns and wraps.
  ['name, named', C.namePromptLines(s, 'Jo'), BUDGET - 2],
  ['email', C.emailPrompt(s), BUDGET - 2],
  // A returning guest who left before the address was asked for.
  ['email, on return', [...C.resumeEmailLead('Rivera Sam'), ...C.emailPrompt(s)], BUDGET - 2],
  ['logged', C.payoffLines(session()), BUDGET],
  ['restored', C.payoffLines(session(), true), BUDGET],
  ['final seat', C.payoffLines(session({ invites: [] })), BUDGET],
  ['invite, naming', C.inviteStep(inv, 2), BUDGET - 2],
  ['invite, confirming', [...C.inviteStep(inv, 2), L('> Jo'), ...C.inviteeConfirmLines('Jo')], BUDGET],
  ['ticket, own code', C.unpaidTicketLines(SETTINGS.link), BUDGET],
  // Known: one over. The send block and the "prepared for" note are both
  // load-bearing, and the card was agreed as one.
  ['invite, sending', [...C.sentLines('Jo', 1), ...C.inviteStep(named, 2)], BUDGET + 1],
  ['invite, copied', [...C.copiedLines(named, 2)], BUDGET],
  ['ticket, link', C.ticketLines(SETTINGS.link), BUDGET],
  ['ticket, paid', C.paidLines({ position: 7, email: 'sam@example.test' }), BUDGET],
  // Known: the invitation board sits on top of this one, as agreed, and the
  // calendar link has its instruction above it since guests skipped it.
  ['done', [...C.inviteSummary([{ ...named, shared: true }, { ...inv, slot: 2, invitedName: 'Ana', shared: true }]), ...C.doneLines(s)], BUDGET + 3],
  ['final done', C.finalDoneLines(s), BUDGET],
  ['chain', C.signOff(CHAIN, false), BUDGET],
  ['chain, named', C.signOff(CHAIN, false, undefined, 'Alexandria Rivera-Samuels', true), BUDGET],
  // Known: over. The QR code is the card; a code small enough to fit the
  // budget is one a door scanner struggles with in the dark. The chain bar
  // is above it, so the colour still reads with the card scrolled.
  ['ticket', C.ticketCardLines(TICKET, { name: 'Alexandria Rivera', chain: CHAIN }), BUDGET + 6],
  ['ticket, on its own', C.ticketCardLines(TICKET, { name: 'Sam', chain: CHAIN }, 'alone'), BUDGET + 4],
  ['instagram', C.instagramLines(s), BUDGET],
  ['instagram, mailed', C.instagramLines({ ...s, guestMail: true, hasCalendar: true }, true), BUDGET],
  // A guest who chose no Instagram back when the handle was asked for.
  ['instagram, chosen none', C.handleSkippedLines(s), BUDGET],
  ['address, open', C.addressLines({ state: 'open', address: '123 MAIN ST\nBROOKLYN' }), BUDGET],
  ['full', C.FULL_LINES, BUDGET],
  ['dead', [...C.DEAD_LINES, ...C.accessPrompt()], BUDGET - 1],
  ['verify', C.VERIFY_PROMPT, BUDGET - 2],
  ['claim name', C.CLAIM_NAME_PROMPT, BUDGET - 2],
];

for (const [name, lines, allowed] of CARDS) {
  test(`card fits: ${name}`, () => {
    const r = rows(lines);
    assert.ok(r <= allowed, `${name} takes ${r} rows, allowed ${allowed}`);
  });
}

test('the colour card names the guest under their chain, and says the ticket is next', () => {
  const t = text(C.signOff(CHAIN, false, undefined, 'alexandria   rivera', true));
  const label = t.findIndex((l) => l.includes(`${CHAIN.name} CHAIN`));
  assert.ok(label >= 0);
  assert.equal(t[label + 1], 'ALEXANDRIA RIVERA');
  assert.ok(t.includes('YOUR TICKET ›'));
  // Without a ticket it reads as before.
  assert.ok(text(C.signOff(CHAIN, false, undefined, 'Sam')).includes('ONE LAST STEP ›'));
  assert.ok(!text(C.signOff(CHAIN, false)).some((l) => l === 'SAM'));
});

test('the ticket card: chain, name, the ticket, then the last step', () => {
  const lines = C.ticketCardLines(TICKET, { name: 'jo marsh', chain: CHAIN });
  assert.deepEqual(
    lines.map((l) => (l.ticket ? '[TICKET]' : lineText(l))),
    [`// ${CHAIN.name} CHAIN`, 'JO MARSH', '[TICKET]', '', 'ONE LAST STEP ›']
  );
  // The ticket block survives trimming, even last on a card.
  const alone = C.trimBlank(C.ticketCardLines(TICKET, { name: 'jo' }, 'alone'));
  assert.ok(alone[alone.length - 1].ticket);
});

test('the step plan is unchanged by the cards', () => {
  assert.equal(C.stepPlan(false, false).length, 5);
  assert.equal(C.stepPlan(false, true).length, 6);
  assert.equal(C.stepPlan(true, false).length, 4);
  assert.equal(C.stepNumber('follow', false, true), 6);
});

test('where the card form asks for the address, there is no contact step', () => {
  const plan = C.stepPlan(false, true, true);
  assert.equal(plan.length, 5);
  assert.ok(!plan.some((st) => st.key === 'email'));
  assert.equal(C.stepNumber('email', false, true, true), 0);
  assert.equal(C.stepNumber('ticket', false, true, true), 4);
  assert.equal(C.stepNumber('follow', false, true, true), 5);
  // Only an embedded sale has a form here to carry it.
  assert.equal(C.emailAtCheckout(SETTINGS.embedded), true);
  assert.equal(C.emailAtCheckout(SETTINGS.link), false);
  assert.equal(C.emailAtCheckout(SETTINGS.off), false);
  // And the plan card says so.
  const t = text(C.planLines(12, 40, SETTINGS.embedded));
  assert.ok(!t.some((l) => l.includes('EMAIL')));
  assert.ok(t.includes('5 STEPS — ABOUT TWO MINUTES'));
});

test('a card has no blank edges', () => {
  assert.deepEqual(text(C.trimBlank(C.emailPrompt(SETTINGS.off))), ['THIS IS HOW YOU GET BACK IN.']);
});

// ── buttons, not swipes ──────────────────────────────────────────────

/** Every tappable span on a set of lines, by action. */
const acts = (ls: Line[]) =>
  Object.fromEntries(ls.flatMap((l) => l.spans).filter((sp) => sp.act).map((sp) => [sp.act, sp.cls]));

test('every decision is a button you can see', () => {
  // The lit one is the thing to do; the other choice is framed, not hidden.
  assert.deepEqual(acts(C.acceptLines(SETTINGS.off)), { accept: 'cta', decline: 'btn2' });
  assert.deepEqual(acts(C.inviteeConfirmLines('Jo')), { 'invitee-confirm': 'cta', 'invitee-retype': 'btn2' });
  assert.deepEqual(acts(C.contactConfirmLines({ email: 'a@b.co', instagram: 'jo' })), {
    'email-confirm': 'cta',
    'email-retype': 'btn2',
  });
  // A copy is not a send: the card asks, and the other ways stay open.
  assert.deepEqual(acts(C.copiedLines(named, 2)), {
    [`sent:${named.slot}`]: 'cta',
    [`copy:${named.slot}`]: 'btn2',
    [`share:${named.slot}`]: 'btn2',
  });
  assert.ok(text(C.copiedLines(named, 2, 'line one\nline two')).includes('line two'));
  // Nothing is left styled as the swipe's quiet fallback.
  const all = [
    ...C.acceptLines(SETTINGS.off),
    ...C.inviteeConfirmLines('Jo'),
    ...C.alreadySentLines(1),
    ...C.inviteStep({ ...named }, 2),
  ];
  assert.ok(all.flatMap((l) => l.spans).every((sp) => sp.cls !== 'quiet'));
  assert.doesNotMatch(text(all).join(' '), /SWIPE|DRAG/);
});

// ── the contact card ─────────────────────────────────────────────────

test('the contact card reads both answers back, or only the one asked', () => {
  const both = words(text(C.contactConfirmLines({ email: 'sam@x.test', instagram: 'sam.r' })));
  assert.deepEqual(both.slice(0, 3), ['CONFIRM', '  EMAIL      SAM@X.TEST', '  INSTAGRAM  @SAM.R']);
  const igOnly = words(text(C.contactConfirmLines({ instagram: 'sam.r' })));
  assert.ok(!igOnly.some((t) => t.includes('EMAIL')));
  assert.ok(igOnly.includes('  INSTAGRAM  @SAM.R'));
});

test('nothing asks for a handle: the last card is the follow, live, and goodbye', () => {
  for (const s of Object.values(SETTINGS)) {
    assert.doesNotMatch(text(C.emailPrompt(s)).join(' '), /INSTAGRAM|HANDLE/);
  }
  assert.equal(C.stepPlan(false, false)[2].label, 'LEAVE AN EMAIL');
  const card = C.instagramLines(s);
  const t = text(card);
  assert.ok(!t.some((l) => /HANDLE/.test(l)), 'no handle asked');
  assert.equal(t[0], 'SUGGESTED: FOLLOW US ON INSTAGRAM');
  assert.equal(t[t.length - 1], 'SEE YOU IN THE DARK.');
  // Live at once: the button and the note's name both open Instagram, and
  // nothing on the card is unlit or waits on a tap to the input.
  const spans = card.flatMap((l) => l.spans);
  assert.equal(spans.filter((sp) => sp.href === s.igUrl).length, 2);
  assert.ok(!spans.some((sp) => sp.act || /\blocked\b/.test(sp.cls ?? '')));
});

test('the pitch says who picked them, what it is, and how the chain works', () => {
  const t = text(C.pitchLines('alex'));
  assert.deepEqual(t.filter(Boolean), [
    'ALEX PICKED YOU.',
    'HYPERLINK.',
    'AN INVITE-ONLY PARTY IN NYC.',
    'the guest list is the chain.',
    "you're the next link.",
    'everyone gets invited, then invites',
    'two people. nobody arrives a stranger.',
    'phone cameras get covered at the door.',
    'make the memory on the dancefloor.',
  ]);
  // Nothing on the DJ, the price, the head count or the date.
  assert.ok(!t.some((l) => /INSTAGRAM|\bDJ\b|COVER:|PAY WHAT|\$|\d/.test(l)));
  // A seed is the host's own; a sender whose name is unknown is not.
  assert.equal(text(C.pitchLines(null, true))[0], 'RYAN PICKED YOU.');
  assert.equal(text(C.pitchLines('alex', true))[0], 'ALEX PICKED YOU.');
  assert.equal(text(C.pitchLines())[0], 'SOMEONE PICKED YOU.');
});

test('skipping says where the address reaches them, and goodbye', () => {
  const t = text(C.handleSkippedLines(s));
  assert.ok(t.includes('LINK AGAIN. THE ADDRESS WILL BE THERE.'));
  assert.equal(t[t.length - 1], 'SEE YOU IN THE DARK.');
  // No calendar link of its own: the Done card before it carried it.
  assert.ok(!C.handleSkippedLines(s).flatMap((l) => l.spans).some((sp) => sp.href));
});

// ── the calendar carries the code ────────────────────────────────────

test('the calendar link carries the guest\'s own code', () => {
  const href = (ls: Line[]) => ls.flatMap((l) => l.spans).find((sp) => sp.href?.includes('ical'))?.href;
  assert.equal(href(C.doneLines(s, 'ABC234')), '/api/ical?c=ABC234');
  assert.equal(href(C.finalDoneLines(s, 'ABC234')), '/api/ical?c=ABC234');
  assert.equal(href(C.doneLines(s)), '/api/ical');
});

// ── the sliding scale ────────────────────────────────────────────────

const tiered = { ...SETTINGS.embedded, ticketTiers: true };

test('a tiered ticket card asks the guest to pick, and promises no single cover', () => {
  const t = text(C.ticketLines(tiered));
  assert.ok(t.includes('PAY WHAT YOU CAN — PICK ONE BELOW.'));
  assert.ok(!t.some((x) => x.includes('COVER:')));
  assert.ok(!t.includes('CARD DETAILS BELOW.'));
  // The consequence is said the same way either way.
  assert.ok(t.includes('THE ADDRESS IS FOR TICKETHOLDERS.'));
  // Link mode sells on someone else's page: tiers do not apply there.
  const link = text(C.ticketLines({ ...SETTINGS.link, ticketTiers: true }));
  assert.ok(link.some((x) => x.includes('COVER:')));
  assert.ok(link.includes('[ GET YOUR TICKET ]'));
});

test('a ticket that came with an extra invitation says so, and that it is next', () => {
  const t = text(
    C.paidLines({ position: 7, email: 'a@b.co', tier: { name: 'PAY IT FORWARD', price: 3500 }, extraInvites: 1 })
  );
  assert.ok(t.includes('  + ONE MORE INVITE'));
  assert.ok(t.includes('YOUR EXTRA INVITE IS NEXT.'));
  // Not a word of it otherwise.
  assert.ok(!text(C.paidLines({ position: 7, email: 'a@b.co' })).some((x) => x.includes('INVITE')));
  // Two, as the $35 tier comes with.
  const two = text(
    C.paidLines({ position: 7, email: 'a@b.co', tier: { name: 'PAY IT FORWARD', price: 3500 }, extraInvites: 2 })
  );
  assert.ok(two.includes('  + TWO MORE INVITES'));
  assert.ok(two.includes('YOUR EXTRA INVITES ARE NEXT.'));
});

test('the extra invitation says where it came from; the first two do not', () => {
  const extra = text(C.inviteStep({ slot: 3, code: 'CCC333', status: 'unused' }, 3));
  assert.equal(extra[0], 'INVITE 3 OF 3');
  assert.ok(extra.includes('THE EXTRA ONE YOUR TICKET EARNED.'));
  assert.ok(!text(C.inviteStep({ slot: 2, code: 'BBB222', status: 'unused' }, 3)).some((x) => x.includes('EXTRA')));
  // With two extras, neither reads as the only one.
  for (const slot of [3, 4]) {
    const t = text(C.inviteStep({ slot, code: 'DDD444', status: 'unused' }, 4));
    assert.equal(t[0], `INVITE ${slot} OF 4`);
    assert.ok(t.includes('AN EXTRA ONE YOUR TICKET EARNED.'), String(slot));
  }
});

test('the done card counts what was sent', () => {
  assert.equal(text(C.doneLines(s))[0], 'BOTH INVITATIONS ARE OUT.');
  assert.equal(text(C.doneLines(s, undefined, 2))[0], 'BOTH INVITATIONS ARE OUT.');
  assert.equal(text(C.doneLines(s, undefined, 3))[0], 'ALL THREE INVITATIONS ARE OUT.');
  assert.equal(text(C.doneLines(s, undefined, 4))[0], 'ALL FOUR INVITATIONS ARE OUT.');
  assert.equal(text(C.doneLines(s, undefined, 1))[0], 'YOUR INVITATION IS OUT.');
});

test('a paid tiered ticket says which tier', () => {
  const t = text(C.paidLines({ position: 7, email: 'a@b.co', tier: { name: 'SUGGESTED', price: 2500 } }));
  assert.ok(t.includes('  SUGGESTED · $25'));
});

for (const [name, lines, allowed] of [
  ['ticket, tiered', C.ticketLines(tiered), BUDGET],
  ['ticket, tiered, own code', C.unpaidTicketLines(tiered), BUDGET],
  ['no instagram, last card', C.noInstagramClosingLines(s, 'ABC123'), BUDGET],
  ['no instagram, last card, no calendar', C.noInstagramClosingLines({ ...s, hasCalendar: false }), BUDGET],
  ['contact, confirming', [...C.emailPrompt(s), L('> sam@x.test'), ...C.contactConfirmLines({ email: 'sam@x.test' })], BUDGET],
  ['ticket, paid, tiered', C.paidLines({ position: 7, email: 'sam@example.test', tier: { name: 'HONOR SYSTEM — NEEDS BASED', price: 500 } }), BUDGET],
  // Everything at once: the top tier, a camera and its two extra invitations.
  ['ticket, paid, everything', C.paidLines({ position: 7, email: 'sam@example.test', tier: { name: 'PAY IT FORWARD', price: 3500 }, camera: 1500, extraInvites: 2 }), BUDGET],
  ['invite 3, naming', C.inviteStep({ slot: 3, code: 'CCC333', status: 'unused' }, 3), BUDGET - 2],
  ['invite 4, naming', C.inviteStep({ slot: 4, code: 'DDD444', status: 'unused' }, 4), BUDGET - 2],
  ['invite 3, sending', [...C.sentLines('Jo', 2), ...C.inviteStep({ slot: 3, code: 'CCC333', status: 'unused', invitedName: 'Ana' }, 3)], BUDGET + 2],
] as [string, Line[], number][]) {
  test(`card fits: ${name}`, () => {
    const r = rows(lines);
    assert.ok(r <= allowed, `${name} takes ${r} rows, allowed ${allowed}`);
  });
}

// ── no instagram ─────────────────────────────────────────────────────

test('their last card names only the places their link really is', () => {
  const both = text(C.noInstagramClosingLines(SETTINGS.off));
  assert.ok(both.includes('THE CALENDAR INVITE CARRIES IT.'));
  assert.ok(both.includes('IT IS IN YOUR EMAIL TOO.'));
  const noCal = text(C.noInstagramClosingLines({ ...SETTINGS.off, hasCalendar: false }));
  assert.ok(!noCal.some((l) => l.includes('CALENDAR')));
  const noMail = text(C.noInstagramClosingLines(SETTINGS.nomail));
  assert.ok(!noMail.some((l) => l.includes('EMAIL')));
  const neither = text(C.noInstagramClosingLines({ ...SETTINGS.nomail, hasCalendar: false }));
  assert.ok(neither.includes('IT IS THE ONE YOUR INVITE CAME IN.'));
});

test('going without is read back as NONE, with the address', () => {
  assert.deepEqual(words(text(C.contactConfirmLines({ email: 'sam@x.test', noInstagram: true }))).slice(0, 3), [
    'CONFIRM',
    '  EMAIL      SAM@X.TEST',
    '  INSTAGRAM  NONE',
  ]);
  // A handle, if there is one, is what is read back.
  assert.ok(text(C.contactConfirmLines({ instagram: 'sam', noInstagram: true })).includes('  INSTAGRAM  @SAM'));
});

test('their last card makes the calendar the step, not the follow', () => {
  const last = C.noInstagramClosingLines(s, 'ABC123');
  const hrefs = last.flatMap((l) => l.spans).map((sp) => sp.href).filter(Boolean);
  assert.deepEqual(hrefs, ['/api/ical?c=ABC123']);
  const t = text(last);
  assert.deepEqual(t.slice(0, 2), ['LAST STEP: YOUR CODE BACK IN', 'IS SAVED IN THE CALENDAR.']);
  assert.ok(!t.some((l) => l.includes('INSTAGRAM <<')));
  assert.equal(t[t.length - 1], 'SEE YOU IN THE DARK.');
  // So the done card before it does not offer the calendar a second time.
  assert.ok(!text(C.doneLines(s, 'ABC123', 2, true)).includes('>> ADD TO CALENDAR <<'));
  assert.ok(!text(C.finalDoneLines(s, 'ABC123', true)).includes('>> ADD TO CALENDAR <<'));
  assert.ok(text(C.doneLines(s, 'ABC123')).includes('>> ADD TO CALENDAR <<'));
});

// ── declining sends the invite back ──────────────────────────────────

test('a seed, which nobody sent, declines as it always did', () => {
  assert.deepEqual(C.confirmDeclineLines(null), C.CONFIRM_DECLINE);
  assert.deepEqual(C.declinedLines(null), C.DECLINED_LINES);
  assert.deepEqual(C.declinedLines('  '), C.DECLINED_LINES);
});

test('declining an invite someone sent says it goes back to them', () => {
  const confirm = text(C.confirmDeclineLines('Ryan')).join(' ');
  assert.match(confirm, /YOUR INVITE GOES BACK TO RYAN,/);
  // The slot is not lost, so nothing says it is.
  assert.doesNotMatch(confirm, /POOL|FOR ANYONE|BURN/);
  // The big button is the one they came for, by the inviter's name, so a
  // guest who can't make it doesn't tap ACCEPT by mistake. Accepting stays,
  // smaller.
  const acts = C.confirmDeclineLines('Ryan').flatMap((l) => l.spans.filter((x) => x.act));
  assert.deepEqual(acts.map((x) => [x.t, x.act, x.cls ?? '']), [
    ['>> SEND YOUR INVITE BACK TO RYAN <<', 'confirm-decline', 'cta'],
    ['[ACCEPT INSTEAD]', 'accept', ''],
  ]);
});

test('after the no, the one action is sending it back to them by name', () => {
  const lines = C.declinedLines('Ryan');
  const acts = lines.flatMap((l) => l.spans.filter((x) => x.act));
  assert.deepEqual(acts.map((x) => [x.t, x.act, x.cls]), [
    ['>> SEND INVITE BACK TO RYAN <<', 'sendback', 'cta'],
  ]);
});

test('the text sent back is in their voice, with the site link last and nothing of the inviter in it', () => {
  const msg = C.sendBackMessage('https://hyperlink.nyc/');
  const rows = msg.split('\n');
  // The site's own page for an invite that came back, whose preview says so.
  assert.equal(rows[rows.length - 1], 'https://hyperlink.nyc/back');
  assert.equal(C.sendBackMessage('https://hyperlink.nyc').split('\n').pop(), 'https://hyperlink.nyc/back');
  assert.equal((msg.match(/https?:\/\//g) ?? []).length, 1, 'one link, for the preview card');
  assert.doesNotMatch(msg, /[?&]c=|\/n\//, 'no code and no node link');
  assert.equal(msg, msg.toLowerCase(), 'lower case, like the invitation');
});

// ── the inviter, welcomed back ───────────────────────────────────────

test('opening /back on their own phone welcomes them by first name', () => {
  const text = C.welcomeBackLines('alexandria rivera').map(lineText).join(' ');
  assert.match(text, /WELCOME BACK, ALEXANDRIA\./);
  assert.match(text, /GIVE AGAIN/);
  assert.match(C.welcomeBackLines('').map(lineText).join(' '), /WELCOME BACK\./);
});

test('opening /back elsewhere points them to their emailed link, or their code', () => {
  const mail = C.welcomeBackElsewhere({ ...s, guestMail: true }).map(lineText).join(' ');
  assert.match(mail, /YOUR LINK IS IN YOUR EMAIL/);
  assert.match(mail, /ENTER YOUR ACCESS CODE/);
  // No mail configured: nothing promises one.
  const none = C.welcomeBackElsewhere({ ...s, guestMail: false }).map(lineText).join(' ');
  assert.doesNotMatch(none, /EMAIL/);
  assert.match(none, /ENTER YOUR ACCESS CODE/);
});

// ── /back: only the invitation that came back ──────────────────────────

test('nextInvite can be held to one slot', () => {
  const invites: C.Invite[] = [
    { slot: 1, code: 'A', status: 'declined', reissuable: true, returned: true },
    { slot: 2, code: 'B', status: 'unused' },
  ];
  // Left alone, the unsent one comes first.
  assert.equal(C.nextInvite(invites, false)?.slot, 2);
  // Held to the slot that came back, the other is never offered.
  assert.equal(C.nextInvite(invites, false, 1)?.slot, 1);
  assert.equal(C.nextInvite(invites, true, 1), null);
  const sent = invites.map((i) => (i.slot === 1 ? { ...i, status: 'unused' as const, reissuable: false, shared: true } : i));
  assert.equal(C.nextInvite(sent, false, 1), null);
});

test('returnedSlot finds the invitation that came back, even once replaced', () => {
  const unsent: C.Invite = { slot: 1, code: 'A', status: 'unused' };
  assert.equal(C.returnedSlot([unsent], false), null);
  // Declined, waiting on a new code.
  const declined: C.Invite = { slot: 2, code: 'B', status: 'declined', reissuable: true, returned: true };
  assert.equal(C.returnedSlot([unsent, declined], false), 2);
  // The room sealed: nothing can be sent again.
  assert.equal(C.returnedSlot([unsent, declined], true), null);
  // Replaced but not sent yet: still the one to finish.
  const replaced: C.Invite = { slot: 2, code: 'C', status: 'unused', returned: true };
  assert.equal(C.returnedSlot([unsent, replaced], false), 2);
  // Replaced and sent, or taken: nothing waiting.
  assert.equal(C.returnedSlot([unsent, { ...replaced, shared: true }], false), null);
  assert.equal(C.returnedSlot([unsent, { ...replaced, status: 'accepted' }], false), null);
});

test('the /back Done card says who has the invite, not that all are out', () => {
  const lines = C.doneLines(SETTINGS.off, 'ABC234', 2, false, C.resentLines('alex')).map(lineText);
  assert.equal(lines[0], 'ALEX HAS YOUR INVITE NOW.');
  assert.ok(!lines.some((t) => /ARE OUT|EVERY ONE YOU GET/.test(t)));
  assert.equal(lineText(C.resentLines(null)[0]), 'YOUR INVITE IS OUT AGAIN.');
  assert.equal(lineText(C.reopenedLines('maya')[0]), "MAYA'S SPOT IS OPEN AGAIN.");
  // Without a head it is unchanged.
  assert.equal(lineText(C.doneLines(SETTINGS.off, 'ABC234', 2)[0]), 'BOTH INVITATIONS ARE OUT.');
});

test('the send-back message carries its token when it has one', () => {
  const t = 'c'.repeat(32);
  assert.equal(
    C.sendBackMessage('https://hyperlink.nyc/', t).split('\n').pop(),
    `https://hyperlink.nyc/back?t=${t}`
  );
  const end = C.backDoneLines(C.resentLines('alex')).map(lineText);
  assert.equal(end[0], 'ALEX HAS YOUR INVITE NOW.');
  assert.ok(end.some((l) => /YOUR OWN INVITE LINK/.test(l)));
  assert.equal(lineText(C.backNothingLines(true)[0]), 'THE ROOM SEALED — NOTHING LEFT TO SEND.');
});

test('the decision card holds the night itself, above the answer', () => {
  const lines = C.acceptLines(SETTINGS.off).map(lineText);
  const answer = lines.indexOf('[ACCEPT] OR [DECLINE]');
  const date = C.dateLine(SETTINGS.off).map(lineText)[0];
  for (const t of [`HYPERLINK — ${SETTINGS.off.edition}`, SETTINGS.off.hood, ...(date ? [date] : [])]) {
    const at = lines.indexOf(t);
    assert.ok(at >= 0 && at < answer, `${t} is above the answer`);
  }
  // The trace welcomes a named guest, and says neither where nor when.
  const trace = C.nodeRevealLines([], 0, null, undefined, 'Jo').map(lineText);
  assert.ok(trace[trace.length - 1] === '> WELCOME, JO.');
  assert.ok(!trace.includes(SETTINGS.off.hood));
  assert.ok(!C.nodeRevealLines([], 0, null).map(lineText).some((l) => /WELCOME/.test(l)));
});

test('the calendar line says their code is in it only when it is', () => {
  const cal = { ...s, hasCalendar: true };
  assert.deepEqual(text(C.calendarLink(cal, 'ABC123')).slice(0, 2), ['YOUR CODE BACK IN IS SAVED', 'IN THE CALENDAR.']);
  // No code in the link, no code in the event: it only saves the date.
  assert.equal(text(C.calendarLink(cal))[0], 'SAVE THE DATE.');
  assert.ok(!text([...C.calendarLink(cal, 'ABC123'), ...C.calendarLink(cal, 'ABC123', true)]).some((l) => /GREEN/.test(l)));
});

test('the last card says to check spam only where a mail went', () => {
  const said = (mailed: boolean, guestMail: boolean) =>
    JSON.stringify(C.instagramLines({ ...SETTINGS.off, guestMail }, mailed)).includes('CHECK SPAM');
  assert.equal(said(true, true), true);
  assert.equal(said(false, true), false);
  assert.equal(said(true, false), false);
});
