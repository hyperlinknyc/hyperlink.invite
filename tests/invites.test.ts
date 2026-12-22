import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { updateSettings } from '../lib/settings';
import { ticketMode } from '../lib/tickets';
import { WORLD_LIVE, WORLD_DEMO } from '../lib/defaults';
import {
  INVITES_PER_GUEST,
  CODE_TTL_HOURS,
  NODE_TTL_HOURS,
  CHAIN_PALETTE,
} from '../lib/config';
import {
  acceptInvite,
  declineInvite,
  reissueInvite,
  inviteSlots,
  invitesFor,
  freeSlots,
  revokeGuest,
  INVITE_COUNT_SQL,
  setGuestEmail,
  chainLineage,
  expireStaleCodes,
  flagUnpaidNodes,
  markTicketPaid,
  addressFor,
  mintSeedCode,
  mintSeedCodes,
  MAX_SEEDS_PER_MINT,
} from '../lib/invites';
import {
  reset,
  seed,
  accept,
  guest,
  statusOf,
  occupancy,
  liveInviteCount,
} from './helpers';

// ── accept ───────────────────────────────────────────────────────────

test('accept mints exactly INVITES_PER_GUEST invitations, one per slot', async () => {
  await reset(40);
  const g = await guest('MIA');

  assert.equal(g.invites.length, INVITES_PER_GUEST);
  assert.deepEqual(
    g.invites.map((i) => i.slot),
    [1, 2]
  );
  // Distinct codes, and both actually in the database as sendable.
  assert.notEqual(g.invites[0].code, g.invites[1].code);
  for (const inv of g.invites) assert.equal(await statusOf(inv.code), 'unused');
  assert.equal(await liveInviteCount(g.code), 2);
});

test('both invitations inherit the chain colour and sit one level deeper', async () => {
  await reset(40);
  const code = await seed('BLUE');
  const res = await accept(code);
  assert.equal(res.chainColor, 'BLUE');

  const rows = await q(
    `SELECT c.chain_color, c.depth, c.slot FROM codes c
     JOIN codes p ON p.id = c.issuer_id WHERE p.code = $1 ORDER BY c.slot`,
    [code]
  );
  assert.equal(rows.length, 2);
  for (const r of rows) {
    assert.equal(r.chain_color, 'BLUE');
    assert.equal(Number(r.depth), 1);
  }
});

test('a seed guest gets the same two invitations as anyone else', async () => {
  await reset(40);
  // Seeds are depth 0 and were the one case that used to differ.
  const res = await accept(await seed());
  assert.equal(res.invites.length, INVITES_PER_GUEST);
});

test('the invitations chain: a guest invited by a guest also gets two', async () => {
  await reset(40);
  const g = await guest('ROOT');
  const child = await accept(g.invites[0].code, 'SECOND');
  assert.equal(child.invites.length, INVITES_PER_GUEST);
  assert.equal(await liveInviteCount(g.invites[0].code), 2);
});

test('the final seat mints nothing — the chain ends with them', async () => {
  await reset(1);
  const res = await accept(await seed());
  assert.equal(res.invites.length, 0);
  assert.equal(res.spotsRemaining, 0);
});

test('one seat left still hands out the full allowance', async () => {
  // Ryan's call: over-issuing at the end is consistent with the rest of the
  // chain, and giving a lone invite would read as a glitch.
  await reset(2);
  const res = await accept(await seed());
  assert.equal(res.spotsRemaining, 1);
  assert.equal(res.invites.length, INVITES_PER_GUEST);
});

// ── the issuance gate ────────────────────────────────────────────────

test('invite-gate: the SQL rule and invitesFor() cannot drift apart', async () => {
  // accept has to decide inside one atomic statement, so the rule exists in
  // SQL as well as in TypeScript. This is what keeps the two honest.
  const rows = await q(
    `SELECT accepted_count, capacity, ${INVITE_COUNT_SQL} AS n
     FROM (VALUES (0, 5), (3, 5), (4, 5), (5, 5), (6, 5), (0, 0), (1, 1))
       AS t(accepted_count, capacity)`
  );
  assert.ok(rows.length > 0);
  for (const r of rows) {
    const seatsLeftAfter = Number(r.capacity) - Number(r.accepted_count);
    assert.equal(
      Number(r.n),
      invitesFor(seatsLeftAfter),
      `SQL and invitesFor() disagree at ${r.accepted_count}/${r.capacity}`
    );
  }
});

