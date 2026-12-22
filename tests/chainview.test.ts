// The invite chain as admin reads it (lib/chainView.ts): who invited whom,
// whose invitations are whose, and finding someone in it. Built from the real
// accept / decline / reissue / remove paths, so the words are checked against
// rows the database actually produces.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { WORLD_LIVE } from '../lib/defaults';
import {
  allCodes,
  claimInviteByName,
  declineInvite,
  expireStaleCodes,
  freeSlots,
  killCode,
  reissueInvite,
  revokeGuest,
  setGuestInstagram,
} from '../lib/invites';
import {
  cameInOn,
  findInChain,
  indexChain,
  inviteState,
  inviterOf,
  isFreeSlot,
  isPerson,
  lineage,
  matches,
  normalizeQuery,
  replacementOf,
  shortTag,
  traceText,
} from '../lib/chainView';
import { GET as exportRoute } from '../app/api/admin/export/route';
import { sessionCookie } from '../lib/adminAuth';
import { reset, seed, accept } from './helpers';

/**
 * ALEX (a seed) invites RYAN and MAYA. RYAN brings in KERA; SAM turns RYAN's
 * second invitation down and RYAN sends it to JO instead. MAYA's second, to
 * PRIYA, is turned down and never refilled.
 */
async function party() {
  await reset(40);
  const alex = await seed('GREEN');
  const [toRyan, toMaya] = (await accept(alex, 'ALEX STONE')).invites.map((i) => i.code);
  await claimInviteByName(toRyan, 'Ryan');
  await claimInviteByName(toMaya, 'Maya');
  const [toKera, toSam] = (await accept(toRyan, 'RYAN PARK')).invites.map((i) => i.code);
  const [toTheo, toPriya] = (await accept(toMaya, 'MAYA LIN')).invites.map((i) => i.code);
  await claimInviteByName(toKera, 'Kera');
  await claimInviteByName(toSam, 'Sam');
  await accept(toKera, 'KERA BELL');
  await declineInvite(toSam);
  const refill = await reissueInvite(toRyan, 2);
  assert.ok(refill.ok);
  await claimInviteByName(refill.code, 'Jo');
  await claimInviteByName(toPriya, 'Priya');
  await declineInvite(toPriya);

  const codes = await allCodes(WORLD_LIVE);
  const idx = indexChain(codes);
  const by = (code: string) => codes.find((c) => c.code === code)!;
  return {
    idx,
    codes,
    by,
    alex: by(alex),
    ryan: by(toRyan),
    maya: by(toMaya),
    kera: by(toKera),
    sam: by(toSam),
    jo: by(refill.code),
    theo: by(toTheo),
    priya: by(toPriya),
  };
}

// ── who invited whom ─────────────────────────────────────────────────

test('a person is a code someone took a seat with; an invitation is everything else', async () => {
  const p = await party();
  assert.ok(isPerson(p.alex));
  assert.ok(isPerson(p.ryan));
  assert.ok(!isPerson(p.jo));
  assert.ok(!isPerson(p.sam));
});

test('everyone points back at the person whose invitation they came in on', async () => {
  const p = await party();
  assert.equal(inviterOf(p.idx, p.alex), null);
  assert.equal(inviterOf(p.idx, p.ryan)?.code, p.alex.code);
  assert.equal(inviterOf(p.idx, p.kera)?.code, p.ryan.code);
  assert.equal(shortTag(inviterOf(p.idx, p.kera)!), `RYAN #${String(p.ryan.position).padStart(2, '0')}`);
  assert.equal(cameInOn(p.idx, p.kera), `RYAN PARK #02'S INVITE 1`);
  assert.equal(cameInOn(p.idx, p.alex), 'A SEED FROM YOU');
});

