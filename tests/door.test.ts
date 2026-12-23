import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { WORLD_DEMO } from '../lib/defaults';
import { mintSeedCode, acceptInvite, revokeGuest, markTicketPaid } from '../lib/invites';
import { updateSettings } from '../lib/settings';
import {
  checkIn,
  doorList,
  doorLookup,
  doorUrl,
  guestTicket,
  tokenFromScan,
  undoCheckIn,
} from '../lib/door';
import { claimPass, createPass, settleGuestList } from '../lib/guestPass';
import { resolveLocal, searchGuests, doorCounts, guestListLabel } from '../lib/doorToken';
import { POST as doorPwPost, DELETE as doorPwDelete } from '../app/api/admin/door-password/route';
import {
  checkDoorPassword,
  clearDoorPassword,
  doorCookie,
  doorPasswordStatus,
  isAuthed,
  isDoorAuthed,
  setDoorPassword,
  sessionCookie,
} from '../lib/adminAuth';
import { reset, guest } from './helpers';

process.env.SESSION_SECRET ??= 'test-secret';

async function tokenOf(code: string): Promise<string> {
  const rows = await q(`SELECT door_token FROM codes WHERE code = $1`, [code]);
  return String(rows[0].door_token);
}

// ── the token ────────────────────────────────────────────────────────

test('every code carries its own door token, apart from its code and its link token', async () => {
  await reset(40);
  const a = await guest('ALEX STONE');
  const b = await guest('RYAN PARK');
  const rows = await q(
    `SELECT code, door_token, url_token FROM codes WHERE code = ANY($1::text[])`,
    [[a.code, b.code, ...a.invites.map((i) => i.code)]]
  );
  for (const r of rows) {
    assert.match(String(r.door_token), /^[a-f0-9]{16}$/);
    assert.notEqual(r.door_token, r.url_token);
    assert.ok(!String(r.url_token).startsWith(String(r.door_token)));
  }
  assert.equal(new Set(rows.map((r) => r.door_token)).size, rows.length, 'no two alike');
});

test('a scan is read as a token from the ticket link on any host, or bare', () => {
  const t = '0123456789abcdef';
  assert.equal(tokenFromScan(doorUrl('https://hyperlink.nyc', t)), t);
  assert.equal(tokenFromScan(`https://hyperlink-invite.vercel.app/d/${t}`), t);
  assert.equal(tokenFromScan(`https://hyperlink.nyc/d/${t}?x=1`), t);
  assert.equal(tokenFromScan(`  ${t.toUpperCase()} `), t);
  // A share link, a flyer's QR, a near miss: none of them is a ticket.
  assert.equal(tokenFromScan('https://hyperlink.nyc/?c=ABC234'), null);
  assert.equal(tokenFromScan('https://example.com/menu'), null);
  assert.equal(tokenFromScan(`https://hyperlink.nyc/d/${t}0`), null);
  assert.equal(tokenFromScan(''), null);
});

// ── the guest's ticket ───────────────────────────────────────────────

test('only an accepted code has a ticket, and it names the guest and their wristband', async () => {
  await reset(40);
  const seedCode = (await mintSeedCode(1, { color: 'VIOLET', allowDuplicate: true })) as {
    ok: true;
    code: string;
  };
  assert.deepEqual(await guestTicket(seedCode.code), { ok: false, reason: 'invalid' });
  await acceptInvite(seedCode.code, 'jo   marsh', '');
  const t = await guestTicket(seedCode.code);
  assert.ok(t.ok);
  assert.equal(t.guest.name, 'JO MARSH');
  assert.equal(t.guest.chain?.name, 'VIOLET');
  assert.equal(t.guest.token, await tokenOf(seedCode.code));
  assert.equal(t.guest.ticket, 'none');
  assert.equal(t.guest.checkedInAt, null);
});

test('where the ticket is sold here, there is no QR until it is paid', async () => {
  const saved = { ...process.env };
  process.env.STRIPE_SECRET_KEY = 'sk_live_door_test';
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_live_door_test';
  await updateSettings({ ticketPrice: 2500 });
  try {
    await reset(40);
    const g = await guest('MIA');
    assert.deepEqual(await guestTicket(g.code), { ok: false, reason: 'unpaid' });
    const token = await tokenOf(g.code);
    // And the door turns the seat away rather than stamping it.
    const scan = await checkIn(token);
    assert.equal(scan.result, 'unpaid');
    assert.equal((await doorLookup(token))?.checkedInAt, null);

    assert.equal(await markTicketPaid(g.code, 'pi_door', 2500), true);
    const t = await guestTicket(g.code);
    assert.ok(t.ok);
    assert.equal(t.guest.ticket, 'paid');
    assert.equal((await checkIn(token)).result, 'in');
  } finally {
    await updateSettings({ ticketPrice: 0 });
    process.env = saved;
  }
});

