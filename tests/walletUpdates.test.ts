import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http2 from 'node:http2';
import type { TLSSocket } from 'node:tls';
import { generateKeyPairSync } from 'node:crypto';
import forge from 'node-forge';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { q } from '../lib/db';
import { WORLD_DEMO } from '../lib/defaults';
import { acceptInvite, DEMO_ADDRESS, mintSeedCode } from '../lib/invites';
import { doorLookup, ticketByToken } from '../lib/door';
import { sessionCookie } from '../lib/adminAuth';
import { updateSettings } from '../lib/settings';
import { applePassJson, type PassEvent } from '../lib/wallet';
import { passAddressFor } from '../lib/applePassFile';
import { addressRef, tokenFromAddressRef } from '../lib/passAddress';
import { passSerial, walletAuthToken } from '../lib/walletService';
import { checkAddressDrop, passesChanged, setPushTarget, settled } from '../lib/walletUpdates';
import { GET as walletGet, POST as walletPost } from '../app/api/wallet/v1/[...path]/route';
import { GET as statusGet } from '../app/api/status/route';
import { POST as settingsPost } from '../app/api/admin/settings/route';
import { POST as adminWallet } from '../app/api/admin/wallet/route';
import { POST as revokePost } from '../app/api/admin/revoke/route';
import AddressPage from '../app/a/[ref]/page';
import { reset, guest } from './helpers';

process.env.SESSION_SECRET ??= 'test-secret';
// tsx compiles the page's JSX to React.createElement; Next does this itself.
(globalThis as { React?: typeof React }).React = React;

// ── a stand-in for Apple's push service ─────────────────────────────

type Cert = { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey; certPem: string; keyPem: string };

function makeCert(cn: string, issuer?: Cert, host?: string): Cert {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keyPem = privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
  const key = forge.pki.privateKeyFromPem(keyPem) as forge.pki.rsa.PrivateKey;
  const cert = forge.pki.createCertificate();
  cert.publicKey = forge.pki.setRsaPublicKey(key.n, key.e);
  cert.serialNumber = String(Math.floor(Math.random() * 1e9));
  cert.validity.notBefore = new Date(Date.now() - 86400e3);
  cert.validity.notAfter = new Date(Date.now() + 86400e3);
  cert.setSubject([{ name: 'commonName', value: cn }]);
  cert.setIssuer([{ name: 'commonName', value: issuer ? issuer.cert.subject.getField('CN').value : cn }]);
  cert.setExtensions(
    issuer
      ? host
        ? [{ name: 'subjectAltName', altNames: [{ type: 2, value: host }] }]
        : []
      : [{ name: 'basicConstraints', cA: true }]
  );
  cert.sign(issuer ? issuer.key : key, forge.md.sha256.create());
  return { cert, key, certPem: forge.pki.certificateToPem(cert), keyPem };
}

type Push = { token: string; topic: string; body: string; client: string };
const pushes: Push[] = [];
let apns: http2.Http2SecureServer;
const saved = { ...process.env };

before(async () => {
  const ca = makeCert('Test CA');
  const server = makeCert('localhost', ca, 'localhost');
  const pass = makeCert('Pass Type ID: pass.test', ca);
  process.env.APPLE_PASS_TYPE_ID = 'pass.test';
  process.env.APPLE_TEAM_ID = 'TEAM123456';
  process.env.APPLE_PASS_CERT = pass.certPem;
  process.env.APPLE_PASS_KEY = pass.keyPem;
  process.env.APPLE_WWDR_CERT = ca.certPem;

  apns = http2.createSecureServer({ key: server.keyPem, cert: server.certPem, requestCert: true, rejectUnauthorized: false });
  apns.on('stream', (stream, headers) => {
    let body = '';
    stream.setEncoding('utf8');
    stream.on('data', (c: string) => (body += c));
    stream.on('end', () => {
      const token = String(headers[':path']).replace('/3/device/', '');
      const peer = (stream.session?.socket as TLSSocket | undefined)?.getPeerCertificate();
      pushes.push({ token, topic: String(headers['apns-topic']), body, client: String(peer?.subject?.CN ?? '') });
      if (token === 'dead') {
        stream.respond({ ':status': 410 });
        stream.end(JSON.stringify({ reason: 'Unregistered' }));
      } else if (token === 'bad') {
        stream.respond({ ':status': 400 });
        stream.end(JSON.stringify({ reason: 'BadDeviceToken' }));
      } else {
        stream.respond({ ':status': 200 });
        stream.end();
      }
    });
  });
  await new Promise<void>((r) => apns.listen(0, r));
  const port = (apns.address() as { port: number }).port;
  setPushTarget({ origin: `https://localhost:${port}`, ca: ca.certPem });
});

