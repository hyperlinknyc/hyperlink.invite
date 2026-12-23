// An invitation nobody opened in time comes back to its inviter the way a
// declined one does: the sweep frees the slot, and the inviter is told by
// mail with their own link, as a decline tells them. The organiser hears
// once per sweep who was mailed and who still needs a DM.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { CODE_TTL_HOURS } from '../lib/config';
import {
  declineInvite,
  expireStaleCodes,
  expiryNotices,
  freeSlots,
  inviteSlots,
  setGuestEmail,
  type ExpiredInvite,
} from '../lib/invites';
import { inviteExpiredMail } from '../lib/guestmail';
import { tellExpired } from '../lib/expiry';
import { inviteStatusLine } from '../app/cards';
import { GET as statusRoute } from '../app/api/status/route';
import { reset, guest } from './helpers';

/** Push a code's clock back past its deadline. */
async function lapse(code: string): Promise<void> {
  await q(
    `UPDATE codes SET created_at = created_at - ($2 || ' hours')::interval WHERE code = $1`,
    [code, String(CODE_TTL_HOURS + 1)]
  );
}

async function name(code: string, who: string): Promise<void> {
  await q(`UPDATE codes SET invited_name = $2 WHERE code = $1`, [code, who]);
}

// ── outgoing mail and pushes, caught ─────────────────────────────────

type Sent = { url: string; body: string; headers: Record<string, string> };
let sent: Sent[] = [];
const realFetch = globalThis.fetch;
const ENV = ['RESEND_API_KEY', 'GUEST_MAIL_FROM', 'NTFY_TOPIC', 'NOTIFY_EMAIL'] as const;
const savedEnv: Partial<Record<(typeof ENV)[number], string | undefined>> = {};