test('selling through another site reads as "elsewhere": the door checks that receipt', async () => {
  await updateSettings({ ticketUrl: 'https://tickets.example.com/hyperlink' });
  try {
    await reset(40);
    const g = await guest('NOOR');
    const t = await guestTicket(g.code);
    assert.ok(t.ok, 'the QR is still issued; this site cannot see that payment');
    assert.equal(t.guest.ticket, 'elsewhere');
  } finally {
    await updateSettings({ ticketUrl: '' });
  }
});

// ── scanning ─────────────────────────────────────────────────────────

test('the first scan lets them in; a second scan of the same ticket says when the first was', async () => {
  await reset(40);
  const g = await guest('SAM REYES');
  const token = await tokenOf(g.code);

  const first = await checkIn(token);
  assert.equal(first.result, 'in');
  assert.ok(first.result === 'in' && first.guest.checkedInAt);

  const second = await checkIn(token);
  assert.equal(second.result, 'already');
  assert.ok(second.result === 'already');
  assert.equal(second.guest.checkedInAt, first.guest.checkedInAt, 'the first time stands');
  assert.equal(second.guest.name, 'SAM REYES');
});

test('two phones scanning one screenshot at once: exactly one gets "in"', async () => {
  await reset(40);
  const g = await guest('TWIN');
  const token = await tokenOf(g.code);
  const results = await Promise.all([checkIn(token), checkIn(token), checkIn(token)]);
  assert.equal(results.filter((r) => r.result === 'in').length, 1);
  assert.equal(results.filter((r) => r.result === 'already').length, 2);
});

test('undo takes a scan back, and the next scan lets them in again', async () => {
  await reset(40);
  const g = await guest('KERA');
  const token = await tokenOf(g.code);
  await checkIn(token);
  const back = await undoCheckIn(token);
  assert.equal(back?.checkedInAt, null);
  assert.equal((await checkIn(token)).result, 'in');
});

test('a guest removed in /admin scans as removed and is never stamped; a stranger is unknown', async () => {
  await reset(40);
  const g = await guest('GONE GUEST');
  const token = await tokenOf(g.code);
  await revokeGuest(g.code);
  const scan = await checkIn(token);
  assert.equal(scan.result, 'removed');
  assert.ok(scan.result === 'removed' && scan.guest.removed);
  assert.equal((await doorLookup(token))?.checkedInAt, null);
  assert.deepEqual(await guestTicket(g.code), { ok: false, reason: 'invalid' });

  assert.deepEqual(await checkIn('ffffffffffffffff'), { result: 'unknown' });
  assert.deepEqual(await checkIn('not a token'), { result: 'unknown' });
  // An invitation nobody has accepted is not a ticket either.
  assert.deepEqual(await checkIn(await tokenOf(g.invites[0].code)), { result: 'unknown' });
});

test('a sandbox ticket scans like a real one but is marked demo', async () => {
  const s = await mintSeedCode(WORLD_DEMO, { color: 'PINK', allowDuplicate: true });
  assert.ok(s.ok);
  const res = await acceptInvite(s.code, 'DEMO PERSON', '');
  assert.ok(res.ok);
  const scan = await checkIn(await tokenOf(s.code));
  assert.equal(scan.result, 'in');
  assert.ok(scan.result === 'in' && scan.guest.demo);
});

test('the door list carries everyone a scan can turn up, removed guests included', async () => {
  await reset(40);
  const a = await guest('ALEX STONE');
  const r = await guest('RYAN PARK');
  await revokeGuest(r.code);
  const list = await doorList();
  const alexToken = await tokenOf(a.code);
  assert.ok(list.some((g) => g.name === 'ALEX STONE' && g.token === alexToken));
  assert.ok(list.some((g) => g.name === 'RYAN PARK' && g.removed), 'so offline, a removed guest still reads as removed');
  assert.ok(list.every((g) => /^[a-f0-9]{16}$/.test(g.token)));
  // Unaccepted invitations are not tickets and stay off it.
  assert.ok(!list.some((g) => g.token === '' || g.name === '(UNNAMED)'));
});

// ── who may work the door ────────────────────────────────────────────

const withCookie = (c: string) =>
  new Request('http://x/', { headers: { cookie: c.split(';')[0] } });

