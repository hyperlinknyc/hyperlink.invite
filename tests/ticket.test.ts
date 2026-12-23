import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createVerify, generateKeyPairSync } from 'node:crypto';
import forge from 'node-forge';
import jsQR from 'jsqr';

import { qrShape, qrSvg, QUIET } from '../lib/qr';
import { doorUrl, ticketRef, tokenFromRef, type DoorGuest } from '../lib/door';
import { ticketFromRef } from '../lib/ticketRequest';
import { purgeLive, revokeGuest } from '../lib/invites';
import {
  applePassJson,
  appleWalletConfigured,
  buildApplePass,
  googleClaims,
  googleSaveUrl,
  googleWalletConfigured,
  pem,
  type PassEvent,
} from '../lib/wallet';
import { POST as passRoute } from '../app/api/pass/route';
import { GET as googleRoute } from '../app/api/pass/google/route';
import { GET as statusRoute } from '../app/api/pass/status/route';
import { DELETE as walletDelete, GET as walletGet, POST as walletPost } from '../app/api/wallet/v1/[...path]/route';
import { inAppleWallet, passSerial, walletAuthToken } from '../lib/walletService';
import { reset, guest } from './helpers';
import { q } from '../lib/db';
import { nyLocalWithOffset } from '../lib/ical';

process.env.SESSION_SECRET ??= 'test-secret';

const GUEST: DoorGuest = {
  guestList: null,
  token: '0123456789abcdef',
  name: 'RYAN PARK',
  position: 12,
  chain: { name: 'VIOLET', hex: '#bb9af4' },
  demo: false,
  ticket: 'paid',
  tier: 'SUGGESTED',
  camera: false,
  instagram: 'ryan',
  checkedInAt: null,
  removed: false,
};
const EVENT: PassEvent = {
  edition: 'EDITION 001',
  eventDate: 'SAT MARCH 6',
  eventTime: '10PM — LATE',
  hood: 'EAST WILLIAMSBURG',
  igHandle: '@hyperlink.nyc',
  startsAt: '2027-03-06T22:00',
  endsAt: '2027-03-07T04:00',
};
const LINK = doorUrl('https://hyperlink.nyc', GUEST.token);

// ── the QR code ──────────────────────────────────────────────────────

/** Paint the shape into pixels the way a phone would see it, and read it. */
function decode(text: string, px = 6): string | null {
  const shape = qrShape(text);
  const w = shape.size * px;
  const data = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let y = 0; y < shape.modules; y++)
    for (let x = 0; x < shape.modules; x++) {
      if (!shape.dark(x, y)) continue;
      for (let dy = 0; dy < px; dy++)
        for (let dx = 0; dx < px; dx++) {
          const i = (((y + QUIET) * px + dy) * w + (x + QUIET) * px + dx) * 4;
          data[i] = data[i + 1] = data[i + 2] = 0;
        }
    }
  return jsQR(data, w, w, { inversionAttempts: 'dontInvert' })?.data ?? null;
}

test('the ticket QR reads back as the ticket link', () => {
  assert.equal(decode(LINK), LINK);
  assert.equal(decode('https://hyperlink-invite.vercel.app/d/fedcba9876543210'), 'https://hyperlink-invite.vercel.app/d/fedcba9876543210');
});

test('a ticket link makes a small, coarse code with a full quiet zone', () => {
  const s = qrShape(LINK);
  // Version 3 (29 modules) at error correction M: big modules on any screen.
  assert.ok(s.modules <= 29, `got ${s.modules} modules`);
  assert.equal(s.size, s.modules + 2 * QUIET);
  const svg = qrSvg(LINK);
  assert.match(svg, /^<svg [^>]*viewBox="0 0 \d+ \d+"/);
  assert.match(svg, /fill="#fff"/);
  assert.match(svg, /shape-rendering="crispEdges"/);
});

// ── Apple Wallet ─────────────────────────────────────────────────────

