import { q } from './db';
import { generateCode } from './codes';
import { WORLD_DEMO, WORLD_LIVE } from './defaults';
import { getSettings } from './settings';
import { ticketsOnFor } from './tickets';
import { nyLocalToUtc } from './ical';
import {
  CHAIN_PALETTE,
  chainColor,
  INVITES_PER_GUEST,
  MAX_BONUS_INVITES,
  CODE_TTL_HOURS,
  NODE_TTL_HOURS,
} from './config';

export type CodeStatus = 'unused' | 'accepted' | 'declined' | 'dead';
export type World = typeof WORLD_LIVE | typeof WORLD_DEMO;

/**
 * A "world" is an isolated copy of the party mechanics. World 1 is the real
 * event; world 2 is the demo sandbox. Codes carry their world, and every
 * capacity check reads that world's own event_state row — so demo runs
 * exercise the identical accept/decline/capacity code path without ever
 * touching the live guest count.
 */

export async function acceptedCount(world: World = WORLD_LIVE): Promise<number> {
  const rows = await q(`SELECT accepted_count FROM event_state WHERE id = $1`, [world]);
  return Number(rows[0]?.accepted_count ?? 0);
}

export async function capacityOf(world: World = WORLD_LIVE): Promise<number> {
  const rows = await q(`SELECT capacity FROM event_state WHERE id = $1`, [world]);
  return Number(rows[0]?.capacity ?? 0);
}

export async function worldState(
  world: World = WORLD_LIVE
): Promise<{ accepted: number; capacity: number; full: boolean; remaining: number }> {
  const rows = await q(
    `SELECT accepted_count, capacity FROM event_state WHERE id = $1`,
    [world]
  );
  const accepted = Number(rows[0]?.accepted_count ?? 0);
  const capacity = Number(rows[0]?.capacity ?? 0);
  return {
    accepted,
    capacity,
    full: accepted >= capacity,
    remaining: Math.max(0, capacity - accepted),
  };
}

/** Changes whenever the world is purged. See event_state.epoch in db.ts. */
export async function worldEpoch(world: World = WORLD_LIVE): Promise<string> {
  const rows = await q(`SELECT epoch FROM event_state WHERE id = $1`, [world]);
  return String(rows[0]?.epoch ?? '');
}

/**
 * Does a returning browser's saved session still describe a real guest?
 * Yes only if the code is still an accepted seat and, when the browser knows
 * which epoch it was minted in, that epoch is still the world's. Sessions
 * saved before epochs existed carry none and are judged on the code alone.
 */
export async function sessionStillValid(
  code: string,
  epoch?: string
): Promise<boolean> {
  const info = await codeInfo(code);
  if (!info || info.status !== 'accepted') return false;
  if (epoch && epoch !== (await worldEpoch(info.world))) return false;
  return true;
}

export async function isFull(world: World = WORLD_LIVE): Promise<boolean> {
  return (await worldState(world)).full;
}

/** Kill every unused code in a world (capacity reached, or admin action). */
export async function killAllUnused(world: World = WORLD_LIVE): Promise<number> {
  const rows = await q(
    `UPDATE codes SET status = 'dead', decided_at = now()
     WHERE status = 'unused' AND world = $1 RETURNING id`,
    [world]
  );
  return rows.length;
}

export type CodeInfo = {
  status: CodeStatus;
  world: World;
  inviteePhone: string | null;
  /** First name the inviter said they were sending this to, if any. */
  invitedName: string | null;
  /** 0 means a seed you issued yourself; deeper codes came from a guest. */
  depth: number;
};

export async function codeInfo(code: string): Promise<CodeInfo | null> {
  const rows = await q(
    `SELECT status, world, invitee_phone, invited_name, depth
     FROM codes WHERE code = $1`,
    [code]
  );
  if (rows.length === 0) return null;
  return {
    status: rows[0].status as CodeStatus,
    world: Number(rows[0].world) as World,
    inviteePhone: (rows[0].invitee_phone as string) ?? null,
    invitedName: (rows[0].invited_name as string) ?? null,
    depth: Number(rows[0].depth ?? 0),
  };
}

export type NameClaimResult =
  | { ok: true; alreadyNamed: boolean; invitedName: string }
  | { ok: false; reason: 'notfound' | 'spent' };

/**
 * Record who an invitation is being sent to, by first name only.
 *
 * This is the share-sheet path: the inviter never has to look up a phone
 * number, because the OS share sheet is the contact picker. The name is not
 * a secret and does not gate entry — it lets the recipient see the invite
 * was meant for them, and lets admin notice when the person who claimed a
 * code is not the person it was sent to.
 *
 * Conditional on the code still being unused and unnamed, so a refresh or
 * a double-tap cannot silently re-address an invitation already sent.
 */
export async function claimInviteByName(
  code: string,
  invitedName: string
): Promise<NameClaimResult> {
  const rows = await q(
    `UPDATE codes SET invited_name = $2
     WHERE code = $1 AND status = 'unused' AND invited_name IS NULL
     RETURNING invited_name`,
    [code, invitedName]
  );
  if (rows.length > 0) {
    return { ok: true, alreadyNamed: false, invitedName };
  }
  const existing = await q(
    `SELECT status, invited_name FROM codes WHERE code = $1`,
    [code]
  );
  if (existing.length === 0) return { ok: false, reason: 'notfound' };
  if (existing[0].status !== 'unused') return { ok: false, reason: 'spent' };
  return {
    ok: true,
    alreadyNamed: true,
    invitedName: String(existing[0].invited_name ?? ''),
  };
}

/**
 * A code that was dispatched to a specific number can only be opened by
 * someone who knows that number's last four digits. This is what stops a
 * forwarded link from admitting the wrong person: the invitation is bound
 * to whoever it was addressed to, not to whoever holds the URL.
 * Seed codes carry no phone and skip the check.
 */
/**
 * The recipient must produce the first name the invitation was addressed to.
 * The name is never displayed before this passes — showing it would hand the
 * answer to whoever opened the link, which is no check at all.
 *
 * Forgiving on shape (case, accents, punctuation, surrounding whitespace)
 * because a real guest typing their own name should never be turned away on
 * a technicality.
 */
const normalizeName = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export function nameMatches(invitedName: string | null, given: string): boolean {
  if (!invitedName) return true;
  const want = normalizeName(invitedName);
  const got = normalizeName(given);
  if (!want || !got) return false;
  // Accept a full name when only a first name was recorded ("alex rivera"
  // against "alex"), so nobody is blocked for over-answering.
  return got === want || got.startsWith(want);
}

export function phoneMatches(inviteePhone: string | null, last4: string): boolean {
  if (!inviteePhone) return true;
  const digits = last4.replace(/\D/g, '');
  return digits.length === 4 && inviteePhone.slice(-4) === digits;
}

/** Admin escape hatch: unbind a mistyped number so the code can be re-aimed. */
export async function clearInviteClaim(code: string): Promise<boolean> {
  const rows = await q(
    `UPDATE codes SET invitee_phone = NULL, passphrase = NULL,
            sms_status = NULL, sms_error = NULL, sms_at = NULL
     WHERE code = $1 AND status = 'unused' RETURNING id`,
    [code]
  );
  return rows.length > 0;
}

/** One invitation a guest holds: which slot, the code, and where it stands. */
export type Invite = {
  slot: number;
  code: string;
  status: CodeStatus;
  /** First name the inviter addressed it to, once they have named someone. */
  invitedName: string | null;
  /** True when this slot was declined and nothing live has replaced it. */
  reissuable: boolean;
  /** A code in this slot was declined at some point: the invitation came
   *  back to the inviter, whether or not it has been replaced since. */
  returned: boolean;
  /** The decline shown is the expiry sweep's: nobody opened it in time,
   *  rather than someone saying no. */
  expired: boolean;
};

// ── the issuance gate ────────────────────────────────────────────────
/**
 * THE one decision about how many invitations a guest is handed. Every path
 * that creates an invitation consults this and nothing else, so a future
 * paywall is a change to this function alone — not a hunt through the accept
 * statement, the reissue statement and the UI.
 *
 * `seatsLeftAfter` is capacity minus occupancy once their own seat is taken.
 * At zero the chain ends with them: there is nobody left to invite, so they
 * get nothing and the closing screen says so. Above zero they get the full
 * allowance even when it exceeds the seats left — the chain deliberately
 * over-issues everywhere else (that is what the race for the last spot IS),
 * and handing out one invite at the end would be a special case guests
 * would read as a glitch.
 */