test('a trace reads from the seed down, each name inviting the next', async () => {
  const p = await party();
  assert.deepEqual(
    lineage(p.idx, p.kera).map((c) => c.guest_name),
    ['ALEX STONE', 'RYAN PARK', 'KERA BELL']
  );
  assert.equal(traceText(p.idx, p.kera), 'SEED → ALEX STONE #01 → RYAN PARK #02 → KERA BELL #04');
  // An invitation ends the line, and says whose it is and who it is for.
  assert.equal(
    traceText(p.idx, p.jo),
    `SEED → ALEX STONE #01 → RYAN PARK #02 → INVITE 2 FOR JO (OPEN · ${p.jo.code})`
  );
});

test('a seed nobody has used is its own trace', async () => {
  await reset(40);
  const s = await seed('BLUE');
  const codes = await allCodes(WORLD_LIVE);
  const idx = indexChain(codes);
  assert.equal(traceText(idx, codes[0]), `SEED (OPEN · ${s})`);
});

// ── whose invitations are whose ──────────────────────────────────────

test("a person's invitations sit under them by slot, a refill right under the one it replaced", async () => {
  const p = await party();
  const ryans = (p.idx.kids.get(p.ryan.id) ?? []).map((c) => c.code);
  // KERA's code is slot 1; SAM's and JO's are both slot 2, oldest first —
  // whatever order they were minted in relative to the rest of the party.
  assert.deepEqual(ryans, [p.kera.code, p.sam.code, p.jo.code]);
  assert.equal(replacementOf(p.idx, p.sam)?.code, p.jo.code);
  assert.equal(replacementOf(p.idx, p.priya), null);
});

test('an invitation says where it stands', async () => {
  const p = await party();
  assert.equal(inviteState(p.idx, p.jo), 'OPEN');
  assert.equal(inviteState(p.idx, p.sam), 'DECLINED · REPLACED');
  assert.equal(inviteState(p.idx, p.priya), 'DECLINED · SLOT FREE');
});

test('the tree marks the same free slots as FREE SLOTS does', async () => {
  const p = await party();
  const tree = p.codes
    .filter((c) => isFreeSlot(p.idx, c))
    .map((c) => `${inviterOf(p.idx, c)!.code}/${c.slot}`)
    .sort();
  const list = (await freeSlots(WORLD_LIVE)).map((f) => `${f.inviterCode}/${f.slot}`).sort();
  assert.deepEqual(tree, list);
  assert.deepEqual(tree, [`${p.maya.code}/2`]);
});

test('an invitation that ran out says EXPIRED, not DECLINED', async () => {
  const p = await party();
  await q(`UPDATE codes SET code_expires_at = now() - interval '1 minute' WHERE code = $1`, [p.theo.code]);
  assert.ok((await expireStaleCodes()).length >= 1);
  const codes = await allCodes(WORLD_LIVE);
  const idx = indexChain(codes);
  const theo = codes.find((c) => c.code === p.theo.code)!;
  assert.equal(inviteState(idx, theo), 'EXPIRED · SLOT FREE');
});

test('a removed guest is still a person in the chain; their unused invitations read KILLED', async () => {
  await reset(40);
  const s = await seed('VIOLET');
  const [toBen] = (await accept(s, 'SOFIA REYES')).invites.map((i) => i.code);
  await accept(toBen, 'BEN OKAFOR');
  assert.ok((await revokeGuest(toBen)).ok);
  const killed = await seed('PINK');
  await killCode(killed);

  const codes = await allCodes(WORLD_LIVE);
  const idx = indexChain(codes);
  const ben = codes.find((c) => c.code === toBen)!;
  assert.ok(isPerson(ben));
  assert.equal(inviteState(idx, ben), 'REMOVED');
  // Removal gives the seat back, so the number goes with it.
  assert.equal(traceText(idx, ben), 'SEED → SOFIA REYES #01 → BEN OKAFOR (REMOVED)');
  for (const kid of idx.kids.get(ben.id) ?? []) assert.equal(inviteState(idx, kid), 'KILLED');
  // A killed seed never had anyone in it.
  assert.ok(!isPerson(codes.find((c) => c.code === killed)!));
});

