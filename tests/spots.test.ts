// What guests are told about the size of the room.
//
// "194 OF 200 SPOTS LEFT" told an early guest the room was empty. So:
//  - the spots-left count (and how many are in) is said only at SHOW LEFT
//    (/admin) or fewer, through spotsLeftShown;
//  - the capacity is shown only beside that count, never alone. Early, next
//    to a seat number, it does the subtraction ("GUEST 06 OF 200"); late,
//    "18 OF 200" says the room is nearly full;
//  - the invite text and the link preview carry no headcount at all: a text
//    sent early is read for days.
// This is display only — the real capacity, the accept gate and the sealed
// room are untouched, and nothing here may change them.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as C from '../app/cards';
import { lineText } from '../components/lines';
import { DEFAULTS } from '../lib/defaults';
import { getSettings, updateSettings } from '../lib/settings';
import { worldState } from '../lib/invites';
import { buildInviteMessage } from '../lib/sms';
import { GET as statusRoute } from '../app/api/status/route';
import { SETTINGS, session } from './fixtures/scenarios';
import { reset } from './helpers';

const text = (ls: ReturnType<typeof C.planLines>) => ls.map(lineText);

test('the count is said at the threshold or under it, and not above', () => {
  assert.equal(C.spotsLeftShown(26, 25), null);
  assert.equal(C.spotsLeftShown(25, 25), 25);
  assert.equal(C.spotsLeftShown(1, 25), 1);
  // Missing (an outage, an old saved session): the seed default.
  assert.equal(DEFAULTS.spotsShownAt, 25);
  assert.equal(C.spotsLeftShown(26, undefined), null);
  assert.equal(C.spotsLeftShown(25, undefined), 25);
  // At or over the capacity: always said.
  assert.equal(C.spotsLeftShown(194, 200), 194);
  // Zero: never, short of a full room.
  assert.equal(C.spotsLeftShown(1, 0), null);
});

test('the plan card gives capacity and spots together, and only once few are left', () => {
  const s = { ...SETTINGS.off, spotsShownAt: 25 };
  const early = text(C.planLines(194, 200, s));
  assert.ok(!early.some((t) => /CAPACITY|SPOTS|200|194/.test(t)), early.join('\n'));
  assert.ok(early.some((t) => t.startsWith('COVER:')));
  assert.ok(text(C.planLines(25, 200, s)).includes('CAPACITY: 200 // SPOTS OPEN: 25'));
  // The final-seat agenda still keys off the real count, shown or not:
  // only the room line differs between the two.
  const noCount = (ls: string[]) => ls.filter((t) => !t.startsWith('CAPACITY:'));
  const hidden = text(C.planLines(1, 200, { ...s, spotsShownAt: 0 }));
  const shown = text(C.planLines(1, 200, s));
  assert.ok(shown.includes('CAPACITY: 200 // SPOTS OPEN: 1'));
  assert.deepEqual(noCount(hidden), noCount(shown));
  assert.notDeepEqual(noCount(hidden), noCount(text(C.planLines(2, 200, s))));
});

test('a guest keeps their number; OF the capacity only once few are behind them', () => {
  const at = (seat: number, settings: C.Settings = { ...SETTINGS.off, spotsShownAt: 25 }) =>
    session({ seat, position: seat, capacity: 200, settings });
  const early = C.payoffLines(at(6)).map(lineText);
  assert.ok(early.includes('GUEST 06'), early.join('\n'));
  assert.ok(!early.some((t) => /200|194|REMAIN BEHIND/.test(t)));

  const late = C.payoffLines(at(180)).map(lineText);
  assert.ok(late.includes('GUEST 180 OF 200 — 20 SPOTS REMAIN BEHIND YOU'), late.join('\n'));

  // A session saved before the setting existed falls back to the default.
  assert.ok(C.payoffLines(at(6, SETTINGS.off), true).map(lineText).includes('GUEST 06'));
});

test('the trace leaves out the node count while the room is still mostly empty', () => {
  const hidden = C.nodeRevealLines([3, 7], 2, null).map(lineText);
  assert.ok(!hidden.some((t) => t.includes('NETWORK')), hidden.join('\n'));
  assert.ok(hidden.some((t) => t.includes('DEPTH')));
  const shown = C.nodeRevealLines([3, 7], 2, 175).map(lineText);
  assert.ok(shown.includes('  NETWORK      175 NODES ACTIVE'));
});

test('a screen reader hears no room size while the count is hidden', () => {
  const bar = { above: [{ name: 'RYAN' }], more: false, you: null, picks: [null, null], open: null, capacity: 200 };
  assert.equal(C.chainBarLabel(bar, null), 'Your chain: Ryan, you, your pick, your pick.');
  assert.equal(
    C.chainBarLabel({ ...bar, open: 18 }, null),
    'Your chain: Ryan, you, your pick, your pick. 18 of 200 spots left.'
  );
});

test('the invite text names the neighbourhood and no headcount', () => {
  for (const fromHost of [true, false]) {
    const msg = buildInviteMessage({
      code: 'ABC123',
      origin: 'https://x.test',
      fromHost,
      hood: 'EAST WILLIAMSBURG, BROOKLYN',
    });
    assert.match(msg, /one room in east williamsburg, brooklyn\./);
    assert.doesNotMatch(msg, /people,|\b\d+ people\b|capacity/i);
    // The link is still the last line: iOS drops the preview otherwise.
    assert.ok(msg.trimEnd().endsWith('https://x.test/?c=ABC123'));
  }
});

// ── the setting ──────────────────────────────────────────────────────────

test('SHOW LEFT starts at 25, is edited in admin, and refuses nonsense', async () => {
  await reset(200);
  assert.equal((await getSettings()).spotsShownAt, 25);

  assert.ok((await updateSettings({ spotsShownAt: '50' })).ok);
  assert.equal((await getSettings()).spotsShownAt, 50);
  assert.ok((await updateSettings({ spotsShownAt: 0 })).ok);
  assert.equal((await getSettings()).spotsShownAt, 0);

  // Blank is refused, not read as zero: clearing the field by accident must
  // not hide the count for good.
  for (const bad of ['', ' ', -1, 2.5, 10001, 'many']) {
    const res = await updateSettings({ spotsShownAt: bad });
    assert.equal(res.ok, false, JSON.stringify(bad));
  }
  assert.equal((await getSettings()).spotsShownAt, 0);
  assert.ok((await updateSettings({ spotsShownAt: 25 })).ok);
});

test('the boot payload carries the threshold, and the real capacity is untouched', async () => {
  await reset(200);
  assert.ok((await updateSettings({ spotsShownAt: 25 })).ok);
  const body = await (await statusRoute(new Request('https://x.test/api/status'))).json();
  assert.equal(body.settings.spotsShownAt, 25);
  // The setting is display only: the accept gate still reads the real cap.
  const state = await worldState();
  assert.equal(state.capacity, 200);
  assert.equal(state.remaining, 200);
  assert.equal(state.full, false);
});