test('the Apple pass carries the name, the wristband and the same QR as the screen', () => {
  const j = applePassJson(GUEST, EVENT, LINK, { passTypeIdentifier: 'pass.test', teamIdentifier: 'TEAM' }) as any;
  assert.equal(j.serialNumber, GUEST.token);
  assert.equal(j.foregroundColor, 'rgb(187, 154, 244)', "the chain's colour");
  assert.deepEqual(j.barcodes[0], {
    format: 'PKBarcodeFormatQR',
    message: LINK,
    messageEncoding: 'iso-8859-1',
    altText: 'NODE #012',
  });
  assert.deepEqual(j.eventTicket.primaryFields[0], { key: 'name', label: 'GUEST', value: 'RYAN PARK' });
  assert.deepEqual(j.eventTicket.headerFields[0], {
    key: 'wristband',
    label: 'WRISTBAND',
    value: 'VIOLET',
    // What a newly coloured chain says on the lock screen.
    changeMessage: 'Your wristband: %@',
  });
  // Date, time and place changes say so on the lock screen too.
  assert.deepEqual(
    j.eventTicket.auxiliaryFields.map((f: any) => f.changeMessage),
    ['Date changed: %@', 'Time changed: %@', 'Location changed: %@']
  );
  assert.equal(j.relevantDate, '2027-03-07T03:00:00.000Z', '10pm New York');
  assert.equal(j.sharingProhibited, true);
  // Never the address: the pass outlives the drop and travels.
  assert.ok(!JSON.stringify(j).match(/\d+ [A-Z]+ (ST|AVE)/));

  const demo = applePassJson({ ...GUEST, demo: true }, EVENT, LINK, { passTypeIdentifier: 'p', teamIdentifier: 't' }) as any;
  assert.equal(demo.eventTicket.headerFields[0].label, 'DEMO · NOT VALID');
  assert.equal(demo.serialNumber, `demo-${GUEST.token}`);
});

/** A throwaway CA and a pass certificate it signed, standing in for Apple's
 *  WWDR certificate and a real Pass Type ID certificate. */
function testCerts() {
  const make = (cn: string, issuer?: { cert: forge.pki.Certificate; key: forge.pki.rsa.PrivateKey }) => {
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
    if (!issuer) cert.setExtensions([{ name: 'basicConstraints', cA: true }]);
    cert.sign(issuer ? issuer.key : key, forge.md.sha256.create());
    return { cert, key, certPem: forge.pki.certificateToPem(cert), keyPem };
  };
  const ca = make('Test WWDR');
  const signer = make('Pass Type ID: pass.test', ca);
  return { ca, signer };
}

/** The entries of a stored (uncompressed) zip, which is what a .pkpass is. */
function unzip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let i = 0;
  while (buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extra = buf.readUInt16LE(i + 28);
    const name = buf.subarray(i + 30, i + 30 + nameLen).toString();
    const start = i + 30 + nameLen + extra;
    assert.equal(method, 0, 'stored');
    out.set(name, buf.subarray(start, start + size));
    i = start + size;
  }
  return out;
}

test('demo passes carry the tagline, on a row of its own under DATE · TIME · WHERE', () => {
  const ids = { passTypeIdentifier: 'p', teamIdentifier: 't' };
  const aux = (j: any) => j.eventTicket.auxiliaryFields as any[];
  const demo = applePassJson({ ...GUEST, demo: true }, EVENT, LINK, ids) as any;
  assert.deepEqual(
    aux(demo).find((f) => f.key === 'tagline'),
    { key: 'tagline', value: 'EVERY LINK LEADS TO ANOTHER', row: 1, textAlignment: 'PKTextAlignmentCenter' }
  );
  // The date row stays as it was, first.
  assert.deepEqual(aux(demo).filter((f) => f.row !== 1).map((f) => f.key), ['date', 'time', 'hood']);
  assert.equal(aux(applePassJson(GUEST, EVENT, LINK, ids) as any).find((f) => f.key === 'tagline'), undefined);
});

