// The sliding scale, the Instagram handle and the calendar code.
//
// The tier limit is the one that matters most: a capped tier must never sell
// one more than its cap, however guests race for it, and a place must come
// back when it is let go — by moving tier, by a hold lapsing, or by the guest
// being removed — and never when it has been paid for.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { WORLD_LIVE } from '../lib/defaults';
import { markTicketPaid, revokeGuest, setGuestInstagram, nodeResume } from '../lib/invites';
import {
  activeTiers,
  saveTiers,
  holdTier,
  tierOffers,
  releaseStaleHolds,
  tierStats,
  type Tier,
} from '../lib/tiers';
import {
  SUGGESTED_TIERS,
  floorEstimate,
  validateTiers,
  dollars,
  carouselStart,
} from '../lib/tierMath';
import { normalizeInstagram } from '../lib/instagram';
import { priceOf, ticketMode } from '../lib/tickets';
import { buildIcs } from '../lib/ical';
import { reset, guest, seed } from './helpers';

async function fresh(capacity = 40) {
  await reset(capacity);
  await q(`DELETE FROM ticket_tiers`);
}

/** Save a scale and hand back the saved tiers by name. */
async function scale(list: { name: string; price: number; cap: number | null }[]) {
  const res = await saveTiers(list.map((t) => ({ ...t, blurb: '' })));
  assert.ok(res.ok);
  return Object.fromEntries(res.tiers.map((t) => [t.name, t])) as Record<string, Tier>;
}

async function tierOf(code: string) {
  const rows = await q(`SELECT ticket_tier_id, tier_slot FROM codes WHERE code = $1`, [code]);
  return rows[0];
}

// ── the cap ──────────────────────────────────────────────────────────

test('a capped tier sells exactly its cap, then says sold out', async () => {
  await fresh();
  const t = await scale([
    { name: 'FULL', price: 2500, cap: null },
    { name: 'CHEAP', price: 500, cap: 2 },
  ]);
  const a = await guest('A');
  const b = await guest('B');
  const c = await guest('C');
  assert.deepEqual(await holdTier(a.code, t.CHEAP), { ok: true });
  assert.deepEqual(await holdTier(b.code, t.CHEAP), { ok: true });
  assert.deepEqual(await holdTier(c.code, t.CHEAP), { ok: false, reason: 'soldout' });
  // The uncapped tier is still there for them.
  assert.deepEqual(await holdTier(c.code, t.FULL), { ok: true });
});

test('a rush on the last place lands once', async () => {
  await fresh();
  const t = await scale([{ name: 'LAST', price: 500, cap: 1 }]);
  const guests = await Promise.all(['A', 'B', 'C', 'D', 'E'].map((n) => guest(n)));
  const results = await Promise.all(guests.map((g) => holdTier(g.code, t.LAST)));
  assert.equal(results.filter((r) => r.ok).length, 1);
  const held = await q(
    `SELECT count(*)::int AS n FROM codes WHERE ticket_tier_id = $1 AND tier_slot IS NOT NULL`,
    [t.LAST.id]
  );
  assert.equal(held[0].n, 1);
});

test('the index refuses a second holder of the same place', async () => {
  await fresh();
  const t = await scale([{ name: 'ONE', price: 500, cap: 1 }]);
  const a = await guest('A');
  const b = await guest('B');
  await holdTier(a.code, t.ONE);
  // Written directly, past the claim's own checks: Postgres still says no.
  await assert.rejects(
    q(`UPDATE codes SET ticket_tier_id = $2, tier_slot = 1, tier_held_at = now() WHERE code = $1`, [
      b.code,
      t.ONE.id,
    ])
  );
});

test('picking the same tier again keeps the place rather than taking two', async () => {
  await fresh();
  const t = await scale([{ name: 'TWO', price: 500, cap: 2 }]);
  const a = await guest('A');
  const b = await guest('B');
  await holdTier(a.code, t.TWO);
  await holdTier(a.code, t.TWO);
  await holdTier(a.code, t.TWO);
  assert.deepEqual(await holdTier(b.code, t.TWO), { ok: true });
});