after(async () => {
  setPushTarget(undefined);
  process.env = saved;
  await new Promise((r) => apns.close(r));
});

// ── helpers ──────────────────────────────────────────────────────────

const ORIGIN = 'https://hyperlink.nyc';
const EVENT: PassEvent = {
  edition: 'EDITION 001',
  eventDate: 'SAT 02.06',
  eventTime: '22:00 - 02:00',
  hood: 'BUSHWICK, BROOKLYN',
  igHandle: '@hyperlink.nyc',
  startsAt: '',
  endsAt: '',
};

const tokenOf = async (code: string) =>
  String((await q(`SELECT door_token FROM codes WHERE code = $1`, [code]))[0].door_token);

async function demoGuest(name: string) {
  const s = await mintSeedCode(WORLD_DEMO, { color: 'VIOLET', allowDuplicate: true });
  if (!s.ok) throw new Error(s.reason);
  const r = await acceptInvite(s.code, name, '');
  if (!r.ok) throw new Error(r.reason);
  return s.code;
}

function wallet(method: 'GET' | 'POST', path: string[], opts: { auth?: string; body?: unknown; query?: string } = {}) {
  const req = new Request(`${ORIGIN}/api/wallet/v1/${path.join('/')}${opts.query ?? ''}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(opts.auth ? { Authorization: opts.auth } : {}) },
    ...(opts.body ? { body: JSON.stringify(opts.body) } : {}),
  });
  const ctx = { params: Promise.resolve({ path }) };
  return method === 'POST' ? walletPost(req, ctx) : walletGet(req, ctx);
}

/** A phone adding the pass, as Wallet reports it. */
async function addToWallet(token: string, demo: boolean, device: string, pushToken: string) {
  const serial = passSerial(token, demo);
  const res = await wallet('POST', ['devices', device, 'registrations', 'pass.test', serial], {
    auth: `ApplePass ${walletAuthToken(serial)}`,
    body: { pushToken },
  });
  assert.equal(res.status, 201);
  return serial;
}

const changes = (device: string, since?: string) =>
  wallet('GET', ['devices', device, 'registrations', 'pass.test'], {
    query: since ? `?passesUpdatedSince=${since}` : '',
  });

const admin = (url: string, body: unknown) =>
  new Request(`${ORIGIN}${url}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', cookie: sessionCookie().split(';')[0] },
    body: JSON.stringify(body),
  });

const addressValue = async (token: string) => {
  const t = await ticketByToken(token);
  assert.ok(t.ok);
  const j = applePassJson(t.guest, EVENT, `${ORIGIN}/d/${token}`, { passTypeIdentifier: 'pass.test', teamIdentifier: 'T' }, await passAddressFor(t.guest, ORIGIN)) as any;
  return j.eventTicket.backFields.find((f: any) => f.key === 'address');
};
/** The front's WHERE: the neighbourhood, then the address and its alert. */
const whereField = async (token: string) => {
  const t = await ticketByToken(token);
  assert.ok(t.ok);
  const j = applePassJson(t.guest, EVENT, `${ORIGIN}/d/${token}`, { passTypeIdentifier: 'pass.test', teamIdentifier: 'T' }, await passAddressFor(t.guest, ORIGIN)) as any;
  return j.eventTicket.auxiliaryFields.find((f: any) => f.key === 'hood');
};
const addressLinkField = async (token: string) => {
  const t = await ticketByToken(token);
  assert.ok(t.ok);
  const j = applePassJson(t.guest, EVENT, `${ORIGIN}/d/${token}`, { passTypeIdentifier: 'pass.test', teamIdentifier: 'T' }, await passAddressFor(t.guest, ORIGIN)) as any;
  return j.eventTicket.backFields.find((f: any) => f.key === 'address-link');
};

const page = async (ref: string) => renderToStaticMarkup(await AddressPage({ params: Promise.resolve({ ref }) }));

const LIVE_DEVICE = 'aaaa1111bbbb2222cccc3333dddd4444';
const DEMO_DEVICE = 'eeee5555ffff6666aaaa7777bbbb8888';
const GONE_DEVICE = '9999000011112222333344445555aaaa';

