// The chain bar's motion rules (components/chainMotion.ts): which step the
// guest just took, how charged the chain is, which stretch of it is live,
// and where each spark runs. The drawing itself is in the browser; these are
// the decisions it is drawn from.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BEAT_MS,
  chainEvent,
  chargeOf,
  heldBack,
  liveSpan,
  nodeIndex,
  sparkPath,
} from '../components/chainMotion';
import type { ChainBar } from '../components/lines';

const BLUE = { name: 'BLUE', hex: '#4a90d9' } as unknown as NonNullable<ChainBar['lit']>;

/** RYAN and KERA above, the chain running on above them, two picks. */
function bar(over: Partial<ChainBar> = {}): ChainBar {
  return {
    above: [
      { name: 'RYAN', position: 4 },
      { name: 'KERA', position: 9 },
    ],
    more: true,
    you: null,
    deadline: null,
    picks: [null, null],
    open: null,
    capacity: 120,
    lit: null,
    paid: false,
    ...over,
  };
}

// ── charge ───────────────────────────────────────────────────────────

test('the chain gets hotter with each step, and the colour tops it', () => {
  assert.equal(chargeOf(bar()), 'open');
  assert.equal(chargeOf(bar({ you: 23 })), 'in');
  assert.equal(chargeOf(bar({ you: 23, picks: ['Maya', null] })), 'naming');
  assert.equal(chargeOf(bar({ you: 23, picks: ['Maya', 'Jordan'] })), 'linked');
  assert.equal(chargeOf(bar({ you: 23, picks: ['Maya', 'Jordan'], paid: true })), 'paid');
  assert.equal(chargeOf(bar({ you: 23, picks: ['Maya', 'Jordan'], paid: true, lit: BLUE })), 'lit');
});

test('the final seat brings nobody, so accepting is already a whole chain', () => {
  assert.equal(chargeOf(bar({ you: 120, picks: [] })), 'linked');
});

test('the beat stays once paid, even while an extra invitation is named', () => {
  assert.equal(chargeOf(bar({ you: 23, picks: ['Maya', 'Jordan', null], paid: true })), 'paid');
});

test('where nothing is sold, paid is absent and reads as unpaid', () => {
  const b = bar({ you: 23, picks: ['Maya', 'Jordan'] });
  delete b.paid;
  assert.equal(chargeOf(b), 'linked');
});

test('the beat is 124 a minute', () => {
  assert.ok(Math.abs(BEAT_MS - 483.871) < 0.001);
});

// ── events ───────────────────────────────────────────────────────────

test('the bar arrives only on an open invitation', () => {
  assert.deepEqual(chainEvent(null, bar()), { kind: 'arrive' });
  // Mounting on a later state is a page coming back, not a step taken.
  assert.equal(chainEvent(null, bar({ you: 23 })), null);
  assert.equal(chainEvent(null, bar({ you: 23, lit: BLUE })), null);
});

test('each step the guest takes is one event', () => {
  const open = bar();
  const joined = bar({ you: 23 });
  const one = bar({ you: 23, picks: ['Maya', null] });
  const two = bar({ you: 23, picks: ['Maya', 'Jordan'] });
  const paid = bar({ you: 23, picks: ['Maya', 'Jordan'], paid: true });
  const extra = bar({ you: 23, picks: ['Maya', 'Jordan', null], paid: true });
  const lit = bar({ you: 23, picks: ['Maya', 'Jordan', null], paid: true, lit: BLUE });
  assert.deepEqual(chainEvent(open, joined), { kind: 'join' });
  assert.deepEqual(chainEvent(joined, one), { kind: 'name', pick: 0, last: false });
  assert.deepEqual(chainEvent(one, two), { kind: 'name', pick: 1, last: true });
  assert.deepEqual(chainEvent(two, paid), { kind: 'paid' });
  assert.deepEqual(chainEvent(paid, extra), { kind: 'grow', pick: 2 });
  assert.deepEqual(chainEvent(extra, lit), { kind: 'lit' });
});

test('a bar that changed nothing the guest did plays nothing', () => {
  // The page re-sets the bar on every save, and the spots count moves on
  // its own: neither is a step.
  assert.equal(chainEvent(bar({ you: 23 }), bar({ you: 23 })), null);
  assert.equal(chainEvent(bar({ you: 23 }), bar({ you: 23, open: 12 })), null);
});

