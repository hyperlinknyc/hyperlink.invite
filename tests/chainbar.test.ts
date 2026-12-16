// The chain bar: who sits above a guest, by first name, and how long their
// code has left — and the words the trace and invitation cards build from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import {
  CHAIN_NAMES_SHOWN,
  chainBarFor,
  chainFirstName,
  claimInviteByName,
} from '../lib/invites';
import { CODE_TTL_HOURS } from '../lib/config';
import * as C from '../app/cards';
import { lineText } from '../components/lines';
import { SETTINGS } from './fixtures/scenarios';
import { reset, seed, accept } from './helpers';

/** ALEX (a seed) → RYAN → KERA → an unused code for SAM. */
async function chainToSam() {
  await reset(40);
  let code = await seed();
  const names: [string, string][] = [
    ['ALEX STONE', 'Ryan'],
    ['RYAN PARK', 'Kera'],
    ['KERA BELL', 'Sam'],
  ];
  const positions: number[] = [];
  for (const [guestName, next] of names) {
    const res = await accept(code, guestName);
    positions.push(res.position);
    const child = res.invites[0].code;
    assert.ok((await claimInviteByName(child, next)).ok);
    code = child;
  }
  return { code, positions };
}

// ── names ────────────────────────────────────────────────────────────

test('a first name is what their inviter typed, or the first word on the list', () => {
  assert.equal(chainFirstName('Kera', 'KERA BELL'), 'KERA');
  // What friends call them wins over the list's spelling.
  assert.equal(chainFirstName('Mo', 'MOHAMMED ALI'), 'MO');
  assert.equal(chainFirstName('  mary   kate ', 'MARY KATE OBI'), 'MARY KATE');
  // A seed has no inviter.
  assert.equal(chainFirstName(null, 'Alex Stone'), 'ALEX');
  assert.equal(chainFirstName('', '  Alex  Stone '), 'ALEX');
});

test('the bar names the two people nearest above, and says the chain runs on', async () => {
  const { code, positions } = await chainToSam();
  const bar = await chainBarFor(code);
  assert.equal(CHAIN_NAMES_SHOWN, 2);
  assert.deepEqual(bar.above, [
    { name: 'RYAN', position: positions[1] },
    { name: 'KERA', position: positions[2] },
  ]);
  assert.equal(bar.more, true);
});

test('a short chain names everyone above, and nothing runs on', async () => {
  await reset(40);
  const s = await seed();
  const alex = await accept(s, 'ALEX STONE');
  const bar = await chainBarFor(alex.invites[0].code);
  assert.deepEqual(bar.above, [{ name: 'ALEX', position: alex.position }]);
  assert.equal(bar.more, false);
});

// ── the clock ────────────────────────────────────────────────────────

test('an invitation counts down from its real expiry; a seed has no clock', async () => {
  const { code } = await chainToSam();
  const fresh = (await chainBarFor(code)).expiresIn;
  assert.ok(fresh !== null);
  const full = CODE_TTL_HOURS * 3600;
  assert.ok(fresh! <= full && fresh! > full - 60, `fresh: ${fresh}`);

  // Sent two hours ago: two hours less.
  await q(`UPDATE codes SET created_at = now() - interval '2 hours' WHERE code = $1`, [code]);
  const later = (await chainBarFor(code)).expiresIn!;
  assert.ok(Math.abs(later - (full - 7200)) < 60, `later: ${later}`);

  // A deadline set on the code itself is the one that counts.
  await q(`UPDATE codes SET code_expires_at = now() + interval '90 minutes' WHERE code = $1`, [code]);
  const set = (await chainBarFor(code)).expiresIn!;
  assert.ok(Math.abs(set - 5400) < 60, `set: ${set}`);

  // Past it: zero, never negative.
  await q(`UPDATE codes SET code_expires_at = now() - interval '1 minute' WHERE code = $1`, [code]);
  assert.equal((await chainBarFor(code)).expiresIn, 0);

  // A seed never lapses (expireStaleCodes leaves seeds alone).
  await reset(40);
  const s = await seed();
  assert.deepEqual(await chainBarFor(s), { above: [], more: false, expiresIn: null });
});

test('the countdown reads as a clock, and as days once it is long', () => {
  assert.equal(C.countdown(72 * 3600), '72:00:00');
  assert.equal(C.countdown(69 * 3600 + 41 * 60 + 43.9), '69:41:43');
  assert.equal(C.countdown(59), '00:00:59');
  assert.equal(C.countdown(-5), '00:00:00');
  assert.equal(C.countdown(100 * 3600 + 5), '4D 04H');
});

// ── the cards ────────────────────────────────────────────────────────

test('the trace card draws the chain with names, and still fits a card', () => {
  assert.equal(
    C.chainNamesLine([{ name: 'RYAN' }, { name: 'KERA' }], true),
    '··· ─ RYAN ─ KERA ─ [ YOU ]'
  );
  assert.equal(C.chainNamesLine([{ name: 'ALEX' }], false), 'ALEX ─ [ YOU ]');
  assert.equal(C.chainNamesLine([], false), '[ YOU ] ─ ORIGIN');
  // The longest it can be: two long names and the ···, indented on the card.
  const long = C.chainNamesLine([{ name: 'ALEXANDRIA' }, { name: 'MAXIMILIAN' }], true);
  assert.ok(`  ${long}`.length <= 38, long);

  const card = C.nodeRevealLines([3, 7, 9], 3, 12, {
    above: [{ name: 'RYAN' }, { name: 'KERA' }],
    more: true,
  }).map(lineText);
  assert.ok(card.includes('  ··· ─ RYAN ─ KERA ─ [ YOU ]'), card.join('\n'));
  // Without names (an older node), the numbers as before.
  assert.ok(C.nodeRevealLines([3, 7, 9], 3, 12).map(lineText).includes('  ORIGIN ─ 007 ─ 009 ─ [ YOU ]'));
});

test('the invitation says who saved the spot', () => {
  const text = (ls: ReturnType<typeof C.invitationLines>) => ls.map(lineText);
  const s = SETTINGS.embedded;
  assert.ok(text(C.invitationLines(s, 'Sam', 'KERA')).includes('KERA SAVED YOU A SPOT.'));
  assert.ok(text(C.invitationLines(s, 'Sam')).includes('SOMEONE SAVED YOU A SPOT.'));
  // Not addressed to anyone, but sent by someone: still said.
  assert.ok(text(C.invitationLines(s, null, 'KERA')).includes('KERA SAVED YOU A SPOT.'));
  // A seed's invitation came from nobody.
  assert.ok(!text(C.invitationLines(s, null)).some((t) => t.includes('SAVED YOU A SPOT')));
});

test('a screen reader hears the chain once, without the ticking', () => {
  const bar = {
    above: [{ name: 'RYAN' }, { name: 'KERA' }],
    more: true,
    you: null,
    picks: ['MAYA', null],
    open: 194,
    capacity: 200,
  };
  assert.equal(
    C.chainBarLabel(bar, 69 * 3600 + 50 * 60),
    'Your chain: others before, Ryan, Kera, you, Maya, your pick. 194 of 200 spots left. Your invite expires in about 70 hours.'
  );
  assert.equal(
    C.chainBarLabel({ ...bar, you: 6, more: false }, null),
    'Your chain: Ryan, Kera, you, number 6, Maya, your pick. 194 of 200 spots left.'
  );
});