// ── tests ────────────────────────────────────────────────────────────

test('a change reaches every phone holding a pass, and Wallet then fetches only what changed', async () => {
  await reset(40);
  await updateSettings({ address: '', addressAt: '' });
  const live = await tokenOf((await guest('LIVE GUEST')).code);
  const demo = await tokenOf(await demoGuest('DEMO GUEST'));
  const liveSerial = await addToWallet(live, false, LIVE_DEVICE, 'tok-live');
  const demoSerial = await addToWallet(demo, true, DEMO_DEVICE, 'tok-demo');
  await addToWallet(live, false, GONE_DEVICE, 'dead');

  // Before anything is pushed, a phone asking with no tag gets its pass.
  const first = await changes(LIVE_DEVICE);
  assert.equal(first.status, 200);
  const { serialNumbers, lastUpdated } = await first.json();
  assert.deepEqual(serialNumbers, [liveSerial]);
  assert.equal((await changes(LIVE_DEVICE, lastUpdated)).status, 204);

  pushes.length = 0;
  const res = await passesChanged('all');
  assert.deepEqual(res, { passes: 3, phones: 3, sent: 2, gone: 1, failed: 0 });
  // An empty push, to the pass type, signed in with the pass certificate.
  assert.deepEqual(pushes.map((p) => p.token).sort(), ['dead', 'tok-demo', 'tok-live']);
  for (const p of pushes) {
    assert.equal(p.topic, 'pass.test');
    assert.equal(p.body, '{}');
    assert.equal(p.client, 'Pass Type ID: pass.test');
  }
  // Apple said that phone no longer has it: forgotten.
  assert.equal((await q(`SELECT 1 FROM wallet_passes WHERE device_id = $1`, [GONE_DEVICE])).length, 0);

  // The phone asks what changed since its last answer, and gets its pass.
  const after1 = await changes(LIVE_DEVICE, lastUpdated);
  assert.equal(after1.status, 200);
  const next = await after1.json();
  assert.deepEqual(next.serialNumbers, [liveSerial]);
  assert.ok(BigInt(next.lastUpdated) > BigInt(lastUpdated));
  assert.equal((await changes(LIVE_DEVICE, next.lastUpdated)).status, 204);

  // Demo only: the live phone hears nothing and has nothing new.
  const demoTag = (await (await changes(DEMO_DEVICE)).json()).lastUpdated;
  pushes.length = 0;
  assert.equal((await passesChanged('demo')).sent, 1);
  assert.deepEqual(pushes.map((p) => p.token), ['tok-demo']);
  assert.equal((await changes(LIVE_DEVICE, next.lastUpdated)).status, 204);
  assert.deepEqual((await (await changes(DEMO_DEVICE, demoTag)).json()).serialNumbers, [demoSerial]);

  // Odd requests.
  assert.equal((await wallet('GET', ['devices', 'bad id!', 'registrations', 'pass.test'])).status, 400);
  assert.equal((await wallet('GET', ['devices', LIVE_DEVICE, 'registrations', 'pass.other'])).status, 404);
  assert.equal((await changes('0000000000000000ffffffffffffffff')).status, 204);
});

