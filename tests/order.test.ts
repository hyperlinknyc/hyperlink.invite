// The order summary above PAY: what is about to be charged, line by line.
//
// What matters: the total shown is always the intent's own amount, and the
// lines appear only when they add up to it — never a list of items that
// disagrees with the number on the button.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { orderSummary, perkLine } from '../lib/tierMath';

test('one plain ticket: one line, and the total is the charge', () => {
  assert.deepEqual(orderSummary({ ticket: 2000, camera: 0, total: 2000 }), {
    lines: [{ label: 'TICKET', amount: 2000 }],
    total: 2000,
  });
});

test('a tier names itself under the ticket, and the camera gets its own line', () => {
  assert.deepEqual(
    orderSummary({ tier: 'SUGGESTED', ticket: 2500, camera: 1500, total: 4000 }),
    {
      lines: [
        { label: 'TICKET', note: 'SUGGESTED', amount: 2500 },
        { label: 'DISPOSABLE CAMERA', amount: 1500 },
      ],
      total: 4000,
    }
  );
});

test('no camera line when it is not in the order', () => {
  const { lines } = orderSummary({ tier: 'ACCESSIBILITY', ticket: 2000, camera: 0, total: 2000 });
  assert.equal(lines.length, 1);
  assert.ok(!lines.some((l) => l.label.includes('CAMERA')));
});

test('lines that do not add up to the charge are dropped; the total stays', () => {
  // A stale camera price, say: the server charges 3500, the page thinks 4000.
  assert.deepEqual(orderSummary({ ticket: 2500, camera: 1500, total: 3500 }), {
    lines: [],
    total: 3500,
  });
  // No ticket amount known (an old answer without it): total alone.
  assert.deepEqual(orderSummary({ ticket: 0, camera: 0, total: 2000 }), {
    lines: [],
    total: 2000,
  });
});

test('a tier with an extra invitation lists it, at no charge, without moving the total', () => {
  assert.deepEqual(
    orderSummary({ tier: 'PAY IT FORWARD', ticket: 3500, camera: 1500, invites: 1, total: 5000 }),
    {
      lines: [
        { label: 'TICKET', note: 'PAY IT FORWARD', amount: 3500 },
        { label: 'DISPOSABLE CAMERA', amount: 1500 },
        { label: 'ONE MORE INVITE', amount: 0 },
      ],
      total: 5000,
    }
  );
  assert.equal(orderSummary({ ticket: 3000, camera: 0, invites: 2, total: 3000 }).lines[1].label, '2 MORE INVITES');
  assert.equal(orderSummary({ ticket: 2500, camera: 0, invites: 0, total: 2500 }).lines.length, 1);
});

// ── the line under the price row ──────────────────────────────────────────

test('the price row says which tickets come with an extra invite', () => {
  const t = (price: number, bonusInvites?: number) => ({ price, ...(bonusInvites ? { bonusInvites } : {}) });
  // The suggested scale: the top two, so "and up".
  assert.equal(
    perkLine([t(500), t(2000), t(2500), t(3000, 1), t(3500, 1)]),
    '$30 AND UP COMES WITH ONE MORE INVITE'
  );
  // Only the top one: named, not "and up" (nothing is above it).
  assert.equal(perkLine([t(2500), t(3500, 1)]), '$35 COMES WITH ONE MORE INVITE');
  // A gap in the middle: the prices are named.
  assert.equal(perkLine([t(2500, 1), t(3000), t(3500, 1)]), '$25 AND $35 COME WITH ONE MORE INVITE');
  // Different perks: said generally.
  assert.equal(perkLine([t(2500), t(3000, 1), t(3500, 2)]), '$30 AND $35 COME WITH MORE INVITES');
  assert.equal(perkLine([t(3000, 2), t(3500, 2)]), '$30 AND UP COMES WITH 2 MORE INVITES');
  // None, or a full room (the server leaves the perk off): no line at all.
  assert.equal(perkLine([t(500), t(2500)]), null);
  assert.equal(perkLine([]), null);
});
