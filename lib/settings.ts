import { q } from './db';
import { DEFAULTS, WORLD_DEMO, WORLD_LIVE } from './defaults';
import { activeTiers, type Tier } from './tiers';
import { DEFAULT_SPLIT_PCT, DEFAULT_VENUE_FIRST_CENTS } from './tierMath';
import { isTestKey } from './tickets';

/** Which side of Stripe the configured key is on: the venue columns come in
 *  pairs, one per mode, and this picks the pair. */
export function stripeMode(): 'test' | 'live' {
  return isTestKey() ? 'test' : 'live';
}

export type Settings = {
  edition: string;
  eventDate: string;
  eventTime: string;
  hood: string;
  cover: string;
  bar: string;
  igHandle: string;
  igUrl: string;
  address: string;
  addressAt: string;
  ticketUrl: string;
  /** In cents. `cover` is the copy; this is the charge. Ignored while any
   *  tier is on sale — the guest's chosen tier is the charge then. */
  ticketPrice: number;
  /** The disposable camera offered beside the ticket at checkout, in cents.
   *  0: not on sale. Only offered in embedded mode. */
  cameraPrice: number;
  /** The sliding scale, in order. Empty: one price, ticketPrice. */
  tiers: Tier[];
  startsAt: string;
  endsAt: string;
  capacity: number;
  demoCapacity: number;
  /** Guests are told how many spots are left only at this many or fewer.
   *  The total is shown regardless. At or over capacity: always shown. */
  spotsShownAt: number;
  /** The organiser's percentage of what is left after Stripe and the
   *  venue's first cut. Admin arithmetic only. */
  splitPct: number;
  /** The venue's first cut, in cents, off the top before the split. */
  venueFirst: number;
  /** Guests pay Stripe's card fee on top at checkout (cardFeeFor in
   *  lib/tierMath.ts), so nobody else pays it. */
  passCardFee: boolean;
  /** The venue's Stripe account for the key's mode (lib/connect.ts). Blank
   *  account: no venue connected, so tickets charge the platform account. */
  venue: { account: string; ready: boolean };
  /** Application fees SETTLE VENUE has already handed back, in cents. */
  venueSettled: number;
};

export const SETTING_FIELDS = [
  'edition',
  'eventDate',
  'eventTime',
  'hood',
  'cover',
  'bar',
  'igHandle',
  'igUrl',
  'address',
  'addressAt',
  'ticketUrl',
  'startsAt',
  'endsAt',
] as const;

export async function getSettings(): Promise<Settings> {
  const tiersP = activeTiers();
  // Interpolated, never from input: stripeMode() is one of two literals.
  const mode = stripeMode();
  const rows = await q(
    `SELECT s.edition, s.event_date, s.event_time, s.hood, s.cover, s.bar,
            s.ig_handle, s.ig_url, s.address, s.address_at,
            s.ticket_url, s.ticket_price, s.camera_price,
            s.starts_at, s.ends_at, s.split_pct, s.venue_first, s.pass_card_fee, s.spots_shown_at,
            s.venue_account_${mode} AS venue_account, s.venue_ready_${mode} AS venue_ready,
            s.venue_settled_${mode} AS venue_settled,
            (SELECT capacity FROM event_state WHERE id = $1) AS capacity,
            (SELECT capacity FROM event_state WHERE id = $2) AS demo_capacity
     FROM settings s WHERE s.id = 1`,
    [WORLD_LIVE, WORLD_DEMO]
  );
  const r = rows[0] ?? {};
  const tiers = await tiersP;
  return {
    edition: String(r.edition ?? ''),
    eventDate: String(r.event_date ?? ''),
    eventTime: String(r.event_time ?? ''),
    hood: String(r.hood ?? ''),
    cover: String(r.cover ?? ''),
    bar: String(r.bar ?? ''),
    igHandle: String(r.ig_handle ?? ''),
    igUrl: String(r.ig_url ?? ''),
    address: String(r.address ?? ''),
    addressAt: String(r.address_at ?? ''),
    ticketUrl: String(r.ticket_url ?? ''),
    ticketPrice: Number(r.ticket_price ?? 0),
    cameraPrice: Number(r.camera_price ?? 0),
    tiers,
    startsAt: String(r.starts_at ?? ''),
    endsAt: String(r.ends_at ?? ''),
    capacity: Number(r.capacity ?? 0),
    demoCapacity: Number(r.demo_capacity ?? 0),
    spotsShownAt: Number(r.spots_shown_at ?? DEFAULTS.spotsShownAt),
    splitPct: Number(r.split_pct ?? DEFAULT_SPLIT_PCT),
    venueFirst: Number(r.venue_first ?? DEFAULT_VENUE_FIRST_CENTS),
    passCardFee: r.pass_card_fee === true,
    venue: { account: String(r.venue_account ?? ''), ready: r.venue_ready === true },
    venueSettled: Number(r.venue_settled ?? 0),
  };
}