test('the address drop alert goes out once, from the first visit after ADDR DROP, and the pass gets the address', async () => {
  const live = await tokenOf((await guest('DROP GUEST')).code);
  const demo = await tokenOf(await demoGuest('DROP DEMO'));
  await addToWallet(live, false, LIVE_DEVICE, 'tok-live');
  await addToWallet(demo, true, DEMO_DEVICE, 'tok-demo');

  // Not out yet: the pass says when, and nothing goes.
  await updateSettings({ address: '123 TEST ST, BROOKLYN', addressAt: '2099-01-01T18:00' });
  assert.equal(await checkAddressDrop(), false);
  const early = await addressValue(live);
  assert.match(early.value, /^Drops .*2099|^Drops /);
  assert.equal(early.changeMessage, undefined);
  // WHERE is the neighbourhood until then, and says "Location changed".
  assert.deepEqual(await whereField(live), { key: 'hood', label: 'WHERE', value: EVENT.hood, changeMessage: 'Location changed: %@' });
  assert.match(await page(addressRef(live)), /THE ADDRESS DROPS/);
  assert.doesNotMatch(await page(addressRef(live)), /123 TEST ST/);

  // The drop passes. The next visit to the site sends the alert, once.
  await updateSettings({ addressAt: '2020-01-01T18:00' });
  pushes.length = 0;
  await statusGet(new Request('https://x.test/api/status'));
  await settled();
  assert.deepEqual(pushes.map((p) => p.token).sort(), ['tok-demo', 'tok-live']);
  pushes.length = 0;
  await statusGet(new Request('https://x.test/api/status'));
  await settled();
  assert.equal(await checkAddressDrop(), false);
  assert.equal(pushes.length, 0);

  // What the pass says now. WHERE is the address, on a row of its own, and
  // its change is the one alert: released, the address, see you in the dark.
  const where = await whereField(live);
  assert.deepEqual(where, {
    key: 'hood',
    label: 'WHERE',
    value: '123 TEST ST, BROOKLYN',
    row: 1,
    changeMessage: 'The address has been released: %@. See you in the dark.',
  });
  assert.equal((await whereField(demo)).value, DEMO_ADDRESS);
  // The back: the address in full, alerting nothing (WHERE already did),
  // and the maps link in a field of its own.
  const out = await addressValue(live);
  assert.equal(out.value, '123 TEST ST, BROOKLYN');
  assert.equal(out.changeMessage, undefined);
  const link = await addressLinkField(live);
  assert.equal(link.changeMessage, undefined);
  assert.equal(link.attributedValue, `<a href="${ORIGIN}/a/${addressRef(live)}">OPEN IN MAPS</a>`);
  // An address typed over two lines is one on the front, both on the back.
  const lines = { state: 'open' as const, address: '123 TEST ST\n BROOKLYN NY \n', link: 'x' };
  const multi = applePassJson((await ticketByToken(live) as any).guest, EVENT, `${ORIGIN}/d/${live}`, { passTypeIdentifier: 'pass.test', teamIdentifier: 'T' }, lines) as any;
  assert.equal(multi.eventTicket.auxiliaryFields.find((f: any) => f.key === 'hood').value, '123 TEST ST, BROOKLYN NY');

  // The page: this ticket's address, with Maps. The demo world's stand-in for demo.
  const html = await page(addressRef(live));
  assert.match(html, /123 TEST ST, BROOKLYN/);
  assert.match(html, /OPEN IN APPLE MAPS/);
  const demoHtml = await page(addressRef(demo));
  assert.ok(demoHtml.includes(DEMO_ADDRESS));
  assert.doesNotMatch(demoHtml, /123 TEST ST|MAPS/);

  // Forged or tampered references, and a removed guest, get nothing.
  assert.equal(tokenFromAddressRef(addressRef(live)), live);
  assert.equal(tokenFromAddressRef(`${live}.AAAAAAAAAAAAAAAAAAAAAA`), null);
  assert.equal(tokenFromAddressRef(`${live}.${addressRef(demo).split('.')[1]}`), null);
  assert.match(await page(`${live}.nope`), /NOTHING HERE/);
  const code = String((await q(`SELECT code FROM codes WHERE door_token = $1`, [live]))[0].code);
  pushes.length = 0;
  const removed = await revokePost(admin('/api/admin/revoke', { code }));
  assert.equal((await removed.json()).ok, true);
  await settled();
  assert.match(await page(addressRef(live)), /NOTHING HERE/);
  // Their phone, and only theirs, is told to refresh the pass...
  assert.deepEqual(pushes.map((p) => p.token), ['tok-live']);
  // ...and gets it voided, with the address off it, rather than a 404 that
  // would leave the old pass (address and all) in their Wallet.
  const gone = await doorLookup(live);
  assert.ok(gone?.removed);
  const voided = applePassJson(gone!, EVENT, `${ORIGIN}/d/${live}`, { passTypeIdentifier: 'pass.test', teamIdentifier: 'T' }, await passAddressFor(gone!, ORIGIN)) as any;
  assert.equal(voided.voided, true);
  assert.ok(!JSON.stringify(voided).includes('123 TEST ST'));
  // WHERE goes back to the neighbourhood without an alert on their phone.
  assert.equal(voided.eventTicket.auxiliaryFields.find((f: any) => f.key === 'hood').changeMessage, undefined);
  const serial = passSerial(live, false);
  const refresh = await wallet('GET', ['passes', 'pass.test', serial], { auth: `ApplePass ${walletAuthToken(serial)}` });
  assert.equal(refresh.status, 200);

  // A new drop time arms it again.
  await updateSettings({ addressAt: '2021-01-01T18:00' });
  assert.equal(await checkAddressDrop(), true);
});

