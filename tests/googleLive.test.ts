import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';

import { q } from '../lib/db';
import { doorLookup, doorUrl } from '../lib/door';
import { setGoogleFetch, saveGooglePass, syncGooglePasses } from '../lib/googleLive';
import { updateSettings } from '../lib/settings';
import { passEvent } from '../lib/ticketRequest';
import { checkAddressDrop, passChangedForCode, settled } from '../lib/walletUpdates';
import { reset, guest } from './helpers';

process.env.SESSION_SECRET ??= 'test-secret';
const saved = { ...process.env };
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
process.env.GOOGLE_WALLET_ISSUER_ID = '3388000000012345678';
process.env.GOOGLE_WALLET_SERVICE_ACCOUNT = JSON.stringify({
  client_email: 'w@x.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
});

type Call = { method: string; url: string; body: any };
let calls: Call[] = [];
let status = 200;
setGoogleFetch((async (url: string, init: RequestInit) => {
  if (url.includes('oauth2')) return Response.json({ access_token: 'tok' });
  calls.push({ method: String(init.method), url, body: JSON.parse(String(init.body)) });
  return new Response('{}', { status });
}) as unknown as typeof fetch);

after(() => {
  setGoogleFetch(undefined);
  process.env = saved;
});

const ORIGIN = 'https://hyperlink.nyc';

async function savedGuest() {
  await reset(40);
  const g = await guest('JO MARSH');
  const token = String((await q(`SELECT door_token FROM codes WHERE code = $1`, [g.code]))[0].door_token);
  const save = async () =>
    saveGooglePass((await doorLookup(token))!, await passEvent(), doorUrl(ORIGIN, token), ORIGIN);
  const url = await save();
  return { code: g.code, token, save, url };
}

const claimsOf = (url: string) => JSON.parse(Buffer.from(url.split('.').at(-2)!, 'base64url').toString());

test('a saved pass gets the address at the drop, with one alert', async () => {
  await updateSettings({ address: '', addressAt: '' });
  await settled();
  const g = await savedGuest();
  const objectId = claimsOf(g.url!).payload.eventTicketObjects[0].id;
  calls = [];

  await updateSettings({ address: '12 Test St\nBrooklyn', addressAt: '2026-01-01T12:00' });
  assert.equal(await checkAddressDrop(), true);
  const patch = calls.find((c) => c.method === 'PATCH' && c.url.endsWith(`eventTicketObject/${objectId}`))!;
  assert.equal(patch.body.textModulesData.find((m: any) => m.id === 'address').body, '12 Test St, Brooklyn');
  assert.match(patch.body.linksModuleData.uris[0].uri, /\/a\//);
  const messages = calls.filter((c) => c.url.endsWith('/addMessage'));
  assert.equal(messages.length, 1);
  assert.equal(messages[0].body.message.messageType, 'TEXT_AND_NOTIFY');
  assert.match(messages[0].body.message.body, /12 Test St, Brooklyn/);

  // Once per drop time.
  calls = [];
  assert.equal(await checkAddressDrop(), false);
  assert.equal(calls.length, 0);

  // Saving again keeps the same id, and carries the address.
  const again = claimsOf((await g.save())!).payload.eventTicketObjects[0];
  assert.equal(again.id, objectId);
  assert.ok(again.textModulesData.some((m: any) => m.id === 'address'));
});

test('a removed guest’s pass goes inactive and loses the address', async () => {
  await updateSettings({ address: '12 Test St', addressAt: '2026-01-01T12:00' });
  await settled();
  const g = await savedGuest();
  await q(`UPDATE codes SET status = 'dead' WHERE code = $1`, [g.code]);
  calls = [];
  await passChangedForCode(g.code);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.state, 'INACTIVE');
  assert.ok(!calls[0].body.textModulesData.some((m: any) => m.id === 'address'));
  assert.deepEqual(calls[0].body.linksModuleData, { uris: [] });
});

test('a Google failure never throws', async () => {
  await savedGuest();
  status = 500;
  await syncGooglePasses('all');
  status = 200;
});
