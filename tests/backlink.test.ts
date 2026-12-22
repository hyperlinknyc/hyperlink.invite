// The /back link a guest who declined texts to their inviter. It carries a
// token their browser picked and the decline stored; the token opens that
// one returned invitation, so the inviter can resend it without their code
// from any phone. It reaches nothing else of the inviter's, because the
// guest who sent it holds it too.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { backView, declineInvite, isBackToken } from '../lib/invites';
import { POST as declineRoute } from '../app/api/decline/route';
import { POST as backRoute } from '../app/api/back/route';
import { POST as codeRoute } from '../app/api/code/route';
import { reset, guest } from './helpers';

const post = (route: (r: Request) => Promise<Response>, path: string, body: object) =>
  route(
    new Request(`http://local${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  ).then((r) => r.json());

const T1 = 'a'.repeat(32);
const T2 = 'b'.repeat(32);

async function ryanAndMaya() {
  await reset(40);
  const g = await guest('RYAN COLE');
  await q(`UPDATE codes SET invited_name = 'MAYA' WHERE code = $1`, [g.invites[0].code]);
  return g;
}

test('a back token is 32 hex characters and nothing else', () => {
  assert.equal(isBackToken(T1), true);
  assert.equal(isBackToken('A'.repeat(32)), false);
  assert.equal(isBackToken('a'.repeat(31)), false);
  assert.equal(isBackToken(null), false);
});

test('the decline stores the token, and it opens that one slot', async () => {
  const g = await ryanAndMaya();
  assert.equal((await post(declineRoute, '/api/decline', { code: g.invites[0].code, back: T1 })).result, 'declined');

  const v = await backView(T1);
  assert.ok(v);
  assert.equal(v.inviter, 'RYAN');
  assert.equal(v.slot, 1);
  assert.equal(v.was, 'MAYA');
  assert.equal(v.invite.status, 'declined');
  assert.equal(v.invite.reissuable, true);
  assert.equal(await backView(T2), null);
});

test('a decline never fails over its token, and a token is never reused', async () => {
  const g = await ryanAndMaya();
  // Junk is ignored, not refused.
  assert.equal((await post(declineRoute, '/api/decline', { code: g.invites[0].code, back: 'nope' })).result, 'declined');
  const r1 = await declineInvite(g.invites[1].code, T1);
  assert.equal(r1.ok, true);
  // A second decline offering a taken token still declines, without it.
  const h = await guest('JO');
  const r2 = await declineInvite(h.invites[0].code, T1);
  assert.equal(r2.ok, true);
  assert.equal((await backView(T1))?.inviter, 'RYAN');
});

test('the route mints the replacement and never hands out the inviter\'s code', async () => {
  const g = await ryanAndMaya();
  await post(declineRoute, '/api/decline', { code: g.invites[0].code, back: T1 });

  const look = await post(backRoute, '/api/back', { t: T1 });
  assert.equal(look.result, 'ok');
  assert.equal(look.mine, false);
  assert.equal(look.inviter, 'RYAN');
  assert.equal(look.total, 2);
  assert.deepEqual(look.invites.map((i: { slot: number }) => i.slot), [1]);
  // A dead code is nobody's to send: blanked.
  assert.equal(look.invites[0].code, '');

  const minted = await post(backRoute, '/api/back', { t: T1, mint: true });
  assert.equal(minted.result, 'reissued');
  assert.equal(minted.invites.length, 1);
  assert.equal(minted.invites[0].status, 'unused');
  assert.match(minted.invites[0].code, /^[A-Z0-9]+$/);
  assert.notEqual(minted.invites[0].code, g.code);

  const text = JSON.stringify([look, minted]);
  assert.ok(!text.includes(g.code), 'the inviter\'s own code leaked');
  assert.ok(!text.includes(g.invites[1].code), 'the other invitation leaked');

  // Twice is safe: the same replacement comes back.
  const again = await post(backRoute, '/api/back', { t: T1, mint: true });
  assert.equal(again.alreadyLive, true);
  assert.equal(again.invites[0].code, minted.invites[0].code);
});

test('on the inviter\'s own browser the link only says which slot', async () => {
  const g = await ryanAndMaya();
  await post(declineRoute, '/api/decline', { code: g.invites[0].code, back: T1 });
  assert.equal((await post(backRoute, '/api/back', { t: T1, code: g.code })).mine, true);
  assert.equal((await post(backRoute, '/api/back', { t: T1, code: g.invites[1].code })).mine, false);
  assert.equal((await post(backRoute, '/api/back', { t: T2 })).result, 'gone');
});

test('the link stops once the inviter\'s seat is gone', async () => {
  const g = await ryanAndMaya();
  await post(declineRoute, '/api/decline', { code: g.invites[0].code, back: T1 });
  await q(`UPDATE codes SET status = 'dead' WHERE code = $1`, [g.code]);
  assert.equal((await post(backRoute, '/api/back', { t: T1 })).result, 'gone');
});

test('their own code on /back brings their board even once paid', async () => {
  const g = await ryanAndMaya();
  const plain = await post(codeRoute, '/api/code', { code: g.code });
  const back = await post(codeRoute, '/api/code', { code: g.code, back: true });
  assert.equal(plain.result, 'yours');
  assert.equal(back.result, 'yours');
  assert.equal(back.resume?.name, 'RYAN COLE');
});