// ── letting go ───────────────────────────────────────────────────────

test('moving to another tier gives the place back', async () => {
  await fresh();
  const t = await scale([
    { name: 'FULL', price: 2500, cap: null },
    { name: 'CHEAP', price: 500, cap: 1 },
  ]);
  const a = await guest('A');
  const b = await guest('B');
  await holdTier(a.code, t.CHEAP);
  assert.equal((await holdTier(b.code, t.CHEAP)).ok, false);
  await holdTier(a.code, t.FULL);
  assert.equal((await tierOf(a.code)).tier_slot, null);
  assert.deepEqual(await holdTier(b.code, t.CHEAP), { ok: true });
});

test('an unpaid hold lapses; a paid one never does', async () => {
  await fresh();
  const t = await scale([{ name: 'CHEAP', price: 500, cap: 2 }]);
  const paid = await guest('PAID');
  const idle = await guest('IDLE');
  const late = await guest('LATE');
  await holdTier(paid.code, t.CHEAP);
  await holdTier(idle.code, t.CHEAP);
  await markTicketPaid(paid.code, 'pi_test_tier', 500);
  // Both holds an hour old: only the unpaid one goes back.
  await q(`UPDATE codes SET tier_held_at = now() - interval '1 hour' WHERE code IN ($1, $2)`, [
    paid.code,
    idle.code,
  ]);
  assert.equal(await releaseStaleHolds(), 1);
  assert.notEqual((await tierOf(paid.code)).tier_slot, null);
  assert.equal((await tierOf(idle.code)).tier_slot, null);
  assert.deepEqual(await holdTier(late.code, t.CHEAP), { ok: true });
});

test('removing a guest frees their place, even a paid one', async () => {
  await fresh();
  const t = await scale([{ name: 'CHEAP', price: 500, cap: 1 }]);
  const a = await guest('A');
  const b = await guest('B');
  await holdTier(a.code, t.CHEAP);
  await markTicketPaid(a.code, 'pi_test_gone', 500);
  assert.equal((await holdTier(b.code, t.CHEAP)).ok, false);
  await revokeGuest(a.code);
  assert.deepEqual(await holdTier(b.code, t.CHEAP), { ok: true });
});

test('a paid seat cannot change tier, and an unaccepted code cannot hold one', async () => {
  await fresh();
  const t = await scale([
    { name: 'FULL', price: 2500, cap: null },
    { name: 'CHEAP', price: 500, cap: 5 },
  ]);
  const a = await guest('A');
  await holdTier(a.code, t.FULL);
  await markTicketPaid(a.code, 'pi_test_locked', 2500);
  assert.deepEqual(await holdTier(a.code, t.CHEAP), { ok: false, reason: 'paid' });
  const unused = await seed();
  assert.deepEqual(await holdTier(unused, t.CHEAP), { ok: false, reason: 'invalid' });
});

// ── what the guest and the admin see ─────────────────────────────────

test('offers count what is left, not counting the guest\'s own hold against them', async () => {
  await fresh();
  const t = await scale([
    { name: 'FULL', price: 2500, cap: null },
    { name: 'CHEAP', price: 500, cap: 2 },
  ]);
  const a = await guest('A');
  const b = await guest('B');
  await holdTier(a.code, t.CHEAP);
  const forA = await tierOffers(a.code, WORLD_LIVE);
  const forB = await tierOffers(b.code, WORLD_LIVE);
  const cheap = (o: typeof forA) => o.find((x) => x.name === 'CHEAP')!;
  assert.equal(cheap(forA).left, 2);
  assert.equal(cheap(forA).mine, true);
  assert.equal(cheap(forB).left, 1);
  assert.equal(cheap(forB).mine, false);
  assert.equal(forB.find((x) => x.name === 'FULL')!.left, null);
});