// ── decline ──────────────────────────────────────────────────────────

test('declining kills that code and leaves the sibling untouched', async () => {
  await reset(40);
  const g = await guest('MIA');
  const [first, second] = g.invites;

  const res = await declineInvite(first.code);
  assert.equal(res.ok, true);
  assert.equal(await statusOf(first.code), 'declined');
  assert.equal(await statusOf(second.code), 'unused');
  // One live invitation left, and the declined slot is now refillable.
  assert.equal(await liveInviteCount(g.code), 1);

  const slots = await inviteSlots(g.code);
  assert.equal(slots.find((s) => s.slot === 1)?.reissuable, true);
  assert.equal(slots.find((s) => s.slot === 2)?.reissuable, false);
});

test('a slot that came back stays marked returned once it is replaced', async () => {
  await reset(40);
  const g = await guest('MIA');
  await declineInvite(g.invites[0].code);

  let slots = await inviteSlots(g.code);
  assert.equal(slots.find((s) => s.slot === 1)?.returned, true);
  assert.equal(slots.find((s) => s.slot === 2)?.returned, false);

  // The replacement is the same invitation coming back, so /back can
  // still find it on a second visit.
  const r = await reissueInvite(g.code, 1);
  assert.equal(r.ok, true);
  slots = await inviteSlots(g.code);
  const one = slots.find((s) => s.slot === 1);
  assert.equal(one?.status, 'unused');
  assert.equal(one?.reissuable, false);
  assert.equal(one?.returned, true);
});

test('a declined code is spent for good — it cannot be accepted', async () => {
  await reset(40);
  const g = await guest();
  await declineInvite(g.invites[0].code);
  const res = await acceptInvite(g.invites[0].code, 'LATE', '');
  assert.equal(res.ok, false);
  assert.equal(res.ok === false && res.reason, 'dead');
  assert.equal(await occupancy(), 1);
});

test('decline reports who to nudge', async () => {
  await reset(40);
  const g = await guest('MIA');
  await q(`UPDATE codes SET invited_name = 'JESS' WHERE code = $1`, [
    g.invites[1].code,
  ]);

  const res = await declineInvite(g.invites[1].code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.inviter?.name, 'MIA');
  assert.equal(res.inviter?.slot, 2);
  assert.equal(res.inviter?.invitedName, 'JESS');
  // No address left: nobody to mail.
  assert.equal(res.inviter?.email, null);
});

test('decline hands back the inviter\'s address and their own way back in', async () => {
  await reset(40);
  const g = await guest('MIA');
  await q(`UPDATE codes SET email = 'mia@example.com', url_token = 'tok-mia' WHERE code = $1`, [g.code]);
  const res = await declineInvite(g.invites[0].code);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.inviter?.email, 'mia@example.com');
  assert.equal(res.inviter?.urlToken, 'tok-mia');
});

test('declining a seed code reports nobody to nudge', async () => {
  await reset(40);
  const res = await declineInvite(await seed());
  assert.equal(res.ok, true);
  assert.equal(res.ok === true && res.inviter, null);
});

// ── reissue ──────────────────────────────────────────────────────────

test('reissue refills the declined slot and only that slot', async () => {
  await reset(40);
  const g = await guest('MIA');
  const [first, second] = g.invites;
  await declineInvite(first.code);

  const res = await reissueInvite(g.code, 1);
  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.alreadyLive, false);
  assert.equal(res.slot, 1);
  assert.notEqual(res.code, first.code);
  assert.equal(await statusOf(res.code), 'unused');

  // Still exactly two live invitations, and slot 2 was never touched.
  assert.equal(await liveInviteCount(g.code), 2);
  assert.equal(await statusOf(second.code), 'unused');
  const slots = await inviteSlots(g.code);
  assert.equal(slots.length, 2);
  assert.equal(slots.find((s) => s.slot === 1)?.code, res.code);
  assert.equal(slots.find((s) => s.slot === 2)?.code, second.code);
});

