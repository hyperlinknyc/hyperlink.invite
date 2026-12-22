# HYPERLINK — party runbook

Plain-English guide for running the invite chain and the night itself.
Everything happens at the admin console:

**https://hyperlink-invite.vercel.app/admin**
(becomes `hyperlink.nyc/admin` once the domain is attached)

The password is in your password manager — it is not in this repo.

## Before you send anything

1. Open `/admin`, log in.
2. Pick a **SEED COLOR**, set **HOW MANY**, and tap `[+ MINT …]`. Every seed
   from one press gets that colour. These are your root invites.
3. Tap `[COPY ALL N LINKS]` under **JUST MINTED** to copy every link, one
   per line. Send each seed code (or the link `hyperlink.nyc/?c=CODE`) to one
   person each, by DM. One code per person — that's the whole game.
   Each of them gets **two** invitations once they accept.

### Colour groups

The colour is the wristband at the door, and everyone a seed brings in
inherits it. Several seeds can share one colour: that is a group, and the
whole group wears one wristband.

- The picker shows `×n` next to a colour that already has n seeds. Picking it
  turns the button into `[+ ADD n SEED CODES TO COLOR]`, and the line under
  the picker shows how many seeds, guests and open codes that group has.
- Left alone, the picker takes the next colour nobody holds, so a fresh
  press starts a new group.
- Once every colour has a group, nothing is minted until you pick one.
- **WRISTBANDS** counts guests in per colour, across all of a group's seeds.
- The **DEMO** section (`[SHOW]`) has the same picker, count and copy-all, for
  trying a group out on demo codes. Demo groups never touch the real guest list.

## While the chain grows

- The **INVITE CHAIN** tree shows who invited whom, live, one seed at a
  time under its colour line (`[-] ── GREEN · 5 IN · 5 OPEN`). Rows come in
  two kinds:
  - **A guest:** `■ #02 RYAN PARK ← ALEX #01`. Name first, then `←` the
    person whose invitation they came in on. A seed says `· SEED`.
  - **An invitation**, hanging under the guest who holds it:
    `· INVITE 2 → JO · OPEN`. Which of their invitations it is, `→` who it
    was meant for (`→ ?` until they name someone), and where it stands:
    `OPEN`, `DECLINED`, `EXPIRED`, `KILLED`. A turned-down one also says
    `REPLACED` (the new one sits right under it, same number) or
    `SLOT FREE` in amber (the same rows as FREE SLOTS).
- **Tap any row** for the whole line from the seed down
  (`SEED → ALEX STONE #01 → RYAN PARK #02 → INVITE 2 FOR JO`), its code, and
  for an open invitation `[COPY LINK] [COPY CODE] [AIM AT PHONE] [KILL]`.
  On a phone the codes are only shown here, so rows stay one line.
- **FIND** above the tree takes a name, a code, a pasted share link, an
  @handle or a phone number. It prints each match as that same line from the
  seed down and cuts the tree to just those people, everyone above them, and
  their own invitations. "Whose link is this?" — paste it. Tapping a name on
  the **DOOR LIST** does the same for that guest.
- The counts line is your dashboard: `ACCEPTED n/40 · REMAINING · PENDING
  (codes out in the wild) · DECLINED · DEAD`.
- Someone sketchy holding a code? Tap its row, then `[KILL]`: the code is
  worthless from then on. Killing can't be undone.
- Chain stalled? Mint another seed code and hand it to a connector. An
  unused seed keeps `[COPY LINK]` on its row, no tap needed.

### What a guest sees of their chain

On a first visit, a bar just above the card shows the guest's chain:
`··· RYAN · KERA · YOU · ? · ?`.

- **Above them:** the two nearest people, by first name and number (`#4`).
  Anyone further up is `···`. The first name is the one their inviter typed
  when sending it, or the first word of the name on the list for a seed.
- **Them:** until they accept, a clock over YOU counts down the time their
  code really has left (72 hours from when it was sent; a seed never runs
  out). Once they're in, their number shows instead.
- **Their two picks:** `YOUR PICK` until they name someone, then the name.
- **Spots:** nothing while plenty are left, then `n OF 200 SPOTS LEFT` once
  few are — see "What guests are told about spots" below.
