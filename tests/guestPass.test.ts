// Guest list codes: single use, the ticket free, a camera still paid, and no
// free seat opening cheaper places. Stripe is a stand-in; this file runs in
// its own process, so the keys below reach no other test.
process.env.STRIPE_SECRET_KEY = 'sk_live_guest_test';
process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_live_guest_test';

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { WORLD_DEMO, WORLD_LIVE } from '../lib/defaults';
import { updateSettings } from '../lib/settings';
import { createPass, deletePass, deleteUnusedPasses, listPasses } from '../lib/guestPass';
import { stripe } from '../lib/stripe';
import { POST as listRoute } from '../app/api/ticket/guestlist/route';
import { POST as intentRoute } from '../app/api/ticket/intent/route';
import { POST as confirmRoute } from '../app/api/ticket/confirm/route';
import { reset, guest } from './helpers';

type Fake = { id: string; client_secret: string; status: string; amount: number; metadata: Record<string, string> };
const intents = new Map<string, Fake>();
let made = 0;
Object.assign(stripe().paymentIntents, {
  async create(p: { amount: number; metadata: Record<string, string> }) {
    const id = `pi_gl_${++made}`;
    const i = { id, client_secret: `${id}_s`, status: 'requires_payment_method', amount: p.amount, metadata: { ...p.metadata } };
    intents.set(id, i);
    return { ...i };
  },
  async retrieve(id: string) {
    const i = intents.get(id);
    if (!i) throw new Error('no such intent');
    return { ...i };
  },
  async update(id: string, p: { amount: number; metadata: Record<string, string> }) {
    const i = intents.get(id)!;
    Object.assign(i, { amount: p.amount, metadata: { ...i.metadata, ...p.metadata } });
    return { ...i };
  },
  async cancel(id: string) {
    const i = intents.get(id)!;
    i.status = 'canceled';
    return { ...i };
  },
});

let ip = 0;
async function call(route: (req: Request) => Promise<Response>, body: Record<string, unknown>) {
  const res = await route(
    new Request('http://local/api/ticket', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${++ip}` },
      body: JSON.stringify(body),
    })
  );
  return res.json();
}

const seatOf = async (code: string) =>
  (await q(`SELECT ticket_status, ticket_amount, camera_amount, guest_pass FROM codes WHERE code = $1`, [code]))[0];

async function fresh(cameraPrice: number) {
  await reset(40);
  await q(`DELETE FROM ticket_tiers`);
  await q(`DELETE FROM guest_passes`);
  intents.clear();
  const res = await updateSettings({ ticketPrice: 2000, cameraPrice, passCardFee: false });
  assert.ok(res.ok, JSON.stringify(res));
}

test('a code makes one ticket free, once', async () => {
  await fresh(0);
  const a = await guest('A');
  const b = await guest('B');
  const pass = await createPass(WORLD_LIVE, 'DJ friend');

  assert.deepEqual(await call(listRoute, { code: a.code, pass: pass.toLowerCase() }), { result: 'paid' });
  assert.deepEqual(await seatOf(a.code), { ticket_status: 'paid', ticket_amount: 0, camera_amount: null, guest_pass: pass });
  assert.equal((await call(listRoute, { code: b.code, pass })).result, 'badpass');
  assert.equal((await seatOf(b.code)).ticket_status, 'unclaimed');
  assert.equal(await deletePass(pass), false, 'a used code stays');
  assert.equal((await listPasses())[0].claimed, true);
});

test('a seat takes one code, and a demo code does not work on the live party', async () => {
  await fresh(1500);
  const a = await guest('A');
  const first = await createPass(WORLD_LIVE, '');
  const second = await createPass(WORLD_LIVE, '');
  const demo = await createPass(WORLD_DEMO, '');
  assert.equal((await call(listRoute, { code: a.code, pass: demo })).result, 'badpass');
  assert.equal((await call(listRoute, { code: a.code, pass: first })).result, 'guestlist');
  assert.equal((await call(listRoute, { code: a.code, pass: second })).result, 'badpass');
  // Entered but not finished: deleting it takes it off the seat.
  assert.equal(await deletePass(first), true);
  assert.equal((await seatOf(a.code)).guest_pass, null);
});

test('a camera is still paid, and an open ticket charge is cancelled', async () => {
  await fresh(1500);
  const a = await guest('A');
  assert.equal((await call(intentRoute, { code: a.code })).amount, 2000);
  const open = [...intents.values()][0];
  const pass = await createPass(WORLD_LIVE, '');
  assert.equal((await call(listRoute, { code: a.code, pass })).result, 'guestlist');
  assert.equal((await call(intentRoute, { code: a.code })).result, 'guestlist');

  const r = await call(intentRoute, { code: a.code, camera: true });
  assert.equal(r.amount, 1500);
  assert.equal(r.ticketAmount, 0);
  open.status = 'succeeded';
  assert.equal((await call(confirmRoute, { code: a.code })).result, 'paid');
  assert.deepEqual(await seatOf(a.code), { ticket_status: 'paid', ticket_amount: 0, camera_amount: 1500, guest_pass: pass });
});

test('dropping the camera cancels its charge and the ticket is still free', async () => {
  await fresh(1500);
  const a = await guest('A');
  const pass = await createPass(WORLD_LIVE, '');
  await call(listRoute, { code: a.code, pass });
  await call(intentRoute, { code: a.code, camera: true });
  assert.deepEqual(await call(listRoute, { code: a.code, claim: true }), { result: 'paid' });
  assert.equal([...intents.values()][0].status, 'canceled');
  assert.equal((await seatOf(a.code)).camera_amount, null);
});

test('claim without a code does nothing', async () => {
  await fresh(1500);
  const a = await guest('A');
  assert.equal((await call(listRoute, { code: a.code, claim: true })).result, 'invalid');
  assert.equal((await seatOf(a.code)).ticket_status, 'unclaimed');
});

test('delete all unused keeps the claimed code', async () => {
  await fresh(0);
  const a = await guest('A');
  const used = await createPass(WORLD_LIVE, '');
  await createPass(WORLD_LIVE, '');
  await createPass(WORLD_DEMO, '');
  await call(listRoute, { code: a.code, pass: used });
  assert.equal(await deleteUnusedPasses(), 2);
  assert.deepEqual((await listPasses()).map((p) => p.pass), [used]);
});