test('reissue is refused on a slot that was never declined', async () => {
  await reset(40);
  const g = await guest();
  const res = await reissueInvite(g.code, 1);
  assert.equal(res.ok, false);
  assert.equal(res.ok === false && res.reason, 'notdeclined');
  assert.equal(await liveInviteCount(g.code), 2);
});

test('reissue is refused on a slot whose invitee accepted', async () => {
  await reset(40);
  const g = await guest();
  await accept(g.invites[0].code, 'ARRIVED');
  const res = await reissueInvite(g.code, 1);
  assert.equal(res.ok, false);
  assert.equal(res.ok === false && res.reason, 'notdeclined');
});

test('a second decline on the refilled slot can be refilled again', async () => {
  await reset(40);
  const g = await guest();
  await declineInvite(g.invites[0].code);
  const first = await reissueInvite(g.code, 1);
  assert.equal(first.ok, true);
  if (!first.ok) return;

  await declineInvite(first.code);
  const second = await reissueInvite(g.code, 1);
  assert.equal(second.ok, true);
  assert.equal(await liveInviteCount(g.code), 2);
});

test('reissue is refused once the room is sealed', async () => {
  await reset(2);
  const g = await guest();
  await declineInvite(g.invites[0].code);
  // Fill the last seat with the other invitation.
  await accept(g.invites[1].code, 'LAST');
  assert.equal(await occupancy(), 2);

  const res = await reissueInvite(g.code, 1);
  assert.equal(res.ok, false);
  assert.equal(res.ok === false && res.reason, 'full');
});

test('reissue rejects a slot number outside the allowance', async () => {
  await reset(40);
  const g = await guest();
  // 3 and 4 are real slots now — the extra invitations a ticket tier can
  // come with — so the first number past the allowance is 5.
  for (const bad of [0, 5, 99, -1, 1.5, NaN]) {
    const res = await reissueInvite(g.code, bad);
    assert.equal(res.ok, false, `slot ${bad} should be refused`);
    assert.equal(res.ok === false && res.reason, 'badslot');
  }
});

test('reissue needs the guest’s own accepted code', async () => {
  await reset(40);
  const g = await guest();
  await declineInvite(g.invites[0].code);
  // An unused code is not an accepted seat, so it authorises nothing.
  const res = await reissueInvite(g.invites[1].code, 1);
  assert.equal(res.ok, false);
  assert.equal(res.ok === false && res.reason, 'notfound');
});

// ── double taps ──────────────────────────────────────────────────────

test('double tap on accept: one seat, one guest, one set of invitations', async () => {
  await reset(40);
  const code = await seed();
  const [a, b] = await Promise.all([
    acceptInvite(code, 'FIRST', ''),
    acceptInvite(code, 'SECOND', ''),
  ]);

  const wins = [a, b].filter((r) => r.ok);
  assert.equal(wins.length, 1, 'exactly one accept should win');
  assert.equal(await occupancy(), 1);
  // And the loser must not have minted a second pair.
  assert.equal(await liveInviteCount(code), INVITES_PER_GUEST);
});

test('double tap on reissue: one replacement, never a third invitation', async () => {
  await reset(40);
  const g = await guest();
  await declineInvite(g.invites[0].code);

  const [a, b] = await Promise.all([
    reissueInvite(g.code, 1),
    reissueInvite(g.code, 1),
  ]);
  assert.equal(a.ok && b.ok, true, 'both taps should answer successfully');
  if (!a.ok || !b.ok) return;
  // Same code either way: one of them did the work, the other found it done.
  assert.equal(a.code, b.code);
  assert.equal([a.alreadyLive, b.alreadyLive].filter(Boolean).length, 1);
  assert.equal(await liveInviteCount(g.code), 2);
});

test('refreshing the invitations view never creates anything', async () => {
  await reset(40);
  const g = await guest();
  const before = await inviteSlots(g.code);
  for (let i = 0; i < 5; i++) await inviteSlots(g.code);
  const after = await inviteSlots(g.code);
  assert.deepEqual(after, before);
  assert.equal(await liveInviteCount(g.code), 2);
});