export function invitesFor(seatsLeftAfter: number): number {
  if (seatsLeftAfter <= 0) return 0;
  return INVITES_PER_GUEST;
}

/**
 * invitesFor() as a SQL expression over the `cap` CTE below.
 *
 * Accept has to decide this inside its single atomic statement, so the rule
 * has to exist in SQL as well as in TypeScript. `invite-gate` in the test
 * suite asserts the two agree across every occupancy, so they cannot drift.
 */
export const INVITE_COUNT_SQL =
  `CASE WHEN accepted_count >= capacity THEN 0 ELSE ${INVITES_PER_GUEST} END`;

/** Slot numbers a guest's invitations can occupy: 1..INVITES_PER_GUEST for
 *  the ones every guest gets, and the slots after those for the extra ones a
 *  ticket tier can come with (grantBonusInvites). */
export function isValidSlot(slot: number): boolean {
  return Number.isInteger(slot) && slot >= 1 && slot <= INVITES_PER_GUEST + MAX_BONUS_INVITES;
}

/** Fresh, distinct codes for one guest's invitations. */
function newInviteCodes(n: number): string[] {
  const out = new Set<string>();
  while (out.size < n) out.add(generateCode());
  return [...out];
}

export type AcceptResult =
  | {
      ok: true;
      /** Their number in the chain. Never reused, even after a removal. */
      position: number;
      /** Live occupancy. Falls when a guest is removed; drives capacity. */
      accepted: number;
      capacity: number;
      /** Their invitations, lowest slot first. Empty on the final seat. */
      invites: { slot: number; code: string }[];
      spotsRemaining: number;
      world: World;
      /** Palette name of the chain they joined, or null if it has none. */
      chainColor: string | null;
    }
  | { ok: false; reason: 'invalid' | 'dead' | 'full' };

/**
 * Atomically accept an invite. One SQL statement, so it is all-or-nothing:
 *  1. lock the code row if it is still unused,
 *  2. increment that world's counter ONLY while under its capacity — this is
 *     the database-level gate. Concurrent accepts serialize on the
 *     event_state row, and the loser re-evaluates `accepted_count < capacity`
 *     against the winner's committed value, so the room cannot oversell,
 *  3. mark the code accepted and stamp its chain position,
 *  4. mint their invitations — INVITES_PER_GUEST of them, one per slot, each
 *     inheriting the chain colour, and none at all on the final seat. How
 *     many is decided by INVITE_COUNT_SQL, which mirrors invitesFor().
 * If any gate fails the whole statement is a no-op, so a double tap cannot
 * spend the code twice or mint a second set of invitations.
 */
export async function acceptInvite(
  code: string,
  name: string,
  phone: string
): Promise<AcceptResult> {
  for (let attempt = 0; attempt < 3; attempt++) {
    // Generated up front so the whole mint stays inside one statement. Any
    // not used (the final seat) are simply never inserted.
    const minting = newInviteCodes(INVITES_PER_GUEST);
    try {
      const rows = await q(
        `WITH target AS (
           SELECT id, depth, world FROM codes
           WHERE code = $1 AND status = 'unused'
           FOR UPDATE
         ),
         cap AS (
           UPDATE event_state e
           SET accepted_count = e.accepted_count + 1,
               next_position = e.next_position + 1
           FROM target t
           WHERE e.id = t.world AND e.accepted_count < e.capacity
           RETURNING e.accepted_count, e.capacity, e.next_position, e.id AS world
         ),
         accepted AS (
           UPDATE codes c
           SET status = 'accepted', guest_name = $2, guest_phone = $4,
               decided_at = now(),
               position = (SELECT next_position FROM cap)
           FROM target t
           WHERE c.id = t.id AND EXISTS (SELECT 1 FROM cap)
           RETURNING c.id, c.depth, c.world, c.chain_color
         ),
         minted AS (
           INSERT INTO codes (code, issuer_id, depth, world, chain_color, slot)
           SELECT v.code, a.id, a.depth + 1, a.world, a.chain_color, v.slot::int
           FROM accepted a
           CROSS JOIN unnest(string_to_array($3, ',')) WITH ORDINALITY AS v(code, slot)
           WHERE v.slot <= (SELECT ${INVITE_COUNT_SQL} FROM cap)
           RETURNING code, slot
         )
         SELECT
           (SELECT next_position FROM cap) AS position,
           (SELECT accepted_count FROM cap) AS accepted,
           (SELECT capacity FROM cap) AS capacity,
           (SELECT world FROM cap) AS world,
           (SELECT chain_color FROM accepted) AS chain_color,
           (SELECT string_agg(code || ':' || slot, ',' ORDER BY slot)
              FROM minted) AS invites`,
        [code, name, minting.join(','), phone]
      );

      const position = rows[0]?.position == null ? null : Number(rows[0].position);
      if (position !== null) {
        const capacity = Number(rows[0].capacity);
        const accepted = Number(rows[0].accepted);
        const world = Number(rows[0].world) as World;
        // Occupancy, not chain number, decides whether the room is sealed —
        // they diverge as soon as a guest is removed.
        if (accepted >= capacity) await killAllUnused(world);
        return {
          ok: true,
          position,
          accepted,
          capacity,
          world,
          invites: parseMinted(rows[0].invites as string | null),
          spotsRemaining: Math.max(0, capacity - accepted),
          chainColor: (rows[0].chain_color as string) ?? null,
        };
      }

      // No-op — work out why. A sealed room outranks the code's own status:
      // a racer who lost by milliseconds should hear that the last seat went,
      // not that their code was already spent.
      const info = await codeInfo(code);
      if (info === null) return { ok: false, reason: 'invalid' };
      if (await isFull(info.world)) {
        await killAllUnused(info.world);
        return { ok: false, reason: 'full' };
      }
      return { ok: false, reason: 'dead' };
    } catch (e: unknown) {
      // 23505 = unique_violation: freak collision on a minted code — retry
      // with a fresh set.
      if ((e as { code?: string })?.code === '23505' && attempt < 2) continue;
      throw e;
    }
  }
  throw new Error('could not generate unique invite codes');
}

/**
 * The extra invitations a paid ticket tier comes with ("pay $30 and you get
 * one more invite"), minted into the slots after INVITES_PER_GUEST.
 *
 * Called every time a payment is settled — by the webhook, the browser's
 * confirmation and the intent route alike — and safe to call any number of
 * times: a slot that has ever held a code is never minted again, so the
 * guest gets each extra invitation once, whichever path got there first.
 * The live-slot unique index is the backstop for two paths landing at the
 * same moment; the loser retries and finds the slot already filled.
 *
 * The same rules as the invitations everyone gets: the guest must be in and
 * paid, and the room must still have space — in a sealed room there is
 * nobody left to invite (invitesFor() says the same of the final seat). A
 * declined extra invitation is refilled like any other, by reissueInvite.
 */
export async function grantBonusInvites(
  code: string,
  n: number
): Promise<{ slot: number; code: string }[]> {
  const count = Math.min(Math.max(0, Math.floor(Number(n) || 0)), MAX_BONUS_INVITES);
  if (count === 0) return [];
  for (let attempt = 0; attempt < 3; attempt++) {
    const minting = newInviteCodes(count);
    try {
      const rows = await q(
        `WITH parent AS (
           SELECT id, depth, world, chain_color FROM codes
           WHERE code = $1 AND status = 'accepted' AND ticket_status = 'paid'
         ),
         room AS (
           SELECT 1 FROM event_state e
           JOIN parent p ON e.id = p.world
           WHERE e.accepted_count < e.capacity
         ),
         minted AS (
           INSERT INTO codes (code, issuer_id, depth, world, chain_color, slot)
           SELECT v.code, p.id, p.depth + 1, p.world, p.chain_color, $3::int + v.n::int
           FROM parent p
           CROSS JOIN unnest(string_to_array($2, ',')) WITH ORDINALITY AS v(code, n)
           WHERE EXISTS (SELECT 1 FROM room)
             AND NOT EXISTS (
               SELECT 1 FROM codes x
               WHERE x.issuer_id = p.id AND x.slot = $3::int + v.n::int
             )
           RETURNING code, slot
         )
         SELECT string_agg(code || ':' || slot, ',' ORDER BY slot) AS invites FROM minted`,
        [code, minting.join(','), INVITES_PER_GUEST]
      );
      return parseMinted((rows[0]?.invites as string | null) ?? null);
    } catch (e: unknown) {
      // 23505: another settlement filled the slot a moment earlier (the retry
      // finds it and mints nothing), or a freak collision on a code string.
      if ((e as { code?: string })?.code === '23505' && attempt < 2) continue;
      throw e;
    }
  }
  throw new Error('could not mint extra invitations');
}