- **No colour until the reveal.** The bar stays white and grey, so it never
  gives the chain's colour away. When the mark turns to the chain's colour
  on the last cards, the whole bar turns with it.

The first card after the code draws the same chain with names
(`··· ─ RYAN ─ KERA ─ [ YOU ]`), and the invitation says who sent it:
`KERA SAVED YOU A SPOT.`

## Free slots (someone passed)

When an invitation is declined, that code is dead but the slot is not — the
inviter can mint **one** replacement, and they do it themselves on their own
invite screen. They will not know to unless you tell them.

- `/admin` → **FREE SLOTS** lists everyone owed a replacement, with their
  chain colour and who turned them down. `[COPY DM]` writes the message.
- Send it from the Instagram account. They already had to follow it, so it
  lands somewhere they'll see, and it reads as a person rather than a system.
  A guest marked `NO IG (CHOSE)` on the door list has no account to DM: text
  or email them the same message instead.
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
- **Don't lower capacity to make the room look fuller.** Reaching it seals the
  room for real: every unused code dies, including ones already texted, and
  raising it again does not bring them back. Use SHOW LEFT (below) instead.

### What guests are told about spots

"194 OF 200 SPOTS LEFT" tells an early guest the room is empty, and so does
"GUEST 06 OF 200" — it's the same subtraction. So:

- **How many are left is said only once it's small** — at or under
  **SHOW LEFT** in `/admin` → EVENT SETTINGS (25 to start). Its note says
  whether guests see it right now.
- **The capacity only ever appears beside that count.** Early, it would do
  the subtraction; late, "18 OF 200" says the room is nearly full.
- **The invite text and link preview never give a headcount** ("it's a
  party — one room in east williamsburg."; the preview shows the
  neighbourhood alone). A text sent early sits on a phone for days.
- **While it's hidden:** the chain bar says only `YOUR CHAIN`, the plan card
  has no spots line, the trace card drops its `NETWORK … NODES ACTIVE` line,
  and a guest's own line is just `GUEST 06`.
- **Once it's showing:** `18 OF 200 SPOTS LEFT` on the bar,
  `CAPACITY: 200 // SPOTS OPEN: 18` on the plan card, the node count is back,
  and `GUEST 180 OF 200 — 20 SPOTS REMAIN BEHIND YOU`.
- Set it to the capacity or more to always show the count; 0 never shows it.
- It only changes what is shown. The real capacity, and when the room seals,
  are untouched.
- The demo world uses the same number. With DEMO CAP at 5 the count always
  shows there; raise DEMO CAP above SHOW LEFT to see the hidden version.

## Announcing the address

The site shows the address only to an accepted (and, with tickets on, paid)
guest, and only after ADDR DROP — see "The address" below. It tells every
accepted guest to follow **@hyperlink_nyc** and that the address drops via
that account's broadcast list; a guest with no Instagram is told to open
their own link instead. Day-of:

1. `/admin` → `[EXPORT CSV]` — the `email` column is the list.
2. Post the address + door time to the Instagram broadcast channel.
3. BCC the email list as backup — that's what it's for. Optional for
   everyone else, but **not for the guests with no Instagram**:
   `[COPY IG HANDLES]` lists them with their emails. The site already shows
   them the address at their own link once ADDR DROP passes, and their
   calendar event alerts them then if they saved it — but not everyone
   saves it, and not every calendar keeps the alert (see "Calendar file").
   The email is the one you know arrives.

## Door list

`[EXPORT CSV]` gives you every accepted guest with email, Instagram handle,
chain position, who invited them (`invited_by`, by name and seat number, and
`invited_as`, the name the invitation was sent to), and which ticket they
bought for how much
— sort by `position` and that's your door list. The `camera` column is filled
for everyone who bought a disposable camera with their ticket: hand them one
at the door. The admin door list marks them `+ CAMERA`, and its header says
how many cameras you need.

## Instagram follow requests