test('the database itself refuses a third live invitation', async () => {
  await reset(40);
  const g = await guest();
  const parent = await q(`SELECT id, world FROM codes WHERE code = $1`, [g.code]);
  // Bypassing every application rule: the unique index is the last line.
  await assert.rejects(
    () =>
      q(
        `INSERT INTO codes (code, issuer_id, depth, world, slot)
         VALUES ('ZZZZZZ', $1, 1, $2, 1)`,
        [parent[0].id, parent[0].world]
      ),
    (e: { code?: string }) => e.code === '23505'
  );
  assert.equal(await liveInviteCount(g.code), 2);
});

// ── reused codes ─────────────────────────────────────────────────────

test('a spent code is rejected and costs no seat', async () => {
  await reset(40);
  const g = await guest();
  // Already accepted.
  const again = await acceptInvite(g.code, 'IMPOSTER', '');
  assert.equal(again.ok, false);
  assert.equal(again.ok === false && again.reason, 'dead');

  // Never existed.
  const nobody = await acceptInvite('AAAAAA', 'GHOST', '');
  assert.equal(nobody.ok, false);
  assert.equal(nobody.ok === false && nobody.reason, 'invalid');

  // Declining something already decided does nothing either.
  const redecline = await declineInvite(g.code);
  assert.equal(redecline.ok, false);
  assert.equal(await occupancy(), 1);
});

test('a killed code cannot be revived by reissue or accept', async () => {
  await reset(40);
  const g = await guest();
  await q(`UPDATE codes SET status = 'dead' WHERE code = $1`, [
    g.invites[0].code,
  ]);
  const res = await acceptInvite(g.invites[0].code, 'NOPE', '');
  assert.equal(res.ok, false);
  // A killed slot is not a declined slot, so there is nothing to refill.
  const re = await reissueInvite(g.code, 1);
  assert.equal(re.ok, false);
  assert.equal(re.ok === false && re.reason, 'notdeclined');
});

// ── the last spot ────────────────────────────────────────────────────

test('last-spot race: capacity is never oversold', async () => {
  const CAPACITY = 6;
  await reset(CAPACITY);

  // More codes in the wild than seats, which is the normal state of the chain.
  const codes: string[] = [];
  for (let i = 0; i < CAPACITY + 5; i++) codes.push(await seed());

  const results = await Promise.all(
    codes.map((c, i) => acceptInvite(c, `RACER ${i}`, ''))
  );

  const admitted = results.filter((r) => r.ok);
  const turnedAway = results.filter((r) => !r.ok);
  assert.equal(admitted.length, CAPACITY, 'exactly capacity should get in');
  assert.equal(await occupancy(), CAPACITY);
  // Everyone who lost is told the room sealed, not that their code was bad.
  for (const r of turnedAway) {
    assert.equal(r.ok === false && r.reason, 'full');
  }
  // Seat numbers are unique and contiguous.
  const seats = admitted
    .map((r) => (r.ok ? r.position : 0))
    .sort((a, b) => a - b);
  assert.deepEqual(seats, Array.from({ length: CAPACITY }, (_, i) => i + 1));
});

test('two people taking the last spot at once: only one gets in', async () => {
  await reset(2);
  const first = await guest('EARLY');
  assert.equal(await occupancy(), 1);

  // Both of EARLY's invitations race for the single remaining seat.
  const [a, b] = await Promise.all([
    acceptInvite(first.invites[0].code, 'A', ''),
    acceptInvite(first.invites[1].code, 'B', ''),
  ]);
  const admitted = [a, b].filter((r) => r.ok);
  assert.equal(admitted.length, 1);
  assert.equal(await occupancy(), 2);
  const loser = [a, b].find((r) => !r.ok);
  assert.equal(loser?.ok === false && loser.reason, 'full');
  // The winner took the final seat, so they mint nothing.
  assert.equal(admitted[0].ok === true && admitted[0].invites.length, 0);
});

test('sealing the room kills every outstanding invitation', async () => {
  await reset(2);
  const g = await guest('EARLY');
  await accept(g.invites[0].code, 'LAST');
  assert.equal(await occupancy(), 2);
  // The sibling was still unused when the door closed.
  assert.equal(await statusOf(g.invites[1].code), 'dead');
});