/** "ABC123:1,XYZ789:2" as returned by the accept statement. */
function parseMinted(agg: string | null): { slot: number; code: string }[] {
  if (!agg) return [];
  return agg
    .split(',')
    .map((pair) => {
      const [code, slot] = pair.split(':');
      return { code, slot: Number(slot) };
    })
    .sort((a, b) => a.slot - b.slot);
}

export type DeclineResult =
  | {
      ok: true;
      /** Who now has a slot to refill — absent when a seed code was declined. */
      inviter: {
        code: string;
        name: string;
        chainColor: string | null;
        slot: number;
        /** First name the slot had been addressed to, if any. */
        invitedName: string | null;
        /** Where to tell them, and their own way back in (/n/<token>), so
         *  the news reaches them privately with a link that needs no code —
         *  never through the guest who declined. Null when they left none. */
        email: string | null;
        urlToken: string | null;
      } | null;
      world: World;
    }
  | { ok: false; reason: 'invalid' | 'dead' };

/**
 * Decline an invitation. The code is spent for good — status 'declined' is
 * terminal and nothing re-opens it. What the decline DOES do is free its
 * slot: the partial unique index in db.ts only counts 'unused' and
 * 'accepted' rows, so the inviter can mint one replacement into that slot
 * and no other. See reissueInvite().
 *
 * Conditional on the code still being unused, so a double tap declines once.
 * Returns who to nudge, which the route hands to notifyDecline().
 *
 * `backToken` is the token in the link the guest texts back (see
 * backView()). Kept only when well formed and not already taken; a decline
 * never fails over it, the link just opens without it.
 */
export async function declineInvite(
  code: string,
  backToken: string | null = null
): Promise<DeclineResult> {
  const token = isBackToken(backToken) ? backToken : null;
  const rows = await q(
    `WITH target AS (
       SELECT id FROM codes
       WHERE code = $1 AND status = 'unused'
       FOR UPDATE
     ),
     declined AS (
       UPDATE codes c SET status = 'declined', decided_at = now(),
         back_token = CASE
           WHEN $2::text IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM codes o WHERE o.back_token = $2::text)
           THEN $2::text
         END
       FROM target t WHERE c.id = t.id
       RETURNING c.issuer_id, c.slot, c.invited_name, c.world
     )
     SELECT d.slot, d.invited_name, d.world,
            p.code AS inviter_code, p.guest_name AS inviter_name,
            p.chain_color AS inviter_chain, p.email AS inviter_email,
            p.url_token AS inviter_token
     FROM declined d
     LEFT JOIN codes p ON p.id = d.issuer_id`,
    [code, token]
  );

  if (rows.length === 0) {
    const info = await codeInfo(code);
    return { ok: false, reason: info === null ? 'invalid' : 'dead' };
  }

  const r = rows[0];
  const inviterCode = (r.inviter_code as string) ?? null;
  return {
    ok: true,
    world: Number(r.world) as World,
    // A seed code has no issuer, so there is nobody holding a freed slot.
    inviter: inviterCode
      ? {
          code: inviterCode,
          name: (r.inviter_name as string) ?? '(unnamed)',
          chainColor: (r.inviter_chain as string) ?? null,
          slot: Number(r.slot),
          invitedName: (r.invited_name as string) ?? null,
          email: (r.inviter_email as string) || null,
          urlToken: (r.inviter_token as string) || null,
        }
      : null,
  };
}

/** A /back link's token: 32 hex characters, 128 bits from the browser. */
export function isBackToken(t: unknown): t is string {
  return typeof t === 'string' && /^[a-f0-9]{32}$/.test(t);
}

export type BackView = {
  /** The inviter's own code. Server side only: never sent to the browser,
   *  since whoever declined holds the link too. */
  inviterCode: string;
  /** Their first name, for the welcome. */
  inviter: string;
  slot: number;
  /** Who it was addressed to before it came back. */
  was: string | null;
  /** That slot as it stands now. */
  invite: Invite;
  /** How many slots the inviter has, for "INVITE 1 OF 2". */
  total: number;
  full: boolean;
  world: World;
};

/**
 * What a /back link opens: the one invitation that came back, and nothing
 * else of the inviter's. Null for an unknown token, or once the inviter's
 * own seat is gone.
 */
export async function backView(token: string): Promise<BackView | null> {
  if (!isBackToken(token)) return null;
  const rows = await q(
    `SELECT d.slot, d.invited_name, p.code AS inviter_code,
            p.guest_name AS inviter_name, p.world
     FROM codes d
     JOIN codes p ON p.id = d.issuer_id
     WHERE d.back_token = $1 AND p.status = 'accepted' AND d.slot IS NOT NULL`,
    [token]
  );
  if (!rows.length) return null;
  const r = rows[0];
  const inviterCode = String(r.inviter_code);
  const slot = Number(r.slot);
  const world = Number(r.world) as World;
  const [slots, state] = await Promise.all([inviteSlots(inviterCode), worldState(world)]);
  const invite = slots.find((s) => s.slot === slot);
  if (!invite) return null;
  return {
    inviterCode,
    inviter: String(r.inviter_name ?? '').trim().split(/\s+/)[0] ?? '',
    slot,
    was: (r.invited_name as string) ?? null,
    invite,
    total: slots.length,
    full: state.full,
    world,
  };
}

/**
 * The invitations a guest holds, by slot.
 *
 * Read from the server rather than from the browser, so a returning guest
 * sees the same two invitations after clearing their storage or switching
 * phones — and sees which of them have since been accepted or declined.
 *
 * A slot can hold more than one row over its life: a declined code plus the
 * replacement minted after it. The live row (unused or accepted) is the
 * current occupant; a slot with no live row and a declined one is waiting to
 * be refilled. Only slots that exist are returned, so a guest who accepted
 * under a one-invite build keeps one.
 */
export async function inviteSlots(parentCode: string): Promise<Invite[]> {
  const rows = await q(
    `SELECT c.slot, c.code, c.status, c.invited_name, c.declined_reason
     FROM codes c
     JOIN codes p ON p.id = c.issuer_id
     WHERE p.code = $1 AND p.status = 'accepted' AND c.slot IS NOT NULL
     ORDER BY c.slot, c.id`,
    [parentCode]
  );

  const bySlot = new Map<number, typeof rows>();
  for (const r of rows) {
    const slot = Number(r.slot);
    if (!bySlot.has(slot)) bySlot.set(slot, []);
    bySlot.get(slot)!.push(r);
  }

  const out: Invite[] = [];
  for (const [slot, group] of [...bySlot.entries()].sort((a, b) => a[0] - b[0])) {
    const live = group.find(
      (r) => r.status === 'unused' || r.status === 'accepted'
    );
    // No live row: show the most recent decision so the guest sees what
    // happened, and mark it refillable when that decision was a decline.
    const shown = live ?? group[group.length - 1];
    out.push({
      slot,
      code: String(shown.code),
      status: shown.status as CodeStatus,
      invitedName: (shown.invited_name as string) ?? null,
      reissuable: !live && group.some((r) => r.status === 'declined'),
      returned: group.some((r) => r.status === 'declined'),
      expired: shown.status === 'declined' && shown.declined_reason === 'expired',
    });
  }
  return out;
}

export type ReissueResult =
  | { ok: true; code: string; slot: number; alreadyLive: false }
  // A second tap finds the replacement already minted and returns that same
  // code, rather than a second one or an error.
  | { ok: true; code: string; slot: number; alreadyLive: true }
  | {
      ok: false;
      reason: 'notfound' | 'badslot' | 'notdeclined' | 'full';
    };

