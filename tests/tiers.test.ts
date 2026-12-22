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
  startTier,
  TAGLINE_MAX,
  yourShare,
  wavePrice,
  opensWaves,
  releasedSpots,
  type TierDraft,
} from '../lib/tierMath';
import { POST as tiersRoute } from '../app/api/ticket/tiers/route';
import { normalizeInstagram } from '../lib/instagram';
import { priceOf, ticketMode } from '../lib/tickets';
import { buildIcs } from '../lib/ical';
import { reset, guest, seed } from './helpers';

async function fresh(capacity = 40) {
  await reset(capacity);
  await q(`DELETE FROM ticket_tiers`);
}

/** Save a scale and hand back the saved tiers by name. */
async function scale(list: Omit<TierDraft, 'blurb'>[]) {
  const res = await saveTiers(list.map((t) => ({ ...t, blurb: '' })));
  assert.ok(res.ok, JSON.stringify(res));
  return Object.fromEntries(res.tiers.map((t) => [t.name, t])) as Record<string, Tier>;
}

/** A guest who has picked `tier` and paid for it. */
async function paidOn(tier: Tier, name = 'PAYER') {
  const g = await guest(name);
  assert.deepEqual(await holdTier(g.code, tier), { ok: true });
  await markTicketPaid(g.code, `pi_${g.code}`, tier.price);
  return g;
}

