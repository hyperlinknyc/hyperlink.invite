// The disposable camera add-on at checkout.
//
// What matters: the camera's price is the server's, never the browser's;
// ticking and unticking it moves the amount on the one intent the seat
// already has (no second charge); and once paid, the camera is recorded
// apart from the ticket, so the door take and the venue's split stay about
// tickets while admin still knows how many cameras to hand out.
//
// Stripe itself is replaced by an in-memory stand-in: the route talks to the
// same client object lib/stripe.ts hands everyone, so swapping its methods
// here is enough, and nothing leaves the machine. This file runs in its own
// process (node --test runs one per file), so the keys set below reach no
// other test.
process.env.STRIPE_SECRET_KEY = 'sk_live_camera_test';
process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_live_camera_test';

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { WORLD_LIVE, DEFAULTS } from '../lib/defaults';
import { getSettings, updateSettings } from '../lib/settings';
import { markTicketPaid, allCodes } from '../lib/invites';
import { saveTiers, tierStats } from '../lib/tiers';
import { splitCharge, CAMERA_META } from '../lib/tickets';
import { stripe } from '../lib/stripe';
import { paidLines } from '../app/cards';
import { POST as intentRoute } from '../app/api/ticket/intent/route';
import { POST as confirmRoute } from '../app/api/ticket/confirm/route';
import { reset, guest } from './helpers';

// ── a stand-in for Stripe's PaymentIntents ───────────────────────────────

type FakeIntent = {
  id: string;
  client_secret: string;
  status: string;
  amount: number;
  metadata: Record<string, string>;
  description?: string;
};
const intents = new Map<string, FakeIntent>();
let made = 0;
const copy = (i: FakeIntent) => ({ ...i, metadata: { ...i.metadata } });