/**
 * Mint the replacement for one declined slot — the only way a guest ever
 * gets a new code after their accept.
 *
 * One statement, and every rule is a gate inside it:
 *  - the caller must be an accepted guest (their own code proves it),
 *  - that slot must hold a declined code,
 *  - that slot must hold no live code, so nobody holds two in one slot,
 *  - the room must still have space.
 * The unique index on (issuer_id, slot) is the backstop: two taps landing at
 * once cannot both insert, and the loser is reported as alreadyLive after
 * re-reading what won.
 *
 * How many invitations a guest is owed is still invitesFor()'s call — this
 * refills a slot that already exists, it never creates a new one.
 */
export async function reissueInvite(
  parentCode: string,
  slot: number
): Promise<ReissueResult> {
  if (!isValidSlot(slot)) return { ok: false, reason: 'badslot' };

  for (let attempt = 0; attempt < 3; attempt++) {
    const fresh = generateCode();
    try {
      const rows = await q(
        `WITH parent AS (
           SELECT id, depth, world, chain_color FROM codes
           WHERE code = $1 AND status = 'accepted'
         ),
         room AS (
           SELECT e.id FROM event_state e
           JOIN parent p ON e.id = p.world
           WHERE e.accepted_count < e.capacity
         ),
         slot_state AS (
           SELECT
             EXISTS (
               SELECT 1 FROM codes d
               WHERE d.issuer_id = p.id AND d.slot = $3
                 AND d.status = 'declined'
             ) AS had_decline,
             EXISTS (
               SELECT 1 FROM codes l
               WHERE l.issuer_id = p.id AND l.slot = $3
                 AND l.status IN ('unused', 'accepted')
             ) AS has_live
           FROM parent p
         ),
         freed AS (
           SELECT 1 FROM slot_state WHERE had_decline AND NOT has_live
         ),
         minted AS (
           INSERT INTO codes (code, issuer_id, depth, world, chain_color, slot)
           SELECT $2, p.id, p.depth + 1, p.world, p.chain_color, $3
           FROM parent p
           WHERE EXISTS (SELECT 1 FROM room) AND EXISTS (SELECT 1 FROM freed)
           RETURNING code
         )
         SELECT (SELECT code FROM minted) AS code,
                EXISTS (SELECT 1 FROM parent) AS has_parent,
                EXISTS (SELECT 1 FROM room) AS has_room,
                (SELECT had_decline FROM slot_state) AS had_decline,
                (SELECT has_live FROM slot_state) AS has_live`,
        [parentCode, fresh, slot]
      );

      const r = rows[0] ?? {};
      if (r.code) return { ok: true, code: String(r.code), slot, alreadyLive: false };

      // No-op: say which gate closed, most specific first.
      if (!r.has_parent) return { ok: false, reason: 'notfound' };
      if (!r.has_room) return { ok: false, reason: 'full' };

      // The slot holds a live code. Only a slot that was ALSO declined at
      // some point counts as "already refilled" — that is the double tap,
      // where the other call minted the replacement a moment earlier, and
      // the honest answer is to hand back the code it minted. A slot with no
      // decline in its history was never freed, so there is nothing to
      // replace and asking was a mistake.
      //
      // And only an UNUSED code can be handed back. A slot whose invitee has
      // since accepted has nothing to replace either: returning that code
      // would show the guest a live invitation to send on when the person
      // holding it is already in the room.
      if (r.had_decline && r.has_live) {
        const slots = await inviteSlots(parentCode);
        const held = slots.find((i) => i.slot === slot);
        if (held?.status === 'unused') {
          return { ok: true, code: held.code, slot, alreadyLive: true };
        }
      }
      return { ok: false, reason: 'notdeclined' };
    } catch (e: unknown) {
      const pg = (e as { code?: string })?.code;
      // 23505 on (issuer_id, slot): another tap filled this slot first.
      if (pg === '23505') {
        const slots = await inviteSlots(parentCode);
        const held = slots.find((i) => i.slot === slot);
        if (held?.status === 'unused') {
          return { ok: true, code: held.code, slot, alreadyLive: true };
        }
        if (attempt < 2) continue; // collision on the code string itself
      }
      throw e;
    }
  }
  throw new Error('could not generate a unique replacement code');
}

export type FreeSlot = {
  /** The guest who can refill it. */
  inviterCode: string;
  inviterName: string;
  chainColor: string | null;
  position: number | null;
  slot: number;
  /** Who turned it down, if the inviter had named them. */
  declinedBy: string | null;
  declinedAt: string | null;
  /** Nobody turned it down: it ran out unopened (expireStaleCodes). */
  expired: boolean;
};

/**
 * Slots that were declined and never refilled — the organiser's worklist.
 * Each one is a guest who is owed an invitation and does not know it yet.
 */
export async function freeSlots(world: World = WORLD_LIVE): Promise<FreeSlot[]> {
  const rows = await q(
    `SELECT p.code AS inviter_code, p.guest_name, p.chain_color, p.position,
            d.slot, d.invited_name, d.decided_at::text, d.declined_reason
     FROM codes d
     JOIN codes p ON p.id = d.issuer_id
     WHERE d.world = $1 AND d.status = 'declined' AND p.status = 'accepted'
       AND NOT EXISTS (
         SELECT 1 FROM codes l
         WHERE l.issuer_id = d.issuer_id AND l.slot = d.slot
           AND l.status IN ('unused', 'accepted')
       )
     ORDER BY d.decided_at DESC NULLS LAST`,
    [world]
  );
  return rows.map((r) => ({
    inviterCode: String(r.inviter_code),
    inviterName: (r.guest_name as string) ?? '(unnamed)',
    chainColor: (r.chain_color as string) ?? null,
    position: r.position == null ? null : Number(r.position),
    slot: Number(r.slot),
    declinedBy: (r.invited_name as string) ?? null,
    declinedAt: (r.decided_at as string) ?? null,
    expired: r.declined_reason === 'expired',
  }));
}

/**
 * Colours held by a chain someone is still in — an unused or accepted code —
 * in this world. A chain that was killed or declined to nothing frees its
 * colour: nobody in it will be at the door asking for that wristband.
 */
export async function takenChainColors(world: World): Promise<string[]> {
  const rows = await q(
    `SELECT DISTINCT chain_color FROM codes
     WHERE world = $1 AND chain_color IS NOT NULL
       AND status IN ('unused', 'accepted')`,
    [world]
  );
  return rows.map((r) => String(r.chain_color));
}

/**
 * A seed's colour. `color` names one; left out, the next unused one is taken.
 * A colour can hold several seeds: that is a group, one wristband at the door.
 * Joining a group is always on purpose, so a named colour that is already in
 * use needs `allowDuplicate` (the admin sets it by picking that colour).
 */
export type ColorChoice = { color?: string; allowDuplicate?: boolean };

export type ColorRefusal = {
  ok: false;
  /** exhausted: every colour already has a group and none was named.
   *  taken: the one named has, and allowDuplicate was not set. */
  reason: 'exhausted' | 'taken' | 'badcolor';
};

/**
 * Pick a seed's colour. Unasked, the next one nobody holds, in palette order;
 * once every colour has a group it refuses rather than choose one for you.
 * Joining a group is only ever deliberate: a named colour plus allowDuplicate.
 */
async function resolveColor(
  world: World,
  choice: ColorChoice
): Promise<{ ok: true; color: string } | ColorRefusal> {
  const taken = new Set(await takenChainColors(world));
  if (choice.color) {
    if (!chainColor(choice.color)) return { ok: false, reason: 'badcolor' };
    if (taken.has(choice.color) && !choice.allowDuplicate) {
      return { ok: false, reason: 'taken' };
    }
    return { ok: true, color: choice.color };
  }
  const free = CHAIN_PALETTE.find((c) => !taken.has(c.name));
  return free ? { ok: true, color: free.name } : { ok: false, reason: 'exhausted' };
}

/** The most seeds one press of the admin button mints. */
export const MAX_SEEDS_PER_MINT = 20;

export type MintManyResult = { ok: true; codes: string[]; color: string } | ColorRefusal;

/**
 * Admin: mint `n` seed codes (no issuer, depth 0) in ONE colour, so everyone
 * they bring in wears the same wristband. The colour is settled once, before
 * any code exists: the seeds after the first are the group being made, not
 * a second chain stumbling onto a taken colour, so they never ask again.
 *
 * One INSERT, so a batch lands whole or not at all. `n` is clamped to
 * 1..MAX_SEEDS_PER_MINT.
 */
