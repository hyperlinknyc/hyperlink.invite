// ── Seed values ──────────────────────────────────────────────────────
// These are ONLY used to create the settings row the first time the
// database is initialised. After that, everything here is editable from
// the admin console (/admin → EVENT SETTINGS) and changing this file has
// no effect on a database that already exists.

export const WORLD_LIVE = 1;
export const WORLD_DEMO = 2;

export const DEFAULTS = {
  edition: 'EDITION 001',
  eventDate: 'SEPTEMBER',
  eventTime: 'DATE TO FOLLOW',
  hood: 'EAST WILLIAMSBURG, BROOKLYN',
  // The door terms, shown as "COVER: <cover> // BAR: <bar>"
  cover: 'NONE',
  bar: 'BYOB',
  // Blank until a ticket is actually being sold: the ticket step only exists
  // when this is set or Stripe keys are present.
  ticketUrl: '',
  // A personal disposable camera, offered beside the ticket at checkout, in
  // cents. Only shows where the card form mounts here (embedded mode); 0 in
  // /admin takes it off sale.
  cameraPrice: 1500,
  igHandle: '@hyperlink.nyc',
  igUrl: 'https://instagram.com/hyperlink.nyc',
  // Machine datetimes behind the calendar file, New York wall-clock.
  // Blank either one and the calendar link simply stops being offered.
  // Blank while the date is unsettled: no calendar file is offered at all,
  // which is correct. A confidently wrong DTSTART lands in people's calendars.
  startsAt: '',
  endsAt: '',
  capacity: 40,
  // Guests see how many spots are left only once this many or fewer remain.
  // Early on, "194 OF 200 SPOTS LEFT" reads as an empty room; near the end,
  // "18 LEFT" is what makes people send their invitations. The total is
  // still shown either way. At or over capacity: always shown.
  spotsShownAt: 25,
  // Small on purpose: lets you hit the "room is full" state in a few clicks.
  demoCapacity: 5,
};