test('a signed .pkpass: every file in the manifest, and a signature over it from the pass certificate', async () => {
  const saved = { ...process.env };
  const { ca, signer } = testCerts();
  try {
    process.env.APPLE_PASS_TYPE_ID = 'pass.test';
    process.env.APPLE_TEAM_ID = 'TEAM123456';
    // One raw, one base64, one with escaped newlines: every way a PEM gets pasted.
    process.env.APPLE_PASS_CERT = signer.certPem;
    process.env.APPLE_PASS_KEY = Buffer.from(signer.keyPem).toString('base64');
    process.env.APPLE_WWDR_CERT = ca.certPem.replace(/\n/g, '\\n');
    assert.equal(appleWalletConfigured(), true);

    const icon = Buffer.from('89504e470d0a1a0a', 'hex'); // the builder only carries it
    const pkpass = await buildApplePass(GUEST, EVENT, LINK, { 'icon.png': icon, 'icon@2x.png': icon });
    const files = unzip(pkpass);
    for (const f of ['pass.json', 'manifest.json', 'signature', 'icon.png']) assert.ok(files.has(f), f);

    const pass = JSON.parse(files.get('pass.json')!.toString());
    assert.equal(pass.passTypeIdentifier, 'pass.test');
    assert.equal(pass.teamIdentifier, 'TEAM123456');
    assert.equal(pass.eventTicket.primaryFields[0].value, 'RYAN PARK');
    assert.equal(pass.barcodes[0].message, LINK);
    // The tagline's second row gets through the builder's checks.
    const demo = unzip(await buildApplePass({ ...GUEST, demo: true }, EVENT, LINK, { 'icon.png': icon }));
    const tagline = JSON.parse(demo.get('pass.json')!.toString()).eventTicket.auxiliaryFields.find((f: any) => f.key === 'tagline');
    assert.equal(tagline?.row, 1);

    const manifest = JSON.parse(files.get('manifest.json')!.toString());
    for (const [name, data] of files) {
      if (name === 'manifest.json' || name === 'signature') continue;
      assert.equal(manifest[name], createHash('sha1').update(data).digest('hex'), name);
    }

    // The detached PKCS#7 signature verifies over manifest.json, signed by
    // the pass certificate, chaining to the WWDR stand-in.
    const p7 = forge.pkcs7.messageFromAsn1(
      forge.asn1.fromDer(forge.util.createBuffer(files.get('signature')!.toString('binary')))
    ) as forge.pkcs7.PkcsSignedData;
    const signedBy = p7.certificates.map((c) => c.subject.getField('CN').value);
    assert.ok(signedBy.includes('Pass Type ID: pass.test'));
    assert.ok(signedBy.includes('Test WWDR'));
  } finally {
    process.env = saved;
  }
});

test('Apple Wallet stays off until every credential is there', () => {
  const saved = { ...process.env };
  try {
    for (const k of ['APPLE_PASS_TYPE_ID', 'APPLE_TEAM_ID', 'APPLE_PASS_CERT', 'APPLE_PASS_KEY', 'APPLE_WWDR_CERT']) {
      delete process.env[k];
    }
    assert.equal(appleWalletConfigured(), false);
    process.env.APPLE_PASS_TYPE_ID = 'pass.x';
    process.env.APPLE_TEAM_ID = 'T';
    process.env.APPLE_PASS_CERT = 'not a pem';
    process.env.APPLE_PASS_KEY = 'not a pem';
    process.env.APPLE_WWDR_CERT = 'not a pem';
    assert.equal(appleWalletConfigured(), false, 'garbage in a PEM var is not a credential');
    assert.equal(pem(''), '');
  } finally {
    process.env = saved;
  }
});

// ── Google Wallet ────────────────────────────────────────────────────

test('the Google save link is a JWT signed by the service account, carrying event and ticket', () => {
  const saved = { ...process.env };
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  try {
    process.env.GOOGLE_WALLET_ISSUER_ID = '3388000000012345678';
    process.env.GOOGLE_WALLET_SERVICE_ACCOUNT = JSON.stringify({
      type: 'service_account',
      client_email: 'wallet@hyperlink.iam.gserviceaccount.com',
      // As a downloaded key file has it: newlines escaped.
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\\n'),
    });
    assert.equal(googleWalletConfigured(), true);

    const url = googleSaveUrl(GUEST, EVENT, LINK, 'https://hyperlink.nyc');
    assert.ok(url?.startsWith('https://pay.google.com/gp/v/save/'));
    const jwt = url!.slice('https://pay.google.com/gp/v/save/'.length);
    const [h, p, s] = jwt.split('.');
    const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'));
    assert.ok(ok, 'signature verifies with the service account key');
    assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url').toString()), { alg: 'RS256', typ: 'JWT' });

    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    assert.equal(claims.aud, 'google');
    assert.equal(claims.typ, 'savetowallet');
    assert.equal(claims.iss, 'wallet@hyperlink.iam.gserviceaccount.com');
    const cls = claims.payload.eventTicketClasses[0];
    const obj = claims.payload.eventTicketObjects[0];
    assert.match(cls.id, /^3388000000012345678\.hyperlink_edition_001_[0-9a-f]{8}$/);
    assert.equal(obj.classId, cls.id);
    assert.match(obj.id, new RegExp(`^3388000000012345678\\.${GUEST.token}_[0-9a-f]{8}$`));
    // New York's clock, with its offset: Google shows the clock part as written.
    assert.deepEqual(cls.dateTime, { start: '2027-03-06T22:00:00-05:00', end: '2027-03-07T04:00:00-05:00' });
    // The logo is the site's mark at rest, off-white, the same for every guest.
    assert.match(cls.logo.sourceUri.uri, /\/api\/pass\/mark\?size=660&tone=plain$/);
    assert.equal(obj.ticketHolderName, 'RYAN PARK');
    assert.equal(obj.hexBackgroundColor, '#bb9af4', 'the pass is the wristband colour');
    assert.deepEqual(obj.barcode, { type: 'QR_CODE', value: LINK, alternateText: 'NODE #012' });
    assert.equal(obj.textModulesData[0].body, 'VIOLET');
    // Short enough for a link: under the size browsers and Google handle well.
    assert.ok(url!.length < 2600, `save link is ${url!.length} chars`);
  } finally {
    process.env = saved;
  }
});