test('admin: edits update passes once, the demo test stays in the demo world, the manual alert waits for the drop', async () => {
  await reset(40);
  await q(`DELETE FROM codes WHERE world = $1`, [WORLD_DEMO]);
  const live = await tokenOf((await guest('ADMIN GUEST')).code);
  const demo = await tokenOf(await demoGuest('ADMIN DEMO'));
  await addToWallet(live, false, LIVE_DEVICE, 'tok-live');
  await addToWallet(demo, true, DEMO_DEVICE, 'tok-demo');
  await updateSettings({ address: '9 ADMIN AVE', addressAt: '2099-01-01T18:00' });
  await settled();

  // Signed out: nothing.
  const anon = new Request(`${ORIGIN}/api/admin/wallet`, { method: 'POST', body: '{"action":"demo"}' });
  assert.equal((await adminWallet(anon)).status, 401);

  // A new time on the pass: one push to each phone.
  pushes.length = 0;
  assert.equal((await settingsPost(admin('/api/admin/settings', { eventTime: '23:00 - 03:00' }))).status, 200);
  await settled();
  assert.deepEqual(pushes.map((p) => p.token).sort(), ['tok-demo', 'tok-live']);

  // Nothing the pass shows: no push.
  pushes.length = 0;
  await settingsPost(admin('/api/admin/settings', { bar: 'CASH ONLY' }));
  await settled();
  assert.equal(pushes.length, 0);

  // The manual alert before the drop says why not, and sends nothing.
  const early = await adminWallet(admin('/api/admin/wallet', { action: 'address' }));
  assert.equal(early.status, 400);
  assert.match((await early.json()).error, /isn't out yet/);
  assert.equal(pushes.length, 0);

  // The test on demo passes: demo phones only, and their pass says "out".
  const t = await (await adminWallet(admin('/api/admin/wallet', { action: 'demo' }))).json();
  assert.equal(t.ok, true);
  assert.equal(t.sent, 1);
  assert.deepEqual(pushes.map((p) => p.token), ['tok-demo']);
  assert.equal((await whereField(demo)).value, DEMO_ADDRESS);
  assert.match((await addressValue(live)).value, /^Drops/);
  assert.equal((await whereField(live)).value, EVENT.hood);
  assert.ok(t.wallet.demoAlertAt);

  // RESET DEMO PASSES: demo passes back to "not out yet", quietly, ready to test again.
  pushes.length = 0;
  const r = await (await adminWallet(admin('/api/admin/wallet', { action: 'reset' }))).json();
  assert.equal(r.ok, true);
  assert.deepEqual(pushes.map((p) => p.token), ['tok-demo']);
  assert.equal(r.wallet.demoAlertAt, null);
  const back = await addressValue(demo);
  assert.match(back.value, /^Drops/);
  assert.equal(back.changeMessage, undefined);
  assert.equal(await addressLinkField(demo), undefined);
  pushes.length = 0;
  await adminWallet(admin('/api/admin/wallet', { action: 'demo' }));
  assert.deepEqual(pushes.map((p) => p.token), ['tok-demo']);
  assert.equal((await whereField(demo)).value, DEMO_ADDRESS);

  // ADDR DROP moved to the past and saved: the drop alert, as one push per phone, not two.
  pushes.length = 0;
  await settingsPost(admin('/api/admin/settings', { addressAt: '2020-06-01T18:00' }));
  await settled();
  assert.deepEqual(pushes.map((p) => p.token).sort(), ['tok-demo', 'tok-live']);

  // Out now: the manual alert goes to everyone.
  pushes.length = 0;
  const sent = await (await adminWallet(admin('/api/admin/wallet', { action: 'address' }))).json();
  assert.equal(sent.ok, true);
  assert.equal(sent.sent, 2);
  assert.equal(sent.wallet.address, 'out');
  assert.equal(sent.wallet.alertedForThisDrop, true);
  assert.equal(sent.wallet.livePasses, 1);
  assert.equal(sent.wallet.demoPasses, 1);

  // SEND UPDATE NOW: everyone refetches.
  pushes.length = 0;
  assert.equal((await (await adminWallet(admin('/api/admin/wallet', { action: 'update' }))).json()).sent, 2);
  assert.equal((await adminWallet(admin('/api/admin/wallet', { action: 'nope' }))).status, 400);
});