test('admin stats split sold from held, and add up what was taken', async () => {
  await fresh();
  const t = await scale([
    { name: 'FULL', price: 2500, cap: null },
    { name: 'CHEAP', price: 500, cap: 3 },
  ]);
  const [a, b, c] = await Promise.all(['A', 'B', 'C'].map((n) => guest(n)));
  await holdTier(a.code, t.CHEAP);
  await holdTier(b.code, t.CHEAP);
  await holdTier(c.code, t.FULL);
  await markTicketPaid(a.code, 'pi_a', 500);
  await markTicketPaid(c.code, 'pi_c', 2500);
  const s = await tierStats(WORLD_LIVE);
  const cheap = s.tiers.find((x) => x.id === t.CHEAP.id)!;
  assert.deepEqual([cheap.paid, cheap.held, cheap.revenue], [1, 1, 500]);
  assert.equal(s.revenue, 3000);
  assert.equal(s.paid, 2);
});

// ── saving the scale ─────────────────────────────────────────────────

test('saving edits tiers in place and retires the ones left out', async () => {
  await fresh();
  const first = await scale([
    { name: 'A', price: 1000, cap: null },
    { name: 'B', price: 500, cap: 10 },
  ]);
  const res = await saveTiers([
    { id: first.B.id, name: 'B RENAMED', blurb: 'x', price: 600, cap: 5 },
  ]);
  assert.ok(res.ok);
  const now = await activeTiers();
  assert.deepEqual(now.map((t) => [t.id, t.name, t.price, t.cap]), [[first.B.id, 'B RENAMED', 600, 5]]);
  // Retired, not deleted: a ticket sold at A keeps its name.
  const all = await q(`SELECT name, active FROM ticket_tiers ORDER BY id`);
  assert.deepEqual(all.map((r) => [r.name, r.active]), [['A', false], ['B RENAMED', true]]);
  // An empty list turns tiers off.
  assert.ok((await saveTiers([])).ok);
  assert.deepEqual(await activeTiers(), []);
});

test('a scale Stripe cannot charge is refused', () => {
  assert.match(String(validateTiers([{ name: 'FREE', blurb: '', price: 0, cap: null }])), /price/);
  assert.match(String(validateTiers([{ name: '', blurb: '', price: 500, cap: null }])), /name/);
  assert.match(String(validateTiers([{ name: 'X', blurb: '', price: 500, cap: -1 }])), /limit/);
  assert.equal(validateTiers(SUGGESTED_TIERS), null);
});

test('tiers put a ticket on sale even with TICKET $ at zero', () => {
  assert.equal(priceOf({ ticketPrice: 0, tiers: [] }), 0);
  assert.equal(priceOf({ ticketPrice: 2000, tiers: [] }), 2000);
  assert.equal(priceOf({ ticketPrice: 0, tiers: [{ price: 3500 }, { price: 500 }] }), 500);
  const saved = { ...process.env };
  try {
    process.env.STRIPE_SECRET_KEY = 'sk_live_x';
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_live_x';
    assert.equal(ticketMode('', priceOf({ ticketPrice: 0, tiers: [{ price: 500 }] })), 'embedded');
    assert.equal(ticketMode('', priceOf({ ticketPrice: 0, tiers: [] })), 'off');
  } finally {
    process.env = saved;
  }
});

// ── the numbers ──────────────────────────────────────────────────────

test('the suggested scale clears $2,000 for a 50% share at 200 seats, worst case', () => {
  const f = floorEstimate(SUGGESTED_TIERS, 200);
  // 30 × $5 + 40 × $20 + 130 × $25 — everyone else on the cheapest uncapped.
  assert.equal(f.gross, 420000);
  assert.equal(f.sold, 200);
  assert.equal(f.unsold, 0);
  // Stripe: 2.9% of $4,200 plus 30¢ × 200.
  assert.equal(f.fees, 18180);
  assert.equal(f.net, 401820);
  assert.ok(f.net / 2 >= 200000);
});

test('the floor fills the cheapest tiers first, and owns up to unsellable seats', () => {
  const f = floorEstimate([{ price: 500, cap: 3 }, { price: 2000, cap: 2 }], 10);
  assert.equal(f.gross, 3 * 500 + 2 * 2000);
  assert.equal(f.unsold, 5);
  assert.equal(dollars(2500), '$25');
  assert.equal(dollars(2550), '$25.50');
  assert.equal(dollars(420000), '$4,200');
});