const COLUMN: Record<string, string> = {
  edition: 'edition',
  eventDate: 'event_date',
  eventTime: 'event_time',
  hood: 'hood',
  cover: 'cover',
  bar: 'bar',
  igHandle: 'ig_handle',
  igUrl: 'ig_url',
  address: 'address',
  addressAt: 'address_at',
  ticketUrl: 'ticket_url',
  startsAt: 'starts_at',
  endsAt: 'ends_at',
};

/**
 * Patch any subset of the settings. Capacity is stored on the world's
 * event_state row, since the accept gate compares against it in SQL.
 * Lowering live capacity below the number already admitted is refused —
 * that would leave the party in an inconsistent, permanently-full state.
 */
export async function updateSettings(
  patch: Partial<Record<string, string | number | boolean>>
): Promise<{ ok: true } | { ok: false; error: string }> {
  for (const key of SETTING_FIELDS) {
    const v = patch[key];
    if (v === undefined) continue;
    const text = String(v).trim();
    // Blank clears it and turns the ticket step off, so it cannot go through
    // the non-empty check below. Validated as a URL only when there is one.
    // Both may be blank: no address written yet, or written and not released.
    if (key === 'address') {
      if (text.length > 300) return { ok: false, error: 'address is too long' };
      await q(`UPDATE settings SET ${COLUMN[key]} = $1 WHERE id = 1`, [text]);
      continue;
    }
    if (key === 'addressAt') {
      if (text && !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/.test(text)) {
        return { ok: false, error: 'addressAt must look like 2026-08-22T18:00' };
      }
      await q(`UPDATE settings SET ${COLUMN[key]} = $1 WHERE id = 1`, [text]);
      continue;
    }
    if (key === 'ticketUrl') {
      if (text && !/^https?:\/\//i.test(text)) {
        return { ok: false, error: 'ticketUrl must start with http:// or https://' };
      }
      if (text.length > 500) return { ok: false, error: 'ticketUrl is too long' };
      await q(`UPDATE settings SET ${COLUMN[key]} = $1 WHERE id = 1`, [text]);
      continue;
    }
    if (key === 'startsAt' || key === 'endsAt') {
      // Blank is allowed: it simply means no calendar file is offered.
      if (text && !/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}$/.test(text)) {
        return { ok: false, error: `${key} must look like 2026-08-22T21:00` };
      }
      await q(`UPDATE settings SET ${COLUMN[key]} = $1 WHERE id = 1`, [text]);
      continue;
    }
    if (!text) return { ok: false, error: `${key} cannot be empty` };
    if (text.length > 200) return { ok: false, error: `${key} is too long` };
    if (key === 'igUrl' && !/^https?:\/\//i.test(text)) {
      return { ok: false, error: 'igUrl must start with http:// or https://' };
    }
    await q(`UPDATE settings SET ${COLUMN[key]} = $1 WHERE id = 1`, [text]);
  }

  // Cents, and allowed to be zero — that is how the charge is switched off
  // without clearing the URL. Not in SETTING_FIELDS because it is a number.
  if (patch.ticketPrice !== undefined) {
    const n = Math.floor(Number(patch.ticketPrice));
    if (!Number.isFinite(n) || n < 0 || n > 1000000) {
      return { ok: false, error: 'ticketPrice must be between 0 and 1000000 cents' };
    }
    await q(`UPDATE settings SET ticket_price = $1 WHERE id = 1`, [n]);
  }

  // The camera add-on, the same way: cents, and zero takes it off sale.
  // Capped well below the ticket ceiling — it is a disposable camera, and a
  // stray zero here should be refused rather than charged.
  if (patch.cameraPrice !== undefined) {
    const n = Math.floor(Number(patch.cameraPrice));
    if (!Number.isFinite(n) || n < 0 || n > 20000) {
      return { ok: false, error: 'cameraPrice must be between 0 and 20000 cents ($200)' };
    }
    await q(`UPDATE settings SET camera_price = $1 WHERE id = 1`, [n]);
  }

  // The money arithmetic on the admin page: a percentage, and cents.
  if (patch.splitPct !== undefined) {
    const n = Number(patch.splitPct);
    if (!Number.isInteger(n) || n < 0 || n > 100) {
      return { ok: false, error: 'splitPct must be a whole number from 0 to 100' };
    }
    await q(`UPDATE settings SET split_pct = $1 WHERE id = 1`, [n]);
  }
  if (patch.venueFirst !== undefined) {
    const n = Number(patch.venueFirst);
    if (!Number.isInteger(n) || n < 0 || n > 100000000) {
      return { ok: false, error: 'venueFirst must be between 0 and 100000000 cents' };
    }
    await q(`UPDATE settings SET venue_first = $1 WHERE id = 1`, [n]);
  }
  // A plain yes or no. Anything else is refused rather than guessed at: this
  // changes what every guest is charged.
  if (patch.passCardFee !== undefined) {
    const v = patch.passCardFee;
    const on = v === true || v === 'true' ? true : v === false || v === 'false' ? false : null;
    if (on === null) return { ok: false, error: 'passCardFee must be true or false' };
    await q(`UPDATE settings SET pass_card_fee = $1 WHERE id = 1`, [on]);
  }

  // A whole number, and zero is allowed: it means the count is never said
  // short of a full room. Blank is refused rather than read as zero, so
  // clearing the field by accident cannot quietly hide the count for good.
  if (patch.spotsShownAt !== undefined) {
    const text = String(patch.spotsShownAt).trim();
    const n = Number(text);
    if (!text || !Number.isInteger(n) || n < 0 || n > 10000) {
      return { ok: false, error: 'spotsShownAt must be a whole number from 0 to 10000' };
    }
    await q(`UPDATE settings SET spots_shown_at = $1 WHERE id = 1`, [n]);
  }

  for (const [key, world] of [
    ['capacity', WORLD_LIVE],
    ['demoCapacity', WORLD_DEMO],
  ] as const) {
    const v = patch[key];
    if (v === undefined) continue;
    const n = Math.floor(Number(v));
    if (!Number.isFinite(n) || n < 1 || n > 10000) {
      return { ok: false, error: `${key} must be between 1 and 10000` };
    }
    const rows = await q(
      `UPDATE event_state SET capacity = $1
       WHERE id = $2 AND accepted_count <= $1
       RETURNING capacity`,
      [n, world]
    );
    if (rows.length === 0) {
      const cur = await q(`SELECT accepted_count FROM event_state WHERE id = $1`, [
        world,
      ]);
      return {
        ok: false,
        error: `cannot set ${key} to ${n} — ${cur[0]?.accepted_count} already accepted`,
      };
    }
  }

  return { ok: true };
}
