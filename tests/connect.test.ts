// Selling through the venue's own Stripe account (Connect, direct charges).
//
// What matters: the organiser's application fee is the admin split of each
// ticket's net plus the camera and never more than the charge; SETTLE VENUE
// hands back exactly the venue's first cut and never twice; a venue Stripe has
// not cleared cannot be sold through; and a refund is believed only from the
// account the payment was made on, and is not undone by a stale "succeeded".
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q } from '../lib/db';
import { WORLD_DEMO, WORLD_LIVE } from '../lib/defaults';
import {
  attachPaymentIntent,
  markTicketPaid,
  markTicketRefunded,
  ticketState,
} from '../lib/invites';
import {
  applicationFee,
  cameraFee,
  stripeFeeOn,
  ticketNet,
  venueSettlement,
  yourShare,
} from '../lib/tierMath';
import { isTestKey, ticketMode, ticketModeFor } from '../lib/tickets';
import { getSettings } from '../lib/settings';
import { accountSigOk, readinessOf, signAccount, storedVenue } from '../lib/connect';
import { recordFeeReturned } from '../lib/refund';
import { guest, reset } from './helpers';

/** Run `fn` with these Stripe keys set, putting the old ones back after. */
async function withKeys(secret: string, pub: string, fn: () => unknown | Promise<unknown>) {
  const saved = [process.env.STRIPE_SECRET_KEY, process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY];
  process.env.STRIPE_SECRET_KEY = secret;
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = pub;
  try {
    await fn();
  } finally {
    [process.env.STRIPE_SECRET_KEY, process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY] = saved;
  }
}

// ── the fee on one charge ────────────────────────────────────────────

test('the fee is the split of the ticket net plus the camera', () => {
  // $25: Stripe ~ 73 + 30 = 103, net 2397, half is 1198.5 → 1199.
  assert.equal(stripeFeeOn(2500), 103);
  assert.equal(ticketNet(2500), 2397);
  assert.equal(applicationFee({ ticket: 2500, camera: 0, splitPct: 50 }), 1199);
  // $15 camera, less its 2.9% (44): 1456 back to the organiser.
  assert.equal(cameraFee(1500), 1456);
  assert.equal(applicationFee({ ticket: 2500, camera: 1500, splitPct: 50 }), 1199 + 1456);
});

test('the fee never exceeds the charge and never goes negative', () => {
  assert.equal(applicationFee({ ticket: 500, camera: 0, splitPct: 100 }), ticketNet(500));
  assert.equal(applicationFee({ ticket: 0, camera: 0, splitPct: 50 }), 0);
  // A split of 0: the organiser keeps only the camera.
  assert.equal(applicationFee({ ticket: 2500, camera: 1500, splitPct: 0 }), cameraFee(1500));
  // Out-of-range splits are clamped rather than trusted.
  assert.equal(applicationFee({ ticket: 2500, camera: 0, splitPct: 250 }), ticketNet(2500));
  assert.equal(applicationFee({ ticket: 2500, camera: 0, splitPct: -5 }), 0);
  for (const ticket of [1, 30, 31, 500, 3500]) {
    for (const camera of [0, 1, 1500]) {
      const fee = applicationFee({ ticket, camera, splitPct: 100 });
      assert.ok(fee >= 0 && fee <= ticket + camera, `fee ${fee} on ${ticket}+${camera}`);
    }
  }
});

// ── SETTLE VENUE ─────────────────────────────────────────────────────

test('settling hands back the split of the venue first cut, and lands on yourShare', () => {
  const rows = Array.from({ length: 200 }, () => ({
    ticket: 2500,
    camera: null,
    fee: applicationFee({ ticket: 2500, camera: 0, splitPct: 50 }),
  }));
  const s = venueSettlement(rows, 35000, 50);
  assert.equal(s.tickets, 200);
  assert.equal(s.net, 200 * 2397);
  assert.equal(s.target, yourShare(s.net, 35000, 50));
  // Half of the $350: what the venue is owed back, give or take rounding.
  assert.ok(Math.abs(s.owed - 17500) <= 200, `owed ${s.owed}`);
  // After handing it back, the organiser holds exactly what the deal says.
  assert.equal(s.ticketFees - s.owed, s.target);
  assert.equal(s.due, s.owed);
});