/** One guest's view of one tier, by name. */
async function offer(code: string, name: string) {
  return (await tierOffers(code, WORLD_LIVE)).find((o) => o.name === name)!;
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

test('offers say limited or sold out, never counting the guest\'s own hold against them', async () => {
  await fresh();
  const t = await scale([
    { name: 'FULL', price: 2500, cap: null },
    { name: 'CHEAP', price: 500, cap: 1 },
  ]);
  const a = await guest('A');
  const b = await guest('B');
  assert.equal((await offer(b.code, 'CHEAP')).status, 'limited');
  await holdTier(a.code, t.CHEAP);
  // A holds the only place: still theirs to take. B sees it gone — for good,
  // since no wave or sponsor can add one.
  assert.deepEqual(
    [(await offer(a.code, 'CHEAP')).status, (await offer(a.code, 'CHEAP')).mine],
    ['limited', true]
  );
  assert.deepEqual(
    [(await offer(b.code, 'CHEAP')).status, (await offer(b.code, 'CHEAP')).mine],
    ['soldout', false]
  );
  assert.equal((await offer(b.code, 'FULL')).status, 'open');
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
    { id: first.B.id, name: 'B RENAMED', blurb: 'x', tagline: ' FEW WORDS ', price: 600, cap: 5 },
  ]);
  assert.ok(res.ok);
  const now = await activeTiers();
  assert.deepEqual(
    now.map((t) => [t.id, t.name, t.tagline, t.price, t.cap]),
    [[first.B.id, 'B RENAMED', 'FEW WORDS', 600, 5]]
  );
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

test('sponsorship and waves are refused when they cannot work', () => {
  const base = (over: Partial<TierDraft>[] = []): TierDraft[] =>
    [
      { name: 'MORE', blurb: '', price: 3500, cap: null },
      { name: 'CHEAP', blurb: '', price: 500, cap: 10 },
      { name: 'MID', blurb: '', price: 2000, cap: 10 },
    ].map((t, i) => ({ ...t, ...(over[i] ?? {}) }));
  assert.equal(validateTiers(base([{ sponsors: 1, sponsorEvery: 2 }])), null);
  assert.match(String(validateTiers(base([{}, { sponsors: 1, sponsorEvery: 2 }]))), /itself/);
  assert.match(String(validateTiers(base([{}, { sponsors: 0, sponsorEvery: 2 }]))), /limited tier/);
  assert.match(String(validateTiers(base([{ sponsors: 7, sponsorEvery: 2 }]))), /not on the list/);
  assert.match(String(validateTiers(base([{ sponsors: 1 }]))), /every/);
  assert.match(String(validateTiers(base([{ sponsorEvery: 2 }]))), /needs a tier/);
  // CHEAP → MID → CHEAP goes round.
  assert.match(
    String(validateTiers(base([{}, { sponsors: 2, sponsorEvery: 1 }, { sponsors: 1, sponsorEvery: 1 }]))),
    /circle/
  );
  // A chain that ends is fine.
  assert.equal(validateTiers(base([{ sponsors: 1, sponsorEvery: 2 }, { sponsors: 2, sponsorEvery: 3 }])), null);
  assert.match(String(validateTiers(base([{ releaseStep: 5, releaseEvery: 10 }]))), /limit/);
  assert.match(String(validateTiers(base([{}, { releaseStep: 5 }]))), /both/);
  assert.equal(validateTiers(base([{}, { releaseStep: 5, releaseEvery: 10 }])), null);
});

test('saving keeps sponsorship pointing at the right tier', async () => {
  await fresh();
  const res = await saveTiers(SUGGESTED_TIERS);
  assert.ok(res.ok);
  const by = Object.fromEntries(res.tiers.map((t) => [t.name, t]));
  const honor = by['HONOR SYSTEM — NEEDS BASED'];
  assert.equal(by['PAY IT FORWARD'].sponsorsTierId, honor.id);
  assert.equal(by['PAY IT FORWARD'].sponsorEvery, 2);
  // Two tiers sponsor the same $5 one: $35 every 2, $30 every 4 — each is
  // $20 over SUGGESTED in total, the gap a $5 place leaves.
  assert.equal(by['BRING ONE MORE'].sponsorsTierId, honor.id);
  assert.equal(by['BRING ONE MORE'].sponsorEvery, 4);
  // The extra invitations are saved with the tier — one at $30, two at $35
  // — and nothing below $30 has any.
  assert.deepEqual(
    res.tiers.map((t) => [t.name, t.bonusInvites]),
    [
      ['HONOR SYSTEM — NEEDS BASED', 0],
      ['ACCESSIBILITY', 0],
      ['SUGGESTED', 0],
      ['BRING ONE MORE', 1],
      ['PAY IT FORWARD', 2],
    ]
  );
  // Out of range is refused by name.
  assert.match(
    String(validateTiers([{ name: 'X', blurb: '', price: 3000, cap: null, bonusInvites: 3 }])),
    /extra invites/
  );
  // Every tier has its few words for the list, saved with it, each short
  // enough for one row on a phone.
  assert.deepEqual(
    res.tiers.map((t) => t.tagline),
    SUGGESTED_TIERS.map((t) => t.tagline)
  );
  for (const t of res.tiers) assert.ok(t.tagline && t.tagline.length <= TAGLINE_MAX, t.name);
  // The words leave the invitation out: the list adds it from bonusInvites,
  // so it is never promised in a full room, where none is offered.
  for (const t of SUGGESTED_TIERS) assert.doesNotMatch(`${t.tagline} ${t.blurb}`, /INVIT/, t.name);
  assert.match(
    String(validateTiers([{ name: 'X', blurb: '', tagline: 'Y'.repeat(TAGLINE_MAX + 1), price: 3000, cap: null }])),
    /short line/
  );
  assert.equal(
    validateTiers([{ name: 'X', blurb: '', tagline: 'Y'.repeat(TAGLINE_MAX), price: 3000, cap: null }]),
    null
  );
  assert.deepEqual([honor.cap, honor.releaseStep, honor.releaseEvery], [30, 10, 40]);
  assert.deepEqual([by.ACCESSIBILITY.cap, by.ACCESSIBILITY.releaseStep, by.ACCESSIBILITY.releaseEvery], [40, 10, 30]);
  // Saved again with the sponsorship dropped, it is cleared.
  const again = await saveTiers(
    res.tiers.map((t) => ({ ...t, sponsors: null, sponsorEvery: null }))
  );
  assert.ok(again.ok);
  assert.ok(again.tiers.every((t) => t.sponsorsTierId === null && t.sponsorEvery === null));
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

test('the suggested scale, worst case at 200 seats: $4,200 gross, ~$4,018 net', () => {
  const f = floorEstimate(SUGGESTED_TIERS, 200);
  // 30 × $5 + 40 × $20 + 130 × $25 — everyone else on the cheapest uncapped.
  // Full caps: waves and sponsorship do not move the worst case.
  assert.equal(f.gross, 420000);
  assert.equal(f.sold, 200);
  assert.equal(f.unsold, 0);
  // Stripe: 2.9% of $4,200 plus 30¢ × 200.
  assert.equal(f.fees, 18180);
  assert.equal(f.net, 401820);
});

test('yourShare takes the venue\'s $350 off the top before the split', () => {
  const f = floorEstimate(SUGGESTED_TIERS, 200);
  // ($4,018.20 − $350) × 50% = $1,834.10 — not the $2,009 a plain half of
  // the net would suggest.
  assert.equal(yourShare(f.net, 35000, 50), 183410);
  assert.equal(dollars(yourShare(f.net, 35000, 50)), '$1,834.10');
  // Against gross, for comparison: ($4,200 − $350) × 50%.
  assert.equal(yourShare(f.gross, 35000, 50), 192500);
  // No venue cut is the plain split; a cut bigger than the takings is zero,
  // never negative; the percentage is held to 0–100.
  assert.equal(yourShare(401820, 0, 50), 200910);
  assert.equal(yourShare(30000, 35000, 50), 0);
  assert.equal(yourShare(100000, 0, 150), 100000);
  assert.equal(yourShare(100000, 0, -5), 0);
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

// ── the list's starting pick ────────────────────────────────────────

const st = (status: 'open' | 'limited' | 'soon' | 'soldout', price = 0, mine = false) => ({
  status,
  price,
  mine,
});

test('the list starts on the middle of the scale — SUGGESTED in the suggested set', async () => {
  const offers = SUGGESTED_TIERS.map((t) => ({ name: t.name, ...st(t.cap === null ? 'open' : 'limited', t.price) }));
  assert.equal(offers[startTier(offers)].name, 'SUGGESTED');
  // Even and tiny scales: the upper middle, then the only one.
  assert.equal(startTier([st('open'), st('open'), st('open'), st('open')]), 1);
  assert.equal(startTier([st('open')]), 0);
  assert.equal(startTier([]), 0);
});

test('the list comes back to the tier the guest already picked', async () => {
  const offers = [st('open'), st('open'), st('open'), st('limited', 2000, true), st('limited')];
  assert.equal(startTier(offers), 3);
});

test('the list steps off a middle it cannot sell — to the pricier neighbour first', async () => {
  // High to low: the pricier neighbour is the one before.
  assert.equal(
    startTier([st('open', 3500), st('open', 3000), st('soon', 2500), st('limited', 2000), st('limited', 500)]),
    1
  );
  // Low to high: the same tier, now after the middle.
  assert.equal(
    startTier([st('limited', 500), st('limited', 2000), st('soldout', 2500), st('open', 3000), st('open', 3500)]),
    3
  );
  assert.equal(startTier([st('soldout'), st('soon'), st('soldout'), st('limited'), st('soldout')]), 3);
  // Everything shut: the middle, rather than nothing.
  assert.equal(startTier([st('soldout'), st('soon'), st('soldout')]), 1);
});

// ── sponsored spots ──────────────────────────────────────────────────

test('sponsorship adds 1 spot per 2 paid tickets and ignores holds', async () => {
  await fresh();
  const t = await scale([
    { name: 'MORE', price: 3500, cap: null, sponsors: 1, sponsorEvery: 2 },
    { name: 'CHEAP', price: 500, cap: 1 },
  ]);
  const a = await guest('A');
  const b = await guest('B');
  assert.deepEqual(await holdTier(a.code, t.CHEAP), { ok: true });
  assert.deepEqual(await holdTier(b.code, t.CHEAP), { ok: false, reason: 'soldout' });
  // Fed by a sponsor, so not gone for good.
  assert.equal((await offer(b.code, 'CHEAP')).status, 'soon');

  // Two guests on MORE who have not paid: holds open nothing.
  const s1 = await guest('S1');
  const s2 = await guest('S2');
  await holdTier(s1.code, t.MORE);
  await holdTier(s2.code, t.MORE);
  assert.deepEqual(await holdTier(b.code, t.CHEAP), { ok: false, reason: 'soldout' });

  // One paid: half a spot is no spot.
  await markTicketPaid(s1.code, 'pi_s1', 3500);
  assert.deepEqual(await holdTier(b.code, t.CHEAP), { ok: false, reason: 'soldout' });
  assert.equal((await offer(b.code, 'MORE')).opened, undefined);

  // Two paid: one more place on CHEAP, and MORE says so.
  await markTicketPaid(s2.code, 'pi_s2', 3500);
  assert.equal((await offer(b.code, 'CHEAP')).status, 'limited');
  assert.equal((await offer(b.code, 'MORE')).opened, 1);
  assert.deepEqual(await holdTier(b.code, t.CHEAP), { ok: true });
  const c = await guest('C');
  assert.deepEqual(await holdTier(c.code, t.CHEAP), { ok: false, reason: 'soldout' });

  const stats = await tierStats(WORLD_LIVE);
  const cheap = stats.tiers.find((x) => x.id === t.CHEAP.id)!;
  assert.deepEqual([cheap.cap, cheap.released, cheap.sponsored], [2, 1, 1]);
  assert.equal(stats.tiers.find((x) => x.id === t.MORE.id)!.opened, 1);
});

// ── waves ────────────────────────────────────────────────────────────

test('the wave price is the cheapest tier with no limit', () => {
  assert.equal(wavePrice(SUGGESTED_TIERS), 2500);
  // Every tier limited: no full price, so nothing is held to one.
  assert.equal(wavePrice([{ price: 500, cap: 30 }, { price: 2000, cap: 40 }]), null);
  assert.equal(opensWaves(2500, 2500), true);
  assert.equal(opensWaves(3500, 2500), true);
  assert.equal(opensWaves(2000, 2500), false);
  assert.equal(opensWaves(500, 2500), false);
  assert.equal(opensWaves(500, null), true);
  // A ticket with no tier, sold at the one TICKET $ before tiers.
  assert.equal(opensWaves(null, 2500), true);
});

test('with the suggested set, a full room has every wave out', () => {
  // 200 seats, and at most 30 + 40 on the limited tiers: at least 130 paid
  // at $25 or more, which is past the last wave of both ($5 at 80, $20 at 90).
  const fullPrice = 200 - 30 - 40;
  for (const t of SUGGESTED_TIERS.filter((x) => x.cap !== null)) {
    const tier = { cap: t.cap, releaseStep: t.releaseStep ?? null, releaseEvery: t.releaseEvery ?? null };
    assert.equal(releasedSpots(tier, fullPrice), t.cap, t.name);
    // And before any: only the first wave.
    assert.equal(releasedSpots(tier, 0), t.releaseStep, t.name);
  }
});

test('waves open on tickets at the full price or more, never on the cheap ones', async () => {
  await fresh();
  const t = await scale([
    { name: 'WAVE', price: 500, cap: 5, releaseStep: 2, releaseEvery: 3 },
    { name: 'CHEAP', price: 2000, cap: 20 },
    { name: 'FULL', price: 2500, cap: null },
    // Limited, but dearer than the full price: it counts.
    { name: 'VIP', price: 5000, cap: 5 },
  ]);
  const wavers = await Promise.all(['W1', 'W2', 'W3', 'W4', 'W5', 'W6'].map((n) => guest(n)));
  const hold = (i: number) => holdTier(wavers[i].code, t.WAVE);
  /** The effective cap as tierMath reckons it, which the claim SQL must match. */
  const stat = async () => (await tierStats(WORLD_LIVE)).tiers.find((x) => x.id === t.WAVE.id)!;
  const cap = async () => (await stat()).cap;

  // Nothing paid yet: the first wave, 2.
  assert.equal(await cap(), 2);
  assert.deepEqual([await hold(0), await hold(1)], [{ ok: true }, { ok: true }]);
  assert.deepEqual(await hold(2), { ok: false, reason: 'soldout' });
  assert.equal((await offer(wavers[2].code, 'WAVE')).status, 'soon');

  // Three paid below $25 — both $5 holders and a $20 — open nothing.
  for (const w of wavers.slice(0, 2)) await markTicketPaid(w.code, `pi_${w.code}`, t.WAVE.price);
  await paidOn(t.CHEAP, 'C1');
  assert.equal(await cap(), 2);
  assert.deepEqual(await hold(2), { ok: false, reason: 'soldout' });
  const s = await tierStats(WORLD_LIVE);
  assert.deepEqual([s.paid, s.wavePaid], [3, 0]);

  // Three at $25 or more — two FULL and a VIP: the second wave, 4.
  await paidOn(t.FULL, 'P1');
  await paidOn(t.FULL, 'P2');
  await paidOn(t.VIP, 'V1');
  assert.equal(await cap(), 4);
  assert.deepEqual([await hold(2), await hold(3)], [{ ok: true }, { ok: true }]);
  assert.deepEqual(await hold(4), { ok: false, reason: 'soldout' });

  // Two more at $25 and one with no tier at all (the old one price): 6
  // would be the third wave, but the cap is 5.
  await paidOn(t.FULL, 'P3');
  await paidOn(t.FULL, 'P4');
  const flat = await guest('FLAT');
  await markTicketPaid(flat.code, `pi_${flat.code}`, 2500);
  assert.equal((await tierStats(WORLD_LIVE)).wavePaid, 6);
  assert.equal(await cap(), 5);
  assert.deepEqual(await hold(4), { ok: true });
  assert.deepEqual(await hold(5), { ok: false, reason: 'soldout' });
  // Every wave is out and nothing sponsors it: gone for good.
  assert.equal((await offer(wavers[5].code, 'WAVE')).status, 'soldout');
});

test('with every tier limited, every paid ticket opens waves', async () => {
  await fresh();
  const t = await scale([
    { name: 'WAVE', price: 500, cap: 4, releaseStep: 1, releaseEvery: 2 },
    { name: 'CAPPED', price: 2500, cap: 10 },
  ]);
  const a = await paidOn(t.WAVE, 'A');
  const g = await guest('G');
  assert.deepEqual(await holdTier(g.code, t.WAVE), { ok: false, reason: 'soldout' });
  await paidOn(t.CAPPED, 'B');
  // A's $5 and B's $25: two paid, the second wave.
  assert.equal((await tierStats(WORLD_LIVE)).wavePaid, 2);
  assert.deepEqual(await holdTier(g.code, t.WAVE), { ok: true });
  assert.notEqual((await tierOf(a.code)).tier_slot, null);
});

test('two guests racing for the last released spot: only one gets it', async () => {
  await fresh();
  const t = await scale([
    { name: 'FULL', price: 2500, cap: null },
    { name: 'WAVE', price: 500, cap: 10, releaseStep: 2, releaseEvery: 5 },
  ]);
  const first = await guest('FIRST');
  assert.deepEqual(await holdTier(first.code, t.WAVE), { ok: true });
  // One released place left, and two guests going for it at once.
  const [x, y] = await Promise.all([guest('X'), guest('Y')]);
  const results = await Promise.all([holdTier(x.code, t.WAVE), holdTier(y.code, t.WAVE)]);
  assert.equal(results.filter((r) => r.ok).length, 1);
  assert.deepEqual(results.find((r) => !r.ok), { ok: false, reason: 'soldout' });
  const held = await q(
    `SELECT count(*)::int AS n FROM codes WHERE ticket_tier_id = $1 AND tier_slot IS NOT NULL`,
    [t.WAVE.id]
  );
  assert.equal(held[0].n, 2);
});

test('a dropping effective cap never strips a paid holder', async () => {
  await fresh();
  const t = await scale([
    { name: 'FULL', price: 2500, cap: null },
    { name: 'WAVE', price: 500, cap: 10, releaseStep: 1, releaseEvery: 2 },
  ]);
  // Only FULL opens waves. A pays on WAVE (1 released). P1, P2 pay on FULL
  // (2 at full price: 2 released). B pays on WAVE. P3, P4 pay on FULL (4: 3
  // released). C picks WAVE and has not paid yet.
  const a = await paidOn(t.WAVE, 'A');
  const p1 = await paidOn(t.FULL, 'P1');
  const p2 = await paidOn(t.FULL, 'P2');
  const b = await paidOn(t.WAVE, 'B');
  await paidOn(t.FULL, 'P3');
  await paidOn(t.FULL, 'P4');
  const c = await guest('C');
  assert.deepEqual(await holdTier(c.code, t.WAVE), { ok: true });

  // P1 is refunded and P2 removed: 2 left at full price, so 2 released —
  // and three people already hold a place.
  await q(`UPDATE codes SET ticket_status = 'refunded' WHERE code = $1`, [p1.code]);
  await revokeGuest(p2.code);
  const s = (await tierStats(WORLD_LIVE)).tiers.find((x) => x.id === t.WAVE.id)!;
  assert.deepEqual([s.cap, s.paid, s.held], [2, 2, 1]);

  // Nobody loses theirs: both paid places stay, and so does C's hold —
  // picking it again keeps it rather than being told it is gone.
  for (const g of [a, b]) assert.notEqual((await tierOf(g.code)).tier_slot, null);
  assert.deepEqual(await holdTier(c.code, t.WAVE), { ok: true });
  assert.notEqual((await tierOf(c.code)).tier_slot, null);
  assert.equal((await offer(c.code, 'WAVE')).status, 'limited');

  // But nobody new gets in above the cap; the next wave will let them.
  const d = await guest('D');
  assert.deepEqual(await holdTier(d.code, t.WAVE), { ok: false, reason: 'soldout' });
  assert.equal((await offer(d.code, 'WAVE')).status, 'soon');
});

// ── what reaches the browser ─────────────────────────────────────────

test('the tiers route never exposes counts', async () => {
  await fresh();
  const res = await saveTiers(SUGGESTED_TIERS);
  assert.ok(res.ok);
  const by = Object.fromEntries(res.tiers.map((t) => [t.name, t]));
  // Some sales, so there are real numbers that could leak.
  for (const n of ['M1', 'M2', 'M3', 'M4']) await paidOn(by['PAY IT FORWARD'], n);
  await paidOn(by.ACCESSIBILITY, 'ACC');
  const g = await guest('LOOKER');
  await holdTier(g.code, by['HONOR SYSTEM — NEEDS BASED']);

  const reply = await tiersRoute(
    new Request('http://local/api/ticket/tiers', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ code: g.code }),
    })
  );
  const body = await reply.json();
  assert.equal(body.result, 'ok');
  assert.equal(body.tiers.length, 5);
  const allowed = new Set(['id', 'name', 'blurb', 'tagline', 'price', 'status', 'opened', 'bonusInvites', 'mine']);
  for (const tier of body.tiers) {
    for (const key of Object.keys(tier)) assert.ok(allowed.has(key), `leaks "${key}"`);
    assert.ok(['open', 'limited', 'soon', 'soldout'].includes(tier.status));
  }
  // Nothing that names a cap, a remainder or a wave, anywhere in the reply.
  assert.doesNotMatch(JSON.stringify(body), /"(cap|left|taken|held|paid|released|sponsored|release\w*|sponsor\w*)"/i);
  // The one number allowed through is the sponsor's own good news.
  const more = body.tiers.find((x: { name: string }) => x.name === 'PAY IT FORWARD');
  assert.equal(more.opened, 2);
  // And the perk it comes with: two more invitations at $35, one at $30.
  assert.equal(more.bonusInvites, 2);
  assert.equal(body.tiers.find((x: { name: string }) => x.name === 'BRING ONE MORE').bonusInvites, 1);
  assert.ok(body.tiers.filter((x: { price: number }) => x.price < 3000).every((x: object) => !('bonusInvites' in x)));
  const honor = body.tiers.find((x: { name: string }) => x.name === 'HONOR SYSTEM — NEEDS BASED');
  assert.deepEqual([honor.status, honor.mine], ['limited', true]);
});
