// ── Database adapter ─────────────────────────────────────────────────
// Production: Neon Postgres over HTTP (DATABASE_URL set).
// Local dev:  PGlite — a real embedded Postgres stored in .data/ — so the
// exact same SQL (CTEs, FOR UPDATE, constraints) runs in both places.

type Row = Record<string, unknown>;
type Stmt = string | [string, unknown[]];

import { createHash } from 'node:crypto';
import { DEFAULTS, WORLD_LIVE, WORLD_DEMO } from './defaults';
import { CHAIN_PALETTE, CHAIN_RENAMED } from './config';

const SCHEMA: Stmt[] = [
  // ── event_state: one row per world (1 = live party, 2 = demo sandbox) ──
  `CREATE TABLE IF NOT EXISTS event_state (
    id INT PRIMARY KEY,
    accepted_count INT NOT NULL DEFAULT 0 CHECK (accepted_count >= 0),
    capacity INT NOT NULL DEFAULT 40 CHECK (capacity >= 0)
  )`,
  // Installs predating the demo world had CHECK (id = 1) and no capacity column.
  `ALTER TABLE event_state DROP CONSTRAINT IF EXISTS event_state_id_check`,
  `ALTER TABLE event_state ADD COLUMN IF NOT EXISTS capacity INT NOT NULL DEFAULT 40`,
  // accepted_count is occupancy and can fall when a guest is removed.
  // next_position only ever climbs, so a freed seat never hands the next
  // arrival a chain number that is already taken.
  `ALTER TABLE event_state ADD COLUMN IF NOT EXISTS next_position INT NOT NULL DEFAULT 0`,
  // A random token that changes whenever a world is wiped. Browsers stamp it
  // into the session they save on accept; a different token at the next visit
  // means that session belongs to a world that no longer exists.
  `ALTER TABLE event_state ADD COLUMN IF NOT EXISTS epoch TEXT NOT NULL DEFAULT ''`,
  [
    `INSERT INTO event_state (id, accepted_count, capacity)
     VALUES ($1, 0, $2) ON CONFLICT (id) DO NOTHING`,
    [WORLD_LIVE, DEFAULTS.capacity],
  ],
  [
    `INSERT INTO event_state (id, accepted_count, capacity)
     VALUES ($1, 0, $2) ON CONFLICT (id) DO NOTHING`,
    [WORLD_DEMO, DEFAULTS.demoCapacity],
  ],
  // Fill blanks (new rows, and installs that predate the column). Only ever
  // touches ''; an existing epoch survives restarts, or every redeploy would
  // log everyone out.
  `UPDATE event_state
   SET epoch = md5(random()::text || clock_timestamp()::text || id::text)
   WHERE epoch = ''`,

  // ── codes ──────────────────────────────────────────────────────────────
  `CREATE TABLE IF NOT EXISTS codes (
    id SERIAL PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'unused'
      CHECK (status IN ('unused','accepted','declined','dead')),
    issuer_id INT REFERENCES codes(id),
    email TEXT,
    depth INT NOT NULL DEFAULT 0,
    position INT,
    world INT NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ
  )`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS world INT NOT NULL DEFAULT 1`,
  // Invitations are delivered by text: the issuer supplies their friend's
  // number plus a passphrase only the two of them would recognise.
  // What the guest calls themselves — this is the door list. Email was
  // dropped: the phone already reaches them, and a name is what you read
  // out at the door.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS guest_name TEXT`,
  // The redeemer's OWN number, given by them on arrival. More reliable than
  // asking an inviter to look up someone else's, and it is the number that
  // ends up on the door list.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS guest_phone TEXT`,
  // First name the inviter says they are sending this to. Not a secret —
  // it lets the recipient confirm the invite is meant for them, and lets
  // admin spot an invite claimed by someone other than who it was sent to.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS invited_name TEXT`,
  // Legacy/optional: a number the invite was pre-locked to (admin can still
  // aim a code this way). Null for share-sheet invites.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS invitee_phone TEXT`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS passphrase TEXT`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS sms_status TEXT`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS sms_error TEXT`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS sms_at TIMESTAMPTZ`,
  // Position is unique per world, not globally.
  `ALTER TABLE codes DROP CONSTRAINT IF EXISTS codes_position_key`,
  `CREATE UNIQUE INDEX IF NOT EXISTS codes_world_position
     ON codes (world, position)`,
  // Backfill next_position for databases that predate it. Lives here, after
  // `codes` exists, because it reads the highest position already issued.
  `UPDATE event_state e SET next_position = GREATEST(
     e.accepted_count,
     COALESCE((SELECT MAX(position) FROM codes WHERE world = e.id), 0)
   ) WHERE e.next_position < e.accepted_count
      OR e.next_position < COALESCE(
           (SELECT MAX(position) FROM codes WHERE world = e.id), 0)`,

  // ── invite slots ───────────────────────────────────────────────────────
  // Which of its issuer's invitations this code is: 1..INVITES_PER_GUEST.
  // A seed has no issuer and no slot. A declined code KEEPS its slot, and its
  // replacement is minted into the same one — that is what makes "the inviter
  // can reissue that one slot only" true rather than a convention.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS slot INT`,
  // Codes issued before slots existed were the single child of their issuer,
  // so they are slot 1. Numbered per issuer rather than hard-coded to 1: if
  // an issuer somehow holds more than one unslotted child, they get 1, 2, 3
  // and the unique index below still builds. Hard-coding 1 would collide and
  // abort the whole schema on first request. Only ever fills NULLs, so
  // re-running is a no-op and nobody's live code changes meaning.
  `WITH numbered AS (
     SELECT id, ROW_NUMBER() OVER (PARTITION BY issuer_id ORDER BY id) AS rn
     FROM codes WHERE issuer_id IS NOT NULL AND slot IS NULL
   )
   UPDATE codes c SET slot = n.rn FROM numbered n WHERE c.id = n.id`,
  // The hard cap on live invites, enforced by Postgres rather than by app
  // logic: one live code per (issuer, slot). A declined or dead row drops out
  // of the index, which is exactly what frees the slot for a reissue. Two
  // simultaneous reissues of the same slot cannot both land — the loser gets
  // a unique violation and is told the slot is already filled.
  `CREATE UNIQUE INDEX IF NOT EXISTS codes_issuer_slot_live
     ON codes (issuer_id, slot)
     WHERE status IN ('unused', 'accepted')`,

  // Chain colour: the wristband at the door, by palette name (lib/config.ts).
  // A seed gets one when minted; every code inherits its issuer's on accept.
  // Lives only here — never encoded in the code string.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS chain_color TEXT`,
  // Renamed colours (CHAIN_RENAMED): rewrite stored names first, so the backfill
  // below sees the new name as taken and cannot hand it to a second chain.
  // Skipped for any old name that is a palette entry again.
  ...Object.entries(CHAIN_RENAMED).map(
    ([from, to]): Stmt => [
      `UPDATE codes SET chain_color = $2
       WHERE chain_color = $1 AND NOT ($1 = ANY(string_to_array($3, ',')))`,
      [from, to, CHAIN_PALETTE.map((p) => p.name).join(',')],
    ]
  ),
  // Backfill, step 1: seeds that predate colours get one in palette order,
  // oldest first, skipping colours a live chain already holds. Only chains
  // someone is still in (an unused or accepted code) count — a killed or
  // declined seed has nobody to hand a wristband to. More live seeds than
  // colours leaves the extras NULL for admin to resolve, rather than doubling
  // up silently. Both steps only ever fill NULLs, so re-running is a no-op.
  [
    `WITH RECURSIVE tree AS (
       SELECT id AS root, id, status FROM codes
       WHERE issuer_id IS NULL AND chain_color IS NULL
       UNION ALL
       SELECT t.root, c.id, c.status FROM codes c JOIN tree t ON c.issuer_id = t.id
     ),
     seeds AS (
       SELECT s.id, s.world,
              ROW_NUMBER() OVER (PARTITION BY s.world ORDER BY s.id) AS rn
       FROM codes s
       WHERE s.id IN (SELECT root FROM tree WHERE status IN ('unused', 'accepted'))
     ),
     free AS (
       SELECT w.world, p.name,
              ROW_NUMBER() OVER (PARTITION BY w.world ORDER BY p.ord) AS rn
       FROM (SELECT DISTINCT world FROM seeds) w
       CROSS JOIN unnest(string_to_array($1, ',')) WITH ORDINALITY AS p(name, ord)
       WHERE NOT EXISTS (
         SELECT 1 FROM codes x
         WHERE x.world = w.world AND x.chain_color = p.name
           AND x.status IN ('unused', 'accepted')
       )
     )
     UPDATE codes c SET chain_color = f.name
     FROM seeds s JOIN free f ON f.world = s.world AND f.rn = s.rn
     WHERE c.id = s.id`,
    [CHAIN_PALETTE.map((p) => p.name).join(',')],
  ],
  // Step 2: every code takes its seed's colour, walking down each chain.
  `WITH RECURSIVE tree AS (
     SELECT id, chain_color FROM codes
     WHERE issuer_id IS NULL AND chain_color IS NOT NULL
     UNION ALL
     SELECT c.id, t.chain_color FROM codes c JOIN tree t ON c.issuer_id = t.id
   )
   UPDATE codes c SET chain_color = t.chain_color
   FROM tree t WHERE c.id = t.id AND c.chain_color IS NULL`,

  // ── the door charge ────────────────────────────────────────────────────
  // Where this node stands with its ticket. A guest can accept and never pay,
  // so occupancy and paid headcount are different numbers and both matter:
  // the admin worklist, the reminder mail and the expiry sweep all read this.
  // 'unclaimed' is the state every accepted node starts in.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS ticket_status TEXT NOT NULL DEFAULT 'unclaimed'
     CHECK (ticket_status IN ('unclaimed','paid','refunded','expired'))`,
  // The join key back to Stripe. Tickets are sold through the venue's account,
  // so this is the only thing tying a payment row to a node — without it a sale
  // is an orphan and per-chain conversion cannot be read at all.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS stripe_payment_intent TEXT`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS codes_ticket_status ON codes (world, ticket_status)`,
  // What was actually charged, in cents. With tiers the price is the guest's
  // choice, so the door total cannot be read off the settings any more.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS ticket_amount INT`,
  // The disposable camera bought alongside the ticket, in cents; NULL when
  // none was. It rides on the same charge, so it is split out here rather
  // than left inside ticket_amount: the door total and the venue's split are
  // about tickets, and the cameras are a separate count of things to hand out.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS camera_amount INT`,
  // Which Stripe account the intent lives on: the venue's connected account
  // (acct_…) when tickets are sold through Connect, NULL for the platform's
  // own account. Every later call about this payment — reuse, confirm,
  // webhook, refund — has to be made against the same account, and a webhook
  // is only believed when it comes from the account recorded here.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS stripe_account TEXT`,
  // The organiser's application fee on that charge, in cents, as Stripe
  // recorded it. What SETTLE VENUE reads to work out the venue's first cut.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS application_fee INT`,
  // The intent that was refunded, kept apart from stripe_payment_intent
  // (which a new attempt overwrites): a refunded intent still reads
  // 'succeeded' at Stripe, and must never mark the seat paid again.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS refunded_intent TEXT`,
  // Set once /admin has handed this ticket's application fee back to the
  // venue (REFUND or RETURN FEE, lib/refund.ts): the part of that fee an
  // earlier SETTLE VENUE had already returned, in cents, often 0. NULL: not
  // handed back. Doubles as the guard that takes that part off the settled
  // total exactly once.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS fee_returned INT`,
  // What the guest paid on top for card processing, in cents (cardFeeFor in
  // lib/tierMath.ts); NULL when they paid none. Kept out of ticket_amount like
  // the camera: it covers Stripe's fee, so the ticket's net is the whole
  // ticket, and SETTLE VENUE has to know that per ticket, whatever the setting
  // says by the time it runs.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS card_fee INT`,

  // ── guest list ────────────────────────────────────────────────────────
  // Single-use free-ticket codes made in /admin (lib/guestPass.ts), and the
  // one a seat is holding.
  `CREATE TABLE IF NOT EXISTS guest_passes (
    pass TEXT PRIMARY KEY,
    world INT NOT NULL DEFAULT 1,
    note TEXT NOT NULL DEFAULT '',
    used_by TEXT,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS guest_passes_used_by ON guest_passes (used_by)`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS guest_pass TEXT`,

  // ── ticket tiers ───────────────────────────────────────────────────────
  // A sliding scale: each tier is a price a guest may choose, some of them
  // limited in number. Global, like the rest of the settings; the count of
  // what each tier has sold is kept per world, so a demo sale never eats a
  // real discounted ticket. A tier taken off the list is marked inactive
  // rather than deleted, so a ticket already sold at it keeps its name.
  `CREATE TABLE IF NOT EXISTS ticket_tiers (
    id SERIAL PRIMARY KEY,
    ord INT NOT NULL DEFAULT 0,
    name TEXT NOT NULL,
    blurb TEXT NOT NULL DEFAULT '',
    price INT NOT NULL CHECK (price >= 0),
    cap INT CHECK (cap IS NULL OR cap >= 0),
    active BOOLEAN NOT NULL DEFAULT true
  )`,
  // The tier a node chose, and its place in that tier's allowance. A limited
  // tier hands out numbered places 1..cap, and the unique index below allows
  // one live holder per place — the same trick codes_issuer_slot_live uses
  // for invitations, and for the same reason: two guests racing for the last
  // $5 ticket cannot both land, because Postgres refuses the second.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS ticket_tier_id INT`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS tier_slot INT`,
  // When the place was taken. An unpaid hold lapses (TIER_HOLD_MINUTES) so a
  // guest who picks the last cheap ticket and walks away does not keep it.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS tier_held_at TIMESTAMPTZ`,
  `CREATE UNIQUE INDEX IF NOT EXISTS codes_tier_slot_live
     ON codes (world, ticket_tier_id, tier_slot)
     WHERE tier_slot IS NOT NULL AND status = 'accepted'`,
  // Sponsorship: every `sponsor_every` PAID tickets on this tier add one
  // place to the cap of tier `sponsors_tier_id` — "two $35 tickets open a $5
  // one". Counted per world, like everything else about a tier's sales.
  `ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS sponsors_tier_id INT`,
  `ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS sponsor_every INT
     CHECK (sponsor_every IS NULL OR sponsor_every > 0)`,
  // Waves: a capped tier releases `release_step` places at first and another
  // `release_step` each time `release_every` more tickets at the full price
  // or above are paid for in that world, up to its cap (wavePrice in
  // lib/tierMath.ts says which). Both null: the whole cap at once.
  `ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS release_step INT
     CHECK (release_step IS NULL OR release_step > 0)`,
  `ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS release_every INT
     CHECK (release_every IS NULL OR release_every > 0)`,
  // Extra invitations the tier comes with, minted once the ticket is paid —
  // the perk that makes a pricier tier about what the guest gets out of it.
  `ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS bonus_invites INT NOT NULL DEFAULT 0
     CHECK (bonus_invites >= 0)`,
  // A few words on what the tier is, on its row of the ticket list where
  // every tier shows at once; the longer blurb opens under the one picked.
  `ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS tagline TEXT NOT NULL DEFAULT ''`,

  // ── instagram ──────────────────────────────────────────────────────────
  // The handle the guest says they will follow from. The account is private
  // and follow requests are approved against the list, so this is what lets
  // a request be matched to a name.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS instagram TEXT`,
  // The guest said they have no Instagram, as a choice, which is different
  // from never having been asked. Their address comes through their own link
  // (and email), so admin lists them apart from the gaps to chase.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS no_instagram BOOLEAN NOT NULL DEFAULT FALSE`,

  // Why a code stopped being live. 'expired' is the sweep's doing; a decline
  // the guest actually made leaves this null, so the two never get confused in
  // admin or in the export.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS declined_reason TEXT`,

  // ── credential ─────────────────────────────────────────────────────────
  // Blob URL of this node's credential clip, rendered once at accept rather
  // than per request: generating video in a serverless function on every view
  // fights the function size limit for no gain, since the clip never changes.
  // NULL means it has not been rendered yet — the confirmation screen falls
  // back to the static image, so a failed render never blocks the flow.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS credential_url TEXT`,

  // ── re-entry ───────────────────────────────────────────────────────────
  // The node's own address, used in mail and anywhere a link has to survive
  // leaving this browser. Instagram opens links in its own webview, which is a
  // separate cookie jar, so a saved session is not enough to get someone back
  // in. Random rather than the position number: positions are sequential and
  // would let anyone walk the graph by incrementing a URL.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS url_token TEXT`,
  // Defaulted, not filled by the app: a node minted after this migration ran
  // still needs an address, and a backfill only ever catches the rows that
  // existed when it ran. SET DEFAULT separately so a database that already has
  // the column gets it too — ADD COLUMN IF NOT EXISTS is a no-op there.
  `ALTER TABLE codes ALTER COLUMN url_token
     SET DEFAULT md5(random()::text || clock_timestamp()::text || random()::text)`,
  `UPDATE codes SET url_token = md5(random()::text || clock_timestamp()::text || id::text)
   WHERE url_token IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS codes_url_token ON codes (url_token)`,

  // ── the door ───────────────────────────────────────────────────────────
  // What the ticket's QR code carries. Its own token, never url_token or the
  // code: both of those open the guest's screen (board, invitations, the
  // address), and a QR gets screenshotted and passed round. This one opens
  // nothing — it only means something to door staff, behind their login.
  // Defaulted and backfilled the same way as url_token above.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS door_token TEXT`,
  `ALTER TABLE codes ALTER COLUMN door_token
     SET DEFAULT substr(md5(random()::text || clock_timestamp()::text || random()::text), 1, 16)`,
  `UPDATE codes SET door_token = substr(md5(random()::text || clock_timestamp()::text || id::text), 1, 16)
   WHERE door_token IS NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS codes_door_token ON codes (door_token)`,
  // When the door scanned them in. One stamp, set once: a second scan of the
  // same ticket is told when the first one was, which is how a screenshot
  // handed to a friend gets caught.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS checked_in_at TIMESTAMPTZ`,
  // The door password set from /admin, hashed (lib/adminAuth.ts). One row at
  // most. Its own table, not a settings column: settings travel to guests'
  // browsers, and this never leaves the server.
  `CREATE TABLE IF NOT EXISTS door_access (
    id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    pass_hash TEXT NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  // Phones that have a ticket in Apple Wallet. Wallet reports a pass to the
  // pass's web service when it is added and again when it is deleted
  // (lib/walletService.ts), which is how the ticket card can say it's in.
  // Goes with its code: a purge takes these rows along.
  `CREATE TABLE IF NOT EXISTS wallet_passes (
    door_token TEXT NOT NULL REFERENCES codes (door_token) ON DELETE CASCADE ON UPDATE CASCADE,
    device_id TEXT NOT NULL,
    push_token TEXT NOT NULL DEFAULT '',
    added_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (door_token, device_id)
  )`,
  // When what this phone's copy of the pass shows last changed: Wallet asks
  // "what changed since…" after a push, and gets the passes newer than that
  // (lib/walletUpdates.ts).
  `ALTER TABLE wallet_passes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`,
  // A ticket's Google Wallet pass, recorded when the save link is handed out,
  // so it can be updated afterwards (lib/googleLive.ts).
  `CREATE TABLE IF NOT EXISTS google_passes (
    door_token TEXT PRIMARY KEY REFERENCES codes (door_token) ON DELETE CASCADE ON UPDATE CASCADE,
    object_id TEXT NOT NULL,
    class_id TEXT NOT NULL,
    origin TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  // One row: the address alert and the last push, for the admin and so the
  // drop alert goes out once. drop_alerted holds the ADDR DROP time it went
  // out for, so moving the drop arms it again.
  `CREATE TABLE IF NOT EXISTS wallet_state (
    id INT PRIMARY KEY CHECK (id = 1),
    drop_alerted TEXT NOT NULL DEFAULT '',
    drop_alerted_at TIMESTAMPTZ,
    demo_alert_at TIMESTAMPTZ,
    pushed_at TIMESTAMPTZ,
    pushed_to INT NOT NULL DEFAULT 0
  )`,
  `INSERT INTO wallet_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING`,

  // ── expiry ─────────────────────────────────────────────────────────────
  // A code nobody passes on is worth less than one back in the inviter's hands:
  // a deadline is what gets it sent tonight instead of sitting in a text. When
  // it lapses the slot frees exactly as a decline frees it, so the reissue path
  // and the codes_issuer_slot_live index below need no special case.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS code_expires_at TIMESTAMPTZ`,
  // Same pressure applied to the seat itself: the spot is not held until it is
  // paid for. Set when a node accepts, cleared when the ticket lands.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS node_expires_at TIMESTAMPTZ`,
  // When the inviter was asked to nudge whoever this invitation is for
  // (lib/nudge.ts), and the address last mailed to this seat
  // (lib/addressMail.ts), so neither goes out twice.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS nudged_at TIMESTAMPTZ`,
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS address_mailed TEXT`,
  // When this guest saw their chain colour on the site. Their mail carries
  // it only after that (lib/mailPersonal.ts).
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS revealed_at TIMESTAMPTZ`,
  // When to mail the inviter that this declined invitation came back, if no
  // text has told them by then (lib/backMail.ts).
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS mail_back_due TIMESTAMPTZ`,
  `CREATE INDEX IF NOT EXISTS codes_expiry_sweep
     ON codes (status, ticket_status, code_expires_at, node_expires_at)`,

  // ── event settings, editable from the admin console ────────────────────
  `CREATE TABLE IF NOT EXISTS settings (
    id INT PRIMARY KEY,
    edition TEXT NOT NULL,
    event_date TEXT NOT NULL,
    event_time TEXT NOT NULL,
    hood TEXT NOT NULL,
    ig_handle TEXT NOT NULL,
    ig_url TEXT NOT NULL
  )`,
  [
    `INSERT INTO settings (id, edition, event_date, event_time, hood, ig_handle, ig_url)
     VALUES (1, $1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`,
    [
      DEFAULTS.edition,
      DEFAULTS.eventDate,
      DEFAULTS.eventTime,
      DEFAULTS.hood,
      DEFAULTS.igHandle,
      DEFAULTS.igUrl,
    ],
  ],
  // Machine datetimes for the calendar file. Added after the CREATE above,
  // since ALTER on a table that does not exist yet aborts the whole schema.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS starts_at TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS ends_at TEXT NOT NULL DEFAULT ''`,
  [
    `UPDATE settings SET starts_at = $1, ends_at = $2
     WHERE id = 1 AND starts_at = '' AND ends_at = ''`,
    [DEFAULTS.startsAt, DEFAULTS.endsAt],
  ],
  // Where a ticket is bought. Blank is the switch that turns the whole step
  // off, which is why it is not subject to the non-empty rule the other copy
  // fields follow. Set but with no Stripe keys present, the terminal links out
  // to it; with keys, it is the fallback the admin can always fall back to.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS ticket_url TEXT NOT NULL DEFAULT ''`,

  // What the ticket actually costs, in cents, because `cover` is display copy
  // ("NONE", "$20 // $25 AT DOOR") and cannot be charged. 0 means nothing is
  // being charged here even if a URL is set.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS ticket_price INT NOT NULL DEFAULT 0`,
  // The camera add-on's price, in cents. 0 takes it off sale. Offered only
  // where a ticket is being sold through the card form here.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS camera_price INT NOT NULL
     DEFAULT ${Math.max(0, Math.floor(DEFAULTS.cameraPrice))}`,
  // The organiser's side of the money, for the admin page's arithmetic only:
  // their percentage of what is left once Stripe and the venue's first cut
  // (cents) are paid. Never charged, never shown to a guest.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS split_pct INT NOT NULL DEFAULT 50`,
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_first INT NOT NULL DEFAULT 35000`,
  // Guests pay Stripe's card fee on top of their ticket (and camera) at
  // checkout, so neither the venue nor the organiser pays it. Off: as before,
  // the fee comes out of the takings.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS pass_card_fee BOOLEAN NOT NULL DEFAULT false`,

  // The venue's Stripe account, when tickets are sold through Connect (see
  // lib/connect.ts). One per mode, because a test key and a live key see
  // different accounts: switching keys must never point a charge at an
  // account from the other side. Blank: no venue, charges go to the
  // platform's own account as before. `ready` is the cached answer to "can
  // it take card payments yet", refreshed from Stripe by /admin, the
  // onboarding return link and account webhooks — never guessed.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_account_test TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_account_live TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_ready_test BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_ready_live BOOLEAN NOT NULL DEFAULT FALSE`,
  // Application fees already handed back to the venue by SETTLE VENUE, in
  // cents, per mode. Settling twice refunds only the difference.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_settled_test INT NOT NULL DEFAULT 0`,
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS venue_settled_live INT NOT NULL DEFAULT 0`,

  // The address, and when it stops being a secret. Blank address means there
  // is nothing to release; blank time means it is written down but not out
  // yet. Kept apart from `hood` deliberately — the neighbourhood is shown to
  // anyone holding a code, and this is not.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS address_at TEXT NOT NULL DEFAULT ''`,

  // Door terms. An existing row takes today's wording (NONE / BYOB), so the
  // deploy changes nothing guests see until you edit them. Blank is refused by
  // updateSettings, so only a never-set row matches the UPDATEs.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS cover TEXT NOT NULL DEFAULT ''`,
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS bar TEXT NOT NULL DEFAULT ''`,
  [`UPDATE settings SET cover = $1 WHERE id = 1 AND cover = ''`, [DEFAULTS.cover]],
  [`UPDATE settings SET bar = $1 WHERE id = 1 AND bar = ''`, [DEFAULTS.bar]],

  // How few spots must be left before guests are told the number. An existing
  // row takes the default too, so from this deploy a mostly-empty room stops
  // saying how empty it is. Edited at /admin as SHOW LEFT.
  `ALTER TABLE settings ADD COLUMN IF NOT EXISTS spots_shown_at INT NOT NULL
     DEFAULT ${Math.max(0, Math.floor(DEFAULTS.spotsShownAt))}`,

  // The link a guest who declined texts back to their inviter carries this
  // (/back?t=…). It opens that one returned invitation and nothing else —
  // no address, no ticket, no other invite — since the guest who sent it
  // holds it too. Picked by their browser and stored with the decline.
  `ALTER TABLE codes ADD COLUMN IF NOT EXISTS back_token TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS codes_back_token ON codes (back_token)`,

  `CREATE TABLE IF NOT EXISTS attempts (
    id SERIAL PRIMARY KEY,
    ip TEXT NOT NULL,
    ts TIMESTAMPTZ NOT NULL DEFAULT now()
  )`,
  `CREATE INDEX IF NOT EXISTS attempts_ip_ts ON attempts (ip, ts)`,
];

// Cache across hot reloads (dev) and across invocations (serverless warm starts).
const g = globalThis as unknown as {
  __hl_pglite?: Promise<import('@electric-sql/pglite').PGlite>;
  __hl_schema_ready?: Promise<void>;
};

async function rawQuery(text: string, params: unknown[] = []): Promise<Row[]> {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { neon } = await import('@neondatabase/serverless');
    const sql = neon(url);
    return (await sql.query(text, params)) as Row[];
  }
  if (!g.__hl_pglite) {
    g.__hl_pglite = (async () => {
      const { PGlite } = await import('@electric-sql/pglite');
      // The test suite sets PGLITE_DATA_DIR=memory so each run starts on a
      // clean database and leaves nothing behind in .data/. Unset — which is
      // every real run, dev included — it is the on-disk database as before.
      const dir = process.env.PGLITE_DATA_DIR ?? '.data/pglite';
      if (dir === 'memory') return new PGlite();
      const { mkdirSync } = await import('fs');
      mkdirSync('.data', { recursive: true });
      return new PGlite(dir);
    })();
  }
  const db = await g.__hl_pglite;
  return (await db.query(text, params)).rows as Row[];
}

/**
 * A fingerprint of SCHEMA exactly as this build would run it — the statements
 * and the values bound into them (palette, renames, defaults) — so any change
 * to what would run gives a new one.
 */
const SCHEMA_ID = createHash('sha256').update(JSON.stringify(SCHEMA)).digest('hex').slice(0, 16);

/**
 * Whether this exact SCHEMA has already been run against this database.
 *
 * Running it costs one round trip per statement — seventy-odd, one after the
 * other — and a serverless instance runs it on its first request. Every route
 * is its own function, so after a deploy or a few idle minutes the ticket desk
 * was often the request that paid for all of it, while a guest watched
 * OPENING THE TICKET DESK. Every statement is idempotent and only ever fills
 * what is missing, so once a version has run, running it again changes
 * nothing: one lookup stands in for the lot. A new SCHEMA (a deploy that
 * changes it) has a new fingerprint and runs in full once.
 *
 * A database with no record table yet (first boot, or one wiped down to
 * nothing) reads as not applied, which is the safe answer.
 */
async function schemaApplied(): Promise<boolean> {
  try {
    const rows = await rawQuery(`SELECT 1 FROM schema_applied WHERE id = $1`, [SCHEMA_ID]);
    return rows.length > 0;
  } catch {
    return false;
  }
}

/**
 * Postgres codes for "someone else created it first": a duplicate table,
 * column or object, or the unique violation in its own catalog that CREATE
 * ... IF NOT EXISTS throws when two sessions create the same new name at once.
 */
const RACE_CODES = new Set(['23505', '42P07', '42701', '42710']);

/**
 * Runs one schema statement, and once more if it lost a race to create
 * something.
 *
 * A deploy wakes several instances at the same moment, and each runs the
 * schema. IF NOT EXISTS is no guard between them: Postgres checks for the
 * name, both see nothing, and the second create fails on the catalog — which
 * is what took down a page load straight after the deploy that added
 * schema_applied. By the time that error comes back the other session's
 * create has committed, so running the statement again finds the thing there
 * and does nothing. Any other error, or a second failure, is a real one and
 * is thrown.
 */
export async function retryLostRace<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (e) {
    const code = (e as { code?: unknown } | null)?.code;
    if (typeof code !== 'string' || !RACE_CODES.has(code)) throw e;
    return run();
  }
}

async function ensureSchema(): Promise<void> {
  if (!g.__hl_schema_ready) {
    g.__hl_schema_ready = (async () => {
      if (await schemaApplied()) return;
      for (const stmt of SCHEMA) {
        if (typeof stmt === 'string') await retryLostRace(() => rawQuery(stmt));
        else await retryLostRace(() => rawQuery(stmt[0], stmt[1]));
      }
      // Written only once every statement has gone through: a run that fails
      // halfway records nothing, and the next instance runs it all again.
      await retryLostRace(() =>
        rawQuery(
          `CREATE TABLE IF NOT EXISTS schema_applied (
             id TEXT PRIMARY KEY,
             applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
           )`
        )
      );
      await rawQuery(
        `INSERT INTO schema_applied (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`,
        [SCHEMA_ID]
      );
    })().catch((e) => {
      g.__hl_schema_ready = undefined; // allow retry on next request
      throw e;
    });
  }
  return g.__hl_schema_ready;
}

/** Run a parameterized query; schema is created on first use. */
export async function q(text: string, params: unknown[] = []): Promise<Row[]> {
  await ensureSchema();
  return rawQuery(text, params);
}