test('a demo ticket in Google Wallet says so, and lives under its own id', () => {
  const c = googleClaims({ ...GUEST, demo: true }, EVENT, LINK, {
    issuerId: '1',
    email: 'e',
    origin: 'https://x',
  }) as any;
  const obj = c.payload.eventTicketObjects[0];
  assert.match(obj.id, new RegExp(`^1\\.demo_${GUEST.token}_[0-9a-f]{8}$`));
  assert.equal(obj.textModulesData[0].header, 'DEMO · NOT VALID');
});

test('Google keeps the first save under an id, so a change to the pass makes new ids', () => {
  const o = { issuerId: '1', email: 'e', origin: 'https://x' };
  const ids = (g: DoorGuest, ev: PassEvent) => {
    const p = (googleClaims(g, ev, LINK, { ...o, now: new Date(0) }) as any).payload;
    return { cls: p.eventTicketClasses[0].id, obj: p.eventTicketObjects[0].id };
  };
  const first = ids(GUEST, EVENT);
  // The same pass again: the same ids, so a second tap finds it already saved.
  assert.deepEqual(ids(GUEST, EVENT), first);
  // A new time: a new event, and a new ticket on it.
  const moved = ids(GUEST, { ...EVENT, startsAt: '2027-03-06T23:00' });
  assert.notEqual(moved.cls, first.cls);
  assert.notEqual(moved.obj, first.obj);
  // A new wristband colour: the same event, a new ticket.
  const recoloured = ids({ ...GUEST, chain: { ...GUEST.chain!, hex: '#ff0000' } }, EVENT);
  assert.equal(recoloured.cls, first.cls);
  assert.notEqual(recoloured.obj, first.obj);
});

test('the logo Google fetches: the site\u2019s off-white mark, or a palette colour, and nothing else', async () => {
  (globalThis as any).React = (await import('react')).default;
  const { GET: markRoute } = await import('../app/api/pass/mark/route');
  const get = async (qs: string) => {
    const r = await markRoute(new Request(`https://x/api/pass/mark?${qs}`));
    assert.equal(r.headers.get('content-type'), 'image/png');
    return createHash('sha256').update(Buffer.from(await r.arrayBuffer())).digest('hex');
  };
  const plain = await get('size=64&tone=plain');
  const green = await get('size=64');
  assert.notEqual(plain, green, 'the plain mark is not the old green one');
  // A colour that isn't in the palette falls back to the brand green.
  assert.equal(await get('size=64&color=%23123456'), green);
});

test('New York clock times carry New York\u2019s offset for that date', () => {
  assert.equal(nyLocalWithOffset('2027-02-06T22:00'), '2027-02-06T22:00:00-05:00');
  assert.equal(nyLocalWithOffset('2027-07-10 21:30'), '2027-07-10T21:30:00-04:00');
  assert.equal(nyLocalWithOffset('SAT 02.06'), null);
});

