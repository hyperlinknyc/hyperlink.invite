// The address, asked for in the card form.
//
// Where the ticket is sold here (embedded), the guest's email is the card
// form's first field rather than a card of its own after the name. PAY saves
// it before anything is charged, so a guest who pays and closes the tab, or
// whose card is refused, is still on file.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { ticketState } from '../lib/invites';
import { isEmailAddress, normalizeEmail } from '../lib/email';
import { welcomeOnPaid } from '../lib/welcome';
import { POST as checkoutEmail } from '../app/api/ticket/email/route';
import { reset, guest, seed } from './helpers';

const post = (body: object) =>
  checkoutEmail(
    new Request('http://local/api/ticket/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).then((r) => r.json());

test('one rule for what counts as an address', () => {
  assert.equal(normalizeEmail('  Sam@Example.Test '), 'sam@example.test');
  for (const ok of ['sam@example.test', 'a.b+c@sub.example.co']) assert.equal(isEmailAddress(ok), true, ok);
  for (const bad of ['', 'sam', 'sam@', 'sam@example', 'sam @example.test', `${'a'.repeat(250)}@x.test`]) {
    assert.equal(isEmailAddress(bad), false, bad);
  }
});

test('the card form saves the address against the seat, lowercased', async () => {
  await reset(40);
  const a = await guest('A');
  const res = await post({ code: a.code, email: ' Sam@Example.Test ' });
  assert.deepEqual(res, { result: 'ok', email: 'sam@example.test' });
  assert.equal((await ticketState(a.code))?.email, 'sam@example.test');
  // A second try (a typo fixed before paying again) replaces it.
  await post({ code: a.code, email: 'sam.r@example.test' });
  assert.equal((await ticketState(a.code))?.email, 'sam.r@example.test');
});

test('the card form refuses a bad address and a seat that is not theirs', async () => {
  await reset(40);
  const a = await guest('A');
  assert.equal((await post({ code: a.code, email: 'not-an-address' })).result, 'bademail');
  assert.equal((await ticketState(a.code))?.email, null);
  // An unused code has no seat to attach contact details to.
  assert.equal((await post({ code: await seed(), email: 'sam@example.test' })).result, 'invalid');
  assert.equal((await post({ code: '!!', email: 'sam@example.test' })).result, 'invalid');
});

test('the paid welcome mail stays quiet outside embedded sales, and with no address', async () => {
  await reset(40);
  const a = await guest('A');
  // No address on file: nothing to send to.
  assert.equal(await welcomeOnPaid(a.code, 'http://local'), false);
  // An address, but this install sells nothing here (no Stripe keys in the
  // tests), so the contact card already sent the mail: none from the payment.
  await q(`UPDATE codes SET email = 'sam@example.test' WHERE code = $1`, [a.code]);
  assert.equal(await welcomeOnPaid(a.code, 'http://local'), false);
});