export async function mintSeedCodes(
  world: World,
  n: number,
  choice: ColorChoice = {}
): Promise<MintManyResult> {
  const count = Math.min(Math.max(Math.floor(Number(n)) || 1, 1), MAX_SEEDS_PER_MINT);
  const picked = await resolveColor(world, choice);
  if (!picked.ok) return picked;
  for (let attempt = 0; attempt < 3; attempt++) {
    const codes = newInviteCodes(count);
    // ($3, $1, $2), ($4, $1, $2), ... in order, so the tree lists them as minted.
    const rows = codes.map((_, i) => `($${i + 3}, $1, $2)`).join(', ');
    try {
      await q(`INSERT INTO codes (code, world, chain_color) VALUES ${rows}`, [
        world,
        picked.color,
        ...codes,
      ]);
      return { ok: true, codes, color: picked.color };
    } catch (e: unknown) {
      if ((e as { code?: string })?.code === '23505' && attempt < 2) continue;
      throw e;
    }
  }
  throw new Error('could not generate unique seed codes');
}

export type MintResult = { ok: true; code: string; color: string } | ColorRefusal;

/** Admin: mint one seed code that starts a new chain. */
export async function mintSeedCode(
  world: World = WORLD_LIVE,
  choice: ColorChoice = {}
): Promise<MintResult> {
  const res = await mintSeedCodes(world, 1, choice);
  return res.ok ? { ok: true, code: res.codes[0], color: res.color } : res;
}

export type ColorChainResult =
  | { ok: true; color: string; updated: number }
  | ColorRefusal
  | { ok: false; reason: 'notfound' | 'notseed' | 'colored' };

/**
 * Admin: colour a chain that has none — the seed and everyone below it.
 * Only happens to chains that predate colours and outnumbered the palette.
 * A chain that already has a colour is refused: its guests may have seen it
 * on screen, and it is the wristband they will ask for.
 */
export async function colorUncoloredChain(
  code: string,
  choice: ColorChoice
): Promise<ColorChainResult> {
  const seed = await q(
    `SELECT world, issuer_id, chain_color FROM codes WHERE code = $1`,
    [code]
  );
  if (seed.length === 0) return { ok: false, reason: 'notfound' };
  if (seed[0].issuer_id != null) return { ok: false, reason: 'notseed' };
  if (seed[0].chain_color != null) return { ok: false, reason: 'colored' };

  const picked = await resolveColor(Number(seed[0].world) as World, choice);
  if (!picked.ok) return picked;
  const rows = await q(
    `WITH RECURSIVE tree AS (
       SELECT id FROM codes
       WHERE code = $1 AND issuer_id IS NULL AND chain_color IS NULL
       UNION ALL
       SELECT c.id FROM codes c JOIN tree t ON c.issuer_id = t.id
     )
     UPDATE codes c SET chain_color = $2
     FROM tree t WHERE c.id = t.id AND c.chain_color IS NULL
     RETURNING c.id`,
    [code, picked.color]
  );
  return { ok: true, color: picked.color, updated: rows.length };
}

export type ClaimResult =
  | { ok: true; alreadySent: false }
  // On a re-submit we return what is actually on file, never the values just
  // typed — otherwise the screen would imply we re-sent to a new number.
  | { ok: true; alreadySent: true; phone: string; passphrase: string }
  | { ok: false; reason: 'notfound' | 'taken' };

/**
 * Attach an invitee's phone + passphrase to a freshly minted code.
 * Conditional on the code still being unused and unclaimed, so a
 * double-submit or a refresh cannot retarget an invitation that has
 * already gone out to someone else.
 */
export async function claimInvite(
  code: string,
  phoneE164: string,
  passphrase: string
): Promise<ClaimResult> {
  const rows = await q(
    `UPDATE codes
     SET invitee_phone = $2, passphrase = $3, sms_status = 'pending'
     WHERE code = $1 AND status = 'unused' AND invitee_phone IS NULL
     RETURNING id`,
    [code, phoneE164, passphrase]
  );
  if (rows.length > 0) return { ok: true, alreadySent: false };

  const existing = await q(
    `SELECT invitee_phone, passphrase FROM codes WHERE code = $1`,
    [code]
  );
  if (existing.length === 0) return { ok: false, reason: 'notfound' };
  // Already pointed at someone — surface that rather than silently retargeting.
  if (existing[0].invitee_phone) {
    return {
      ok: true,
      alreadySent: true,
      phone: String(existing[0].invitee_phone),
      passphrase: String(existing[0].passphrase ?? ''),
    };
  }
  return { ok: false, reason: 'taken' };
}

export async function markSms(
  code: string,
  status: 'sent' | 'failed' | 'handoff',
  error?: string
): Promise<void> {
  await q(
    `UPDATE codes SET sms_status = $2, sms_error = $3, sms_at = now()
     WHERE code = $1`,
    [code, status, error ?? null]
  );
}

/** Admin: kill one specific unused code. */
export async function killCode(code: string): Promise<boolean> {
  const rows = await q(
    `UPDATE codes SET status = 'dead', decided_at = now()
     WHERE code = $1 AND status = 'unused' RETURNING id`,
    [code]
  );
  return rows.length > 0;
}

export type RevokeResult =
  | { ok: true; name: string; freedChildren: string[]; remaining: number }
  | { ok: false; reason: 'notfound' | 'notaccepted' };

/**
 * Admin: remove an accepted guest and give their seat back.
 *
 * Decrements occupancy in the same statement that voids the row, so the
 * seat and the guest can never disagree. Their chain position is released
 * (set NULL) but never reissued — next_position keeps climbing, so nobody
 * inherits their number.
 *
 * Every unused invitation they still held dies with them. Anyone they
 * already brought in
 * stays: that guest accepted in good faith, and cascading would let one
 * removal collapse an arbitrary share of the party.
 */
export async function revokeGuest(code: string): Promise<RevokeResult> {
  const rows = await q(
    `WITH target AS (
       SELECT id, world, guest_name FROM codes
       WHERE code = $1 AND status = 'accepted'
       FOR UPDATE
     ),
     dec AS (
       UPDATE event_state e
       SET accepted_count = GREATEST(0, e.accepted_count - 1)
       FROM target t
       WHERE e.id = t.world
       RETURNING e.accepted_count, e.capacity
     ),
     revoked AS (
       UPDATE codes c
       SET status = 'dead', position = NULL, decided_at = now()
       FROM target t
       WHERE c.id = t.id AND EXISTS (SELECT 1 FROM dec)
       RETURNING c.id
     ),
     orphan AS (
       UPDATE codes c
       SET status = 'dead', decided_at = now()
       WHERE c.issuer_id = (SELECT id FROM revoked) AND c.status = 'unused'
       RETURNING c.code
     )
     SELECT (SELECT id FROM revoked) AS id,
            (SELECT guest_name FROM target) AS name,
            -- Aggregated, not a scalar subquery: a guest holds more than one
            -- invitation now, so a bare SELECT code FROM orphan would abort
            -- the whole revoke with "more than one row returned by a
            -- subquery used as an expression".
            (SELECT string_agg(code, ',' ORDER BY code) FROM orphan) AS freed_children,
            (SELECT accepted_count FROM dec) AS accepted,
            (SELECT capacity FROM dec) AS capacity`,
    [code]
  );

  if (rows[0]?.id == null) {
    const info = await codeInfo(code);
    return { ok: false, reason: info === null ? 'notfound' : 'notaccepted' };
  }
  return {
    ok: true,
    name: (rows[0].name as string) ?? '(unnamed)',
    freedChildren: rows[0].freed_children
      ? String(rows[0].freed_children).split(',')
      : [],
    remaining: Math.max(0, Number(rows[0].capacity) - Number(rows[0].accepted)),
  };
}

/** SQL for a fresh epoch token — every purge issues one. */
const NEW_EPOCH = `md5(random()::text || clock_timestamp()::text || id::text)`;