beforeEach(() => {
  sent = [];
  for (const k of ENV) savedEnv[k] = process.env[k];
  process.env.RESEND_API_KEY = 're_test';
  process.env.GUEST_MAIL_FROM = 'HYPERLINK <door@x.test>';
  process.env.NTFY_TOPIC = 'topic-test';
  delete process.env.NOTIFY_EMAIL;
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    sent.push({
      url: String(url),
      body: String(init?.body ?? ''),
      headers: (init?.headers ?? {}) as Record<string, string>,
    });
    return new Response('{}', { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of ENV) {
    if (savedEnv[k] === undefined) delete process.env[k];
    else process.env[k] = savedEnv[k];
  }
});

const mails = () =>
  sent
    .filter((s) => s.url.includes('api.resend.com'))
    .map((s) => JSON.parse(s.body) as { to: string[]; subject: string; text: string });
const pushes = () => sent.filter((s) => s.url.includes('ntfy.sh'));

// ── the sweep ────────────────────────────────────────────────────────

test('the sweep says which invitation ran out and whose it was, once', async () => {
  await reset(40);
  const { code, invites } = await guest('MIA LANE');
  await setGuestEmail(code, 'mia@x.test');
  await name(invites[0].code, 'jess');
  await lapse(invites[0].code);

  const out = await expireStaleCodes();
  assert.equal(out.length, 1);
  assert.equal(out[0].inviterCode, code);
  assert.equal(out[0].inviterName, 'MIA LANE');
  assert.equal(out[0].slot, invites[0].slot);
  assert.equal(out[0].invitedName, 'jess');
  assert.equal(out[0].email, 'mia@x.test');
  assert.ok(out[0].urlToken);
  assert.equal(out[0].inviterSeated, true);

  // A second sweep retires nothing, so nobody is told twice.
  assert.equal((await expireStaleCodes()).length, 0);
});

test('a slot that ran out is back with the inviter, marked as run out', async () => {
  await reset(40);
  const { code, invites } = await guest();
  await name(invites[0].code, 'jess');
  await lapse(invites[0].code);
  await expireStaleCodes();

  const slot = (await inviteSlots(code)).find((s) => s.slot === invites[0].slot)!;
  assert.equal(slot.status, 'declined');
  assert.equal(slot.reissuable, true);
  assert.equal(slot.returned, true);
  assert.equal(slot.expired, true);
  assert.equal(inviteStatusLine(slot).spans[0].t, 'INVITE 1 // JESS NEVER OPENED IT');

  const free = (await freeSlots()).find((f) => f.inviterCode === code)!;
  assert.equal(free.expired, true);
});

test('a real decline is not marked as run out', async () => {
  await reset(40);
  const { code, invites } = await guest();
  await name(invites[0].code, 'jess');
  assert.equal((await declineInvite(invites[0].code)).ok, true);

  const slot = (await inviteSlots(code)).find((s) => s.slot === invites[0].slot)!;
  assert.equal(slot.expired, false);
  assert.equal(inviteStatusLine(slot).spans[0].t, 'INVITE 1 // JESS PASSED');
  assert.equal((await freeSlots()).find((f) => f.inviterCode === code)!.expired, false);
});

test('both invitations running out together is one notice for their inviter', async () => {
  await reset(40);
  const { code, invites } = await guest();
  await name(invites[1].code, 'sam');
  for (const i of invites) await lapse(i.code);

  const notices = expiryNotices(await expireStaleCodes());
  assert.equal(notices.length, 1);
  assert.equal(notices[0].inviterCode, code);
  assert.deepEqual(notices[0].slots, [1, 2]);
  assert.deepEqual(notices[0].invitedNames, [null, 'sam']);
});

test('nobody is told about the invitations of a guest no longer seated', () => {
  const row: ExpiredInvite = {
    slot: 1,
    invitedName: null,
    inviterCode: 'AAAAAA',
    inviterName: 'GONE',
    chainColor: null,
    inviterSeated: false,
    email: 'gone@x.test',
    urlToken: 't',
  };
  assert.deepEqual(expiryNotices([row]), []);
});

// ── the mail ─────────────────────────────────────────────────────────

test('the mail for one invitation that ran out never says anyone said no', () => {
  const m = inviteExpiredMail({ invitedNames: ['jess'], nodeUrl: 'https://x.test/n/tok?back' });
  assert.equal(m.subject, 'HYPERLINK — YOUR INVITE WENT UNOPENED');
  assert.match(m.text, /^YOUR INVITE CAME BACK\./);
  assert.match(m.text, /JESS DIDN'T OPEN IT IN TIME,/);
  assert.match(m.text, /NAME SOMEONE NEW AND SEND IT\./);
  assert.match(m.text, /NO CODE NEEDED/);
  assert.doesNotMatch(m.text, /CAN'T MAKE IT|DECLINED|PASSED|\d+ HOURS/);
  assert.equal(m.text.split('\n').pop(), 'https://x.test/n/tok?back');

  assert.match(
    inviteExpiredMail({ invitedNames: [null], nodeUrl: 'u' }).text,
    /NOBODY OPENED IT IN TIME,/
  );
});

test('the mail for several that ran out says so, by name where it can', () => {
  const both = inviteExpiredMail({ invitedNames: ['jess', 'sam'], nodeUrl: 'u' });
  assert.equal(both.subject, 'HYPERLINK — YOUR INVITES WENT UNOPENED');
  assert.match(both.text, /JESS AND SAM\nDIDN'T OPEN THEIRS IN TIME,/);
  assert.match(both.text, /OPEN THE LINK ONCE FOR EACH ONE\./);

  const mixed = inviteExpiredMail({ invitedNames: [null, 'sam'], nodeUrl: 'u' });
  assert.match(mixed.text, /2 OF YOUR INVITES WENT UNOPENED,/);
});

// ── telling them ─────────────────────────────────────────────────────

test('the inviter is mailed their own link to /back, and the organiser told once', async () => {
  await reset(40);
  const { code, invites } = await guest('MIA LANE');
  await setGuestEmail(code, 'mia@x.test');
  await name(invites[0].code, 'jess');
  for (const i of invites) await lapse(i.code);
  const [{ url_token }] = await q(`SELECT url_token FROM codes WHERE code = $1`, [code]);

  await tellExpired(await expireStaleCodes(), 'https://x.test');

  const m = mails();
  assert.equal(m.length, 1, 'one mail for both invitations');
  assert.deepEqual(m[0].to, ['mia@x.test']);
  assert.equal(m[0].subject, 'HYPERLINK — YOUR INVITES WENT UNOPENED');
  assert.equal(m[0].text.split('\n').at(-3), `https://x.test/n/${url_token}?back`);
  // Never the inviter's code, which whoever reads over a shoulder could use.
  assert.doesNotMatch(m[0].text, new RegExp(code));

  const p = pushes();
  assert.equal(p.length, 1);
  assert.equal(p[0].headers.Title, 'HYPERLINK — 2 invites expired');
  assert.match(p[0].body, /MIA LANE.*invite 1 to JESS, invite 2 — mailed/);
});

test('an inviter with no address on file is left to the organiser to DM', async () => {
  await reset(40);
  const { invites } = await guest('MIA LANE');
  await lapse(invites[0].code);

  await tellExpired(await expireStaleCodes(), 'https://x.test');

  assert.equal(mails().length, 0);
  assert.match(pushes()[0].body, /MIA LANE \(\w+ chain\): invite 1 — not mailed, DM them/);
});

test('a visit to the site runs the sweep and mails the inviter', async () => {
  await reset(40);
  const { code, invites } = await guest('MIA LANE');
  await setGuestEmail(code, 'mia@x.test');
  await lapse(invites[0].code);

  const res = await statusRoute(new Request('https://x.test/api/status'));
  assert.equal(res.status, 200);
  // After the response: outside a request Next runs it straight away, but
  // does not wait on it, so neither can the response.
  for (let i = 0; i < 100 && mails().length === 0; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.equal(mails().length, 1);
  assert.match(mails()[0].text.split('\n').at(-3)!, /^https:\/\/x\.test\/n\/.+\?back$/);
});

test('nothing is mailed once the room has sealed', async () => {
  await reset(40);
  const { code, invites } = await guest('MIA LANE');
  await setGuestEmail(code, 'mia@x.test');
  await lapse(invites[0].code);
  await q(`UPDATE event_state SET capacity = accepted_count WHERE id = 1`);

  await statusRoute(new Request('https://x.test/api/status'));
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(mails().length, 0);
  assert.equal(pushes().length, 0);
});