// ── instagram ────────────────────────────────────────────────────────

test('a handle is found however it is typed', () => {
  for (const raw of [
    'sam.rivera',
    '@sam.rivera',
    '  @Sam.Rivera ',
    'instagram.com/sam.rivera',
    'https://www.instagram.com/sam.rivera/',
    'https://instagram.com/sam.rivera?igsh=abc123',
  ]) {
    assert.equal(normalizeInstagram(raw), 'sam.rivera', raw);
  }
});

test('what cannot be a handle is refused, not guessed at', () => {
  for (const raw of ['', '@', 'sam rivera', 'sam-rivera', 'a'.repeat(31), '...', 'sam!']) {
    assert.equal(normalizeInstagram(raw), null, raw);
  }
});

test('the handle is kept for a seat that is theirs, and only that', async () => {
  await fresh();
  const a = await guest('A');
  assert.equal(await setGuestInstagram(a.code, 'sam.rivera'), true);
  assert.equal((await nodeResume(a.code))?.instagramOnFile, true);
  const unused = await seed();
  assert.equal(await setGuestInstagram(unused, 'nobody'), false);
});

// ── the calendar ─────────────────────────────────────────────────────

const ICS = {
  edition: 'EDITION 001',
  hood: 'EAST WILLIAMSBURG',
  cover: '$5–$35',
  bar: 'BYOB',
  igHandle: '@hyperlink.nyc',
  startsAt: '2027-03-06T22:00',
  endsAt: '2027-03-07T04:00',
};

/** RFC 5545 folds long lines; unfold before reading. */
const unfold = (ics: string) => ics.replace(/\r\n /g, '');

test('the calendar event carries the guest\'s code and the way back in', () => {
  const ics = unfold(String(buildIcs({ ...ICS, code: 'ABC234', link: 'https://hyperlink.nyc/?c=ABC234' })));
  assert.match(ics, /DESCRIPTION:YOUR ENTRY CODE: ABC234\\n/);
  assert.match(ics, /URL:https:\/\/hyperlink\.nyc\/\?c=ABC234/);
  assert.match(ics, /DESCRIPTION:HYPERLINK tonight — your code: ABC234/);
});

test('the plain calendar file has no code in it', () => {
  const ics = unfold(String(buildIcs(ICS)));
  assert.doesNotMatch(ics, /ENTRY CODE|URL:/);
  assert.match(ics, /DESCRIPTION:HYPERLINK tonight\r\n/);
});

// ── the carousel ─────────────────────────────────────────────────────

test('carousel opens on the middle of the scale — SUGGESTED in the suggested set', async () => {
  const offers = SUGGESTED_TIERS.map((t) => ({ name: t.name, left: t.cap, mine: false }));
  assert.equal(offers[carouselStart(offers)].name, 'SUGGESTED');
  // Even and tiny scales: the upper middle, then the only one.
  assert.equal(carouselStart([{ left: null }, { left: null }, { left: null }, { left: null }]), 1);
  assert.equal(carouselStart([{ left: null }]), 0);
  assert.equal(carouselStart([]), 0);
});

test('carousel comes back to the tier the guest already picked', async () => {
  const offers = [{ left: null }, { left: null }, { left: null }, { left: 4, mine: true }, { left: 2 }];
  assert.equal(carouselStart(offers), 3);
});

test('carousel steps off a sold-out middle — above first, then below', async () => {
  assert.equal(carouselStart([{ left: null }, { left: null }, { left: 0 }, { left: 3 }, { left: 3 }]), 1);
  assert.equal(carouselStart([{ left: 0 }, { left: 0 }, { left: 0 }, { left: 3 }, { left: 0 }]), 3);
  // Everything gone: the middle, shut, rather than nothing.
  assert.equal(carouselStart([{ left: 0 }, { left: 0 }, { left: 0 }]), 1);
});