test('the camera part of a fee is left out of the settlement', () => {
  const withCamera = venueSettlement(
    [{ ticket: 2500, camera: 1500, fee: applicationFee({ ticket: 2500, camera: 1500, splitPct: 50 }) }],
    0,
    50
  );
  const without = venueSettlement(
    [{ ticket: 2500, camera: null, fee: applicationFee({ ticket: 2500, camera: 0, splitPct: 50 }) }],
    0,
    50
  );
  assert.equal(withCamera.ticketFees, without.ticketFees);
  assert.equal(withCamera.owed, 0);
});

test('a night under the venue first cut hands every ticket fee back', () => {
  const rows = [{ ticket: 2500, camera: null, fee: 1199 }];
  const s = venueSettlement(rows, 35000, 50);
  assert.equal(s.target, 0);
  assert.equal(s.owed, 1199);
});

test('settling again hands back only what is still due', () => {
  const rows = Array.from({ length: 40 }, () => ({ ticket: 2500, camera: null, fee: 1199 }));
  const first = venueSettlement(rows, 35000, 50, 0);
  const again = venueSettlement(rows, 35000, 50, first.owed);
  assert.equal(again.due, 0);
  // More sold after a settle: the first cut is not paid twice. All that comes
  // due is the half cents each fee rounded up, at most a cent a ticket, and
  // the organiser ends on exactly what the deal says.
  const more = venueSettlement([...rows, ...rows], 35000, 50, first.owed);
  assert.ok(more.due <= rows.length, `due ${more.due}`);
  assert.equal(more.ticketFees - (first.owed + more.due), more.target);
});

test('settling reads the fee each charge carried, not today\'s split', () => {
  // Sold at 50%, then the split changed to 40%: the fees taken stay what they were.
  const rows = Array.from({ length: 20 }, () => ({ ticket: 2500, camera: null, fee: 1199 }));
  const s = venueSettlement(rows, 0, 40);
  assert.equal(s.ticketFees, 20 * 1199);
  assert.equal(s.owed, 20 * 1199 - yourShare(20 * 2397, 0, 40));
});

// ── which mode a key is in ───────────────────────────────────────────

test('restricted test keys are test keys', async () => {
  await withKeys('rk_test_example', 'pk_test_example', () => assert.equal(isTestKey(), true));
  await withKeys('rk_live_example', 'pk_live_example', () => assert.equal(isTestKey(), false));
  await withKeys('sk_test_example', 'pk_test_example', () => assert.equal(isTestKey(), true));
});

test('a restricted test key still sells to the demo world only', async () => {
  await withKeys('rk_test_example', 'pk_test_example', () => {
    assert.equal(ticketMode('', 2000, WORLD_DEMO), 'embedded');
    assert.equal(ticketMode('', 2000, WORLD_LIVE), 'off');
  });
});

// ── the venue gate ───────────────────────────────────────────────────

test('a connected venue Stripe has not cleared cannot be sold through', async () => {
  await withKeys('sk_live_example', 'pk_live_example', () => {
    const pending = { account: 'acct_123', ready: false };
    const ready = { account: 'acct_123', ready: true };
    assert.equal(ticketMode('', 2000, WORLD_LIVE, pending), 'off');
    // The link stays the fallback, as with no keys at all.
    assert.equal(ticketMode('https://example.com', 2000, WORLD_LIVE, pending), 'link');
    assert.equal(ticketMode('', 2000, WORLD_LIVE, ready), 'embedded');
    // No venue connected: the platform account sells, as before Connect.
    assert.equal(ticketMode('', 2000, WORLD_LIVE, { account: '', ready: false }), 'embedded');
    assert.equal(ticketMode('', 2000, WORLD_LIVE, null), 'embedded');
  });
});