// ── organiser worklist ───────────────────────────────────────────────

test('free slots list declined invitations nobody has refilled', async () => {
  await reset(40);
  const g = await guest('MIA');
  await q(`UPDATE codes SET invited_name = 'JESS' WHERE code = $1`, [
    g.invites[0].code,
  ]);
  await declineInvite(g.invites[0].code);

  let open = await freeSlots(WORLD_LIVE);
  assert.equal(open.length, 1);
  assert.equal(open[0].inviterName, 'MIA');
  assert.equal(open[0].slot, 1);
  assert.equal(open[0].declinedBy, 'JESS');

  // Once refilled it drops off the worklist.
  await reissueInvite(g.code, 1);
  open = await freeSlots(WORLD_LIVE);
  assert.equal(open.length, 0);
});

// ── revoking a guest (the bug two invitations would have exposed) ────

test('revoking a guest kills both their invitations and frees the seat', async () => {
  await reset(40);
  const g = await guest('WRONG PERSON');
  const res = await revokeGuest(g.code);

  assert.equal(res.ok, true);
  if (!res.ok) return;
  assert.equal(res.name, 'WRONG PERSON');
  assert.equal(res.freedChildren.length, INVITES_PER_GUEST);
  assert.equal(await occupancy(), 0);
  for (const inv of g.invites) assert.equal(await statusOf(inv.code), 'dead');
});

test('revoking leaves guests they already brought in alone', async () => {
  await reset(40);
  const g = await guest('MIA');
  const brought = await accept(g.invites[0].code, 'ALREADY IN');
  assert.equal(await occupancy(), 2);

  const res = await revokeGuest(g.code);
  assert.equal(res.ok, true);
  // Only the unused invitation died with her; the accepted one stays seated.
  assert.equal(res.ok === true && res.freedChildren.length, 1);
  assert.equal(await statusOf(g.invites[0].code), 'accepted');
  assert.equal(await occupancy(), 1);
  assert.equal(brought.invites.length, INVITES_PER_GUEST);
});

// ── the address ──────────────────────────────────────────────────────

test('an address attaches to a node that has accepted', async () => {
  await reset(40);
  const { code } = await guest();
  assert.equal(await setGuestEmail(code, 'guest@example.com'), true);
  const rows = await q(`SELECT email FROM codes WHERE code = $1`, [code]);
  assert.equal(rows[0].email, 'guest@example.com');
});

test('an address is refused on a code nobody has accepted', async () => {
  await reset(40);
  const code = await seed();
  assert.equal(await setGuestEmail(code, 'nobody@example.com'), false);
  const rows = await q(`SELECT email FROM codes WHERE code = $1`, [code]);
  assert.equal(rows[0].email, null);
});

test('a second address replaces the first rather than adding a row', async () => {
  await reset(40);
  const { code } = await guest();
  await setGuestEmail(code, 'typo@example.com');
  await setGuestEmail(code, 'correct@example.com');
  const rows = await q(`SELECT email FROM codes WHERE code = $1`, [code]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, 'correct@example.com');
});

test('every accepted node starts with an unclaimed ticket', async () => {
  await reset(40);
  const { code } = await guest();
  const rows = await q(`SELECT ticket_status, url_token FROM codes WHERE code = $1`, [
    code,
  ]);
  assert.equal(rows[0].ticket_status, 'unclaimed');
  // The node's own address has to exist the moment the node does, or the
  // acceptance mail has nothing to link to.
  assert.ok(String(rows[0].url_token ?? '').length > 0);
});

// ── lineage ──────────────────────────────────────────────────────────

test('lineage lists the accepted nodes above a code, origin first', async () => {
  await reset(40);
  const seedCode = await seed();
  const origin = await accept(seedCode, 'ORIGIN');
  const childCode = origin.invites[0].code;
  const child = await accept(childCode, 'CHILD');
  const grandchildCode = child.invites[0].code;

  assert.deepEqual(await chainLineage(grandchildCode), [
    origin.position,
    child.position,
  ]);
});

test('a seed has nothing above it', async () => {
  await reset(40);
  assert.deepEqual(await chainLineage(await seed()), []);
});