Object.assign(stripe().paymentIntents, {
  async create(p: { amount: number; metadata: Record<string, string>; description?: string }) {
    const id = `pi_fake_${++made}`;
    const i: FakeIntent = {
      id,
      client_secret: `${id}_secret`,
      status: 'requires_payment_method',
      amount: p.amount,
      metadata: { ...p.metadata },
      description: p.description,
    };
    intents.set(id, i);
    return copy(i);
  },
  async retrieve(id: string) {
    const i = intents.get(id);
    if (!i) throw new Error('no such intent');
    return copy(i);
  },
  async update(
    id: string,
    p: { amount?: number; metadata?: Record<string, string>; description?: string }
  ) {
    const i = intents.get(id);
    if (!i) throw new Error('no such intent');
    if (p.amount !== undefined) i.amount = p.amount;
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

/** Every request from its own address, so the rate limit never trips. */
let ip = 0;
async function call(
  route: (req: Request) => Promise<Response>,
  body: Record<string, unknown>
) {
  const res = await route(
    new Request('http://local/api/ticket', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.0.0.${++ip}` },
      body: JSON.stringify(body),
    })
  );
  return res.json();
}

async function fresh(prices: { ticketPrice: number; cameraPrice: number }) {
  await reset(40);
  await q(`DELETE FROM ticket_tiers`);
  intents.clear();
  const res = await updateSettings(prices);
  assert.ok(res.ok, JSON.stringify(res));
}

// ── the split ────────────────────────────────────────────────────────────

test('splitCharge takes the camera out of the amount, and only a sane one', () => {
  assert.deepEqual(splitCharge(3500, { [CAMERA_META]: '1500' }), { ticket: 2000, camera: 1500, cardFee: null });
  assert.deepEqual(splitCharge(2000, {}), { ticket: 2000, camera: null, cardFee: null });
  assert.deepEqual(splitCharge(2000, { [CAMERA_META]: '0' }), { ticket: 2000, camera: null, cardFee: null });
  assert.deepEqual(splitCharge(2000, null), { ticket: 2000, camera: null, cardFee: null });
  // Edited by hand in the dashboard, or nonsense: the whole amount stays the
  // ticket's, so the venue's arithmetic is never short.
  for (const bad of ['abc', '-500', '15.5', '9999']) {
    assert.deepEqual(splitCharge(2000, { [CAMERA_META]: bad }), { ticket: 2000, camera: null, cardFee: null }, bad);
  }
  assert.deepEqual(splitCharge(null, { [CAMERA_META]: '1500' }), { ticket: null, camera: null, cardFee: null });
});

// ── settings ─────────────────────────────────────────────────────────────

test('the camera is on sale at $15 out of the box, and admin can change or stop it', async () => {
  await reset(40);
  assert.equal(DEFAULTS.cameraPrice, 1500);
  assert.equal((await getSettings()).cameraPrice, 1500);

  assert.ok((await updateSettings({ cameraPrice: 2000 })).ok);
  assert.equal((await getSettings()).cameraPrice, 2000);
  assert.ok((await updateSettings({ cameraPrice: 0 })).ok);
  assert.equal((await getSettings()).cameraPrice, 0);

  // A stray zero or a sign is refused rather than charged.
  for (const bad of [-1, 20001, 'fifteen']) {
    const res = await updateSettings({ cameraPrice: bad });
    assert.equal(res.ok, false, String(bad));
  }
  assert.equal((await getSettings()).cameraPrice, 0);
  assert.ok((await updateSettings({ cameraPrice: 1500 })).ok);
});

// ── the intent ───────────────────────────────────────────────────────────

test('ticking the camera moves the same intent to ticket + camera, and back', async () => {
  await fresh({ ticketPrice: 2000, cameraPrice: 1500 });
  const g = await guest('SNAPPER');

  const first = await call(intentRoute, { code: g.code });
  assert.equal(first.result, 'ok');
  assert.equal(first.amount, 2000);
  assert.equal(first.cameraPrice, 1500, 'the checkout is told it can offer one');
  assert.equal(first.camera, false, 'never added unasked');

  const on = await call(intentRoute, { code: g.code, camera: true });
  assert.equal(on.result, 'ok');
  assert.equal(on.clientSecret, first.clientSecret, 'one intent per seat, changed in place');
  assert.equal(on.amount, 3500);
  assert.equal(on.camera, true);
  assert.equal(on.ticketAmount, 2000);
  const live = [...intents.values()].find((i) => i.client_secret === on.clientSecret)!;
  assert.equal(live.metadata[CAMERA_META], '1500');
  assert.equal(live.description, 'HYPERLINK — TICKET $20 + DISPOSABLE CAMERA (SOUVENIR, YOU DEVELOP IT) $15');

  const off = await call(intentRoute, { code: g.code, camera: false });
  assert.equal(off.clientSecret, first.clientSecret);
  assert.equal(off.amount, 2000);
  const after = intents.get(live.id)!;
  assert.equal(after.metadata[CAMERA_META], '0', 'unticking clears it on the intent');
  assert.equal(after.description, '');
  assert.equal(intents.size, 1, 'no second charge was ever opened');
});

test('the browser cannot price the camera, or add one that is off sale', async () => {
  await fresh({ ticketPrice: 2000, cameraPrice: 1500 });
  const g = await guest('HAGGLER');

  // Only a literal true asks for one, and the price sent along is ignored.
  const sly = await call(intentRoute, { code: g.code, camera: 'yes', cameraPrice: 1 });
  assert.equal(sly.amount, 2000);
  const priced = await call(intentRoute, { code: g.code, camera: true, cameraPrice: 1 });
  assert.equal(priced.amount, 3500);

  // Taken off sale while a page was open: a stale tick buys nothing.
  assert.ok((await updateSettings({ cameraPrice: 0 })).ok);
  const stale = await call(intentRoute, { code: g.code, camera: true });
  assert.equal(stale.amount, 2000);
  assert.equal(stale.camera, false);
  assert.equal(stale.cameraPrice, 0, 'and the checkout is told to stop offering it');
});

test('on a sliding scale the camera rides on top of the tier, and survives a change of tier', async () => {
  await fresh({ ticketPrice: 0, cameraPrice: 1500 });
  const saved = await saveTiers([
    { name: 'SUPPORTER', blurb: '', price: 3500, cap: null },
    { name: 'STANDARD', blurb: '', price: 2000, cap: null },
  ]);
  assert.ok(saved.ok, JSON.stringify(saved));
  const by = Object.fromEntries(saved.tiers.map((t) => [t.name, t]));
  const g = await guest('TIERED');

  const a = await call(intentRoute, { code: g.code, tierId: by.SUPPORTER.id, camera: true });
  assert.equal(a.amount, 5000);
  assert.equal(a.ticketAmount, 3500);
  assert.equal(intents.get(`pi_fake_${made}`)!.description, 'HYPERLINK — SUPPORTER $35 + DISPOSABLE CAMERA (SOUVENIR, YOU DEVELOP IT) $15');

  const b = await call(intentRoute, { code: g.code, tierId: by.STANDARD.id, camera: true });
  assert.equal(b.clientSecret, a.clientSecret);
  assert.equal(b.amount, 3500);
  assert.equal(b.ticketAmount, 2000);
});

// ── settling ─────────────────────────────────────────────────────────────

test('once paid, the camera is recorded apart from the ticket and kept out of the door take', async () => {
  await fresh({ ticketPrice: 2000, cameraPrice: 1500 });
  const withCam = await guest('WITH CAMERA');
  const without = await guest('NO CAMERA');

  const r = await call(intentRoute, { code: withCam.code, camera: true });
  const intent = [...intents.values()].find((i) => i.client_secret === r.clientSecret)!;
  intent.status = 'succeeded'; // as Stripe reports it once the card goes through

  const confirmed = await call(confirmRoute, { code: withCam.code });
  assert.equal(confirmed.result, 'paid');
  assert.equal(confirmed.camera, 1500);

  await markTicketPaid(without.code, 'pi_plain', 2000);

  const rows = new Map((await allCodes(WORLD_LIVE)).map((c) => [c.code, c]));
  assert.equal(rows.get(withCam.code)!.ticket_status, 'paid');
  assert.equal(rows.get(withCam.code)!.ticket_amount, 2000, 'the ticket is still $20');
  assert.equal(rows.get(withCam.code)!.camera_amount, 1500);
  assert.equal(rows.get(without.code)!.camera_amount, null);

  // The door take — what the venue's split is worked out from — is tickets.
  const stats = await tierStats(WORLD_LIVE);
  assert.equal(stats.revenue, 4000);
  assert.equal(stats.paid, 2);

  // A second confirmation (the webhook landing after) changes nothing.
  assert.equal(await markTicketPaid(withCam.code, intent.id, 3500, null), false);
  const again = (await allCodes(WORLD_LIVE)).find((c) => c.code === withCam.code)!;
  assert.equal(again.camera_amount, 1500);
  assert.equal(again.ticket_amount, 2000);
});

test('an intent found already paid is split the same way', async () => {
  await fresh({ ticketPrice: 2000, cameraPrice: 1500 });
  const g = await guest('CLOSED THE TAB');
  const r = await call(intentRoute, { code: g.code, camera: true });
  const intent = [...intents.values()].find((i) => i.client_secret === r.clientSecret)!;
  intent.status = 'succeeded';

  // Back on the page after paying: the intent route settles it on sight.
  const back = await call(intentRoute, { code: g.code });
  assert.equal(back.result, 'paid');
  const row = (await allCodes(WORLD_LIVE)).find((c) => c.code === g.code)!;
  assert.equal(row.ticket_amount, 2000);
  assert.equal(row.camera_amount, 1500);
});

// ── the confirmation card ────────────────────────────────────────────────

test('the paid card names the camera and where to collect it, and only when bought', () => {
  const text = (lines: ReturnType<typeof paidLines>) =>
    lines.map((l) => l.spans.map((s) => s.t).join('')).join('\n');

  const bought = text(paidLines({ position: 7, tier: { name: 'STANDARD', price: 2000 }, camera: 1500 }));
  assert.match(bought, /\+ DISPOSABLE CAMERA · \$15/);
  assert.match(bought, /YOUR CAMERA IS WAITING AT THE DOOR\./);

  const none = text(paidLines({ position: 7, tier: { name: 'STANDARD', price: 2000 } }));
  assert.doesNotMatch(none, /CAMERA/);
  assert.equal(
    none,
    text(paidLines({ position: 7, tier: { name: 'STANDARD', price: 2000 }, camera: null })),
    'no camera reads exactly as it did before the add-on existed'
  );

  // A camera with nothing else on the card still gets its own paragraph.
  const bare = text(paidLines({ camera: 1500 }));
  assert.match(bare, /DISPOSABLE CAMERA/);
});