test('ticketModeFor reads the venue off the settings', async () => {
  await withKeys('sk_live_example', 'pk_live_example', () => {
    const base = { ticketUrl: '', ticketPrice: 2000, tiers: [] };
    assert.equal(ticketModeFor({ ...base, venue: { account: 'acct_1', ready: false } }), 'off');
    assert.equal(ticketModeFor({ ...base, venue: { account: 'acct_1', ready: true } }), 'embedded');
    assert.equal(ticketModeFor(base), 'embedded');
  });
});

test('the venue is stored per mode, so a key switch never crosses accounts', async () => {
  await withKeys('sk_test_example', 'pk_test_example', async () => {
    await q(`UPDATE settings SET venue_account_test = 'acct_test', venue_ready_test = true,
                                 venue_account_live = 'acct_live', venue_ready_live = false WHERE id = 1`);
    assert.deepEqual((await getSettings()).venue, { account: 'acct_test', ready: true });
    assert.deepEqual(await storedVenue(), { account: 'acct_test', ready: true });
  });
  await withKeys('sk_live_example', 'pk_live_example', async () => {
    assert.deepEqual((await getSettings()).venue, { account: 'acct_live', ready: false });
  });
  await q(`UPDATE settings SET venue_account_test = '', venue_ready_test = false,
                               venue_account_live = '', venue_ready_live = false WHERE id = 1`);
});

test('readiness comes from the v2 card_payments capability', () => {
  type Account = Parameters<typeof readinessOf>[0];
  const acct = (status: string, entries: unknown[] = []) =>
    ({
      id: 'acct_1',
      configuration: { merchant: { capabilities: { card_payments: { status } } } },
      requirements: { entries },
    }) as unknown as Account;
  assert.equal(readinessOf(acct('active')).ready, true);
  assert.equal(readinessOf(acct('pending')).ready, false);
  assert.equal(readinessOf(acct('restricted')).ready, false);
  const due = readinessOf(
    acct('restricted', [
      { description: 'Provide a bank account', awaiting_action_from: 'user', minimum_deadline: { status: 'currently_due' } },
      { description: 'Stripe is reviewing', awaiting_action_from: 'stripe', minimum_deadline: { status: 'currently_due' } },
      { description: 'Later', awaiting_action_from: 'user', minimum_deadline: { status: 'eventually_due' } },
    ])
  ).due;
  assert.deepEqual(due, ['Provide a bank account']);
});

test('onboarding refresh links are signed per account', () => {
  const saved = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = 'test-secret';
  try {
    const sig = signAccount('acct_abc');
    assert.equal(accountSigOk('acct_abc', sig), true);
    assert.equal(accountSigOk('acct_other', sig), false);
    assert.equal(accountSigOk('acct_abc', sig.slice(1)), false);
    assert.equal(accountSigOk('not-an-account', sig), false);
  } finally {
    process.env.SESSION_SECRET = saved;
  }
});

// ── refunds ──────────────────────────────────────────────────────────

test('a refund is believed only from the account the payment was made on', async () => {
  await reset(10);
  const { code } = await guest('REFUND ME');
  await attachPaymentIntent(code, 'pi_venue_1', 'acct_venue');
  assert.equal(await markTicketPaid(code, 'pi_venue_1', 2500, null, 0, 1199), true);
  const paid = await ticketState(code);
  assert.equal(paid?.status, 'paid');
  assert.equal(paid?.stripeAccount, 'acct_venue');
  const fee = await q(`SELECT application_fee FROM codes WHERE code = $1`, [code]);
  assert.equal(Number(fee[0].application_fee), 1199);

  // Another account, or the platform, saying it was refunded changes nothing.
  assert.equal(await markTicketRefunded('pi_venue_1', 'acct_someone_else'), null);
  assert.equal(await markTicketRefunded('pi_venue_1', null), null);
  assert.equal((await ticketState(code))?.status, 'paid');

  assert.equal(await markTicketRefunded('pi_venue_1', 'acct_venue'), code);
  assert.equal((await ticketState(code))?.status, 'refunded');
});