test('lineage skips a code nobody accepted, so it never lists itself', async () => {
  await reset(40);
  const { code, invites } = await guest();
  const rows = await q(`SELECT position FROM codes WHERE code = $1`, [code]);
  // The holder of an unused invitation is not yet in the graph: their issuer
  // is the deepest node the trace can show.
  assert.deepEqual(await chainLineage(invites[0].code), [
    Number(rows[0].position),
  ]);
});

// ── expiry ───────────────────────────────────────────────────────────

/** Push a code's clock back so the sweep sees it as stale. */
async function ageCode(code: string, hours: number): Promise<void> {
  await q(
    `UPDATE codes SET created_at = created_at - ($2 || ' hours')::interval,
                      decided_at = decided_at - ($2 || ' hours')::interval
     WHERE code = $1`,
    [code, String(hours)]
  );
}

test('an invitation nobody passed on expires and frees its slot', async () => {
  await reset(40);
  const { code, invites } = await guest();
  await ageCode(invites[0].code, CODE_TTL_HOURS + 1);

  assert.equal((await expireStaleCodes()).length, 1);
  assert.equal(await statusOf(invites[0].code), 'declined');

  const rows = await q(`SELECT declined_reason FROM codes WHERE code = $1`, [
    invites[0].code,
  ]);
  assert.equal(rows[0].declined_reason, 'expired');

  // The whole point: the freed slot behaves exactly like a declined one.
  const res = await reissueInvite(code, invites[0].slot);
  assert.equal(res.ok, true);
});

test('a seed is never expired, however old', async () => {
  await reset(40);
  const seedCode = await seed();
  await ageCode(seedCode, CODE_TTL_HOURS * 10);
  assert.equal((await expireStaleCodes()).length, 0);
  assert.equal(await statusOf(seedCode), 'unused');
});

test('the code sweep leaves accepted guests alone', async () => {
  await reset(40);
  const { code } = await guest();
  await ageCode(code, CODE_TTL_HOURS + 1);
  await expireStaleCodes();
  assert.equal(await statusOf(code), 'accepted');
});

test('a seat that never paid is flagged, not revoked', async () => {
  await reset(40);
  const { code } = await guest();
  const before = await occupancy();
  await ageCode(code, NODE_TTL_HOURS + 1);

  assert.equal(await flagUnpaidNodes(), 1);
  const rows = await q(
    `SELECT ticket_status, status FROM codes WHERE code = $1`,
    [code]
  );
  assert.equal(rows[0].ticket_status, 'expired');
  // Still in the room. Releasing a seat is a person's call, not a sweep's.
  assert.equal(rows[0].status, 'accepted');
  assert.equal(await occupancy(), before);
});

test('a paid seat is never flagged', async () => {
  await reset(40);
  const { code } = await guest();
  await markTicketPaid(code, 'pi_test_123');
  await ageCode(code, NODE_TTL_HOURS * 5);
  assert.equal(await flagUnpaidNodes(), 0);
  const rows = await q(`SELECT ticket_status FROM codes WHERE code = $1`, [code]);
  assert.equal(rows[0].ticket_status, 'paid');
});

// ── the address ──────────────────────────────────────────────────────

const PAST = '2020-01-01T18:00';
const FUTURE = '2099-01-01T18:00';

/** Put the settings back so one test cannot leak into the next. */
async function setAddress(address: string, at: string, ticketUrl = '') {
  const res = await updateSettings({ address, addressAt: at, ticketUrl });
  assert.equal(res.ok, true, 'updateSettings refused');
}

test('an unused invitation never gets the address', async () => {
  await reset(40);
  await setAddress('1 INGRAHAM ST', PAST);
  const { invites } = await guest();
  assert.deepEqual(await addressFor(invites[0].code), { state: 'invalid' });
});

test('a declined code never gets the address', async () => {
  await reset(40);
  await setAddress('1 INGRAHAM ST', PAST);
  const { invites } = await guest();
  await declineInvite(invites[0].code);
  assert.deepEqual(await addressFor(invites[0].code), { state: 'invalid' });
});