/** Admin: wipe the demo world back to zero. Never touches the live party. */
export async function purgeDemo(): Promise<number> {
  const rows = await q(`DELETE FROM codes WHERE world = $1 RETURNING id`, [WORLD_DEMO]);
  await q(`DELETE FROM guest_passes WHERE world = $1`, [WORLD_DEMO]);
  // next_position resets here, unlike on a removal. Nothing survives a purge,
  // so no position can collide — and leaving it climbing made the next demo
  // guest read as "GUEST 11" in a five-seat world.
  await q(
    `UPDATE event_state
     SET accepted_count = 0, next_position = 0, epoch = ${NEW_EPOCH}
     WHERE id = $1`,
    [WORLD_DEMO]
  );
  return rows.length;
}

/** What the admin must type, exactly, for the server to wipe the live party. */
export const PURGE_LIVE_PHRASE = 'PURGE LIVE';

/**
 * Admin: erase the live party — every code, guest and chain — and start the
 * counters over. Settings, the demo world and the rate-limit log are untouched.
 *
 * One statement, so the guest list and the seat counter cannot disagree if
 * something dies halfway: either every live code is gone and the room is empty,
 * or nothing changed. A guest mid-accept finds their code gone and is told it
 * is dead, never half-admitted.
 *
 * Unlike a removal, positions restart: nothing survives, so none can collide.
 * Every chain colour is freed with its chain.
 */
export async function purgeLive(): Promise<{ codes: number; guests: number }> {
  const rows = await q(
    `WITH del AS (
       DELETE FROM codes WHERE world = $1 RETURNING status
     ),
     passes AS (
       DELETE FROM guest_passes WHERE world = $1 RETURNING pass
     ),
     reset AS (
       UPDATE event_state
       SET accepted_count = 0, next_position = 0, epoch = ${NEW_EPOCH}
       WHERE id = $1 RETURNING id
     )
     SELECT (SELECT count(*) FROM del) AS codes,
            (SELECT count(*) FROM del WHERE status = 'accepted') AS guests`,
    [WORLD_LIVE]
  );
  return {
    codes: Number(rows[0]?.codes ?? 0),
    guests: Number(rows[0]?.guests ?? 0),
  };
}

export type CodeRow = {
  id: number;
  code: string;
  status: CodeStatus;
  issuer_id: number | null;
  guest_name: string | null;
  guest_phone: string | null;
  invited_name: string | null;
  depth: number;
  position: number | null;
  world: World;
  invitee_phone: string | null;
  passphrase: string | null;
  sms_status: string | null;
  chain_color: string | null;
  slot: number | null;
  email: string | null;
  instagram: string | null;
  /** They chose to go without Instagram (not merely never asked). */
  no_instagram: boolean;
  ticket_status: string;
  ticket_tier_id: number | null;
  guest_pass: string | null;
  ticket_amount: number | null;
  /** The disposable camera bought with the ticket, in cents; null for none. */
  camera_amount: number | null;
  /** What the guest paid on top for card processing, in cents; null for none. */
  card_fee: number | null;
  /** The venue's connected account the ticket was paid on; null for ours. */
  stripe_account: string | null;
  /** Set once /admin handed the ticket's fee back to the venue (lib/refund.ts). */
  fee_returned: number | null;
  declined_reason: string | null;
  created_at: string;
  decided_at: string | null;
  /** When the door scanned them in; null until then. */
  checked_in_at: string | null;
};

export async function allCodes(world?: World): Promise<CodeRow[]> {
  const sql = `SELECT id, code, status, issuer_id, guest_name, guest_phone,
                      invited_name, depth, position, world,
                      invitee_phone, passphrase, sms_status, chain_color,
                      slot, email, instagram, no_instagram, ticket_status,
                      ticket_tier_id, ticket_amount, camera_amount, card_fee, stripe_account,
                      guest_pass, fee_returned, declined_reason,
                      created_at::text, decided_at::text, checked_in_at::text
               FROM codes ${world ? 'WHERE world = $1' : ''} ORDER BY id`;
  return (await q(sql, world ? [world] : [])) as unknown as CodeRow[];
}

/**
 * Record the address for a node that has already accepted.
 *
 * Deliberately refuses anything but an accepted code: an address on an unused
 * code would be contact details for someone who never took a seat, and the
 * prompt only appears once the seat is theirs. Returns false in that case, and
 * the route reports it as an invalid code rather than narrating which part of
 * the request was wrong.
 */
export async function setGuestEmail(code: string, email: string): Promise<boolean> {
  const rows = await q(
    `UPDATE codes SET email = $2
     WHERE code = $1 AND status = 'accepted'
     RETURNING id`,
    [code, email]
  );
  return rows.length > 0;
}

/**
 * Record the Instagram handle a guest will follow from. Same rule as the
 * address: only for a seat that is theirs. Stored bare and lowercase (see
 * lib/instagram.ts), which is how it is matched against follow requests.
 */
export async function setGuestInstagram(code: string, handle: string): Promise<boolean> {
  // A handle given later undoes an earlier "no Instagram".
  const rows = await q(
    `UPDATE codes SET instagram = $2, no_instagram = FALSE
     WHERE code = $1 AND status = 'accepted'
     RETURNING id`,
    [code, handle]
  );
  return rows.length > 0;
}

/**
 * Record that a guest has no Instagram. A decision, not a gap: they were
 * told what they miss and how the address reaches them instead, and chose
 * to go on. Same rule as the handle: only for a seat that is theirs.
 */
export async function setGuestNoInstagram(code: string): Promise<boolean> {
  const rows = await q(
    `UPDATE codes SET instagram = NULL, no_instagram = TRUE
     WHERE code = $1 AND status = 'accepted'
     RETURNING id`,
    [code]
  );
  return rows.length > 0;
}

/** Whether an accepted seat chose to go without Instagram. */
export async function hasNoInstagram(code: string): Promise<boolean> {
  const rows = await q(
    `SELECT no_instagram FROM codes WHERE code = $1 AND status = 'accepted'`,
    [code]
  );
  return !!rows[0]?.no_instagram;
}

/**
 * The accepted nodes between a code and the seed it descends from, origin
 * first.
 *
 * Positions only, never names: this is read before anyone has accepted, so it
 * reaches whoever is holding the link. A seat number says a chain has depth
 * without saying who is in it, and the chain's colour still waits for a
 * successful accept. A seed's own code returns an empty list — it is the
 * origin, so there is nothing above it.
 */
export async function chainLineage(code: string): Promise<number[]> {
  const rows = await q(
    `WITH RECURSIVE up AS (
       SELECT id, issuer_id, position, depth FROM codes WHERE code = $1
       UNION ALL
       SELECT c.id, c.issuer_id, c.position, c.depth
       FROM codes c JOIN up ON up.issuer_id = c.id
     )
     SELECT position FROM up
     WHERE position IS NOT NULL
     ORDER BY depth ASC`,
    [code]
  );
  return rows.map((r) => Number(r.position));
}

/** Someone above a code in its chain, as the chain bar names them. */
export type ChainName = { name: string; position: number };

/** The most of a chain the bar names above the guest: the ones they might
 *  actually know. Anyone further up is shown as ··· and nothing more. */
export const CHAIN_NAMES_SHOWN = 2;

/**
 * A chain member's first name: the one their inviter typed when sending it
 * (what their friends call them), or the first word of the name they put on
 * the list — a seed has no inviter. Upper case, as the terminal prints it.
 */
export function chainFirstName(invited: unknown, guest: unknown): string {
  const by = String(invited ?? '').trim().replace(/\s+/g, ' ');
  const own = String(guest ?? '').trim().split(/\s+/)[0] ?? '';
  return (by || own).toUpperCase();
}

/**
 * What the chain bar shows a guest before they accept: the people above
 * their code, nearest last, by first name and seat number, and how long the
 * code has left.
 *
 * `expiresIn` is seconds, worked out by the database so a phone with its
 * clock wrong still counts down the real time. Null for a seed: a seed never
 * expires (see expireStaleCodes), so it has nothing to count down to.
 */
