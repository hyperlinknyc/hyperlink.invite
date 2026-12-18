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
//     but not the rest of the line. Everything else is checked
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

/** The contact step's agenda line, before → after: it asks for the handle too. */
const EMAIL_STEP: [string, string] = ['LEAVE AN EMAIL', 'LEAVE YOUR EMAIL + INSTAGRAM'];

/** The guest-number line, before → after, for the fixture's 33 left of 40:
 *  over the default SHOW LEFT of 25, so the count behind them goes, and the
 *  capacity with it. (The plan card's 12 and 1 left are under it: unchanged.) */
const QUIET_SEAT = /^(GUEST \d+) OF \d+ — \d+ SPOTS REMAIN BEHIND YOU$/;

/** The old copy with exactly the agreed changes applied. */
function agreed(old: string[], tickets: boolean): string[] {
  const gone = new Set([KEEP_READING, ...RULE_5, ...BANNER, ...NEXT_STEPS]);
  const out = words(old)
    .filter((t) => !gone.has(t))
    .map((t) => t.replace(QUIET_SEAT, '$1'))
    .map((t) => (t.endsWith(EMAIL_STEP[0]) ? t.slice(0, -EMAIL_STEP[0].length) + EMAIL_STEP[1] : t))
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
  ['code', C.accessPrompt(s), BUDGET - 2], // an input line and an error below
  ['trace', C.nodeRevealLines([1, 4, 9], 3, 120), BUDGET],
  [
    'trace, by name',
    C.nodeRevealLines([1, 4, 9], 3, 120, {
      above: [{ name: 'ALEXANDRIA' }, { name: 'MAXIMILIAN' }],
      more: true,
    }),
    BUDGET,
  ],
  ['invitation', C.invitationLines(s, null), BUDGET],
  ['invitation, named', C.invitationLines(s, 'Jo'), BUDGET],
  ['invitation, named and sent by', C.invitationLines(s, 'Jo', 'ALEXANDRIA'), BUDGET],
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
  ['chain, named', C.signOff(CHAIN, false, undefined, 'Alexandria Rivera-Samuels', true), BUDGET],
  // Known: over. The QR code is the card; a code small enough to fit the
  // budget is one a door scanner struggles with in the dark. The chain bar
  // is above it, so the colour still reads with the card scrolled.
  ['ticket', C.ticketCardLines(TICKET, { name: 'Alexandria Rivera', chain: CHAIN }), BUDGET + 6],
  ['ticket, on its own', C.ticketCardLines(TICKET, { name: 'Sam', chain: CHAIN }, 'alone'), BUDGET + 4],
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

test('a card has no blank edges', () => {
  assert.deepEqual(text(C.trimBlank(C.emailPrompt(SETTINGS.off))), [
    'THIS IS HOW YOU GET BACK IN.',
    'THEN YOUR INSTAGRAM HANDLE.',
  ]);
});

// ── buttons, not swipes ──────────────────────────────────────────────

/** Every tappable span on a set of lines, by action. */
const acts = (ls: Line[]) =>
  Object.fromEntries(ls.flatMap((l) => l.spans).filter((sp) => sp.act).map((sp) => [sp.act, sp.cls]));

test('every decision is a button you can see', () => {
  // The lit one is the thing to do; the other choice is framed, not hidden.
  assert.deepEqual(acts(C.acceptLines()), { accept: 'cta', decline: 'btn2' });
  assert.deepEqual(acts(C.inviteeConfirmLines('Jo')), { 'invitee-confirm': 'cta', 'invitee-retype': 'btn2' });
  assert.deepEqual(acts(C.contactConfirmLines({ email: 'a@b.co', instagram: 'jo' })), {
    'email-confirm': 'cta',
    'email-retype': 'btn2',
  });
  // Nothing is left styled as the swipe's quiet fallback.
  const all = [
    ...C.acceptLines(),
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

test('the contact card says the handle is coming, and why it is asked', () => {
  for (const s of Object.values(SETTINGS)) {
    assert.ok(text(C.emailPrompt(s)).includes('THEN YOUR INSTAGRAM HANDLE.'));
  }
  assert.match(text(C.INSTAGRAM_ASK).join(' '), /PRIVATE ACCOUNT — THIS LETS YOU IN\./);
  assert.equal(C.stepPlan(false, false)[2].label, 'LEAVE YOUR EMAIL + INSTAGRAM');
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
});

test('the extra invitation says where it came from; the first two do not', () => {
  const extra = text(C.inviteStep({ slot: 3, code: 'CCC333', status: 'unused' }, 3));
  assert.equal(extra[0], 'INVITE 3 OF 3');
  assert.ok(extra.includes('THE EXTRA ONE YOUR TICKET EARNED.'));
  assert.ok(!text(C.inviteStep({ slot: 2, code: 'BBB222', status: 'unused' }, 3)).some((x) => x.includes('EXTRA')));
});

test('the done card counts what was sent', () => {
  assert.equal(text(C.doneLines(s))[0], 'BOTH INVITATIONS ARE OUT.');
  assert.equal(text(C.doneLines(s, undefined, 2))[0], 'BOTH INVITATIONS ARE OUT.');
  assert.equal(text(C.doneLines(s, undefined, 3))[0], 'ALL THREE INVITATIONS ARE OUT.');
  assert.equal(text(C.doneLines(s, undefined, 1))[0], 'YOUR INVITATION IS OUT.');
});

test('a paid tiered ticket says which tier', () => {
  const t = text(C.paidLines({ position: 7, email: 'a@b.co', tier: { name: 'SUGGESTED', price: 2500 } }));
  assert.ok(t.includes('  SUGGESTED · $25'));
});

for (const [name, lines, allowed] of [
  ['ticket, tiered', C.ticketLines(tiered), BUDGET],
  ['ticket, tiered, own code', C.unpaidTicketLines(tiered), BUDGET],
  ['instagram, on return', [...C.resumeInstagramLead('Rivera Sam'), ...C.INSTAGRAM_ASK, ...C.NO_INSTAGRAM_OFFER], BUDGET - 2],
  // The input line sits under the offer.
  ['contact, asking the handle', [...C.emailPrompt(s), L('> sam@x.test'), ...C.INSTAGRAM_ASK, ...C.NO_INSTAGRAM_OFFER], BUDGET - 1],
  ['contact, confirming no instagram', [...C.emailPrompt(s), L('> sam@x.test'), ...C.contactConfirmLines({ email: 'sam@x.test', noInstagram: true })], BUDGET],
  // Known: one over with a ticket and a calendar both on. The ticket line
  // keeps the address promise true, and the calendar line says where the
  // link is; neither can go.
  ['no instagram', C.noInstagramLines(s), BUDGET + 1],
  ['no instagram, no ticket', C.noInstagramLines(SETTINGS.off), BUDGET],
  ['no instagram, last card', C.noInstagramClosingLines(s, 'ABC123'), BUDGET],
  ['no instagram, last card, no calendar', C.noInstagramClosingLines({ ...s, hasCalendar: false }), BUDGET],
  ['contact, confirming', [...C.emailPrompt(s), L('> sam@x.test'), ...C.INSTAGRAM_ASK, L('> @sam'), ...C.contactConfirmLines({ email: 'sam@x.test', instagram: 'sam' })], BUDGET + 4],
  ['ticket, paid, tiered', C.paidLines({ position: 7, email: 'sam@example.test', tier: { name: 'HONOR SYSTEM — NEEDS BASED', price: 500 } }), BUDGET],
  // Everything at once: the top tier, a camera and the extra invitation.
  ['ticket, paid, everything', C.paidLines({ position: 7, email: 'sam@example.test', tier: { name: 'PAY IT FORWARD', price: 3500 }, camera: 1500, extraInvites: 1 }), BUDGET],
  ['invite 3, naming', C.inviteStep({ slot: 3, code: 'CCC333', status: 'unused' }, 3), BUDGET - 2],
  ['invite 3, sending', [...C.sentLines('Jo', 2), ...C.inviteStep({ slot: 3, code: 'CCC333', status: 'unused', invitedName: 'Ana' }, 3)], BUDGET + 2],
] as [string, Line[], number][]) {
  test(`card fits: ${name}`, () => {
    const r = rows(lines);
    assert.ok(r <= allowed, `${name} takes ${r} rows, allowed ${allowed}`);
  });
}

// ── no instagram ─────────────────────────────────────────────────────

test('the way past the handle prompt is quiet: grey, unbracketed, no "Instagram"', () => {
  assert.deepEqual(acts(C.NO_INSTAGRAM_OFFER), { 'no-instagram': 'quiet' });
  assert.deepEqual(words(text(C.NO_INSTAGRAM_OFFER)), ['NO ACCOUNT?']);
  // The ask itself offers no way out: the offer prints under it only after
  // the prompt has sat empty (app/page.tsx), and goes with the echo.
  assert.deepEqual(acts(C.INSTAGRAM_ASK), {});
});

test('the handle is sold before it is asked for', () => {
  const t = words(text(C.INSTAGRAM_ASK)).join(' ');
  assert.match(t, /THE DJ AND THE ADDRESS DROP ON OUR/);
  assert.match(t, /PRIVATE ACCOUNT/);
});

test('the no-account card asks for confirmation and lights only ADD MY HANDLE', () => {
  const ls = C.noInstagramLines(s);
  const t = text(ls);
  assert.deepEqual(t.slice(0, 2), ['ARE YOU SURE YOU WANT TO', 'OPT OUT OF INSTAGRAM?']);
  assert.ok(t.includes("THE DJ REVEAL AND THE NIGHT'S PHOTOS"));
  assert.ok(t.includes('ARE ONLY POSTED ON INSTAGRAM.'));
  // One lit button, and it is the handle. Going without is a quiet link.
  assert.deepEqual(acts(ls), { 'no-ig-back': 'cta', 'no-ig-confirm': 'quiet' });
  const at = (a: string) => ls.findIndex((l) => l.spans.some((sp) => sp.act === a));
  assert.ok(at('no-ig-back') < at('no-ig-confirm'), 'the handle comes first');
  // No other way to have an account is offered, and making one is never suggested.
  assert.ok(!t.some((l) => /ANY ACCOUNT|PRIVATE ONE|MAIN ONE|TAKES A|MAKE|CREATE|SIGN UP/.test(l)), 'no out, no nudge');
  for (const line of t) assert.ok(line.length <= 38, line);
});

test('going without is said as something they do, with the link and the ticket where they apply', () => {
  const free = text(C.noInstagramLines(SETTINGS.off));
  assert.ok(free.includes('WITHOUT ONE, OPEN YOUR INVITE LINK'));
  assert.ok(free.includes('48 HOURS BEFORE TO SEE THE ADDRESS.'));
  assert.ok(free.includes('THE LINK IS IN THE CALENDAR INVITE.'));
  assert.ok(!free.some((l) => l.includes('TICKET')));
  // The address waits for the ticket on a ticketed night.
  assert.ok(text(C.noInstagramLines(SETTINGS.embedded)).includes('ONCE YOUR TICKET IS PAID.'));
  // No calendar, no claim that the link is in one.
  assert.ok(!text(C.noInstagramLines({ ...SETTINGS.off, hasCalendar: false })).some((l) => l.includes('CALENDAR')));
});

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
  assert.equal(t[0], 'LAST STEP: TAP THE GREEN LINK');
  assert.ok(!t.some((l) => l.includes('INSTAGRAM <<')));
  assert.equal(t[t.length - 1], 'SEE YOU IN THE DARK.');
  // So the done card before it does not offer the calendar a second time.
  assert.ok(!text(C.doneLines(s, 'ABC123', 2, true)).includes('>> ADD TO CALENDAR <<'));
  assert.ok(!text(C.finalDoneLines(s, 'ABC123', true)).includes('>> ADD TO CALENDAR <<'));
  assert.ok(text(C.doneLines(s, 'ABC123')).includes('>> ADD TO CALENDAR <<'));
});
