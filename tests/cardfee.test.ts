// Guests paying the card fee on top (settings.passCardFee).
//
// What matters: the fee is always enough that Stripe's 2.9% + 30¢ leaves the
// ticket and camera whole, whichever way Stripe rounds; it is worked out on
// the server and written onto the intent apart from the ticket and camera;
// with it the venue split is taken from the whole ticket and the camera
// comes back whole; SETTLE VENUE reads each ticket as it was sold; and every
// price a guest sees is the price they pay.
//
// Stripe is replaced by an in-memory stand-in, as in camera.test.ts. This
// file runs in its own process, so the keys set below reach no other test.
process.env.STRIPE_SECRET_KEY = 'sk_live_cardfee_test';
process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_live_cardfee_test';

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { WORLD_LIVE } from '../lib/defaults';
import { getSettings, updateSettings } from '../lib/settings';
import { allCodes } from '../lib/invites';
import { CAMERA_META, CARD_FEE_META, splitCharge } from '../lib/tickets';
import { paidLines } from '../app/cards';
import {
  STRIPE_FIXED_CENTS,
  STRIPE_PCT,
  applicationFee,
  cardFeeFor,
  floorEstimate,
  orderSummary,
  shownPrice,
  stripeFeeOn,
  venueSettlement,
} from '../lib/tierMath';
import { stripe } from '../lib/stripe';
import { POST as intentRoute } from '../app/api/ticket/intent/route';
import { POST as confirmRoute } from '../app/api/ticket/confirm/route';
import { reset, guest } from './helpers';

// ── a stand-in for Stripe's PaymentIntents ───────────────────────────────

type FakeIntent = {
  id: string;
  client_secret: string;
  status: string;
  amount: number;
  application_fee_amount?: number | null;
  metadata: Record<string, string>;
  description?: string;
};
const intents = new Map<string, FakeIntent>();
const accounts = new Map<string, string | null>();
let made = 0;
const copy = (i: FakeIntent) => ({ ...i, metadata: { ...i.metadata } });