test('naming the second before the first still closes the chain', () => {
  const ev = chainEvent(bar({ you: 23, picks: [null, 'Jordan'] }), bar({ you: 23, picks: ['Maya', 'Jordan'] }));
  assert.deepEqual(ev, { kind: 'name', pick: 0, last: true });
});

// ── what waits for the spark ─────────────────────────────────────────

test('a change is held back until its spark lands', () => {
  const after = bar({ you: 23, picks: ['Maya', 'Jordan'] });
  assert.deepEqual(heldBack({ kind: 'join' }, after), { you: null });
  assert.deepEqual(heldBack({ kind: 'paid' }, after), { paid: false });
  assert.deepEqual(heldBack({ kind: 'name', pick: 1, last: true }, after), { picks: ['Maya', null] });
  // These change nothing on arrival.
  assert.equal(heldBack({ kind: 'arrive' }, after), null);
  assert.equal(heldBack({ kind: 'grow', pick: 2 }, after), null);
  assert.equal(heldBack({ kind: 'lit' }, after), null);
});

// ── where things run ─────────────────────────────────────────────────

test('nodes are counted as drawn: the dots, those above, you, your picks', () => {
  const b = bar();
  assert.equal(nodeIndex(b, 'you'), 3);
  assert.equal(nodeIndex(b, { pick: 1 }), 5);
  assert.equal(nodeIndex(bar({ more: false, above: [] }), 'you'), 0);
});

test('sparks come down from the top, out to a first name, and the last runs the chain', () => {
  const b = bar({ you: 23 });
  assert.deepEqual(sparkPath({ kind: 'arrive' }, b), { from: 0, to: 3 });
  assert.deepEqual(sparkPath({ kind: 'join' }, b), { from: 0, to: 3 });
  assert.deepEqual(sparkPath({ kind: 'name', pick: 0, last: false }, b), { from: 3, to: 4 });
  assert.deepEqual(sparkPath({ kind: 'name', pick: 1, last: true }, b), { from: 0, to: 5 });
  assert.deepEqual(sparkPath({ kind: 'lit' }, b), { from: 0, to: 5 });
  // Paying is a slam, on the spot.
  assert.deepEqual(sparkPath({ kind: 'paid' }, b), { from: 3, to: 3 });
});

test('the live stretch runs from the inviter to you, then out to each name, then the whole chain', () => {
  assert.equal(liveSpan(bar()), null);
  assert.deepEqual(liveSpan(bar({ you: 23 })), { from: 2, to: 3 });
  assert.deepEqual(liveSpan(bar({ you: 23, picks: ['Maya', null] })), { from: 2, to: 4 });
  assert.deepEqual(liveSpan(bar({ you: 23, picks: ['Maya', 'Jordan'] })), { from: 0, to: 5 });
  assert.deepEqual(liveSpan(bar({ you: 23, picks: ['Maya', 'Jordan'], paid: true })), { from: 0, to: 5 });
});

test('a seed has nobody above, so the first stretch reaches out to their first pick', () => {
  const seed = { above: [], more: false };
  assert.deepEqual(liveSpan(bar({ ...seed, you: 1 })), { from: 0, to: 1 });
  assert.deepEqual(liveSpan(bar({ ...seed, you: 1, picks: ['Maya', 'Jordan'] })), { from: 0, to: 2 });
  // A seed who took the final seat is a chain of one: nothing to run along.
  assert.equal(liveSpan(bar({ ...seed, you: 1, picks: [] })), null);
});

// ── the invite's colour ──────────────────────────────────────────────

test("the invite's moving colour is the chain palette, all of it and nothing else", async () => {
  const { readFileSync } = await import('node:fs');
  const { CHAIN_PALETTE } = await import('../lib/config');
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
  const palette = new Set(CHAIN_PALETTE.map((c) => c.hex.toLowerCase()));
  for (const name of ['cb-hue', 'cb-hue-bars']) {
    const body = new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`).exec(css)?.[1];
    assert.ok(body, `@keyframes ${name} is in globals.css`);
    const shown = new Set([...body.matchAll(/--cb-hue:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1].toLowerCase()));
    // A colour no chain has would mislead; one left out would be a tell.
    assert.deepEqual([...shown].sort(), [...palette].sort(), name);
  }
});
