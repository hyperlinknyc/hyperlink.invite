// ── Calendar file ────────────────────────────────────────────────────
// The terminal's date strings ("FRI 08.22") are written for atmosphere,
// not for parsing, so the calendar reads separate machine datetimes.
// If those are blank, no calendar is offered — better than a wrong date.

const TZ = 'America/New_York';

/**
 * Offset of a timezone at a given instant, in minutes. Uses Intl rather
 * than a hardcoded -4/-5 so an event booked in November is still correct
 * after the clocks change.
 */
function tzOffsetMinutes(instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second')
  );
  return (asUtc - instant.getTime()) / 60000;
}

/** Interpret "2026-08-22T21:00" as New York wall-clock time. */
export function nyLocalToUtc(local: string): Date | null {
  const m = local.trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/);
  if (!m) return null;
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]);
  const guess = new Date(naive);
  return new Date(naive - tzOffsetMinutes(guess) * 60000);
}

/**
 * "2027-02-06T22:00" as New York's clock reads it, with New York's offset at
 * that moment: "2027-02-06T22:00:00-05:00". For readers, like Google Wallet,
 * that show the clock part as written rather than in the phone's own zone.
 */
export function nyLocalWithOffset(local: string): string | null {
  const m = local.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})$/);
  const utc = nyLocalToUtc(local);
  if (!m || !utc) return null;
  const off = tzOffsetMinutes(utc);
  const a = Math.abs(off);
  const hhmm = `${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
  return `${m[1]}T${m[2]}:00${off < 0 ? '-' : '+'}${hhmm}`;
}

const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** RFC 5545 says fold long lines at 75 octets; calendars are strict about it. */
function fold(line: string): string {
  if (line.length <= 74) return line;
  const out: string[] = [line.slice(0, 74)];
  let rest = line.slice(74);
  while (rest.length > 73) {
    out.push(' ' + rest.slice(0, 73));
    rest = rest.slice(73);
  }
  if (rest) out.push(' ' + rest);
  return out.join('\r\n');
}

/**
 * How long before the start an alert goes off, as an RFC 5545 duration.
 * Hours and minutes only: a "D" is a calendar day, and across a clock
 * change some calendars read it as 23 or 25 hours.
 */
function before(ms: number): string {
  const total = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `-PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}`;
}

const esc = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n');

export type IcsInput = {
  edition: string;
  hood: string;
  cover: string;
  bar: string;
  igHandle: string;
  startsAt: string;
  endsAt: string;
  /** The guest's own entry code, when the file is made for one guest. */
  code?: string;
  /** Where that code opens the terminal again. */
  link?: string;
  /** The guest has no Instagram, so the event does not point them at the
   *  story; the address is at their link either way. */
  noInstagram?: boolean;
  /** ADDR DROP, New York time, as the admin set it. When it is still to
   *  come, the event carries a second alert that goes off then. */
  addressAt?: string;
};

/** Returns null when the datetimes are unset or unparseable. */
export function buildIcs(opts: IcsInput, now: Date = new Date()): string | null {
  const start = nyLocalToUtc(opts.startsAt);
  const end = nyLocalToUtc(opts.endsAt);
  if (!start || !end || end <= start) return null;

  // The address-drop alert. Written relative to the start, which more
  // calendars honour than an alert at a fixed time. Left out once the drop
  // has passed (the address is already out), and when it is unset or not
  // before the party. Fixed when the guest saves the event: moving ADDR DROP
  // later does not move it on their phone.
  const drop = opts.addressAt ? nyLocalToUtc(opts.addressAt) : null;
  const dropAlert = !!drop && drop > now && drop < start;
  const own = !!(opts.code && opts.link);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//HYPERLINK//NYC//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    // Stable per edition, so re-adding updates rather than duplicates.
    `UID:${opts.edition.replace(/\s+/g, '-').toLowerCase()}@hyperlink.nyc`,
    `DTSTAMP:${stamp(new Date())}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(`HYPERLINK — ${opts.edition}`)}`,
    // Neighborhood only. The exact address is never in the calendar file.
    `LOCATION:${esc(opts.hood)}`,
    // The guest's own code first, where a glance at the event finds it: it
    // is what gets them back in to pay, to read the address once it drops,
    // or to send an invitation they never sent — and the text it came in is
    // easy to lose. Only ever their own: the file is made per guest.
    ...(opts.link ? [`URL:${opts.link}`] : []),
    `DESCRIPTION:${esc(
      (opts.code
        ? `YOUR ENTRY CODE: ${opts.code}\n` +
          (opts.link ? `Back in any time: ${opts.link}\n` : '') +
          `Keep it — it is how you get back in.\n\n`
        : '') +
        `You're on the list.\n\n` +
        // The address is only ever at the guest's own link: the account is
        // public, so the story says when it is out and never what it is.
        (opts.link
          ? `The exact address drops 48 hours before, at your link above. ` +
            (dropAlert ? `This event alerts you when it does. ` : '') +
            (opts.noInstagram ? '' : `Our Instagram story (${opts.igHandle}) says when, too. `) +
            `Open it then and it will be there.\n\n`
          : `The exact address drops 48 hours before, at the link in your invite. ` +
            `Our Instagram story (${opts.igHandle}) says when.\n\n`) +
        `Cover: ${opts.cover}. Bar: ${opts.bar}.`
    )}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT3H',
    'ACTION:DISPLAY',
    // The alert is the one part of the event most people actually see.
    `DESCRIPTION:${esc(
      opts.code
        ? `HYPERLINK tonight — your code: ${opts.code}` +
            (opts.link ? '. The address is at your link.' : '')
        : 'HYPERLINK tonight'
    )}`,
    'END:VALARM',
    ...(dropAlert
      ? [
          'BEGIN:VALARM',
          `TRIGGER:${before(start.getTime() - drop!.getTime())}`,
          'ACTION:DISPLAY',
          // Their link shows the address to them once it is out (after the
          // ticket, on a ticketed night), so that is where this points.
          `DESCRIPTION:${esc(
            own
              ? `HYPERLINK — the address is out. Open your link: ${opts.link}`
              : `HYPERLINK — the address is out. Check the link in your invite.`
          )}`,
          'END:VALARM',
        ]
      : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(fold).join('\r\n');
}
