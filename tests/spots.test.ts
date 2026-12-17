// The spots-left count, said only once it is low.
//
// "194 OF 200 SPOTS LEFT" told an early guest the room was empty. Now every
// place a guest could read how many are left (or how many are in) asks
// spotsLeftShown first, and says it only at SHOW LEFT (/admin) or fewer. The
// capacity itself is still said wherever it was: a room for 200 sells. This
// is display only — the real capacity, the accept gate and the sealed room
// are untouched, and nothing here may change them.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import * as C from '../app/cards';
import { lineText } from '../components/lines';
import { DEFAULTS } from '../lib/defaults';
import { getSettings, updateSettings } from '../lib/settings';
import { worldState } from '../lib/invites';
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
  // At or over the capacity: always said, as before this setting existed.
  assert.equal(C.spotsLeftShown(194, 200), 194);
  // Zero: never, short of a full room.
  assert.equal(C.spotsLeftShown(1, 0), null);
});

test('the plan card keeps the capacity and drops SPOTS OPEN while it is high', () => {
  const s = { ...SETTINGS.off, spotsShownAt: 25 };
  assert.ok(text(C.planLines(194, 200, s)).includes('CAPACITY: 200'));
  assert.ok(!text(C.planLines(194, 200, s)).some((t) => t.includes('SPOTS OPEN')));
  assert.ok(text(C.planLines(25, 200, s)).includes('CAPACITY: 200 // SPOTS OPEN: 25'));
  // The final-seat agenda still keys off the real count, shown or not:
  // only the capacity line differs between the two.
  const noCount = (ls: string[]) => ls.filter((t) => !t.startsWith('CAPACITY:'));
  const hidden = text(C.planLines(1, 200, { ...s, spotsShownAt: 0 }));
  const shown = text(C.planLines(1, 200, s));
  assert.ok(hidden.includes('CAPACITY: 200'));
  assert.ok(shown.includes('CAPACITY: 200 // SPOTS OPEN: 1'));
  assert.deepEqual(noCount(hidden), noCount(shown));
  assert.notDeepEqual(noCount(hidden), noCount(text(C.planLines(2, 200, s))));
});

test('a guest keeps their number; the count behind them waits until it is few', () => {
  const early = session({ seat: 6, position: 6, capacity: 200, settings: { ...SETTINGS.off, spotsShownAt: 25 } });
  const lines = C.payoffLines(early).map(lineText);
  assert.ok(lines.includes('GUEST 06 OF 200'), lines.join('\n'));
  assert.ok(!lines.some((t) => t.includes('REMAIN BEHIND')));

  const late = session({ seat: 180, position: 180, capacity: 200, settings: { ...SETTINGS.off, spotsShownAt: 25 } });
  assert.ok(C.payoffLines(late).map(lineText).includes('GUEST 180 OF 200 — 20 SPOTS REMAIN BEHIND YOU'));

  // A session saved before the setting existed falls back to the default.
  const old = session({ seat: 6, position: 6, capacity: 200, settings: SETTINGS.off });
  assert.ok(C.payoffLines(old, true).map(lineText).includes('GUEST 06 OF 200'));
});

test('the trace leaves out the node count while the room is still mostly empty', () => {
  const hidden = C.nodeRevealLines([3, 7], 2, null).map(lineText);
  assert.ok(!hidden.some((t) => t.includes('NETWORK')), hidden.join('\n'));
  assert.ok(hidden.some((t) => t.includes('DEPTH')));
  const shown = C.nodeRevealLines([3, 7], 2, 175).map(lineText);
  assert.ok(shown.includes('  NETWORK      175 NODES ACTIVE'));
});

test('a screen reader hears the capacity alone while the count is hidden', () => {
  const bar = { above: [{ name: 'RYAN' }], more: false, you: null, picks: [null, null], open: null, capacity: 200 };
  assert.equal(
    C.chainBarLabel(bar, null),
    'Your chain: Ryan, you, your pick, your pick. Capacity 200.'
  );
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
  const body = await (await statusRoute()).json();
  assert.equal(body.settings.spotsShownAt, 25);
  assert.equal(body.capacity, 200);
  assert.equal(body.spotsRemaining, 200);
  // The setting is display only: the accept gate still reads the real cap.
  const state = await worldState();
  assert.equal(state.capacity, 200);
  assert.equal(state.full, false);
});