test('a refunded intent still reading succeeded cannot mark the seat paid again', async () => {
  await reset(10);
  const { code } = await guest('PAID TWICE?');
  await attachPaymentIntent(code, 'pi_old', 'acct_venue');
  await markTicketPaid(code, 'pi_old', 2500, null, 0, 1199);
  await markTicketRefunded('pi_old', 'acct_venue');

  // The confirm route or a retried webhook, still holding the old intent.
  assert.equal(await markTicketPaid(code, 'pi_old', 2500, null, 0, 1199), false);
  assert.equal((await ticketState(code))?.status, 'refunded');

  // A genuinely new payment does.
  await attachPaymentIntent(code, 'pi_new', 'acct_venue');
  assert.equal(await markTicketPaid(code, 'pi_new', 2500, null, 0, 1199), true);
  assert.equal((await ticketState(code))?.status, 'paid');
});

test('a platform charge records no account and no fee', async () => {
  await reset(10);
  const { code } = await guest('PLATFORM');
  await attachPaymentIntent(code, 'pi_platform');
  await markTicketPaid(code, 'pi_platform', 2000);
  const rows = await q(`SELECT stripe_account, application_fee FROM codes WHERE code = $1`, [code]);
  assert.equal(rows[0].stripe_account, null);
  assert.equal(rows[0].application_fee, null);
  assert.equal(await markTicketRefunded('pi_platform', null), code);
  await q(`DELETE FROM codes WHERE world = $1`, [WORLD_LIVE]);
});

test('returning a fee takes its settled slice off the settled total, once', async () => {
  await reset(10);
  await withKeys('sk_test_example', 'pk_test_example', async () => {
    await q(`UPDATE settings SET venue_account_test = 'acct_venue', venue_ready_test = true,
                                 venue_settled_test = 400 WHERE id = 1`);
    const { code } = await guest('FEE BACK');
    await attachPaymentIntent(code, 'pi_fee', 'acct_venue');
    await markTicketPaid(code, 'pi_fee', 2000, null, 0, 956);

    // SETTLE had taken 250 of this ticket's fee: that slice stops counting.
    assert.equal(await recordFeeReturned(code, 250, 'acct_venue'), 250);
    assert.equal((await getSettings()).venueSettled, 150);
    // A second press, or a retried request, takes nothing more off.
    assert.equal(await recordFeeReturned(code, 250, 'acct_venue'), 0);
    assert.equal((await getSettings()).venueSettled, 150);

    // A new payment on the same seat can have its fee handed back in turn.
    await markTicketRefunded('pi_fee', 'acct_venue');
    await attachPaymentIntent(code, 'pi_fee_2', 'acct_venue');
    assert.equal(await markTicketPaid(code, 'pi_fee_2', 2000, null, 0, 956), true);
    assert.equal(await recordFeeReturned(code, 100, 'acct_venue'), 100);
    assert.equal((await getSettings()).venueSettled, 50);
  });
  await q(`UPDATE settings SET venue_account_test = '', venue_ready_test = false,
                               venue_settled_test = 0 WHERE id = 1`);
});

test('a fee returned on another venue\'s ticket leaves this venue\'s total alone', async () => {
  await reset(10);
  await withKeys('sk_test_example', 'pk_test_example', async () => {
    await q(`UPDATE settings SET venue_account_test = 'acct_new', venue_ready_test = true,
                                 venue_settled_test = 300 WHERE id = 1`);
    const { code } = await guest('OLD VENUE');
    await attachPaymentIntent(code, 'pi_old_venue', 'acct_old');
    await markTicketPaid(code, 'pi_old_venue', 2000, null, 0, 956);
    assert.equal(await recordFeeReturned(code, 250, 'acct_old'), 0);
    assert.equal((await getSettings()).venueSettled, 300);
    // And the total never goes below zero.
    const { code: other } = await guest('NEW VENUE');
    await attachPaymentIntent(other, 'pi_new_venue', 'acct_new');
    await markTicketPaid(other, 'pi_new_venue', 2000, null, 0, 956);
    assert.equal(await recordFeeReturned(other, 900, 'acct_new'), 300);
    assert.equal((await getSettings()).venueSettled, 0);
  });
  await q(`UPDATE settings SET venue_account_test = '', venue_ready_test = false,
                               venue_settled_test = 0 WHERE id = 1`);
});
