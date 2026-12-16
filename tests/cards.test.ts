// The copy, checked as cards. Two promises are kept here:
//
//  1. Splitting the terminal into cards changed no words except the ones
//     agreed: KEEP READING and the (NEXT STEPS) footers deleted, rule 5 moved
//     onto the decline confirmation, the address wording for ticketholders,
//     and the demo banner taken off the cards (the screen's amber outline and
//     a pinned banner mark the sandbox instead), and the two buttons put on
//     one line (the warning on the next) now the swipe is the answer and the buttons are
//     the quiet way in. Everything else is checked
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

/** The old copy with exactly the agreed changes applied. */
function agreed(old: string[], tickets: boolean): string[] {
  const gone = new Set([KEEP_READING, ...RULE_5, ...BANNER, ...NEXT_STEPS]);
  const out = words(old)
    .filter((t) => !gone.has(t))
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

/** Agreed since: the goodbye moved from the colour card to the end of the
 *  Instagram card, and both cards say a step is left, because guests read
 *  SEE YOU IN THE DARK as the end and closed the page before Instagram. */
function lastStep(old: string[]): string[] {
  const out = old.filter((t) => t !== 'SEE YOU IN THE DARK.');
  const label = out.findIndex((t) => t.startsWith('// ') && t.endsWith(' CHAIN'));
  if (label >= 0) out.splice(label + 1, 0, 'ONE LAST STEP ›');
  const tap = out.indexOf('TAP THE GREEN LINK TO FOLLOW');
  if (tap >= 0) out[tap] = 'LAST STEP: TAP THE GREEN LINK';
  const cal = out.indexOf('>> ADD TO CALENDAR <<');
  if (cal >= 0) out.splice(cal, 0, 'SAVE THE DATE: TAP THE GREEN LINK');
  return [...out, 'SEE YOU IN THE DARK.'];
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
            ...C.invitationLines(s, named),
            ...C.planLines(spots, 40, s),
            ...C.rules12Lines(),
            ...C.rules34Lines(),
            ...C.acceptLines(),
          ];
          assert.deepEqual(words(text(now)), agreed(old, tickets));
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
    assert.deepEqual(words(text(C.instagramNote(s))), agreed(before[`ig.${key}`], tickets));
    if (tickets) {
      const all = [...text(C.ticketLines(s)), ...text(C.instagramNote(s))].join(' ');
      assert.match(all, /TICKETHOLDERS/);
      assert.doesNotMatch(all, /PEOPLE WE APPROVED/);
    }
  });

  test(`closing cards keep the copy, in order (${key})`, () => {
    const cards = [
      ...C.doneLines(s),
      ...C.signOff(CHAIN, false),
      ...C.instagramLines(s),
    ];
    assert.deepEqual(words(text(cards)), lastStep(agreed(before[`after.${key}`], tickets)));

    // Paid: the confirmation moved up onto the ticket card, so the same
    // lines arrive in a different order.
    const paid = [
      ...C.paidLines({ position: 7, email: 'sam@x.test' }),
      ...cards,
    ];
    assert.deepEqual(
      [...words(text(paid))].sort(),
      [...lastStep(agreed(before[`after.${key}.paid`], tickets))].sort()
    );
  });

  test(`final seat keeps the copy across its cards (${key})`, () => {
    for (const restored of [false, true]) {
      const sess = session({ invites: [], settings: s });
      const cards = [
        ...C.payoffLines(sess, restored),
        ...C.finalDoneLines(s),
        ...C.signOff(CHAIN, false),
        ...C.instagramLines(s),
      ];
      assert.deepEqual(
        words(text(cards)),
        lastStep(agreed(before[`final.${key}${restored ? '.restored' : ''}`], tickets))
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
  const deck = text([...C.rules12Lines(), ...C.rules34Lines(), ...C.acceptLines()]).join(' ');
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

/** Rows a card takes at 360px: wrapped lines count twice, the mark as five. */
function rows(lines: Line[]): number {
  return C.trimBlank(lines)
    .filter((l) => !l.wait)
    .reduce((n, l) => n + (l.logo ? LOGO_ROWS : Math.max(1, Math.ceil(lineText(l).length / COLS))), 0);
}

const s = SETTINGS.embedded;
const inv = { slot: 1, code: 'AAA111', status: 'unused' as const };
const named = { ...inv, invitedName: 'Jo' };

/** Every card, by name, with the rows it is allowed. */
const CARDS: [string, Line[], number][] = [
  ['code', C.accessPrompt(s), BUDGET - 2], // an input line and an error below
  ['trace', C.nodeRevealLines([1, 4, 9], 3, 120), BUDGET],
  ['invitation', C.invitationLines(s, null), BUDGET],
  ['invitation, named', C.invitationLines(s, 'Jo'), BUDGET],
  ['plan', C.planLines(12, 40, s), BUDGET],
  ['rules 1–2', C.rules12Lines(), BUDGET],
  ['rules 3–4', C.rules34Lines(), BUDGET],
  ['accept', C.acceptLines(), BUDGET],
  ['confirm decline', C.CONFIRM_DECLINE, BUDGET],
  ['declined', C.DECLINED_LINES, BUDGET + 1],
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
  ['ticket, link', C.ticketLines(SETTINGS.link), BUDGET],
  ['ticket, paid', C.paidLines({ position: 7, email: 'sam@example.test' }), BUDGET],
  // Known: the invitation board sits on top of this one, as agreed, and the
  // calendar link has its instruction above it since guests skipped it.
  ['done', [...C.inviteSummary([{ ...named, shared: true }, { ...inv, slot: 2, invitedName: 'Ana', shared: true }]), ...C.doneLines(s)], BUDGET + 3],
  ['final done', C.finalDoneLines(s), BUDGET],
  ['chain', C.signOff(CHAIN, false), BUDGET],
  // Known: one over. The goodbye closes this card now, so it is not
  // mistaken for the end one card early.
  ['instagram', C.instagramLines(s), BUDGET + 1],
  ['instagram, no mail', C.instagramLines(SETTINGS.ticketsNomail), BUDGET + 2],
  ['address, open', C.addressLines({ state: 'open', address: '123 MAIN ST\nBROOKLYN' }), BUDGET],
  ['full', C.FULL_LINES, BUDGET],
  ['dead', [...C.DEAD_LINES, ...C.accessPrompt(s)], BUDGET - 1],
  ['verify', C.VERIFY_PROMPT, BUDGET - 2],
  ['claim name', C.CLAIM_NAME_PROMPT, BUDGET - 2],
];

for (const [name, lines, allowed] of CARDS) {
  test(`card fits: ${name}`, () => {
    const r = rows(lines);
    assert.ok(r <= allowed, `${name} takes ${r} rows, allowed ${allowed}`);
  });
}

test('the step plan is unchanged by the cards', () => {
  assert.equal(C.stepPlan(false, false).length, 5);
  assert.equal(C.stepPlan(false, true).length, 6);
  assert.equal(C.stepPlan(true, false).length, 4);
  assert.equal(C.stepNumber('follow', false, true), 6);
});

test('a card has no blank edges', () => {
  assert.deepEqual(text(C.trimBlank(C.emailPrompt(SETTINGS.off))), ['THIS IS HOW YOU GET BACK IN.']);
});
