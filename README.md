# hyperlink.nyc

Invite-only event site for HYPERLINK — a terminal-styled, viral-invite-chain
RSVP system. Every accepted guest mints two new invite codes, one per slot.
Capacity is enforced atomically in Postgres.

## How it works

- Guests open a share link (`hyperlink.rsvp/?c=CODE`) or type a code.
- Valid code → invitation reveal → ACCEPT or DECLINE (declining burns the code).
- Accepting puts their name on the door and mints **two** fresh codes to pass
  on, shown together on one board with a share button each. Seeds included.
- Each invitation lives in a numbered **slot** (1 or 2) and has its own
  status. A decline burns that code and frees its slot; the inviter can mint
  **one** replacement into that slot and no more. An invitation nobody opens
  within `CODE_TTL_HOURS` expires and frees its slot the same way, and the
  inviter is mailed their link back to it (`lib/expiry.ts`). A unique index on
  `(issuer_id, slot)` over live rows is what guarantees nobody ever holds
  more live invitations than they have slots.
- A ticket tier can come with **extra invitations** (slots 3 and up), minted
  once that ticket is paid — see `grantBonusInvites()` in `lib/invites.ts`.
- The guest who takes the final seat mints nothing — the chain ends there.
- At capacity, all unused codes are killed and the site shows a sealed state.
- The closing reveal shows the guest's chain colour (their wristband) with
  their full name under it, then their **ticket**: Add to Apple / Google
  Wallet first (once keys are set), with the same QR to save to Photos as the
  backup. The door scans it at `/door` and
  gets the wristband colour full-screen — no list to search. See RUNBOOK →
  At the door.

### Where the rules live

| Rule | Where |
|---|---|
| How many invitations a guest gets | `invitesFor()` in `lib/invites.ts` — the single gate. Put a purchase check here. |
| How many, in SQL (accept is one atomic statement) | `INVITE_COUNT_SQL`, same file. A test asserts the two agree. |
| Never more live invitations than slots (2, plus up to 2 a paid tier adds) | `codes_issuer_slot_live` unique index, `lib/db.ts` |
| Capacity | `event_state.capacity`, edited at `/admin` |
| What counts as a handle, and as "no Instagram" (`none`, `n/a` …) | `normalizeInstagram()` / `looksLikeNoInstagram()` in `lib/instagram.ts`. A guest can go without; see RUNBOOK → Guests with no Instagram. |
| What the ticket QR carries | `hyperlink.rsvp/d/<door_token>` — `lib/doorToken.ts`. Never the code, which would let whoever photographs it into the guest's session. |
| Who the door lets in, and a second scan | `checkIn()` in `lib/door.ts`: one conditional UPDATE, so two phones scanning the same ticket get one IN and one ALREADY IN. |
| When guests are told how many spots are left | `spotsLeftShown()` in `app/cards.ts`, against SHOW LEFT at `/admin`. Display only. The capacity is shown to guests only beside that count. |

## Stack