// ── finding someone ──────────────────────────────────────────────────

test('a pasted share link is searched as its code', () => {
  assert.equal(normalizeQuery('https://hyperlink.nyc/?c=AB12CD'), 'ab12cd');
  assert.equal(normalizeQuery('hyperlink.nyc/?x=1&c=ab12cd#top'), 'ab12cd');
  assert.equal(normalizeQuery('  @Some.Handle '), 'some.handle');
});

test('a name finds the person, everyone above them, and their own invitations', async () => {
  const p = await party();
  const found = findInChain(p.idx, 'ryan');
  assert.deepEqual(found.hits.map((h) => h.code), [p.ryan.code]);
  for (const c of [p.alex, p.ryan, p.kera, p.sam, p.jo]) assert.ok(found.shown.has(c.id), c.code);
  // MAYA's branch is not RYAN's business.
  for (const c of [p.maya, p.theo, p.priya]) assert.ok(!found.shown.has(c.id), c.code);
});

test('a link finds the invitation, and the line of people who passed it down', async () => {
  const p = await party();
  const found = findInChain(p.idx, `https://hyperlink.nyc/?c=${p.jo.code}`);
  assert.deepEqual(found.hits.map((h) => h.code), [p.jo.code]);
  assert.deepEqual(
    [...found.shown].sort((a, b) => a - b),
    [p.alex.id, p.ryan.id, p.jo.id].sort((a, b) => a - b)
  );
});

test('the name an invitation was sent to finds it before anyone has accepted', async () => {
  const p = await party();
  assert.deepEqual(findInChain(p.idx, 'priya').hits.map((h) => h.code), [p.priya.code]);
});

test('a handle finds its guest, with or without the @', async () => {
  const p = await party();
  assert.ok(await setGuestInstagram(p.kera.code, 'kera.bell'));
  const codes = await allCodes(WORLD_LIVE);
  const kera = codes.find((c) => c.code === p.kera.code)!;
  assert.ok(matches(kera, '@kera.bell'));
  assert.ok(matches(kera, 'KERA.BELL'));
});

test('phones match by digits, and only for a query that is a number', () => {
  const c = {
    id: 1, code: 'ZZZZZZ', status: 'accepted' as const, issuer_id: null, slot: null,
    position: 1, guest_name: 'ALEX STONE', invited_name: null, chain_color: null,
    guest_phone: '+1 (917) 555-0142', invitee_phone: null,
  };
  assert.ok(matches(c, '0142'));
  assert.ok(matches(c, '917-555'));
  // Too short to mean a phone, and a name search is never a phone search.
  assert.ok(!matches(c, '014'));
  assert.ok(!matches(c, 'al 0142'));
});

// ── the export ───────────────────────────────────────────────────────

test('the CSV says who invited each guest by name, not by row number', async () => {
  const p = await party();
  process.env.SESSION_SECRET ??= 'test-secret';
  const cookie = sessionCookie().split(';')[0];
  const res = await exportRoute(new Request('http://local/api/admin/export', { headers: { cookie } }));
  assert.equal(res.status, 200);
  const [header, ...rows] = (await res.text()).split('\n');
  const cols = header.split(',');
  const at = (name: string) => cols.indexOf(name);
  const kera = rows.map((r) => r.split(',')).find((r) => r[at('name')] === 'KERA BELL')!;
  assert.equal(kera[at('invited_by')], 'RYAN PARK');
  assert.equal(kera[at('invited_by_position')], String(p.ryan.position));
  assert.equal(kera[at('invite_number')], '1');
  assert.equal(kera[at('invited_as')], 'Kera');
  const alex = rows.map((r) => r.split(',')).find((r) => r[at('name')] === 'ALEX STONE')!;
  assert.equal(alex[at('invited_by')], '');
});