test('a camera bought with the ticket is on both passes, and only when it was bought', () => {
  const ids = { passTypeIdentifier: 'p', teamIdentifier: 't' };
  const withCam = applePassJson({ ...GUEST, camera: true }, EVENT, LINK, ids) as any;
  const without = applePassJson(GUEST, EVENT, LINK, ids) as any;
  const keys = (j: any) => [...j.eventTicket.secondaryFields, ...j.eventTicket.backFields].map((f: any) => f.key);
  assert.ok(keys(withCam).includes('camera'));
  assert.ok(keys(withCam).includes('camera-note'));
  assert.ok(!keys(without).some((k: string) => k.startsWith('camera')));

  const o = { issuerId: '1', email: 'e', origin: 'https://x' };
  const mods = (g: DoorGuest) =>
    (googleClaims(g, EVENT, LINK, o) as any).payload.eventTicketObjects[0].textModulesData.map((m: any) => m.id);
  assert.ok(mods({ ...GUEST, camera: true }).includes('camera'));
  assert.ok(!mods(GUEST).includes('camera'));
});

// ── the routes ───────────────────────────────────────────────────────

const post = (body: unknown) =>
  new Request('https://hyperlink.nyc/api/pass', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.1` },
    body: JSON.stringify(body),
  });

test('the pass route gives an accepted guest their QR, and a stranger nothing', async () => {
  await reset(40);
  const g = await guest('JO MARSH');
  const res = await (await passRoute(post({ code: g.code }))).json();
  assert.equal(res.result, 'ok');
  assert.equal(res.name, 'JO MARSH');
  assert.ok(res.chain?.name);
  assert.deepEqual(res.wallet, { apple: appleWalletConfigured(), google: googleWalletConfigured() });
  // The QR on the card is the door link, and only the door link.
  const token = String((await q(`SELECT door_token FROM codes WHERE code = $1`, [g.code]))[0].door_token);
  assert.ok(res.qr.includes('<svg'));
  assert.equal(tokenFromRef(res.ref), token, 'the image and wallet links name this ticket');
  assert.ok(!JSON.stringify(res).includes(g.code), 'never the code');

  assert.equal((await (await passRoute(post({ code: g.invites[0].code }))).json()).result, 'invalid');
  assert.equal((await (await passRoute(post({ code: 'ZZZZZZ' }))).json()).result, 'invalid');
  assert.equal((await (await passRoute(post({}))).json()).result, 'invalid');
});

test('wallet links that are not set up say so instead of failing', async () => {
  const saved = { ...process.env };
  try {
    delete process.env.GOOGLE_WALLET_ISSUER_ID;
    await reset(40);
    const g = await guest('NOOR');
    const token = String((await q(`SELECT door_token FROM codes WHERE code = $1`, [g.code]))[0].door_token);
    const r = await googleRoute(new Request(`https://hyperlink.nyc/api/pass/google?t=${ticketRef(token)}`));
    assert.equal(r.status, 404);
    assert.match(await r.text(), /not set up/);
  } finally {
    process.env = saved;
  }
});

test('a ticket reference opens only its own ticket, only for a while, and not once removed', async () => {
  await reset(40);
  const g = await guest('KERA');
  const token = String((await q(`SELECT door_token FROM codes WHERE code = $1`, [g.code]))[0].door_token);
  const ref = ticketRef(token);
  assert.equal(tokenFromRef(ref), token);
  const t = await ticketFromRef(ref);
  assert.ok(t.ok && t.guest.name === 'KERA');

  const [, exp, sig] = ref.split('.');
  // Another ticket's token under this signature, a bent signature, junk.
  assert.equal(tokenFromRef(`ffffffffffffffff.${exp}.${sig}`), null);
  // (The signature may already end in A, so bend it to something it isn't.)
  const bent = sig.slice(0, -1) + (sig.endsWith('A') ? 'B' : 'A');
  assert.equal(tokenFromRef(`${token}.${exp}.${bent}`), null);
  assert.equal(tokenFromRef(`${token}.zzzzzz.${sig}`), null);
  assert.equal(tokenFromRef(''), null);
  // Three days on, it has lapsed.
  assert.equal(tokenFromRef(ref, Date.now() + 4 * 86400e3), null);

  await revokeGuest(g.code);
  assert.deepEqual(await ticketFromRef(ref), { ok: false, reason: 'invalid' });
});


// ── Apple Wallet's web service ───────────────────────────────────────

test('the Apple pass tells Wallet where to report it, with a token only that pass carries', () => {
  const ids = { passTypeIdentifier: 'p', teamIdentifier: 't' };
  const live = applePassJson(GUEST, EVENT, LINK, ids) as any;
  assert.equal(live.webServiceURL, 'https://hyperlink.nyc/api/wallet');
  assert.equal(live.authenticationToken, walletAuthToken(GUEST.token));
  assert.ok(live.authenticationToken.length >= 16, 'Apple wants 16 characters or more');
  const demo = applePassJson({ ...GUEST, demo: true }, EVENT, LINK, ids) as any;
  assert.notEqual(demo.authenticationToken, live.authenticationToken);
  // Wallet only talks to https: a pass made on localhost names no service.
  const local = applePassJson(GUEST, EVENT, doorUrl('http://localhost:3000', GUEST.token), ids) as any;
  assert.equal(local.webServiceURL, undefined);
  assert.equal(local.authenticationToken, undefined);
});

