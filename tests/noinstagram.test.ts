// A guest with no Instagram.
//
// The handle prompt used to have no way past it but a handle. A guest with no
// account either stopped there — seat taken, address typed but never sent,
// invitations never shown — or typed `none`, which is a valid handle by
// Instagram's rules and went on the list as @none. Now they can say so, and
// the address reaches them through their own link instead of the story.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { setGuestInstagram, setGuestNoInstagram, hasNoInstagram, nodeResume } from '../lib/invites';
import { looksLikeNoInstagram, normalizeInstagram } from '../lib/instagram';
import { acceptanceMail, inviteBackMail } from '../lib/guestmail';
import { buildIcs } from '../lib/ical';
import { POST as emailRoute } from '../app/api/email/route';
import { POST as codeRoute } from '../app/api/code/route';
import { reset, guest, seed } from './helpers';

const post = (route: (r: Request) => Promise<Response>, path: string, body: object) =>
  route(
    new Request(`http://local${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).then((r) => r.json());

// ── what was typed ───────────────────────────────────────────────────

const REFUSALS = [
  'none', 'None', '@none', 'NO', 'nope', 'na', 'n/a', 'N/A', 'N.A.', 'x', 'idk',
  'skip', 'null', 'noinsta', 'no insta', 'no_ig', 'dont_have_one',
  "i don't have one", 'I dont have one', 'don’t have one', 'not on instagram',
  'deleted it',
];

test('"none" and its cousins mean no account, however they are typed', () => {
  for (const raw of REFUSALS) assert.equal(looksLikeNoInstagram(raw), true, raw);
});

test('real handles are not mistaken for a refusal', () => {
  for (const raw of ['sam.rivera', '@sam', 'nora', 'nonna', 'no_ig_99', 'xavier', 'skipper', 'nate']) {
    assert.equal(looksLikeNoInstagram(raw), false, raw);
  }
  assert.equal(looksLikeNoInstagram(''), false);
});

test('a refusal is never stored as a handle', () => {
  // These used to come back as @none, @no, @x … — strangers' accounts.
  for (const raw of REFUSALS) assert.equal(normalizeInstagram(raw), null, raw);
  assert.equal(normalizeInstagram('@sam.rivera'), 'sam.rivera');
});

// ── on the node ──────────────────────────────────────────────────────

test('choosing no Instagram is recorded, and a handle given later undoes it', async () => {
  await reset(40);
  const a = await guest('A');
  assert.equal(await setGuestNoInstagram(a.code), true);
  assert.equal(await hasNoInstagram(a.code), true);
  const r = await nodeResume(a.code);
  // Counts as answered, so a returning guest is not asked for a handle again.
  assert.equal(r?.instagramOnFile, true);
  assert.equal(r?.noInstagram, true);

  assert.equal(await setGuestInstagram(a.code, 'sam.rivera'), true);
  assert.equal(await hasNoInstagram(a.code), false);
  assert.equal((await nodeResume(a.code))?.noInstagram, false);

  // Only for a seat that is theirs.
  assert.equal(await setGuestNoInstagram(await seed()), false);
});

test('the contact route takes no Instagram in place of a handle', async () => {
  await reset(40);
  const a = await guest('A');
  const res = await post(emailRoute, '/api/email', {
    code: a.code,
    email: 'sam@example.test',
    noInstagram: true,
  });
  assert.equal(res.result, 'ok');
  assert.equal(res.noInstagram, true);
  assert.equal(await hasNoInstagram(a.code), true);
  assert.equal((await nodeResume(a.code))?.emailOnFile, true);

  // A returning guest whose address is already on file: the choice alone.
  const b = await guest('B');
  assert.equal((await post(emailRoute, '/api/email', { code: b.code, noInstagram: true })).result, 'ok');
  assert.equal(await hasNoInstagram(b.code), true);

  // Nothing at all is still refused.
  assert.equal((await post(emailRoute, '/api/email', { code: b.code })).result, 'bademail');
});

test('the contact route refuses "none" as a handle', async () => {
  await reset(40);
  const a = await guest('A');
  const res = await post(emailRoute, '/api/email', { code: a.code, email: 'a@b.co', instagram: 'none' });
  assert.equal(res.result, 'badinstagram');
  assert.equal((await nodeResume(a.code))?.instagramOnFile, false);
});

test('a handle sent with noInstagram wins', async () => {
  await reset(40);
  const a = await guest('A');
  const res = await post(emailRoute, '/api/email', {
    code: a.code,
    email: 'a@b.co',
    instagram: 'sam.rivera',
    noInstagram: true,
  });
  assert.equal(res.result, 'ok');
  assert.equal(await hasNoInstagram(a.code), false);
});

test('their own code says whether they went without', async () => {
  await reset(40);
  const a = await guest('A');
  assert.equal((await post(codeRoute, '/api/code', { code: a.code })).noInstagram, false);
  await setGuestNoInstagram(a.code);
  const res = await post(codeRoute, '/api/code', { code: a.code });
  assert.equal(res.result, 'yours');
  assert.equal(res.noInstagram, true);
});

// ── what reaches them ────────────────────────────────────────────────

const MAIL = {
  position: 7,
  nodeUrl: 'https://hyperlink.nyc/n/abc',
  eventDate: 'SAT 6 MAR',
  eventTime: '10PM',
  hood: 'EAST WILLIAMSBURG',
  ticketUnpaid: false,
};

test('the acceptance mail points a guest with no Instagram at the link, not the story', () => {
  // At their link for everyone. The account is public, so the story only
  // says when the address is out, never what it is.
  assert.match(acceptanceMail(MAIL).text, /AT THIS LINK\. OUR STORY SAYS WHEN\./);
  const theirs = acceptanceMail({ ...MAIL, noInstagram: true }).text;
  assert.doesNotMatch(theirs, /STORY/);
  assert.match(theirs, /AT THIS LINK\. OPEN IT THEN\./);
});

const ICS = {
  edition: 'EDITION 001',
  hood: 'EAST WILLIAMSBURG',
  cover: '$5–$35',
  bar: 'BYOB',
  igHandle: '@hyperlink.nyc',
  startsAt: '2027-03-06T22:00',
  endsAt: '2027-03-07T04:00',
  code: 'ABC234',
  link: 'https://hyperlink.nyc/?c=ABC234',
};
const unfold = (ics: string) => ics.replace(/\r\n /g, '');

test('their calendar event sends them to their link, not to follow', () => {
  const theirs = unfold(String(buildIcs({ ...ICS, noInstagram: true })));
  assert.doesNotMatch(theirs, /follow/);
  assert.match(theirs, /at your link above/);
  assert.match(theirs, /HYPERLINK tonight — your code: ABC234\. The address is at your link\./);
  // Everyone else's sends them to their link too (the account is public, so
  // the address is never on it) and names the story as where they hear when.
  const usual = unfold(String(buildIcs(ICS)));
  assert.match(usual, /at your link above/);
  assert.match(usual, /Our Instagram story \(@hyperlink\.nyc\) says when/);
  assert.doesNotMatch(usual, /private|request it/i);
  assert.match(usual, /HYPERLINK tonight — your code: ABC234\. The address is at your link\./);
});

test('an invite that came back is mailed to the inviter with their own link, no code', () => {
  const m = inviteBackMail({ invitedName: 'jess', nodeUrl: 'https://x.test/n/tok-mia' });
  assert.match(m.subject, /YOUR INVITE CAME BACK/);
  assert.match(m.text, /JESS CAN'T MAKE IT\./);
  assert.match(m.text, /NO CODE NEEDED/);
  assert.equal(m.text.split('\n').pop(), 'https://x.test/n/tok-mia');
  assert.match(inviteBackMail({ invitedName: null, nodeUrl: 'u' }).text, /THEY CAN'T MAKE IT\./);
});