Every guest leaves their Instagram handle on the same card as their email
(pasting a profile link works too; it's cleaned to the bare handle). Guests
who accepted before this existed are asked for it the next time they enter
their code. When follow requests pile up:

- `/admin → [COPY IG HANDLES]` copies every handle, one `@handle` per line.
- The door list shows each guest's handle as a link to their profile, or
  `NO IG` if they never left one.

### Guests with no Instagram

The handle is asked for as the expected next answer, never as optional. The
prompt sells it first ("THE DJ AND THE ADDRESS DROP ON OUR PRIVATE ACCOUNT —
THIS LETS YOU IN."), and there is no visible way past it at the start.

- Only if the prompt sits empty for **5 seconds** does a small grey
  `NO ACCOUNT?` appear under it, and it goes again as soon as they type a
  letter. Most people with an account have started typing theirs by then
  and never see it. Typing something like `none`, `n/a` or
  `i don't have one` gets the same card straight away — they've said so.
- That card is a confirmation: `ARE YOU SURE YOU WANT TO OPT OUT OF
  INSTAGRAM?`, then that the DJ reveal and the night's photos are only
  posted on Instagram. It offers no other way to have an account and never
  suggests making one. The one lit button is `[ ADD MY HANDLE ]`. Going
  without is a grey `CONTINUE WITHOUT` under the note: open your invite
  link 48 hours before to see the address (once the ticket is paid, on a
  ticketed night), and the link is in the calendar invite.
- **Set ADDR DROP to 48 hours before, before the invites go out** — that
  card tells them 48 hours, and their calendar alert for the drop is
  written when they save the event. If they open their link early anyway,
  they're shown when it really drops (or that it isn't set yet) before
  anything else.
- It stays honest on purpose. Tell people there's no way in without an
  account and they type a stranger's handle to get past — that is how
  `@none` ended up on the list before.
- Going without still needs the email, read back once.
- Door list: `NO IG (CHOSE)` with their email, apart from plain `NO IG`
  (never asked, or left before answering). The CSV says `NONE` in the
  instagram column for them.
- `[COPY IG HANDLES]` lists them in their own block with emails — that's
  who to email the address to on the day (see "Announcing the address").
- Their last card swaps `>> OPEN INSTAGRAM <<` for `>> ADD TO CALENDAR <<`,
  and their calendar event says the address is at their link rather than
  telling them to follow.
- `none`, `na`, `x`, `idk` and the like are no longer accepted as handles.
  Before this, `none` went on the list as `@none`.

## Calendar file

The `>> ADD TO CALENDAR <<` file carries the guest's own entry code and their
link back in, in the event notes and on the reminder alert. Someone who
lost the text can open the calendar event and get back in from there. The
code is only written in for an accepted code; anything else gets the plain
file.

It has two alerts:

- **3 hours before the start** — "HYPERLINK tonight", with their code.
- **At ADDR DROP** — "the address is out", with their link (a guest with
  no Instagram is pointed at the link alone; everyone else at Instagram and
  the link; the plain file at Instagram). Only there once ADDR DROP is set
  and still to come.

Both are fixed when the guest saves the event. **Set ADDR DROP before the
invites go out:** anyone who saves the event before it's set gets no drop
alert, and moving it later doesn't move alerts already saved. Not every
calendar app keeps alerts from a downloaded file — Google Calendar
generally uses its own default reminders instead — so the day-of email
still matters.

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
  only and is never charged; keep the two in step. Ignored while ticket
  tiers are saved.

### Sliding scale (ticket tiers)

`/admin → TICKET TIERS`. Each guest picks one tier on the ticket card and
Stripe charges that tier's price. The price is always read on the server,
so a guest can't change what they're charged. `[LOAD SUGGESTED]` fills in:

| tier | price | short line | limit | waves | sponsors | extra invites |
|---|---|---|---|---|---|---|
| HONOR SYSTEM — NEEDS BASED | $5 | FOR ANYONE SHORT ON FUNDS · LIMITED | 30 | 10 at a time, next every 40 sold at $25+ | — | — |
| ACCESSIBILITY | $20 | THE SAME NIGHT, FOR A LITTLE LESS | 40 | 10 at a time, next every 30 sold at $25+ | — | — |
| SUGGESTED | $25 | COVERS YOUR NIGHT | none | — | — | — |
| BRING ONE MORE | $30 | EVERY 4 OF THESE OPENS A $5 SPOT | none | — | +1 HONOR spot every 4 paid | 1 |
| PAY IT FORWARD | $35 | EVERY 2 OF THESE OPENS A $5 SPOT | none | — | +1 HONOR spot every 2 paid | 2 |

The math behind the top two: a $5 place is $20 short of SUGGESTED, so it
takes 4 tickets that are $5 over ($30) or 2 that are $10 over ($35) to pay
for one. The extra invite costs nothing: the person it brings buys their own
ticket.

Edit names, prices, descriptions and limits, reorder with `[↑] [↓]`, then
`[SAVE TIERS]`. A blank limit means unlimited. Deleting every tier and
saving goes back to the single TICKET $ price.

Guests see every tier at once, as a list in this order (cheapest at the
top), with SUGGESTED picked to start — the middle of the scale, or the
nearest tier on sale to it. Each row shows the price, the name and the
**short line** (`SHORT LINE` in the editor, 40 characters at most), so the
whole scale can be compared without tapping anything. Tapping a row picks it
and opens its longer **description** in place of the short line;
`CONTINUE WITH $N` goes on to the card form. Keep the short line to what the
tier does, and leave extra invites out of both: the list adds `+1 INVITE`
(or `+2 INVITES`) itself, and drops it once the room is full. A limited tier says `LIMITED`
at the end of its description once picked; on its closed row only if the
short line says so (the preset does for $5, not for $20, whose line is too
long for it).
`[LOAD SUGGESTED]` over a saved set keeps each tier's sales with it,
matching rows by name, never by position.

- **Tiers need the card form** (Stripe keys set). In link mode the guest
  pays on someone else's page, which can't know which tier they chose, so
  the tiers are not shown there.
- **Limits count per world.** Demo purchases never use up live places.
- **A picked limited ticket is held for 20 minutes** while they pay; the
  card says so. If they leave without paying, the place goes back on sale.
  A paid place is never released, and revoking a guest frees theirs.
- **Sponsored spots.** Under a tier, `SPONSORS` picks another limited tier
  and `+1 SPOT EVERY n PAID` says how many paid tickets of this one open a
  place in it. With the preset, every 2 paid PAY IT FORWARD tickets, and
  every 4 paid BRING ONE MORE tickets, add one $5 HONOR place on top of its
  limit (two tiers can sponsor the same one; their places add up). Only paid tickets count, never holds, and
  each world counts its own. The guest card shows `<3 N SPOTS OPENED SO FAR`
  on the sponsoring tier once N is above zero. A tier can't sponsor itself,
  the target must have a limit, and sponsorship can't go round in a circle.
- **Extra invites.** `EXTRA INVITES` under a tier (0–2, blank is none) is
  how many more invitations a guest gets once that ticket is **paid**. The
  tier's row on the list shows `+1 INVITE`, the order summary above PAY lists
  `ONE MORE INVITE · INCLUDED`, and straight after the paid card the guest
  is handed the extra invitation to name and send, the same way as their
  first two, before the closing cards. The done card then says
  `ALL THREE INVITATIONS ARE OUT.` A guest who paid and left before sending
  it is handed it again when they come back on the same phone. (On another
  device a paid guest is shown the address, not their invitations.)
  - It's minted once, whichever way the payment is confirmed (browser,
    webhook or reload), and only after the money has gone through.
  - **Not in a full room.** Once capacity is reached there is nobody left
    to invite, so no tier offers it and nothing is minted.
  - It's an ordinary invitation from there: it expires like the others, a
    decline frees it for one replacement, and it shows in the door list's
    chain like any other.
  - What a guest was promised is fixed when they open the card form, so
    editing the tier afterwards doesn't take it away from someone mid-payment.
