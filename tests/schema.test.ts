// The schema runs in full once per version of it, not on every cold start.
//
// A serverless instance used to run every statement (seventy-odd round trips)
// on its first request, which is what made the ticket desk slow to open after
// a deploy or a few idle minutes. Now a recorded fingerprint stands in for the
// lot. This proves both halves: a recorded version is skipped, and an
// unrecorded one runs in full. Its own file, so the column it drops and puts
// back is never missing while another test runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { q, retryLostRace } from '../lib/db';

const g = globalThis as unknown as { __hl_schema_ready?: Promise<void> };

/** As a fresh serverless instance sees the database: nothing cached. */
const coldStart = () => {
  g.__hl_schema_ready = undefined;
};

async function hasColumn(table: string, column: string): Promise<boolean> {
  const rows = await q(
    `SELECT 1 FROM information_schema.columns WHERE table_name = $1 AND column_name = $2`,
    [table, column]
  );
  return rows.length > 0;
}

test('a cold start skips a schema already applied, and runs one that is not', async () => {
  // First boot: runs in full and records its fingerprint.
  await q('SELECT 1');
  const recorded = await q(`SELECT id FROM schema_applied`);
  assert.equal(recorded.length, 1, 'the run is recorded once it finishes');
  assert.ok(await hasColumn('settings', 'camera_price'));

  // Take away something the schema adds. A cold start that re-ran the schema
  // would put it back; one that trusts the record leaves it gone.
  await q(`ALTER TABLE settings DROP COLUMN camera_price`);
  coldStart();
  await q('SELECT 1');
  assert.equal(
    await hasColumn('settings', 'camera_price'),
    false,
    'an applied version costs one lookup, not a full run'
  );

  // No record of this version (a deploy that changed the schema): full run.
  await q(`DELETE FROM schema_applied`);
  coldStart();
  await q('SELECT 1');
  assert.ok(await hasColumn('settings', 'camera_price'), 'an unrecorded version runs in full');
  assert.equal((await q(`SELECT id FROM schema_applied`)).length, 1);
});

test('a database with no record table at all runs the schema in full', async () => {
  await q(`DROP TABLE schema_applied`);
  await q(`ALTER TABLE settings DROP COLUMN camera_price`);
  coldStart();
  await q('SELECT 1');
  assert.ok(await hasColumn('settings', 'camera_price'));
  assert.equal((await q(`SELECT id FROM schema_applied`)).length, 1);
});

// Two instances creating the same new table at once: the loser's error comes
// back after the winner's create has committed, so one more go finds it there.
const err = (code: string) => Object.assign(new Error(`pg ${code}`), { code });

test('a statement that lost a race to create something is run once more', async () => {
  for (const code of ['23505', '42P07', '42701', '42710']) {
    let calls = 0;
    const out = await retryLostRace(async () => {
      calls += 1;
      if (calls === 1) throw err(code);
      return 'done';
    });
    assert.equal(out, 'done', code);
    assert.equal(calls, 2, code);
  }
});

test('a race lost twice, or any other error, is still thrown', async () => {
  let calls = 0;
  await assert.rejects(
    retryLostRace(async () => {
      calls += 1;
      throw err('42P07');
    }),
    /42P07/
  );
  assert.equal(calls, 2, 'retried once, not forever');

  calls = 0;
  await assert.rejects(
    retryLostRace(async () => {
      calls += 1;
      throw err('42601'); // a syntax error is not a race
    }),
    /42601/
  );
  assert.equal(calls, 1, 'not retried');

  // The real thing, against the test database: a create without IF NOT
  // EXISTS on a table that is there fails the same way both times.
  await q(`CREATE TABLE IF NOT EXISTS race_probe (id INT)`);
  await assert.rejects(retryLostRace(() => q(`CREATE TABLE race_probe (id INT)`)), (e: { code?: string }) => {
    assert.equal(e.code, '42P07');
    return true;
  });
  await q(`DROP TABLE race_probe`);
});
