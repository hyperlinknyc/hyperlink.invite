import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildIcs } from '../lib/ical';
import { updateSettings } from '../lib/settings';
import { GET as icalRoute } from '../app/api/ical/route';
import { reset, guest } from './helpers';

// ── the address-drop alert ───────────────────────────────────────────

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
  addressAt: '2027-03-04T18:00',
};
const BEFORE = new Date('2027-01-01T00:00:00Z');
const unfold = (ics: string) => ics.replace(/\r\n /g, '');
const ics = (o: Partial<typeof ICS> & { noInstagram?: boolean } = {}, now = BEFORE) =>
  unfold(String(buildIcs({ ...ICS, ...o }, now)));
const alarms = (s: string) => s.split('BEGIN:VALARM').slice(1).map((a) => a.split('END:VALARM')[0]);

test('the event carries a second alert, set for when the address drops', () => {
  const [tonight, drop] = alarms(ics());
  assert.match(tonight, /TRIGGER:-PT3H\r\n/, 'the night-of alert is as it was');
  // 6pm Thursday to 10pm Saturday, New York: 52 hours before the start.
  assert.match(drop, /TRIGGER:-PT52H\r\n/);
  assert.match(drop, /ACTION:DISPLAY/);
});

test('it goes off at the drop to the minute, and across a clock change', () => {
  assert.match(alarms(ics({ addressAt: '2027-03-04T18:30' }))[1], /TRIGGER:-PT51H30M\r\n/);
  assert.match(alarms(ics({ addressAt: '2027-03-06T21:15' }))[1], /TRIGGER:-PT45M\r\n/);
  // The clocks go forward on 14 March 2027: 10pm Saturday to 10pm Monday
  // is 47 hours, not 48. Written in hours, so no calendar can read a day
  // as 24 hours and alert an hour out.
  const dst = ics({ startsAt: '2027-03-15T22:00', endsAt: '2027-03-16T04:00', addressAt: '2027-03-13T22:00' });
  assert.match(alarms(dst)[1], /TRIGGER:-PT47H\r\n/);
});

test('the alert says the address is out and where to find it', () => {
  assert.match(
    alarms(ics({ noInstagram: true }))[1],
    /DESCRIPTION:HYPERLINK — the address is out\. Open your link: https:\/\/hyperlink\.nyc\/\?c=ABC234\r\n/
  );
  // The account is public, so the address is only ever at their link, for
  // everyone: never "on our Instagram".
  assert.match(
    alarms(ics())[1],
    /DESCRIPTION:HYPERLINK — the address is out\. Open your link: https:\/\/hyperlink\.nyc\/\?c=ABC234\r\n/
  );
  // The plain file has no link of its own to send them to.
  assert.match(
    alarms(ics({ code: undefined, link: undefined }))[1],
    /DESCRIPTION:HYPERLINK — the address is out\. Check the link in your invite\.\r\n/
  );
  assert.doesNotMatch(ics(), /out on Instagram|On our Instagram/);
  // Never the address itself.
  assert.doesNotMatch(ics(), /TEST ST/);
});

test('no drop alert when there is nothing to wait for', () => {
  assert.equal(alarms(ics({ addressAt: '' })).length, 1, 'unset');
  assert.equal(alarms(ics({ addressAt: 'soon' })).length, 1, 'unparseable');
  assert.equal(alarms(ics({ addressAt: '2027-03-06T22:00' })).length, 1, 'not before the start');
  assert.equal(alarms(ics({ addressAt: '2027-03-07T01:00' })).length, 1, 'after the start');
  // Saved after the drop: the address is already out, so no alert for it.
  assert.equal(alarms(ics({}, new Date('2027-03-05T12:00:00Z'))).length, 1, 'already out');
});

test('a guest is told the event will alert them, only when it will', () => {
  assert.match(ics({ noInstagram: true }), /at your link above\. This event alerts you when it does\. Open it then/);
  assert.doesNotMatch(ics({ noInstagram: true, addressAt: '' }), /alerts you/);
  // The address is at everyone's link now, so everyone is told.
  assert.match(ics(), /at your link above\. This event alerts you when it does\./);
  assert.doesNotMatch(ics({ addressAt: '' }), /alerts you/);
});

test('the calendar route sets the alert from ADDR DROP', async () => {
  await reset(40);
  const g = await guest('ALERTED');
  const get = async (c?: string) =>
    unfold(await (await icalRoute(new Request(`http://local/api/ical${c ? `?c=${c}` : ''}`))).text());
  assert.ok(
    (await updateSettings({ startsAt: '2027-03-06T22:00', endsAt: '2027-03-07T04:00', addressAt: '2027-03-04T18:00' })).ok
  );
  assert.match(alarms(await get(g.code))[1], /TRIGGER:-PT52H\r\n[\s\S]*Open your link: http:\/\/local\/\?c=/);
  assert.match(alarms(await get())[1], /TRIGGER:-PT52H\r\n/);
  assert.ok((await updateSettings({ addressAt: '' })).ok);
  assert.equal(alarms(await get(g.code)).length, 1);
});
