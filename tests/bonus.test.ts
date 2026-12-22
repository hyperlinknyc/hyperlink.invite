// Extra invitations on the pricier ticket tiers.
//
// What matters: the guest gets exactly the extra invitations the tier they
// paid for promised — once, however many settlement paths report the same
// payment — and only once it is paid. Nothing is promised or minted in a
// sealed room, where there is nobody left to invite. An extra invitation is
// otherwise an ordinary one: it can be accepted, and a decline refills it.
//
// Stripe is the same in-memory stand-in the camera tests use; this file runs
// in its own process, so the keys set here reach no other test.
process.env.STRIPE_SECRET_KEY = 'sk_live_bonus_test';
process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_live_bonus_test';

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { updateSettings } from '../lib/settings';
import {
  acceptInvite,
  declineInvite,
  grantBonusInvites,
  inviteSlots,
  markTicketPaid,
  reissueInvite,
} from '../lib/invites';
import { saveTiers } from '../lib/tiers';
import { SUGGESTED_TIERS } from '../lib/tierMath';
import { BONUS_META, bonusInvitesOf } from '../lib/tickets';
import { stripe } from '../lib/stripe';
import { POST as intentRoute } from '../app/api/ticket/intent/route';
import { POST as confirmRoute } from '../app/api/ticket/confirm/route';
import { POST as tiersRoute } from '../app/api/ticket/tiers/route';
import { reset, guest } from './helpers';

// ── a stand-in for Stripe's PaymentIntents ───────────────────────────────

type FakeIntent = {
  id: string;
  client_secret: string;
  status: string;
  amount: number;
  metadata: Record<string, string>;
};
const intents = new Map<string, FakeIntent>();
let made = 0;
const copy = (i: FakeIntent) => ({ ...i, metadata: { ...i.metadata } });

Object.assign(stripe().paymentIntents, {
  async create(p: { amount: number; metadata: Record<string, string> }) {
    const id = `pi_bonus_${++made}`;
    const i: FakeIntent = {
      id,
      client_secret: `${id}_secret`,
      status: 'requires_payment_method',
      amount: p.amount,
      metadata: { ...p.metadata },
    };
    intents.set(id, i);
    return copy(i);
  },
  async retrieve(id: string) {
    const i = intents.get(id);
    if (!i) throw new Error('no such intent');
    return copy(i);
  },
  async update(id: string, p: { amount?: number; metadata?: Record<string, string> }) {
    const i = intents.get(id);
    if (!i) throw new Error('no such intent');
    if (p.amount !== undefined) i.amount = p.amount;
    if (p.metadata) i.metadata = { ...i.metadata, ...p.metadata };
    return copy(i);
  },
  async cancel(id: string) {
    const i = intents.get(id);
    if (i) i.status = 'canceled';
    return i ? copy(i) : null;
  },
});