test('Wallet reporting a pass added, then deleted: only with that pass\u2019s token, and the ticket card sees it', async () => {
  const saved = { ...process.env };
  const { ca, signer } = testCerts();
  try {
    process.env.APPLE_PASS_TYPE_ID = 'pass.test';
    process.env.APPLE_TEAM_ID = 'TEAM123456';
    process.env.APPLE_PASS_CERT = signer.certPem;
    process.env.APPLE_PASS_KEY = signer.keyPem;
    process.env.APPLE_WWDR_CERT = ca.certPem;
    await reset(40);
    const g = await guest('WALLET GUEST');
    const token = String((await q(`SELECT door_token FROM codes WHERE code = $1`, [g.code]))[0].door_token);
    const serial = passSerial(token, false);
    const device = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const call = (method: string, path: string[], auth?: string, body?: unknown) => {
      const req = new Request(`https://hyperlink.nyc/api/wallet/v1/${path.join('/')}`, {
        method,
        headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: auth } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const ctx = { params: Promise.resolve({ path }) };
      return method === 'POST' ? walletPost(req, ctx) : method === 'DELETE' ? walletDelete(req, ctx) : walletGet(req, ctx);
    };
    const reg = ['devices', device, 'registrations', 'pass.test', serial];
    const good = `ApplePass ${walletAuthToken(serial)}`;
    const status = async () =>
      (await (await statusRoute(new Request(`https://hyperlink.nyc/api/pass/status?t=${ticketRef(token)}`))).json()).apple;

    assert.equal(await status(), false);
    assert.equal((await (await passRoute(post({ code: g.code }))).json()).inWallet.apple, false);

    // Nobody without the pass can mark it added.
    assert.equal((await call('POST', reg, undefined, { pushToken: 'abc' })).status, 401);
    assert.equal((await call('POST', reg, `ApplePass ${walletAuthToken(passSerial(token, true))}`, {})).status, 401);
    assert.equal((await call('POST', reg, 'ApplePass nope', {})).status, 401);
    assert.equal((await call('POST', ['devices', device, 'registrations', 'pass.other', serial], good, {})).status, 404);
    assert.equal((await call('POST', ['devices', 'bad device!', 'registrations', 'pass.test', serial], good, {})).status, 400);
    assert.equal(await status(), false);

    // The phone's report: created once, repeats are fine.
    assert.equal((await call('POST', reg, good, { pushToken: 'f00d' })).status, 201);
    assert.equal((await call('POST', reg, good, { pushToken: 'f00d' })).status, 200);
    assert.equal(await status(), true);
    assert.equal(await inAppleWallet(token), true);
    assert.equal((await (await passRoute(post({ code: g.code }))).json()).inWallet.apple, true);

    // Asked what changed, with no tag yet, the phone gets this pass
    // (tests/walletUpdates.test.ts has the rest). Wallet's log is answered.
    const listed = await call('GET', ['devices', device, 'registrations', 'pass.test']);
    assert.equal(listed.status, 200);
    assert.deepEqual((await listed.json()).serialNumbers, [serial]);
    assert.equal((await call('POST', ['log'], undefined, { logs: ['test entry'] })).status, 200);
    // A fresh copy of the pass needs the pass's token too.
    assert.equal((await call('GET', ['passes', 'pass.test', serial])).status, 401);

    // Deleted from Wallet: the card goes back to offering it.
    assert.equal((await call('DELETE', reg)).status, 401);
    assert.equal((await call('DELETE', reg, good)).status, 200);
    assert.equal(await status(), false);

    // A forged reference learns nothing.
    assert.equal((await statusRoute(new Request('https://hyperlink.nyc/api/pass/status?t=nope'))).status, 404);

    // Purging the party takes the reports with it.
    await call('POST', reg, good, {});
    assert.equal(await inAppleWallet(token), true);
    await purgeLive();
    assert.equal(await inAppleWallet(token), false);
  } finally {
    process.env = saved;
  }
});
