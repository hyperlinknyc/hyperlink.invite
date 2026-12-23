// Gmail sending, the "nudge them" mail, and the address mail.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { Transporter } from 'nodemailer';

import { q } from '../lib/db';
import { CODE_TTL_HOURS } from '../lib/config';
import { setGuestEmail } from '../lib/invites';
import { setMailTransport } from '../lib/mailer';
import { sendNudges } from '../lib/nudge';
import { sendAddressMails } from '../lib/addressMail';
import { acceptanceMail } from '../lib/guestmail';
import { mailHtml } from '../lib/mailHtml';
import { sendNudge, NO_FORWARD } from '../lib/guestmail';
import { chainColor } from '../lib/config';
import { POST as revealed } from '../app/api/revealed/route';
import { sendTestMails } from '../lib/testMail';
import { mailableGuests, sendToGuest } from '../lib/manualMail';
import { sendDueBackMails } from '../lib/backMail';
import { POST as decline } from '../app/api/decline/route';
import { POST as texted } from '../app/api/decline/texted/route';
import { buildInviteMessage } from '../lib/sms';
import { reset, guest } from './helpers';

let sent: { to: string; subject: string; text: string; html?: string }[] = [];
let refuse = false;

beforeEach(() => {
  sent = [];
  refuse = false;
  process.env.SESSION_SECRET ??= 'test-secret';
  process.env.GMAIL_USER = 'party@x.test';
  process.env.GMAIL_APP_PASSWORD = 'abcd efgh';
  setMailTransport({
    sendMail: async (m: (typeof sent)[number]) => {
      if (refuse) throw new Error('limit');
      sent.push(m);
    },
  } as unknown as Transporter);
});

afterEach(() => {
  delete process.env.GMAIL_USER;
  delete process.env.GMAIL_APP_PASSWORD;
  setMailTransport(null);
});

async function age(code: string, hours: number) {
  await q(`UPDATE codes SET created_at = now() - ($2 || ' hours')::interval WHERE code = $1`, [code, String(hours)]);
}