export async function chainBarFor(code: string): Promise<{
  above: ChainName[];
  more: boolean;
  expiresIn: number | null;
}> {
  const [up, own] = await Promise.all([
    q(
      `WITH RECURSIVE up AS (
         SELECT id, issuer_id, position, depth, guest_name, invited_name FROM codes WHERE code = $1
         UNION ALL
         SELECT c.id, c.issuer_id, c.position, c.depth, c.guest_name, c.invited_name
         FROM codes c JOIN up ON up.issuer_id = c.id
       )
       SELECT position, guest_name, invited_name FROM up
       WHERE position IS NOT NULL
       ORDER BY depth ASC`,
      [code]
    ),
    q(
      `SELECT CASE WHEN issuer_id IS NULL THEN NULL
                   ELSE GREATEST(0, EXTRACT(EPOCH FROM (
                     COALESCE(code_expires_at, created_at + ($2 || ' hours')::interval) - now()
                   )))::int
              END AS expires_in
         FROM codes WHERE code = $1`,
      [code, String(CODE_TTL_HOURS)]
    ),
  ]);
  const all = up.map((r) => ({
    name: chainFirstName(r.invited_name, r.guest_name),
    position: Number(r.position),
  }));
  const left = own[0]?.expires_in;
  return {
    above: all.slice(-CHAIN_NAMES_SHOWN),
    more: all.length > CHAIN_NAMES_SHOWN,
    expiresIn: left === null || left === undefined ? null : Number(left),
  };
}

/** The ticket as the terminal needs to see it. */
export type TicketState = {
  status: string;
  intentId: string | null;
  /** The account that intent lives on: the venue's acct_…, or null for the
   *  platform's own. Every call about the intent goes to this account. */
  stripeAccount: string | null;
  /** The guest list code this seat is holding (lib/guestPass.ts). */
  guestPass: string | null;
  email: string | null;
  position: number | null;
  world: World;
};

export async function ticketState(code: string): Promise<TicketState | null> {
  const rows = await q(
    `SELECT ticket_status, stripe_payment_intent, stripe_account, email, position, status, world,
            guest_pass
     FROM codes WHERE code = $1`,
    [code]
  );
  if (!rows.length || rows[0].status !== 'accepted') return null;
  return {
    status: String(rows[0].ticket_status ?? 'unclaimed'),
    intentId: (rows[0].stripe_payment_intent as string | null) ?? null,
    stripeAccount: (rows[0].stripe_account as string | null) || null,
    guestPass: (rows[0].guest_pass as string | null) || null,
    email: (rows[0].email as string | null) ?? null,
    position: rows[0].position === null ? null : Number(rows[0].position),
    world: Number(rows[0].world) as World,
  };
}

/** Remember which intent belongs to this node, so a reload reuses it rather
 *  than opening a second charge against the same seat. */
export async function attachPaymentIntent(
  code: string,
  intentId: string,
  /** The venue's connected account the intent was made on; null for ours. */
  account: string | null = null
): Promise<void> {
  await q(
    `UPDATE codes SET stripe_payment_intent = $2, stripe_account = $3
     WHERE code = $1 AND status = 'accepted'`,
    [code, intentId, account || null]
  );
}

/**
 * Settle the ticket.
 *
 * Guarded on not already being paid so the webhook and the browser's own
 * confirmation can both arrive — whichever lands first wins and the second is
 * a no-op, rather than a second paid_at overwriting the first. Clearing
 * node_expires_at is the point: a paid seat stops being on a clock.
 */
export async function markTicketPaid(
  code: string,
  intentId: string,
  /** What the ticket itself cost, in cents. With tiers the price is the
   *  guest's choice, so it is recorded rather than read off the settings.
   *  The camera is not in this: splitCharge (lib/tickets.ts) takes it out. */
  amount?: number | null,
  /** The disposable camera bought on the same charge, in cents, if any. */
  camera?: number | null,
  /** Extra invitations the tier paid for comes with (bonusInvitesOf). */
  bonus?: number | null,
  /** The organiser's application fee on the charge, in cents, when it went
   *  through the venue's account. Read off the intent Stripe returned. */
  fee?: number | null,
  /** The account the paid intent lives on, when the caller knows it (the
   *  webhook does): recorded with the intent, so a later refund event from
   *  that account is believed. Undefined leaves the recorded one. */
  account?: string | null,
  /** What the guest paid on top for card processing, in cents (splitCharge
   *  takes it out of the amount, like the camera); null for none. */
  cardFee?: number | null
): Promise<boolean> {
  const cam = Number.isFinite(camera) && Number(camera) > 0 ? Number(camera) : null;
  const paidFee = Number.isFinite(cardFee) && Number(cardFee) > 0 ? Number(cardFee) : null;
  const rows = await q(
    `UPDATE codes
        SET ticket_status = 'paid',
            stripe_payment_intent = $2,
            ticket_amount = COALESCE($3, ticket_amount),
            camera_amount = $4,
            card_fee = $8,
            application_fee = COALESCE($5, application_fee),
            stripe_account = CASE WHEN $6::boolean THEN $7::text ELSE stripe_account END,
            -- A new payment's fee has not been handed back (lib/refund.ts).
            fee_returned = NULL,
            paid_at = now(),
            node_expires_at = NULL
      WHERE code = $1 AND status = 'accepted' AND ticket_status <> 'paid'
        -- A refunded intent still reads 'succeeded' at Stripe. Only a new
        -- payment (a different intent) can make a refunded seat paid again.
        AND refunded_intent IS DISTINCT FROM $2
      RETURNING id`,
    [
      code,
      intentId,
      Number.isFinite(amount) ? Number(amount) : null,
      cam,
      Number.isFinite(fee) ? Number(fee) : null,
      account !== undefined,
      account || null,
      paidFee,
    ]
  );
  // Whether or not this call is the one that marked it paid: the guest is
  // owed the invitations either way, and minting them is idempotent. So
  // whichever path the browser hears "paid" from, they already exist.
  if (bonus && bonus > 0) await grantBonusInvites(code, bonus);
  return rows.length > 0;
}

/**
 * A paid ticket was refunded in full — by the venue in its dashboard, or by
 * the platform — so the seat is no longer paid for.
 *
 * Found by the intent, and only on the account the intent was made on: a
 * refund event from any other account changes nothing. The guest stays on
 * the list (revoking is a decision for /admin), but with the ticket no longer
 * 'paid' the address is not released to them and the tier stops counting
 * the sale. Returns the code that changed, if one did.
 */
export async function markTicketRefunded(
  intentId: string,
  account: string | null
): Promise<string | null> {
  const rows = await q(
    `UPDATE codes SET ticket_status = 'refunded', refunded_intent = $1
      WHERE stripe_payment_intent = $1
        AND stripe_account IS NOT DISTINCT FROM $2
        AND ticket_status = 'paid'
      RETURNING code`,
    [intentId, account || null]
  );
  return rows.length ? String(rows[0].code) : null;
}

/**
 * Retire invitations nobody passed on.
 *
 * Expiry is spelled as a decline on purpose: the slot-freeing machinery, the
 * reissue guard and the admin worklist are all already built around that
 * status, and inventing a fourth would mean teaching each of them a new word
 * for the same thing. `declined_reason` is what keeps the two distinguishable
 * — a guest who said no and a code that timed out look different in admin.
 *
 * Only ever touches unused codes, so nobody who accepted is affected, and a
 * seed is left alone: a seed with no issuer has no slot to free and killing it
 * would strand a chain Ryan minted deliberately.
 *
 * Returns each invitation it retired and who it went back to, so the caller
 * can tell them the way a decline does (see expiryNotices). Conditional on
 * the code still being unused, so two sweeps at once each get a row at most
 * once and nobody is told twice.
 */
export async function expireStaleCodes(
  world: World = WORLD_LIVE
): Promise<ExpiredInvite[]> {
  const rows = await q(
    `WITH expired AS (
       UPDATE codes
          SET status = 'declined', decided_at = now(), declined_reason = 'expired'
        WHERE world = $1
          AND status = 'unused'
          AND issuer_id IS NOT NULL
          AND COALESCE(code_expires_at, created_at + ($2 || ' hours')::interval) < now()
        RETURNING issuer_id, slot, invited_name
     )
     SELECT e.slot, e.invited_name,
            p.code AS inviter_code, p.guest_name AS inviter_name,
            p.chain_color AS inviter_chain, p.email AS inviter_email,
            p.url_token AS inviter_token, p.status AS inviter_status
     FROM expired e
     JOIN codes p ON p.id = e.issuer_id`,
    [world, String(CODE_TTL_HOURS)]
  );
  return rows.map((r) => ({
    slot: Number(r.slot),
    invitedName: (r.invited_name as string) ?? null,
    inviterCode: String(r.inviter_code),
    inviterName: (r.inviter_name as string) ?? '(unnamed)',
    chainColor: (r.inviter_chain as string) ?? null,
    inviterSeated: r.inviter_status === 'accepted',
    email: (r.inviter_email as string) || null,
    urlToken: (r.inviter_token as string) || null,
  }));
}

