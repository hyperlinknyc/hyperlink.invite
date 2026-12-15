# HYPERLINK — party runbook

Plain-English guide for running the invite chain and the night itself.
Everything happens at the admin console:

**https://hyperlink-invite.vercel.app/admin**
(becomes `hyperlink.nyc/admin` once the domain is attached)

The password is in your password manager — it is not in this repo.

## Before you send anything

1. Open `/admin`, log in.
2. Tap `[+ MINT SEED CODE]` 5–7 times. These are your root invites.
3. Send each seed code (or the link `hyperlink.nyc/?c=CODE`) to one
   person each, by DM. One code per person — that's the whole game.
   Each of them gets **two** invitations once they accept.

## While the chain grows

- The **INVITE CHAIN** tree shows who invited whom, live
  (■ accepted · × declined · † dead/killed · · unused).
- The counts line is your dashboard: `ACCEPTED n/40 · REMAINING · PENDING
  (codes out in the wild) · DECLINED · DEAD`.
- Someone sketchy holding a code? `[KILL]` next to their unused code
  makes it worthless. Killing can't be undone.
- Chain stalled? Mint another seed code and hand it to a connector.
- Declines are visible in the tree — you'll know who passed.
- Codes in the tree are tagged `·1` or `·2` for which of their inviter's two
  invitations they are. A declined code and its replacement share a number.

## Free slots (someone passed)

When an invitation is declined, that code is dead but the slot is not — the
inviter can mint **one** replacement, and they do it themselves on their own
invite screen. They will not know to unless you tell them.

- `/admin` → **FREE SLOTS** lists everyone owed a replacement, with their
  chain colour and who turned them down. `[COPY DM]` writes the message.
- Send it from the Instagram account. They already had to follow it, so it
  lands somewhere they'll see, and it reads as a person rather than a system.
- They reopen their invite link, tap `[GET A NEW CODE]`, and name someone new.
- If `NTFY_TOPIC` or `RESEND_API_KEY` is set (see README), you get pushed a
  note the moment it happens instead of having to check.

## Capacity

- Capacity is edited at `/admin` → EVENT SETTINGS. No deploy, no code change.
- When the last seat goes, every unused code dies automatically and the site
  shows a sealed "NODE CLOSED" state to everyone else. Nothing for you to do.
- Because every guest hands out two invitations, there are always more codes
  in the wild than seats. That is the design — the last seats are a race, and
  whoever loses is told the room sealed, not that their code was bad.
- A guest who takes the final seat mints nothing and is told the chain ends
  with them.

## Announcing the address

The site never shows the address. It tells every accepted guest to follow
**@hyperlink_nyc** and that the address drops via that account's broadcast
list. Day-of:

1. `/admin` → `[COPY ALL EMAILS]` (or `[EXPORT CSV]` for a spreadsheet).
2. Post the address + door time to the Instagram broadcast channel.
3. Optionally BCC the email list as backup — that's what it's for.

## Door list

`[EXPORT CSV]` gives you every accepted guest with email, chain position,
and who invited them — sort by `position` and that's your door list.

## If something breaks

- **Site down / weird:** Vercel dashboard → Deployments → redeploy the
  last good build. Data is safe in Neon; deploys don't touch it.
- **Wrong person got in:** `[REVOKE]` them in the door list. That frees the
  seat and kills both of their unused invitations; anyone they already
  brought in stays, on purpose.
- **Rate-limit lockout** (someone hammered codes from a shared IP, e.g.
  venue wifi): it clears itself after 10 minutes of quiet.
- **Start the live party over** (before the party only!) — `/admin` →
  bottom of the page → `[EXPORT CSV FIRST]`, then `[PURGE LIVE WORLD]` and
  type `PURGE LIVE` when asked. It erases every live code, guest and chain
  and puts the seat count back to zero; event settings and the demo world
  stay. There is no undo, and no credentials to pull.
- **Nuclear reset** (before the party only!) — wipes every code and email,
  demo world included:

  ```bash
  vercel env pull .env.production.local --environment=production
  npx tsx scripts/admin-sql.ts reset --yes-wipe-everything
  rm .env.production.local
  ```

  Then mint new seed codes in the admin console.

## What guests see if something goes wrong

Worth knowing so you can answer a confused DM:

- **"CARRIER FAULT. THE NODE DID NOT ANSWER."** — the site couldn't reach
  the database. Their code is untouched and still works. Tell them to wait
  a minute and re-enter it.
- **"KEY REJECTED / THE LINK IS DEAD"** — that code was genuinely used or
  burned already.
- **"CAPACITY REACHED / NODE CLOSED"** — the party is full. Every unused
  code died at that moment.
- **"ACCESS DENIED"** — the code doesn't exist. Usually a typo; the site
  ignores case, spaces, and dashes, so it's a real mismatch.

## Tickets

Set in `/admin → EVENT SETTINGS`:

- **TICKET URL** — blank turns the ticket step off entirely. Set it and the
  terminal shows a button that opens that page.
- **TICKET $** — the charge, in dollars (`20`, `20.00`, `0` for free). Stored
  as cents, because that is what Stripe charges in. `COVER` is display copy
  only and is never charged; keep the two in step.

### Testing the embedded form

```sh
# .env.local
STRIPE_SECRET_KEY=sk_test_...
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
```

```sh
stripe listen --forward-to localhost:3000/api/ticket/webhook
# paste the whsec_... it prints into STRIPE_WEBHOOK_SECRET, then restart
```

Run a guest through on a demo code and pay with `4242 4242 4242 4242`, any
future expiry, any CVC. `4000 0000 0000 9995` is a decline;
`4000 0025 0000 3155` forces 3D Secure. `/admin` should show the seat as paid.

Without `stripe listen`, the browser's own confirmation still settles the
ticket — the webhook is what covers a guest who closes the tab mid-payment.

### Going live

The keys decide which Stripe account is charged. Selling through the venue's
account means their keys here, or a Connect setup; until either exists, leave
the keys unset and point TICKET URL at whatever they already sell through.

### Apple Pay

Free on a hosted Stripe page, so link mode has it with no setup. The embedded
form needs the domain verified in the **selling** account's dashboard
(Settings → Payment methods → Apple Pay → add domain), which serves a file at
`/.well-known/apple-developer-merchantid-domain-association`. Note that Apple
Pay generally does not appear inside Instagram's in-app browser — a guest who
arrives from a story link will be typing a card, which is an argument for the
acceptance mail, since its link opens in their real browser.

## The credential

Six clips in `public/credential/`, one per chain colour: the mark holds the
brand green, then turns to that chain's colour — the same travel the accept
screen makes. A guest saves or shares it to their own story, which is how a
private account reaches anyone at all.

Regenerate after any palette change:

```sh
npx tsx scripts/credential-clips.ts     # needs rsvg-convert and ffmpeg
```

The colour path comes from `lib/oklch.ts` and the timings from `Logo.tsx`, so
the clip cannot drift from the screen. Six files rather than one per guest is
deliberate: burning a node number into video per guest would mean an ~80MB
ffmpeg binary bundled into a route, to render a number already on the screen
the guest is looking at.