- **Next.js 15** (App Router, TypeScript) — one deployable unit on Vercel.
- **Postgres** — [Neon](https://neon.tech) free tier in production;
  [PGlite](https://pglite.dev) (embedded Postgres, zero install) locally.
  The same SQL runs in both.
- No ORM. The critical accept path is a single atomic SQL statement
  (`lib/invites.ts`) so double-submits and capacity races can't oversell.

## Live deployment

| | |
|---|---|
| Site | https://hyperlink.rsvp |
| Admin | https://hyperlink.rsvp/admin |
| Vercel project | `hyperlinknyc1/hyperlink-invite` |
| Database | Neon `neon-pink-desert`, attached via Vercel marketplace |

`DATABASE_URL` is injected by the Neon integration — it is not stored in
this repo or in any local file.

## Local development

```bash
npm install
npm run dev        # http://localhost:3000  (admin at /admin)
```

No database setup needed — a local Postgres lives in `.data/` (gitignored).
Delete `.data/` to reset everything.

**Local never touches the live guest list.** `.env.local` deliberately has no
`DATABASE_URL`, so `npm run dev` always uses the isolated local database.
Don't add one; if you need production data, see the operator script below.

Secrets live in `.env.local` (gitignored — see `.env.example`):

| Var | Meaning |
|---|---|
| `ADMIN_PASSWORD` | Password for `/admin` (opens `/door` too) |
| `SESSION_SECRET` | Signs the admin and door cookies and the ticket links (`openssl rand -hex 32`) |
| `DOOR_PASSWORD` | Optional. Opens `/door` only, never `/admin`. Simpler: set it in `/admin` → DOOR PASSWORD, which replaces this and can be changed on the night |
| `APPLE_PASS_*`, `APPLE_TEAM_ID`, `APPLE_WWDR_CERT` | Optional. Turns on **Add to Apple Wallet** — see RUNBOOK → Wallet passes |
| `GOOGLE_WALLET_ISSUER_ID`, `GOOGLE_WALLET_SERVICE_ACCOUNT` | Optional. Turns on **Add to Google Wallet** — same section |

## Operator script (production data)

```bash
vercel env pull .env.production.local --environment=production
npx tsx scripts/admin-sql.ts inspect     # list every code + guest
rm .env.production.local                 # don't leave creds lying around
```

`reset` wipes every code and captured email; it refuses unless you pass
`--yes-wipe-everything`.

## Tests

```bash
npm test
```

Runs against an in-memory PGlite, so no Docker, no Neon, nothing to set up.
Covers accept, decline, reissue, double taps, reused codes and the last-spot
race.

A caveat worth knowing: PGlite runs in-process and serialises queries, so the
race tests prove the conditional-update guard holds against committed state —
they do not exercise true multi-connection concurrency. The guard itself is
one SQL statement, which is what makes that sound. To confirm the tests have
teeth, delete `AND e.accepted_count < e.capacity` from the accept statement
and watch both race tests fail.

## Configuration

Event copy, capacity and the demo room's size are edited at `/admin` and live
in the database — `lib/defaults.ts` only seeds them on first run.

[lib/config.ts](lib/config.ts) holds what changes only if the mechanics do:
`INVITES_PER_GUEST`, code format, rate limits and the chain palette.

### Optional: getting told when someone declines

A decline, or an invitation that runs out unopened, frees a slot the inviter
may not know about. Set either of these and the server pushes you a note
(never the guest — see `lib/notify.ts`):

| Var | Meaning |
|---|---|
| `NTFY_TOPIC` | Push to your phone via ntfy.sh. No account. The topic name is the only secret, so make it long and random. |
| `NOTIFY_EMAIL` | Email instead, for a paper trail (needs Gmail or Resend below). |

With neither set, nothing is sent and `/admin` → FREE SLOTS is the worklist.

### Optional: emailing guests

Set `GMAIL_USER` and `GMAIL_APP_PASSWORD` (a Google app password), or
`RESEND_API_KEY` and `GUEST_MAIL_FROM`. Gmail wins when both are set. See
RUNBOOK → Email.

## Seeding codes

- **Admin UI (easiest):** log into `/admin`, pick a **SEED COLOR**, set
  **HOW MANY** (up to 20), tap `[+ MINT …]`. One press mints them all in that
  colour; picking a colour that already has seeds adds to its group.
- **CLI:** `npm run seed -- 6` (targets Neon if `DATABASE_URL` is set,
  otherwise the local DB — don't run the CLI locally while `npm run dev`
  is running; PGlite allows one process at a time).

## Redeploying

Pushing to `main` on GitHub auto-deploys. Or from this directory:

```bash
vercel deploy --prod
```

The database schema creates itself on first request — no migration step.

## The domain

`hyperlink.rsvp`, bought through Vercel and attached to the `hyperlink-nyc`
project. Vercel runs its DNS and certificate. `hyperlink-invite.vercel.app`
still serves the same site. `hyperlink.nyc` belongs to another site; here
it is only the Instagram handle.

Share links, emails, calendar events and passes take their address from the
request, so they carry whichever one the site was opened on. The link preview
takes the project's production domain, read when the site is deployed.

Before selling tickets, point the Stripe webhook at `hyperlink.rsvp` (mail
sent from it carries that address) and verify the domain for Apple Pay.

## Night-of operations

See [RUNBOOK.md](RUNBOOK.md).