/** One invitation the expiry sweep retired, and who it went back to. */
export type ExpiredInvite = {
  slot: number;
  /** First name the inviter addressed it to, if they named anyone. */
  invitedName: string | null;
  inviterCode: string;
  inviterName: string;
  chainColor: string | null;
  /** The inviter still holds their seat. A removed guest has nothing to
   *  resend, so nobody is told about their invitations. */
  inviterSeated: boolean;
  /** Where to tell them, and their own way back in (/n/<token>). */
  email: string | null;
  urlToken: string | null;
};

/** What expiring invitations means for one inviter: one note, however many
 *  of their invitations ran out in the same sweep. */
export type ExpiryNotice = {
  inviterCode: string;
  inviterName: string;
  chainColor: string | null;
  email: string | null;
  urlToken: string | null;
  slots: number[];
  /** Who each was addressed to, in slot order; null where nobody was named. */
  invitedNames: (string | null)[];
};

/**
 * The sweep's rows, one per inviter who should hear about them. Both of a
 * guest's invitations are minted at the same moment, so when neither is
 * opened they run out in the same sweep: that is one mail, not two.
 */
export function expiryNotices(expired: ExpiredInvite[]): ExpiryNotice[] {
  const by = new Map<string, ExpiryNotice>();
  for (const e of [...expired].sort((a, b) => a.slot - b.slot)) {
    if (!e.inviterSeated) continue;
    let n = by.get(e.inviterCode);
    if (!n) {
      n = {
        inviterCode: e.inviterCode,
        inviterName: e.inviterName,
        chainColor: e.chainColor,
        email: e.email,
        urlToken: e.urlToken,
        slots: [],
        invitedNames: [],
      };
      by.set(e.inviterCode, n);
    }
    n.slots.push(e.slot);
    n.invitedNames.push(e.invitedName);
  }
  return [...by.values()];
}

/**
 * Flag seats that accepted and never paid.
 *
 * Flags rather than revokes, deliberately. Releasing the seat automatically
 * would mean a guest whose card failed at 1am loses their place with nobody
 * watching, and the chain below them is already built — so this marks the
 * ticket 'expired' for the admin worklist and leaves the decision to a person.
 * Paying later still works: the ticket routes only refuse a seat that is
 * already paid.
 *
 * Does nothing while no ticket is being sold; an unclaimed ticket in a free
 * edition is not a debt.
 */
export async function flagUnpaidNodes(
  world: World = WORLD_LIVE
): Promise<number> {
  const rows = await q(
    `UPDATE codes
        SET ticket_status = 'expired'
      WHERE world = $1
        AND status = 'accepted'
        AND ticket_status = 'unclaimed'
        AND COALESCE(node_expires_at, decided_at + ($2 || ' hours')::interval) < now()
      RETURNING id`,
    [world, String(NODE_TTL_HOURS)]
  );
  return rows.length;
}

/** The code a node link points at. Null for a token nobody holds. */
/**
 * What a returning guest's own screen needs to pick up where they left off,
 * for a device that kept no session: who they are, their seat, their chain.
 * Only whether an address is on file, never the address itself — whoever
 * holds the code would otherwise be handed it.
 */
export async function nodeResume(code: string): Promise<{
  name: string;
  position: number | null;
  capacity: number;
  chainColor: string | null;
  emailOnFile: boolean;
  /** A handle is on file, or they chose to go without: either way the
   *  handle is not asked for again. */
  instagramOnFile: boolean;
  noInstagram: boolean;
  epoch: string;
} | null> {
  const rows = await q(
    `SELECT guest_name, position, chain_color, world, email IS NOT NULL AS has_email,
            instagram IS NOT NULL OR no_instagram AS has_instagram, no_instagram
     FROM codes WHERE code = $1 AND status = 'accepted'`,
    [code]
  );
  if (!rows.length) return null;
  const world = Number(rows[0].world) as World;
  const [capacity, epoch] = await Promise.all([capacityOf(world), worldEpoch(world)]);
  return {
    name: String(rows[0].guest_name ?? ''),
    position: rows[0].position === null ? null : Number(rows[0].position),
    capacity,
    chainColor: (rows[0].chain_color as string | null) ?? null,
    emailOnFile: !!rows[0].has_email,
    instagramOnFile: !!rows[0].has_instagram,
    noInstagram: !!rows[0].no_instagram,
    epoch,
  };
}

export async function codeByToken(token: string): Promise<string | null> {
  if (!/^[a-f0-9]{32}$/.test(token)) return null;
  const rows = await q(`SELECT code FROM codes WHERE url_token = $1`, [token]);
  return rows.length ? String(rows[0].code) : null;
}

/** A node's own address, for mail. */
export async function tokenForCode(code: string): Promise<string | null> {
  const rows = await q(`SELECT url_token FROM codes WHERE code = $1`, [code]);
  return rows.length ? ((rows[0].url_token as string | null) ?? null) : null;
}

/** What a node is allowed to know about where the party is. */
/** What the demo world is told instead of the address. */
export const DEMO_ADDRESS = 'DEMO WORLD — NOT A REAL ADDRESS';

export type AddressState =
  | { state: 'invalid' }
  | { state: 'sealed' }
  | { state: 'early'; at: string }
  | { state: 'unpaid' }
  | { state: 'open'; address: string };

/**
 * The address, for a code that has earned it.
 *
 * Four gates, in order of what they protect. The code must have accepted —
 * holding an unused invitation is not the same as being on the list. There
 * must be an address and a time to release it, or there is nothing to tell.
 * The time must have passed. And where a ticket is being sold, it must have
 * been paid for: this is the one thing the money actually buys, which is also
 * what makes an unpaid seat resolve itself instead of waiting to be revoked
 * by hand.
 *
 * Every refusal says which gate stopped it, because a guest who is early and
 * a guest who has not paid need to do different things, and a page that
 * cannot tell them apart sends both to Instagram.
 *
 * The demo world never receives the real address. Settings are global — there
 * is one address for the install, not one per world — so without this a
 * sandbox code reaches it, and sandbox codes are precisely the ones handed
 * out to show someone how the flow works. Every other gate still applies
 * there, so the screen and its timing can be exercised; only the string is
 * replaced.
 */
export async function addressFor(code: string): Promise<AddressState> {
  const [rows, settings] = await Promise.all([
    q(
      `SELECT status, ticket_status, world FROM codes WHERE code = $1`,
      [code]
    ),
    getSettings(),
  ]);
  return addressGates(rows[0], settings);
}

/**
 * The same four gates, for whoever holds a ticket's door token: the address
 * page a Wallet pass links to (lib/passAddress.ts) has the ticket, not the
 * code.
 */
export async function addressByDoorToken(token: string): Promise<AddressState> {
  const [rows, settings] = await Promise.all([
    q(`SELECT status, ticket_status, world FROM codes WHERE door_token = $1`, [token]),
    getSettings(),
  ]);
  return addressGates(rows[0], settings);
}

function addressGates(
  row: Record<string, unknown> | undefined,
  settings: Awaited<ReturnType<typeof getSettings>>
): AddressState {
  if (!row || row.status !== 'accepted') return { state: 'invalid' };
  if (!settings.address.trim() || !settings.addressAt.trim()) {
    return { state: 'sealed' };
  }

  const at = nyLocalToUtc(settings.addressAt);
  if (!at || at.getTime() > Date.now()) {
    return { state: 'early', at: settings.addressAt };
  }

  // By the node's own world: a test key sells tickets to the sandbox only,
  // so a demo node can owe a ticket the live room does not sell. Asking the
  // live room's question here let an unpaid demo guest straight through.
  if (
    ticketsOnFor(settings, Number(row.world)) &&
    row.ticket_status !== 'paid'
  ) {
    return { state: 'unpaid' };
  }

  return {
    state: 'open',
    address:
      Number(row.world) === WORLD_DEMO
        ? DEMO_ADDRESS
        : settings.address,
  };
}