test('an accepted guest gets it once the time has passed', async () => {
  await reset(40);
  await setAddress('1 INGRAHAM ST', PAST);
  const { code } = await guest();
  assert.deepEqual(await addressFor(code), {
    state: 'open',
    address: '1 INGRAHAM ST',
  });
});

test('before the drop, an accepted guest is told when, not where', async () => {
  await reset(40);
  await setAddress('1 INGRAHAM ST', FUTURE);
  const { code } = await guest();
  const res = await addressFor(code);
  assert.equal(res.state, 'early');
  assert.equal('address' in res, false, 'the address must not travel');
});

test('with nothing written down yet it is sealed, not open', async () => {
  await reset(40);
  await setAddress('', '');
  const { code } = await guest();
  assert.deepEqual(await addressFor(code), { state: 'sealed' });
});

test('where a ticket is sold, an unpaid seat does not get the address', async () => {
  await reset(40);
  await setAddress('1 INGRAHAM ST', PAST, 'https://example.com/tickets');
  const { code } = await guest();
  assert.deepEqual(await addressFor(code), { state: 'unpaid' });

  await markTicketPaid(code, 'pi_test_paid');
  assert.deepEqual(await addressFor(code), {
    state: 'open',
    address: '1 INGRAHAM ST',
  });
  await setAddress('', '');
});

test('a demo code never reaches the real address', async () => {
  await setAddress('1 INGRAHAM ST', PAST);
  // Built the way a sandbox run is: demo seed, demo accept.
  const seedRes = await mintSeedCode(WORLD_DEMO, {
    color: 'GREEN',
    allowDuplicate: true,
  });
  assert.equal(seedRes.ok, true);
  const demoCode = (seedRes as { ok: true; code: string }).code;
  await acceptInvite(demoCode, 'DEMO GUEST', '');

  const res = await addressFor(demoCode);
  assert.equal(res.state, 'open');
  assert.notEqual(
    'address' in res && res.address,
    '1 INGRAHAM ST',
    'the real address must not leave world 1'
  );
  await setAddress('', '');
});

// ── test keys sell to the sandbox only ───────────────────────────────

test('a test key is embedded in the demo world and off in the live one', async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  const savedPub = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_test_example';
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_example';
  try {
    assert.equal(ticketMode('', 2000, WORLD_DEMO), 'embedded');
    // The whole point: a real guest never meets a form that refuses real cards.
    assert.equal(ticketMode('', 2000, WORLD_LIVE), 'off');
    // A link stays the live room's fallback.
    assert.equal(ticketMode('https://example.com', 2000, WORLD_LIVE), 'link');
  } finally {
    process.env.STRIPE_SECRET_KEY = saved;
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = savedPub;
  }
});

test('a live key sells to both worlds', async () => {
  const saved = process.env.STRIPE_SECRET_KEY;
  const savedPub = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
  process.env.STRIPE_SECRET_KEY = 'sk_live_example';
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_live_example';
  try {
    assert.equal(ticketMode('', 2000, WORLD_LIVE), 'embedded');
    assert.equal(ticketMode('', 2000, WORLD_DEMO), 'embedded');
  } finally {
    process.env.STRIPE_SECRET_KEY = saved;
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = savedPub;
  }
});

// ── seed batches and colour groups ───────────────────────────────────

/** Narrow a mint result, failing loudly on a refusal. */
function minted(res: Awaited<ReturnType<typeof mintSeedCodes>>) {
  if (!res.ok) throw new Error(`mintSeedCodes refused: ${res.reason}`);
  return res;
}

test('a batch of seeds shares one colour and each starts its own chain', async () => {
  await reset(40);
  const { codes, color } = minted(await mintSeedCodes(WORLD_LIVE, 3, { color: 'PINK' }));
  assert.equal(color, 'PINK');
  assert.equal(new Set(codes).size, 3);

  const rows = await q(
    `SELECT code, issuer_id, depth, chain_color, status FROM codes
     WHERE world = $1 ORDER BY id`,
    [WORLD_LIVE]
  );
  // In the order minted, so the tree lists them that way.
  assert.deepEqual(rows.map((r) => r.code), codes);
  for (const r of rows) {
    assert.equal(r.issuer_id, null);
    assert.equal(Number(r.depth), 0);
    assert.equal(r.chain_color, 'PINK');
    assert.equal(r.status, 'unused');
  }
});