- **Waves.** `WAVES OF n · NEXT EVERY m SOLD AT $25+` releases a limited
  tier a bit at a time: n places open at the start, and n more each time
  another m tickets are paid for at full price or more, up to the limit. So a
  guest arriving late still finds a cheap ticket, instead of the first hour
  taking them all. Leave both blank to open the whole limit at once.
  - **Only full-price tickets open waves.** "Full price" is the cheapest tier
    with no limit — SUGGESTED, $25, with the suggested set — so $25, $30 and
    $35 tickets count, and $5 and $20 ones don't: the cheap tiers open as the
    room fills with people paying the full price, never with each other. (If
    every tier has a limit there's no full price, and every ticket counts.)
  - With the suggested set, the second and third $5 waves open at 40 and 80
    tickets paid at $25 or more, and the $20 ones at 30, 60 and 90. A full
    room has at least 130 of those, so every wave is out by then.
  - The admin line under each tier shows what's open now, how much of the
    limit is out, and how many full-price tickets the next wave needs.
- **If the open number falls** (a refund or a revoked guest means fewer
  paid full-price tickets, so fewer waves or sponsored places), nobody who
  already holds or paid for a place loses it. New guests just can't take
  one until the number is back above what's taken.
- **Guests never see counts.** A limited tier says `LIMITED`. One with
  nothing open now that a later wave or sponsor can still add to says
  `MORE SOON` and can't be picked. `SOLD OUT` only appears when the full
  limit is taken and nothing sponsors it. `/admin` still shows the real
  numbers. (Why: "40 LEFT" tells people there's plenty, and "2 LEFT" sets off
  a rush on the cheap tickets from people who don't need them.)
- **Picking never buys anything.** Tapping a row only picks it; the guest
  still presses `CONTINUE WITH $N`, sees the order summary and pays. **The
  list starts with the middle tier of your list picked** (SUGGESTED with the
  suggested set), so put the price you want people to start from in the
  middle.
- **A sold-out or MORE SOON tier stays on the list**, greyed out (a sold-out
  price struck through) and not pickable, so guests can see the whole scale.
  If someone takes the last place while another guest is choosing, the
  second guest is told and the tiers refresh.
- **The worst-case floor** under the editor assumes every seat at CAPACITY
  buys the cheapest ticket still available, with full limits. It shows gross,
  Stripe fees (2.9% + 30¢ per ticket) and net. Below it, `YOUR SHARE %` and
  `AFTER VENUE FIRST $` (default 50% and $350) give
  `YOURS = (NET − venue first) × share`, with the same sum against gross next
  to it. Both are saved, and they come back after a reload. With the preset at 200
  seats: $4,200 gross, ~$4,018 net, so **~$1,834 is yours** at 50% after the
  venue's $350. Waves, sponsorship and extra invites don't change that: in a
  full room every wave is out, a sponsored $5 place is paid for by the
  tickets that opened it, and an extra invite only brings another paying
  guest into the same 200 seats. Real takings only go up from there.

### Disposable camera add-on

`/admin → CAMERA $` (default `15`). House cameras are free for everyone on
the night; this is for guests who want one to take home. Above the card
fields at checkout, they can tick **ADD A DISPOSABLE CAMERA**. It's off until
they tick it. Just above PAY, a **YOUR ORDER** summary lists the ticket (and
its tier), the camera if ticked, the total and where the receipt goes, and the
PAY button shows that same total. They pay once: the camera goes on
the same Stripe charge as the ticket, and the receipt reads
`HYPERLINK — <TIER> $20 + DISPOSABLE CAMERA $15` (and `+ CARD PROCESSING FEE $1.36`
when guests pay it). The venue's dashboard shows the same line on each payment,
so it can see which sales carried a camera.

- **`0` takes it off sale.** Do that the moment you run out of cameras: there
  is no stock limit, so the site keeps selling until you stop it.
- **Embedded checkout only.** With TICKET URL linking out to another seller,
  the camera isn't offered. Add it on that seller's page if you want it there.
- **It stays out of the ticket money.** `ticket_amount`, the door take and the
  venue split above count tickets only. The camera money is in its own
  `camera` column in the export.

### Card fee: guests can pay it

`/admin → CARD FEE`, under the event settings. Off (`[TAKINGS PAY IT]`, the
default), Stripe's 2.9% + 30¢ comes out of the ticket money as before. Tap it
to `[GUESTS PAY IT]` and every order gets a **CARD PROCESSING FEE** on top, just
enough that Stripe's cut leaves the ticket and camera whole: $15 → $15.76,
$20 → $20.91, $20 + a $15 camera → $36.36. Nobody else pays Stripe anything,
and the split is taken from the whole ticket price.

- **Every price guests see includes it.** The tier list says PRICES INCLUDE
  THE CARD PROCESSING FEE and shows $20.91, not "$20 + fee"; the camera shows
  what it adds; YOUR ORDER breaks it out on its own line above the total.
  Live-event tickets have to be advertised at their total price, so if your
  COVER line (or a flyer) quotes a price, quote the one with the fee in it.
- **It works out per ticket.** The fee is stored apart from the ticket and
  camera (`card_fee` in the export), so flipping the switch mid-sale is safe:
  tickets already sold keep the arithmetic they were sold with, and SETTLE
  VENUE reads each one that way.
- **US cards only, exactly.** A card from abroad costs Stripe another
  1.5% or so, which still comes out of the venue's side. Rare at a party.
- **A full refund gives the fee back too,** so on a refunded ticket the venue
  is still out Stripe's processing fee (Stripe keeps it on any refund).

### Testing the embedded form

```sh
# .env.local
STRIPE_SECRET_KEY=sk_test_...
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_...
```

```sh
stripe listen --forward-to localhost:3000/api/ticket/webhook \
  --forward-connect-to localhost:3000/api/ticket/webhook
# paste the whsec_... it prints into STRIPE_WEBHOOK_SECRET, then restart
# (--forward-connect-to brings the venue account's events too; one secret
#  covers both locally)
```

Run a guest through on a demo code and pay with `4242 4242 4242 4242`, any
future expiry, any CVC. `4000 0000 0000 9995` is a decline;
`4000 0025 0000 3155` forces 3D Secure. `/admin` should show the seat as paid.

Without `stripe listen`, the browser's own confirmation still settles the
ticket — the webhook is what covers a guest who closes the tab mid-payment.

### Selling through the venue's account (Connect)

The venue can be the seller: the guest's money lands in the venue's own
Stripe account, its name is on their statement and receipt, and it handles
refunds and disputes in its own dashboard. Your split comes back on every
charge as an **application fee**. Stripe — not you — is on the hook if the
venue's balance ever goes negative. The full reasoning is in
`connect-recommend-plan.md`.

**Once, on your own Stripe account:** Dashboard → Connect → get started, and
fill in the platform profile. Turn on Radar for Platforms.

**Per venue, at `/admin → VENUE`:**

1. Type the venue's name and email → `[+ CONNECT VENUE]`. The onboarding link
   is copied; send it to the venue. They verify their business with Stripe,
   on Stripe's pages. Expired link? `[COPY ONBOARDING LINK]` makes a fresh one
   (and the old one refreshes itself when they open it).
2. Until Stripe switches on **CARD PAYMENTS**, the panel says NOT READY and the
   ticket step behaves as if there were no keys: TICKET URL if set, otherwise
   no ticket step. Nobody can get halfway through paying an account that
   cannot take the money. `[CHECK STATUS]` asks Stripe again; the venue's
   return from onboarding and the `account.updated` webhook do it on their own.
3. `[REGISTER]` the site's domain under APPLE PAY DOMAIN (see Apple Pay below).
4. Once READY, every ticket charges the venue's account.

**The fee on each charge** is `split% × (ticket − Stripe's 2.9% + 30¢)` plus
the camera price less its 2.9% — YOUR SHARE % from the tier editor, worked
out on the server like the price. Stripe's processing fee is the venue's.
With CARD FEE on `[GUESTS PAY IT]` the guest covers Stripe's fee, so it is
`split% × ticket` plus the whole camera, and the venue keeps the rest of the
ticket untouched.

**After the night: `[SETTLE VENUE $…]`.** Every ticket carried the plain
split, but the deal gives the venue its first `AFTER VENUE FIRST $` before
the split. SETTLE hands the difference back (split% of that first cut, so
$175 on the defaults) by refunding application fees to the venue. The panel
shows the arithmetic before you press it, settling twice only sends what is
still due, and what you keep afterwards equals the floor estimate's YOURS
formula on the real takings.

- **Refunds: use `[REFUND]` on the door list.** It gives the guest back the
  whole charge (ticket and camera) from the venue's account, and hands your
  fee on it back to the venue in the same step. Nobody pays for the other:
  the venue is out only Stripe's processing fee, which Stripe keeps on any
  refund. If SETTLE had already handed part of that fee back, the panel's
  settled figure drops by that part, and the next SETTLE takes the first cut
  from the tickets still sold.
- **If the venue refunds from its own dashboard,** the guest is refunded but
  your fee stays with you (tested: on a $30 sale the venue paid back $30 and
  you kept $16.77). The guest shows `REFUNDED [RETURN FEE]`; press it to hand
  the fee back. Either way the ticket turns from `paid` to `refunded`: their
  address is no longer released and the tier stops counting the sale. The
  guest stays on the list — `[REMOVE]` them if they should go — and can buy
  again from their own link. Pressing `[REFUND]` or `[RETURN FEE]` twice never
  moves money twice. The door list shows the live party only, so in test mode
  these run against the API, not from the panel.
- **Test first.** With test keys the whole flow runs in the demo world: a test
  venue account, Stripe's test onboarding (use their test data), test cards,
  settlement. Test and live venues are stored separately, so switching keys
  never points a charge at an account from the other side.
- **Next edition, new venue:** `[DISCONNECT VENUE]` (their Stripe account is
  kept), then connect the new one.

**Webhooks in production:** two endpoints in Stripe (Developers → Webhooks),
both at `https://<site>/api/ticket/webhook`:

| Endpoint | Listens to | Events | Secret |
|---|---|---|---|
| Your account | your account | `payment_intent.succeeded`, `charge.refunded` | `STRIPE_WEBHOOK_SECRET` |
| Connected accounts | connected accounts | `payment_intent.succeeded`, `charge.refunded`, `account.updated` | `STRIPE_CONNECT_WEBHOOK_SECRET` |

**A restricted key for live** (`rk_live_…`, Developers → API keys → create
restricted key), instead of the full secret key, with write access to:
PaymentIntents, Connect (accounts and account links), Payment Method Domains
and Application Fees; read access to everything else it touches. Paste it as
`STRIPE_SECRET_KEY`, then run one test-mode sale, onboarding link and settle
with the matching `rk_test_…` key first: a missing permission shows up as a
Stripe error naming it.

### Going live

The keys are your platform account's. With a venue connected and READY,
tickets charge the venue's account; with none connected they charge yours.
Until the venue is ready, point TICKET URL at whatever they already sell
through and the ticket step links out there instead.

### Apple Pay

Free on a hosted Stripe page, so link mode has it with no setup. The embedded
form needs the domain registered on the **selling** account. With a venue
connected that is the venue's account: `/admin → VENUE → APPLE PAY DOMAIN →
[REGISTER]` does it for them through the API. Without one, it is your own
account's dashboard (Settings → Payment methods → Apple Pay → add domain),
which serves a file at
`/.well-known/apple-developer-merchantid-domain-association`. Note that Apple
Pay generally does not appear inside Instagram's in-app browser — a guest who
arrives from a story link will be typing a card, which is an argument for the
acceptance mail, since its link opens in their real browser.

## The address

Two settings in `/admin`:

- **ADDRESS** — the real one. Never shown to anyone holding an unused code,
  and never before the drop time. `NEIGHBORHD` stays what everyone sees.
- **ADDR DROP** — `2026-08-22T18:00`, New York time. Blank keeps it sealed.

After that, a guest who enters their own code on the site gets it. That is
what the link in the Instagram bio is for: someone who lost the story, got a
new phone or never saw the post can still find out where to go.

Opening their own link on the phone they accepted on gets it too — the
calendar event and the acceptance email both carry that link. (It used to
replay their board and the closing cards instead; only a fresh browser got
the address.) For a guest with no Instagram, that link is how the address
reaches them.

Four answers, kept apart so each one tells a guest what to do:

| state | what they get |
|---|---|
| `open` | the address |
| `early` | that it is coming, and when |
| `unpaid` | that the address comes with the ticket |
| `sealed` | come back closer to the night |

The demo world never receives the real address — settings are global, so
without that a sandbox code would reach it, and sandbox codes are the ones
handed out to show people the flow. Every other gate still applies there, so
the timing and the paid gate can be exercised; only the string is replaced.

**Where a ticket is being sold, an unpaid seat does not get the address.** It
is the one thing the money buys, and it is also what makes an unpaid seat
resolve itself rather than waiting to be revoked by hand.

Entering an accepted code used to answer `DEAD`. It now recognises the guest,
which is correct whether or not an address is set.