test('the door cookie opens the door and never the admin console', async () => {
  await clearDoorPassword();
  const door = withCookie(await doorCookie());
  assert.equal(await isDoorAuthed(door), true);
  assert.equal(isAuthed(door), false);
  // The organiser can always work the door.
  assert.equal(await isDoorAuthed(withCookie(sessionCookie())), true);
  // A door cookie renamed to the admin one does not verify as admin.
  const forged = withCookie((await doorCookie()).replace('hl_door=', 'hl_admin='));
  assert.equal(isAuthed(forged), false);
  assert.equal(await isDoorAuthed(new Request('http://x/')), false);
});

test('DOOR_PASSWORD logs in at the door; the admin password does too', async () => {
  const saved = { ...process.env };
  try {
    await clearDoorPassword();
    process.env.ADMIN_PASSWORD = 'admin-pw';
    delete process.env.DOOR_PASSWORD;
    assert.equal(await checkDoorPassword('admin-pw'), true);
    assert.equal(await checkDoorPassword('door-pw'), false);
    process.env.DOOR_PASSWORD = 'door-pw';
    assert.equal(await checkDoorPassword('door-pw'), true);
    assert.equal(await checkDoorPassword('admin-pw'), true);
    assert.equal(await checkDoorPassword(''), false);
  } finally {
    process.env = saved;
  }
});

test('a door password set in admin replaces DOOR_PASSWORD, is stored hashed, and never the admin one', async () => {
  const saved = { ...process.env };
  try {
    process.env.ADMIN_PASSWORD = 'admin-pw';
    process.env.DOOR_PASSWORD = 'vercel-pw';
    await clearDoorPassword();
    assert.deepEqual(await doorPasswordStatus(), { source: 'env', changedAt: null });

    assert.deepEqual(await setDoorPassword('abc'), { ok: false, reason: 'short' });
    assert.deepEqual(await setDoorPassword('admin-pw'), { ok: false, reason: 'admin' }, 'the door must not hold the admin password');
    assert.deepEqual(await setDoorPassword('  blue door  '), { ok: true });

    const status = await doorPasswordStatus();
    assert.equal(status.source, 'admin');
    assert.ok(status.changedAt);
    assert.ok(!JSON.stringify(status).includes('blue'), 'the status never carries the password');
    const [row] = await q(`SELECT pass_hash FROM door_access`);
    assert.ok(!String(row.pass_hash).includes('blue door'), 'stored hashed, not as typed');

    assert.equal(await checkDoorPassword('blue door'), true);
    assert.equal(await checkDoorPassword(' blue door '), true, 'spaces around it are forgiven');
    assert.equal(await checkDoorPassword('vercel-pw'), false, 'the Vercel one is replaced');
    assert.equal(await checkDoorPassword('admin-pw'), true);
    assert.equal(await checkDoorPassword('Blue door'), false);

    await clearDoorPassword();
    assert.equal(await checkDoorPassword('blue door'), false);
    assert.equal(await checkDoorPassword('vercel-pw'), true, 'cleared, the Vercel one is back');
  } finally {
    await clearDoorPassword();
    process.env = saved;
  }
});

test('changing the door password logs out every door phone on the old one', async () => {
  const saved = { ...process.env };
  try {
    process.env.ADMIN_PASSWORD = 'admin-pw';
    delete process.env.DOOR_PASSWORD;
    await setDoorPassword('first-pw');
    const phone = withCookie(await doorCookie());
    assert.equal(await isDoorAuthed(phone), true);

    await setDoorPassword('second-pw');
    assert.equal(await isDoorAuthed(phone), false, 'a phone that walked off is locked out');
    const fresh = withCookie(await doorCookie());
    assert.equal(await isDoorAuthed(fresh), true);

    await clearDoorPassword();
    assert.equal(await isDoorAuthed(fresh), false, 'clearing it logs them out too');
    // The organiser is never logged out of the door by any of this.
    assert.equal(await isDoorAuthed(withCookie(sessionCookie())), true);
  } finally {
    await clearDoorPassword();
    process.env = saved;
  }
});

test('the admin door-password route needs the admin cookie, and never answers with the password', async () => {
  const saved = { ...process.env };
  try {
    process.env.ADMIN_PASSWORD = 'admin-pw';
    const call = (method: string, cookie: string | null, body?: unknown) =>
      new Request('https://hyperlink.nyc/api/admin/door-password', {
        method,
        headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie: cookie.split(';')[0] } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    assert.equal((await doorPwPost(call('POST', null, { password: 'nope-nope' }))).status, 401);
    assert.equal((await doorPwPost(call('POST', await doorCookie(), { password: 'nope-nope' }))).status, 401, 'the door cannot set its own password');

    const ok = await doorPwPost(call('POST', sessionCookie(), { password: 'green-door' }));
    assert.equal(ok.status, 200);
    const text = await ok.text();
    assert.ok(!text.includes('green-door'));
    assert.equal(JSON.parse(text).door.source, 'admin');

    const bad = await doorPwPost(call('POST', sessionCookie(), { password: 'admin-pw' }));
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).reason, 'admin');

    const gone = await doorPwDelete(call('DELETE', sessionCookie()));
    assert.notEqual((await gone.json()).door.source, 'admin');
  } finally {
    await clearDoorPassword();
    process.env = saved;
  }
});