test('unasked, a whole batch takes the next unused colour', async () => {
  await reset(40);
  const a = minted(await mintSeedCodes(WORLD_LIVE, 2));
  const b = minted(await mintSeedCodes(WORLD_LIVE, 3));
  assert.equal(a.color, CHAIN_PALETTE[0].name);
  // The first batch holds its colour as a group; the next starts a new one.
  assert.equal(b.color, CHAIN_PALETTE[1].name);
  const per = await q(
    `SELECT chain_color, COUNT(*)::int AS n FROM codes
     WHERE world = $1 GROUP BY chain_color ORDER BY chain_color`,
    [WORLD_LIVE]
  );
  assert.deepEqual(
    Object.fromEntries(per.map((r) => [r.chain_color, Number(r.n)])),
    { [a.color]: 2, [b.color]: 3 }
  );
});

test('adding seeds to a colour that has a group is deliberate', async () => {
  await reset(40);
  minted(await mintSeedCodes(WORLD_LIVE, 1, { color: 'BLUE' }));

  // Named but not confirmed: refused, and nothing is minted.
  assert.deepEqual(await mintSeedCodes(WORLD_LIVE, 2, { color: 'BLUE' }), {
    ok: false,
    reason: 'taken',
  });
  assert.equal(await seedCount('BLUE'), 1);

  const more = minted(
    await mintSeedCodes(WORLD_LIVE, 2, { color: 'BLUE', allowDuplicate: true })
  );
  assert.equal(more.color, 'BLUE');
  assert.equal(await seedCount('BLUE'), 3);
});

test('a guest from any seed in a group hands out its colour', async () => {
  await reset(40);
  const first = minted(await mintSeedCodes(WORLD_LIVE, 1, { color: 'VIOLET' }));
  const later = minted(
    await mintSeedCodes(WORLD_LIVE, 2, { color: 'VIOLET', allowDuplicate: true })
  );
  for (const code of [first.codes[0], later.codes[1]]) {
    await accept(code, 'GROUP GUEST');
    const kids = await q(
      `SELECT c.chain_color FROM codes c JOIN codes p ON c.issuer_id = p.id
       WHERE p.code = $1`,
      [code]
    );
    assert.equal(kids.length, INVITES_PER_GUEST);
    assert.ok(kids.every((k) => k.chain_color === 'VIOLET'));
  }
});

test('a refused batch mints nothing', async () => {
  await reset(40);
  assert.deepEqual(await mintSeedCodes(WORLD_LIVE, 3, { color: 'ORANGE' }), {
    ok: false,
    reason: 'badcolor',
  });
  for (const p of CHAIN_PALETTE) minted(await mintSeedCodes(WORLD_LIVE, 1, { color: p.name }));
  // Every colour has a group, and none was picked.
  assert.deepEqual(await mintSeedCodes(WORLD_LIVE, 4), { ok: false, reason: 'exhausted' });
  const rows = await q(`SELECT COUNT(*)::int AS n FROM codes WHERE world = $1`, [
    WORLD_LIVE,
  ]);
  assert.equal(Number(rows[0].n), CHAIN_PALETTE.length);
});

test('a batch is clamped to 1..MAX_SEEDS_PER_MINT', async () => {
  await reset(40);
  const big = minted(await mintSeedCodes(WORLD_LIVE, 500, { color: 'WHITE' }));
  assert.equal(big.codes.length, MAX_SEEDS_PER_MINT);
  const none = minted(
    await mintSeedCodes(WORLD_LIVE, 0, { color: 'WHITE', allowDuplicate: true })
  );
  assert.equal(none.codes.length, 1);
  // The one-seed call still works and still asks before joining a group.
  assert.deepEqual(await mintSeedCode(WORLD_LIVE, { color: 'WHITE' }), {
    ok: false,
    reason: 'taken',
  });
});

async function seedCount(color: string): Promise<number> {
  const rows = await q(
    `SELECT COUNT(*)::int AS n FROM codes
     WHERE world = $1 AND issuer_id IS NULL AND chain_color = $2`,
    [WORLD_LIVE, color]
  );
  return Number(rows[0].n);
}
