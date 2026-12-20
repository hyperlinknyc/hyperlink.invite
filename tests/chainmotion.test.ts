// The chain bar's motion rules (components/chainMotion.ts): which step the
// guest just took, how charged the chain is, which stretch of it is live,
// and where each spark runs. The drawing itself is in the browser; these are
// the decisions it is drawn from.
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  BEAT_MS,
  STEP_MS,
  chainEvent,
  chargeOf,
  grain,
  heldBack,
  liveSpan,
  nodeIndex,
  songLevel,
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

test('the beat is 129 a minute, VOGUE\'s tempo', () => {
  assert.ok(Math.abs(BEAT_MS - 465.116) < 0.001);
  assert.equal(STEP_MS * 4, BEAT_MS);
});

test('once paid, the colour changes once a phrase on the same clock: six phrases round', () => {
  const css = readFileSync(new URL('../app/globals.css', import.meta.url), 'utf8');
  const ms = Number(css.match(/cb-hue-phrases ([\d.]+)ms/)?.[1]);
  assert.ok(Math.abs(ms - BEAT_MS * 4 * 4 * 6) < 0.01, `${ms}`);
});

// ── the song ─────────────────────────────────────────────────────────

const BAR_MS = BEAT_MS * 4;
/** Just after sixteenth `s` of bar `bar`, as the song is heard. */
const at = (bar: number, s: number, side: 1 | -1 = 1) => songLevel(bar * BAR_MS + s * STEP_MS + 5, side);

test('the song is silent before it starts', () => {
  assert.equal(songLevel(-1, 1), 0);
  assert.equal(songLevel(-1000, -1), 0);
  assert.equal(songLevel(NaN, 1), 0);
});

test('the song stays between silence and full, all the way round', () => {
  for (let ms = 0; ms < BAR_MS * 17; ms += 7) {
    for (const side of [-1, 1] as const) {
      const v = songLevel(ms, side);
      assert.ok(v >= 0 && v <= 1, `${v} at ${ms}ms`);
    }
  }
});

test('the kick is the loudest thing in a beat; the off-beat beats the moment before the kick', () => {
  // Drop bars 1–7 and verse bars 8–15, both sides. The vocal is off the
  // grid, so one beat can break the order; across a part it holds.
  for (const [from, to] of [[1, 8], [8, 16]]) {
    for (const side of [-1, 1] as const) {
      let off = 0;
      let before = 0;
      for (let bar = from; bar < to; bar++) {
        for (const beat of [0, 4, 8, 12]) {
          const kick = at(bar, beat, side);
          assert.ok(kick > at(bar, beat + 2, side) && kick > at(bar, beat + 3, side), `bar ${bar} beat ${beat}`);
          off += at(bar, beat + 2, side);
          before += at(bar, beat + 3, side);
        }
      }
      assert.ok(off > before, `bars ${from}–${to}, ${side}: ${off} > ${before}`);
    }
  }
});

test('like a finished track: the drop is loud nearly throughout, the verse leaves room', () => {
  const mean = (from: number, to: number) => {
    let sum = 0;
    let n = 0;
    for (let ms = from * BAR_MS; ms < to * BAR_MS; ms += 11) {
      sum += songLevel(ms, 1);
      n++;
    }
    return sum / n;
  };
  const drop = mean(1, 8);
  const verse = mean(8, 16);
  assert.ok(drop > verse + 0.1, `${drop} > ${verse}`);
  // Never silent while it plays: even the drop's breaths stay up.
  let low = 1;
  for (let ms = BAR_MS; ms < 8 * BAR_MS; ms += 7) low = Math.min(low, songLevel(ms, 1));
  assert.ok(low > 0.12, `${low}`);
  assert.ok(drop > 0.55, `${drop}`);
});

test('it starts on the slam: the first moment is the loudest of its bar', () => {
  const first = songLevel(1, 1);
  for (let s = 1; s < 16; s++) assert.ok(first > at(0, s), `sixteenth ${s}`);
});

test('a build drops the drums, climbs, and the drop comes back in on a crash', () => {
  // Drop 8 bars, verse 8, build 4: the drums go for its last two.
  const verse = at(15, 0);
  assert.ok(at(18, 0) < verse * 0.75, 'the kick is out');
  assert.ok(at(19, 14) > at(18, 2), 'the build climbs');
  // The drop: louder than any downbeat in the verse, and the same song again
  // (but for the roll still ringing).
  assert.ok(at(20, 0) > verse);
  assert.ok(Math.abs(at(20, 0) - at(0, 0)) < 0.02);
  assert.equal(at(21, 6).toFixed(3), at(1, 6).toFixed(3));
});

test('the two sides are two channels: hats on the right, the shaker on the left', () => {
  assert.ok(at(1, 2, 1) > at(1, 2, -1), 'off-beat hat');
  assert.ok(at(9, 1, -1) > at(9, 1, 1), 'shaker sixteenth, in the verse');
  // The kick sits in the middle.
  assert.equal(at(1, 0, 1).toFixed(2), at(1, 0, -1).toFixed(2));
});

test('the grain is fixed for each sliver of the song, and differs by side', () => {
  for (let i = -50; i < 500; i++) {
    const g = grain(i, 1);
    assert.ok(g >= 0 && g < 1);
    assert.equal(g, grain(i, 1));
  }
  let same = 0;
  for (let i = 0; i < 200; i++) if (grain(i, 1) === grain(i, -1)) same++;
  assert.ok(same < 5);
  // Rough, not smooth: neighbours are not alike.
  let jumps = 0;
  for (let i = 0; i < 200; i++) if (Math.abs(grain(i, 1) - grain(i + 1, 1)) > 0.2) jumps++;
  assert.ok(jumps > 80, `${jumps}`);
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
  for (const name of ['cb-hue', 'cb-hue-phrases']) {
    const body = new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`).exec(css)?.[1];
    assert.ok(body, `@keyframes ${name} is in globals.css`);
    const shown = new Set([...body.matchAll(/--cb-hue:\s*(#[0-9a-f]{6})/gi)].map((m) => m[1].toLowerCase()));
    // A colour no chain has would mislead; one left out would be a tell.
    assert.deepEqual([...shown].sort(), [...palette].sort(), name);
  }
});

test('a colour read back from the page converts, whatever form the browser gives it in', async () => {
  const { cssColorToOklch, hexToOklch, oklabDistance } = await import('../lib/oklch');
  const green = hexToOklch('#3ee63e');
  for (const css of ['#3ee63e', 'rgb(62, 230, 62)', 'rgba(62, 230, 62, 1)', 'color(srgb 0.2431 0.902 0.2431)']) {
    const got = cssColorToOklch(css);
    assert.ok(got && oklabDistance(got, green) < 0.005, css);
  }
  const lab = cssColorToOklch('oklab(0.7 0.1 -0.05)');
  assert.ok(lab && Math.abs(lab.l - 0.7) < 1e-9 && Math.abs(lab.c - Math.hypot(0.1, 0.05)) < 1e-9);
  assert.equal(cssColorToOklch('var(--green)'), null);
});