let ip = 0;
async function call(route: (req: Request) => Promise<Response>, body: Record<string, unknown>) {
  const res = await route(
    new Request('http://local/api/ticket', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.1.0.${++ip}` },
      body: JSON.stringify(body),
    })
  );
  return res.json();
}

/** A sliding scale where the top two tiers come with one more invitation. */
async function scale(capacity = 40) {
  await reset(capacity);
  await q(`DELETE FROM ticket_tiers`);
  intents.clear();
  assert.ok((await updateSettings({ ticketPrice: 0, cameraPrice: 0 })).ok);
  const saved = await saveTiers([
    { name: 'NEEDS', blurb: '', price: 500, cap: 30 },
    { name: 'SUGGESTED', blurb: '', price: 2500, cap: null },
    { name: 'BRING ONE MORE', blurb: '', price: 3000, cap: null, sponsors: 0, sponsorEvery: 4, bonusInvites: 1 },
    { name: 'PAY IT FORWARD', blurb: '', price: 3500, cap: null, sponsors: 0, sponsorEvery: 2, bonusInvites: 1 },
  ]);
  assert.ok(saved.ok, JSON.stringify(saved));
  return Object.fromEntries(saved.tiers.map((t) => [t.name, t]));
}

/** Pick a tier and pay for it, as the card form and Stripe would. */
async function buy(code: string, tierId: number) {
  const r = await call(intentRoute, { code, tierId });
  assert.equal(r.result, 'ok', JSON.stringify(r));
  const intent = [...intents.values()].find((i) => i.client_secret === r.clientSecret)!;
  intent.status = 'succeeded';
  const done = await call(confirmRoute, { code });
  assert.equal(done.result, 'paid');
  return { reply: r, intent };
}

const slotsOf = async (code: string) => (await inviteSlots(code)).map((i) => i.slot);

// ── the metadata ─────────────────────────────────────────────────────────

test('bonusInvitesOf reads only a sane promise', () => {
  assert.equal(bonusInvitesOf({ [BONUS_META]: '1' }), 1);
  assert.equal(bonusInvitesOf({ [BONUS_META]: '2' }), 2);
  for (const bad of ['0', '3', '-1', '1.5', 'one', '']) {
    assert.equal(bonusInvitesOf({ [BONUS_META]: bad }), 0, bad);
  }
  assert.equal(bonusInvitesOf({}), 0);
  assert.equal(bonusInvitesOf(null), 0);
});

// ── buying one ───────────────────────────────────────────────────────────

test('paying for a tier with an extra invitation mints it, in slot 3', async () => {
  const by = await scale();
  const g = await guest('GENEROUS');
  assert.deepEqual(await slotsOf(g.code), [1, 2]);

  const { reply, intent } = await buy(g.code, by['BRING ONE MORE'].id);
  // Promised up front, and written where whoever settles it will read it.
  assert.equal(reply.bonusInvites, 1);
  assert.equal(intent.metadata[BONUS_META], '1');

  const slots = await inviteSlots(g.code);
  assert.deepEqual(slots.map((i) => i.slot), [1, 2, 3]);
  assert.equal(slots[2].status, 'unused');
  // A child like the other two: next row down, same chain colour.
  const rows = await q(
    `SELECT c.depth, c.chain_color, p.depth AS pdepth, p.chain_color AS pcolor
       FROM codes c JOIN codes p ON p.id = c.issuer_id WHERE c.code = $1`,
    [slots[2].code]
  );
  assert.equal(Number(rows[0].depth), Number(rows[0].pdepth) + 1);
  assert.equal(rows[0].chain_color, rows[0].pcolor);
});

test('the suggested $35 tier comes with two extra invitations, in slots 3 and 4', async () => {
  await reset(40);
  await q(`DELETE FROM ticket_tiers`);
  intents.clear();
  assert.ok((await updateSettings({ ticketPrice: 0, cameraPrice: 0 })).ok);
  const saved = await saveTiers(SUGGESTED_TIERS);
  assert.ok(saved.ok, JSON.stringify(saved));
  const by = Object.fromEntries(saved.tiers.map((t) => [t.name, t]));
  assert.equal(by['BRING ONE MORE'].bonusInvites, 1);
  assert.equal(by['PAY IT FORWARD'].bonusInvites, 2);

  const g = await guest('FORWARD');
  const offers = await call(tiersRoute, { code: g.code });
  const forward = offers.tiers.find((t: { name: string }) => t.name === 'PAY IT FORWARD');
  assert.equal(forward.bonusInvites, 2, 'the list shows +2 INVITES');

  const { reply, intent } = await buy(g.code, by['PAY IT FORWARD'].id);
  assert.equal(reply.bonusInvites, 2);
  assert.equal(intent.metadata[BONUS_META], '2');
  const slots = await inviteSlots(g.code);
  assert.deepEqual(slots.map((i) => i.slot), [1, 2, 3, 4]);
  assert.ok(slots.slice(2).every((i) => i.status === 'unused'));

  // Told again, by the webhook after the browser: still two, not four.
  await grantBonusInvites(g.code, 2);
  assert.deepEqual(await slotsOf(g.code), [1, 2, 3, 4]);
});

test('the same payment reported again and again still mints it once', async () => {
  const by = await scale();
  const g = await guest('TWICE TOLD');
  const { intent } = await buy(g.code, by['PAY IT FORWARD'].id);

  // The webhook lands after the browser's confirmation; the intent route
  // finds the intent paid on a reload; the browser confirms a second time.
  await markTicketPaid(g.code, intent.id, 3500, null, bonusInvitesOf(intent.metadata));
  assert.equal((await call(intentRoute, { code: g.code, tierId: by['PAY IT FORWARD'].id })).result, 'paid');
  assert.equal((await call(confirmRoute, { code: g.code })).result, 'paid');
  await Promise.all([grantBonusInvites(g.code, 1), grantBonusInvites(g.code, 1)]);

  assert.deepEqual(await slotsOf(g.code), [1, 2, 3]);
  const n = await q(
    `SELECT count(*)::int AS n FROM codes c JOIN codes p ON p.id = c.issuer_id WHERE p.code = $1`,
    [g.code]
  );
  assert.equal(Number(n[0].n), 3);
});

test('no extra invitation below $30, or on a single price', async () => {
  const by = await scale();
  const g = await guest('SUGGESTED PAYER');
  const { reply, intent } = await buy(g.code, by.SUGGESTED.id);
  assert.equal(reply.bonusInvites, 0);
  assert.equal(intent.metadata[BONUS_META], '0');
  assert.deepEqual(await slotsOf(g.code), [1, 2]);

  // One price for everyone: no tiers, no perk.
  await q(`DELETE FROM ticket_tiers`);
  assert.ok((await updateSettings({ ticketPrice: 2000 })).ok);
  const plain = await guest('PLAIN');
  const r = await call(intentRoute, { code: plain.code });
  assert.equal(r.bonusInvites, 0);
  [...intents.values()].find((i) => i.client_secret === r.clientSecret)!.status = 'succeeded';
  assert.equal((await call(confirmRoute, { code: plain.code })).result, 'paid');
  assert.deepEqual(await slotsOf(plain.code), [1, 2]);
});

test('stepping down from a $30 tier before paying takes the promise off the intent', async () => {
  const by = await scale();
  const g = await guest('CHANGED MIND');
  const up = await call(intentRoute, { code: g.code, tierId: by['BRING ONE MORE'].id });
  assert.equal(up.bonusInvites, 1);
  const { reply, intent } = await buy(g.code, by.SUGGESTED.id);
  assert.equal(reply.clientSecret, up.clientSecret, 'the same intent, changed in place');
  assert.equal(intent.metadata[BONUS_META], '0');
  assert.deepEqual(await slotsOf(g.code), [1, 2]);
});

test('nothing is minted for a ticket that is not paid', async () => {
  await scale();
  const g = await guest('NOT YET');
  assert.deepEqual(await grantBonusInvites(g.code, 1), []);
  assert.deepEqual(await slotsOf(g.code), [1, 2]);
});

// ── a sealed room ────────────────────────────────────────────────────────

test('a full room offers no extra invitation, promises none and mints none', async () => {
  const by = await scale(2);
  const g = await guest('FIRST IN');
  // The last seat goes to one of their own invitees: the room is sealed.
  const last = await acceptInvite(g.invites[0].code, 'LAST IN', '');
  assert.ok(last.ok);

  const offers = await call(tiersRoute, { code: g.code });
  assert.equal(offers.result, 'ok');
  assert.ok(offers.tiers.every((t: object) => !('bonusInvites' in t)), 'no tier offers one');

  const { reply, intent } = await buy(g.code, by['PAY IT FORWARD'].id);
  assert.equal(reply.bonusInvites, 0);
  assert.equal(intent.metadata[BONUS_META], '0');
  // Even asked for directly, a sealed room gets nothing.
  assert.deepEqual(await grantBonusInvites(g.code, 1), []);
  assert.ok(!(await slotsOf(g.code)).includes(3));
});

test('while there is room, the tiers route names the perk on the top two tiers only', async () => {
  await scale();
  const g = await guest('LOOKING');
  const offers = await call(tiersRoute, { code: g.code });
  const perk = Object.fromEntries(
    offers.tiers.map((t: { name: string; bonusInvites?: number }) => [t.name, t.bonusInvites ?? 0])
  );
  assert.deepEqual(perk, { NEEDS: 0, SUGGESTED: 0, 'BRING ONE MORE': 1, 'PAY IT FORWARD': 1 });
});

// ── an ordinary invitation from there on ─────────────────────────────────

test('the extra invitation can be accepted, and a decline refills it', async () => {
  const by = await scale();
  const g = await guest('HOST');
  await buy(g.code, by['BRING ONE MORE'].id);
  const extra = (await inviteSlots(g.code)).find((i) => i.slot === 3)!;

  // Turned down: the slot frees, and the guest gets one replacement for it.
  const no = await declineInvite(extra.code);
  assert.ok(no.ok);
  const again = await reissueInvite(g.code, 3);
  assert.ok(again.ok, JSON.stringify(again));
  assert.equal(again.ok && again.slot, 3);

  // And the replacement gets someone in, like any invitation.
  const yes = await acceptInvite(again.ok ? again.code : '', 'PLUS THREE', '');
  assert.ok(yes.ok);
  const slot3 = (await inviteSlots(g.code)).find((i) => i.slot === 3)!;
  assert.equal(slot3.status, 'accepted');
});