Object.assign(stripe().paymentIntents, {
  async create(
    p: {
      amount: number;
      application_fee_amount?: number;
      metadata: Record<string, string>;
      description?: string;
    },
    opts?: { stripeAccount?: string }
  ) {
    const id = `pi_fee_${++made}`;
    const i: FakeIntent = {
      id,
      client_secret: `${id}_secret`,
      status: 'requires_payment_method',
      amount: p.amount,
      application_fee_amount: p.application_fee_amount ?? null,
      metadata: { ...p.metadata },
      description: p.description,
    };
    intents.set(id, i);
    accounts.set(id, opts?.stripeAccount ?? null);
    return copy(i);
  },
  async retrieve(id: string) {
    const i = intents.get(id);
    if (!i) throw new Error('no such intent');
    return copy(i);
  },
  async update(
    id: string,
    p: {
      amount?: number;
      application_fee_amount?: number;
      metadata?: Record<string, string>;
      description?: string;
    }
  ) {
    const i = intents.get(id);
    if (!i) throw new Error('no such intent');
    if (p.amount !== undefined) i.amount = p.amount;
    if (p.application_fee_amount !== undefined) i.application_fee_amount = p.application_fee_amount;
    if (p.metadata) i.metadata = { ...i.metadata, ...p.metadata };
    if (p.description !== undefined) i.description = p.description;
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

async function fresh(o: { passCardFee: boolean; venue?: string }) {
  await reset(40);
  await q(`DELETE FROM ticket_tiers`);
  await q(`UPDATE settings SET venue_account_live = $1, venue_ready_live = $2 WHERE id = 1`, [
    o.venue ?? '',
    !!o.venue,
  ]);
  intents.clear();
  accounts.clear();
  const res = await updateSettings({
    ticketPrice: 2000,
    cameraPrice: 1500,
    splitPct: 80,
    passCardFee: o.passCardFee,
  });
  assert.ok(res.ok, JSON.stringify(res));
}

// ── the fee itself ───────────────────────────────────────────────────────

test('the card fee always leaves the ticket whole, however Stripe rounds', () => {
  const pct = (t: number) => t * STRIPE_PCT;
  for (let base = 1; base <= 60000; base++) {
    const fee = cardFeeFor(base);
    const total = base + fee;
    // Nearest-cent rounding, as stripeFeeOn has it, and the worst case of
    // always rounding up: either way at least the base is left.
    assert.ok(total - stripeFeeOn(total) >= base, `round: ${base}`);
    assert.ok(total - (Math.ceil(pct(total)) + STRIPE_FIXED_CENTS) >= base, `ceil: ${base}`);
    // And never more than a cent over the exact gross-up.
    const exact = (base + STRIPE_FIXED_CENTS) / (1 - STRIPE_PCT) - base;
    assert.ok(fee - exact < 1, `tight: ${base}`);
  }
});

test('the fee matches what venues charge for the same ticket', () => {
  // ErF's own checkout: a $15 ticket, $0.76 card processing fee.
  assert.equal(cardFeeFor(1500), 76);
  assert.equal(cardFeeFor(2000), 91);
  assert.equal(cardFeeFor(0), 0);
  assert.equal(cardFeeFor(-500), 0);
});

test('with the guest paying the fee, the split is of the whole ticket and the camera comes back whole', () => {
  const cardFee = cardFeeFor(3500);
  assert.equal(applicationFee({ ticket: 2000, camera: 1500, splitPct: 80, cardFee }), 1600 + 1500);
  // Without it, as before: the split of the ticket's net, the camera less 2.9%.
  assert.equal(applicationFee({ ticket: 2000, camera: 1500, splitPct: 80 }), 1530 + 1456);

  // And the venue is left with its share of the whole ticket, or a cent more.
  for (const [ticket, camera] of [[500, 0], [2000, 0], [2000, 1500], [4500, 1500], [10000, 0]]) {
    for (const splitPct of [0, 20, 50, 80, 100]) {
      const fee = cardFeeFor(ticket + camera);
      const total = ticket + camera + fee;
      const app = applicationFee({ ticket, camera, splitPct, cardFee: fee });
      const venueKeeps = total - stripeFeeOn(total) - app;
      const owed = ticket - Math.round((ticket * splitPct) / 100);
      assert.ok(venueKeeps >= owed && venueKeeps <= owed + 1, `${ticket}+${camera} @${splitPct}`);
    }
  }
});

test('settling counts each ticket as it was sold: whole when the guest paid the fee', () => {
  // Evan's terms: ErF gets $650 + 20%. YOUR % 80, VENUE FIRST $812.50.
  const rows = Array.from({ length: 100 }, () => ({
    ticket: 2000,
    camera: null,
    cardFee: cardFeeFor(2000),
    fee: applicationFee({ ticket: 2000, camera: 0, splitPct: 80, cardFee: cardFeeFor(2000) }),
  }));
  const s = venueSettlement(rows, 81250, 80);
  assert.equal(s.net, 200000, 'every ticket whole');
  assert.equal(s.net - s.target, 65000 + 0.2 * 200000, 'the venue ends with $650 + 20%');
  assert.equal(s.owed, 65000, 'SETTLE hands back the $650');

  // A night that changed the setting halfway: the old tickets keep their net.
  const mixed = venueSettlement(
    [rows[0], { ticket: 2000, camera: null, fee: applicationFee({ ticket: 2000, camera: 0, splitPct: 80 }) }],
    0,
    80
  );
  assert.equal(mixed.net, 2000 + (2000 - stripeFeeOn(2000)));
});

test('splitCharge takes the card fee out of the amount, and only a sane one', () => {
  assert.deepEqual(splitCharge(3621, { [CAMERA_META]: '1500', [CARD_FEE_META]: '121' }), {
    ticket: 2000,
    camera: 1500,
    cardFee: 121,
  });
  assert.deepEqual(splitCharge(2091, { [CARD_FEE_META]: '91' }), { ticket: 2000, camera: null, cardFee: 91 });
  for (const bad of ['abc', '-5', '9.5', '2091', '99999']) {
    assert.deepEqual(
      splitCharge(2091, { [CARD_FEE_META]: bad }),
      { ticket: 2091, camera: null, cardFee: null },
      bad
    );
  }
});

test('every price a guest sees is the price they pay', () => {
  assert.equal(shownPrice(2000, true), 2091);
  assert.equal(shownPrice(2000, false), 2000);
  const order = orderSummary({ ticket: 2000, camera: 1500, fee: cardFeeFor(3500), total: 3500 + cardFeeFor(3500) });
  assert.deepEqual(
    order.lines.map((l) => [l.label, l.amount]),
    [['TICKET', 2000], ['DISPOSABLE CAMERA', 1500], ['CARD PROCESSING FEE', cardFeeFor(3500)]]
  );
  assert.equal(order.total, 3500 + cardFeeFor(3500));
  // The floor estimate takes nothing off for Stripe when guests pay it.
  assert.deepEqual(floorEstimate([{ price: 2000, cap: null }], 10, true), {
    sold: 10, gross: 20000, fees: 0, net: 20000, unsold: 0,
  });
});

// ── settings ─────────────────────────────────────────────────────────────

test('passing the fee on is off until admin turns it on, and only takes yes or no', async () => {
  await q(`UPDATE settings SET pass_card_fee = false WHERE id = 1`);
  assert.equal((await getSettings()).passCardFee, false);
  assert.ok((await updateSettings({ passCardFee: true })).ok);
  assert.equal((await getSettings()).passCardFee, true);
  assert.ok((await updateSettings({ passCardFee: 'false' })).ok);
  assert.equal((await getSettings()).passCardFee, false);
  assert.equal((await updateSettings({ passCardFee: 'yes' })).ok, false);
  assert.equal((await getSettings()).passCardFee, false);
});

// ── at checkout ──────────────────────────────────────────────────────────

test('the checkout charges the fee on top, and moves it with the camera', async () => {
  await fresh({ passCardFee: true });
  const g = await guest('PAYS THE FEE');

  const first = await call(intentRoute, { code: g.code });
  assert.equal(first.result, 'ok');
  assert.equal(first.amount, 2000 + cardFeeFor(2000));
  assert.equal(first.ticketAmount, 2000);
  assert.equal(first.cardFee, cardFeeFor(2000));
  assert.equal(first.passCardFee, true);
  const live = [...intents.values()].find((i) => i.client_secret === first.clientSecret)!;
  assert.equal(live.metadata[CARD_FEE_META], String(cardFeeFor(2000)));

  const on = await call(intentRoute, { code: g.code, camera: true });
  assert.equal(on.clientSecret, first.clientSecret, 'the same intent, changed in place');
  assert.equal(on.amount, 3500 + cardFeeFor(3500), 'the fee is on the whole order');
  assert.equal(intents.get(live.id)!.metadata[CARD_FEE_META], String(cardFeeFor(3500)));
  // The receipt and the venue's dashboard itemize it, so the total explains itself.
  assert.equal(
    intents.get(live.id)!.description,
    'HYPERLINK — TICKET $20 + DISPOSABLE CAMERA (SOUVENIR, YOU DEVELOP IT) $15 + CARD PROCESSING FEE $1.36'
  );

  // Admin turns it off: the next visit takes it off the same intent.
  assert.ok((await updateSettings({ passCardFee: false })).ok);
  const off = await call(intentRoute, { code: g.code, camera: true });
  assert.equal(off.clientSecret, first.clientSecret);
  assert.equal(off.amount, 3500);
  assert.equal(off.cardFee, 0);
  assert.equal(intents.get(live.id)!.metadata[CARD_FEE_META], '0');
});

test('once paid, the fee is recorded apart from the ticket and camera', async () => {
  await fresh({ passCardFee: true });
  const g = await guest('PAID IT');
  const r = await call(intentRoute, { code: g.code, camera: true });
  const intent = [...intents.values()].find((i) => i.client_secret === r.clientSecret)!;
  intent.status = 'succeeded';

  assert.equal((await call(confirmRoute, { code: g.code })).result, 'paid');
  const row = (await allCodes(WORLD_LIVE)).find((c) => c.code === g.code)!;
  assert.equal(row.ticket_amount, 2000, 'the ticket is still $20');
  assert.equal(row.camera_amount, 1500);
  assert.equal(row.card_fee, cardFeeFor(3500));
});

test('through the venue, the fee on the intent is the split of the whole ticket plus the camera', async () => {
  await fresh({ passCardFee: true, venue: 'acct_venue_fee' });
  const g = await guest('AT THE VENUE');
  const r = await call(intentRoute, { code: g.code, camera: true });
  assert.equal(r.result, 'ok');
  assert.equal(r.account, 'acct_venue_fee');
  const intent = [...intents.values()].find((i) => i.client_secret === r.clientSecret)!;
  assert.equal(accounts.get(intent.id), 'acct_venue_fee', 'made on the venue account');
  assert.equal(intent.amount, 3500 + cardFeeFor(3500));
  assert.equal(intent.application_fee_amount, 1600 + 1500);
  await q(`UPDATE settings SET venue_account_live = '', venue_ready_live = false WHERE id = 1`);
});

test('the paid card lists the fee, so it adds up to what the card was charged', () => {
  const text = (lines: ReturnType<typeof paidLines>) =>
    lines.map((l) => l.spans.map((x) => x.t).join('')).join('\n');
  const paid = text(paidLines({ tier: { name: 'SUGGESTED', price: 2000 }, camera: 1500, cardFee: 136 }));
  assert.match(paid, /SUGGESTED · \$20\n.*\+ DISPOSABLE CAMERA · \$15\n.*\+ CARD PROCESSING FEE · \$1\.36/);
  assert.doesNotMatch(text(paidLines({ tier: { name: 'SUGGESTED', price: 2000 } })), /FEE/);
});