test('an inviter is nudged once, only when an invite is nearly out', async () => {
  await reset(40);
  const { code, invites } = await guest('MIA LANE');
  await setGuestEmail(code, 'mia@x.test');
  assert.equal(await sendNudges('https://x.test'), 0);

  await q(`UPDATE codes SET invited_name = 'jess' WHERE code = $1`, [invites[0].code]);
  await age(invites[0].code, CODE_TTL_HOURS - 5);
  assert.equal(await sendNudges('https://x.test'), 1);
  assert.equal(sent[0].to, 'mia@x.test');
  assert.match(sent[0].text, /^JESS HASN'T OPENED IT\.\n\nIT EXPIRES IN ABOUT 5 HOURS\./);
  assert.doesNotMatch(sent[0].text, new RegExp(`${invites[0].code}|${code}`));
  assert.equal(await sendNudges('https://x.test'), 0);
});

test('the address goes once to confirmed guests without Apple Wallet', async () => {
  await reset(40);
  const a = await guest('MIA LANE');
  const b = await guest('SAM HILL');
  await setGuestEmail(a.code, 'mia@x.test');
  await setGuestEmail(b.code, 'sam@x.test');
  await q(`UPDATE settings SET address = '', address_at = '', ticket_url = '' WHERE id = 1`);
  assert.equal((await sendAddressMails('https://x.test')).ok, false);

  await q(`UPDATE settings SET address = '1 TEST ST', address_at = '2020-01-01T00:00' WHERE id = 1`);
  await q(`UPDATE codes SET door_token = 'tok-sam' WHERE code = $1`, [b.code]);
  await q(`INSERT INTO wallet_passes (door_token, device_id) VALUES ('tok-sam', 'phone')`);

  refuse = true;
  assert.deepEqual(await sendAddressMails('https://x.test'), { ok: true, sent: 0, failed: 1, waiting: 1 });
  refuse = false;
  assert.deepEqual(await sendAddressMails('https://x.test'), { ok: true, sent: 1, failed: 0, waiting: 0 });
  assert.equal(sent[0].to, 'mia@x.test');
  assert.match(sent[0].text, /1 TEST ST/);
  assert.ok(sent[0].text.endsWith(NO_FORWARD));
  assert.deepEqual(await sendAddressMails('https://x.test'), { ok: true, sent: 0, failed: 0, waiting: 0 });
});

test('the acceptance mail asks them to follow, and is branded from its own link', () => {
  const m = acceptanceMail({
    position: 1,
    nodeUrl: 'https://x.test/n/tok',
    eventDate: 'SAT',
    eventTime: '22:00',
    hood: 'BUSHWICK',
    ticketUnpaid: false,
    igHandle: '@hyperlink_nyc',
    igUrl: 'https://instagram.com/hyperlink_nyc',
  });
  assert.match(m.text, /NOT FOLLOWING YET\?\nhttps:\/\/instagram/);
  assert.doesNotMatch(m.text, /ONLY OPENS ONCE/);
  const html = mailHtml(m.text, m);
  assert.match(html, />OPEN MY NODE<\/a>/);
  assert.match(html, />FOLLOW @HYPERLINK_NYC<\/a>/);
  assert.doesNotMatch(html, /#3ee63e/);
  assert.match(html, /src="https:\/\/x\.test\/api\/pass\/mark\?tone=plain&amp;size=192"/);
  assert.match(html, /href="https:\/\/x\.test\/n\/tok"/);
  assert.doesNotMatch(mailHtml('<b>'), /<b>/);
});

test('the chain colour is in no mail until they have seen it', async () => {
  await reset(40);
  const { code } = await guest('MIA LANE');
  await setGuestEmail(code, 'mia@x.test');
  const [row] = await q(`SELECT url_token, chain_color FROM codes WHERE code = $1`, [code]);
  const hex = chainColor(String(row.chain_color))!.hex;
  const mail = () => sendNudge('mia@x.test', { invitedNames: [null], hoursLeft: 5, nodeUrl: `https://x.test/n/${row.url_token}?nudge` });

  await mail();
  assert.doesNotMatch(sent[0].html!, new RegExp(`${row.chain_color}|color:${hex}`));
  await revealed(new Request('https://x.test/api/revealed', { method: 'POST', body: JSON.stringify({ code }) }));
  await mail();
  assert.match(sent[1].html!, new RegExp(`mark\\?color=${row.chain_color}`));
});

test('the test button sends one of each mail and never the real address', async () => {
  await q(`UPDATE settings SET address = '1 REAL ST' WHERE id = 1`);
  assert.deepEqual(await sendTestMails('me@x.test', 'https://x.test'), { ok: true, sent: 6 });
  assert.equal(sent.length, 6);
  assert.ok(sent.every((m) => m.to === 'me@x.test' && !m.text.includes('REAL ST')));
});

test('one mail by hand: only what is true for that guest', async () => {
  await reset(40);
  const { code } = await guest('MIA LANE');
  await setGuestEmail(code, 'mia@x.test');
  const [{ id }] = await mailableGuests();
  assert.equal((await sendToGuest('declined', id, 'https://x.test')).ok, false);
  assert.deepEqual(await sendToGuest('nudge', id, 'https://x.test'), { ok: true, to: 'mia@x.test' });
  assert.equal(sent.length, 1);
  assert.equal(await sendNudges('https://x.test'), 0);
  assert.deepEqual(await sendTestMails('me@x.test', 'https://x.test', 'nudge'), { ok: true, sent: 1 });
});

test('the came-back mail goes only when no text did', async () => {
  await reset(40);
  const { code, invites } = await guest('MIA LANE');
  await setGuestEmail(code, 'mia@x.test');
  const token = 'a'.repeat(32);
  const post = (body: object) => new Request('https://x.test/api', { method: 'POST', body: JSON.stringify(body) });
  const later = () => q(`UPDATE codes SET mail_back_due = now() - interval '1 minute' WHERE mail_back_due IS NOT NULL`);

  await decline(post({ code: invites[0].code, back: token }));
  assert.equal(await sendDueBackMails('https://x.test'), 0);
  await texted(post({ back: token }));
  await later();
  assert.equal(await sendDueBackMails('https://x.test'), 0);

  await decline(post({ code: invites[1].code }));
  await later();
  assert.equal(await sendDueBackMails('https://x.test'), 1);
  assert.equal(sent.length, 1);
  assert.equal(await sendDueBackMails('https://x.test'), 0);
});

test('the follow-up text: its own words, live neighbourhood, link last', () => {
  const text = buildInviteMessage({ code: 'ABC123', origin: 'https://x.test', hood: 'RIDGEWOOD', followUp: true });
  assert.match(text, /^did you see my invite\?/);
  assert.match(text, /one room in ridgewood\./);
  assert.equal(text.split('\n').pop(), 'https://x.test/?c=ABC123');
});