// ── with no signal ───────────────────────────────────────────────────

test('offline, a scan is answered from the phone by the same rules as the server', async () => {
  await reset(40);
  const a = await guest('ALEX STONE');
  const b = await guest('RYAN PARK');
  const c = await guest('GONE GUEST');
  await checkIn(await tokenOf(b.code));
  await revokeGuest(c.code);
  const list = await doorList();

  for (const g of [a, b, c]) {
    const token = await tokenOf(g.code);
    const local = resolveLocal(list, token);
    // What the server would say for the same ticket right now, without
    // stamping it: a fresh scan of an unstamped guest is 'in' on both.
    const server = await checkIn(token);
    assert.equal(local.result, server.result === 'in' ? 'in' : server.result, g.code);
    if (server.result === 'in') await undoCheckIn(token);
  }
  assert.deepEqual(resolveLocal(list, 'ffffffffffffffff'), { result: 'unknown' });
});

test('find by name or handle on the phone; the people on the list first', async () => {
  await reset(40);
  await guest('ALEX STONE');
  const r = await guest('RYAN STONE');
  await q(`UPDATE codes SET instagram = 'ryan.s' WHERE code = $1`, [r.code]);
  const gone = await guest('ZED STONE');
  await revokeGuest(gone.code);
  const list = (await doorList()).filter((g) => !g.demo);

  assert.deepEqual(searchGuests(list, 'stone').map((g) => g.name), ['ALEX STONE', 'RYAN STONE', 'ZED STONE']);
  assert.deepEqual(searchGuests(list, '@RYAN.S').map((g) => g.name), ['RYAN STONE']);
  assert.deepEqual(searchGuests(list, 's'), [], 'one letter is not a search');

  const counts = doorCounts(list);
  assert.equal(counts.total, 2, 'a removed guest is not expected in');
  assert.equal(counts.in, 0);
});

test('a camera bought with the ticket is on the scan and counted at the door, and only for its buyer', async () => {
  await reset(40);
  const cam = await guest('CAM BUYER');
  const plain = await guest('NO CAMERA');
  await markTicketPaid(cam.code, 'pi_cam', 2000, 1500);
  await markTicketPaid(plain.code, 'pi_plain', 2000);

  const first = await checkIn(await tokenOf(cam.code));
  assert.equal(first.result, 'in');
  assert.equal(first.guest?.camera, true, 'the door is told to hand one over');
  assert.equal((await doorLookup(await tokenOf(plain.code)))?.camera, false);

  // A second scan still knows about the camera (the screen says it was
  // given at the first scan, rather than to hand over another).
  const again = await checkIn(await tokenOf(cam.code));
  assert.equal(again.result, 'already');
  assert.equal(again.guest?.camera, true);

  const live = (await doorList()).filter((g) => !g.demo);
  assert.deepEqual(doorCounts(live).cameras, { given: 1, total: 1 });
  await undoCheckIn(await tokenOf(cam.code));
  assert.deepEqual(doorCounts((await doorList()).filter((g) => !g.demo)).cameras, { given: 0, total: 1 });
});

test('a guest list ticket is marked at the door and found by "guest list" or the note', async () => {
  await reset(40);
  const free = await guest('SAM REED');
  await guest('ALEX STONE');
  const pass = await createPass(1, 'DJ Nova');
  assert.ok(await claimPass(free.code, 1, pass));
  const token = await tokenOf(free.code);
  assert.equal((await doorLookup(token))?.guestList, null, 'not until it is settled');
  assert.equal(await settleGuestList(free.code), 'paid');

  const list = await doorList();
  assert.equal(guestListLabel(list.find((g) => g.token === token)!), 'GUEST LIST · DJ NOVA');
  for (const query of ['guest list', 'GUESTLIST', 'guest', 'nova', 'sam']) {
    assert.deepEqual(searchGuests(list, query).map((g) => g.name), ['SAM REED'], query);
  }
  assert.equal(searchGuests(list, 'guest list', 0).length, 1, 'never cut short');
});
