# HYPERLINK — party runbook

Plain-English guide for running the invite chain and the night itself.
Everything happens at the admin console:

**https://hyperlink.rsvp/admin**
(`hyperlink-invite.vercel.app` still works as a backup. Copy invite links from
`hyperlink.rsvp/admin`: a link carries whichever address `/admin` was opened on.)

The password is in your password manager — it is not in this repo.

## Before you send anything

1. Open `/admin`, log in.
2. Pick a **SEED COLOR**, set **HOW MANY**, and tap `[+ MINT …]`. Every seed
   from one press gets that colour. These are your root invites.
3. Tap `[COPY ALL N LINKS]` under **JUST MINTED** to copy every link, one
   per line. Send each seed code (or the link `hyperlink.rsvp/?c=CODE`) to one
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
  code really has left (48 hours from when it was sent; a seed never runs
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

## Free slots (someone passed, or an invite ran out)

When an invitation is declined, that code is dead but the slot is not — the
inviter can mint **one** replacement, and they do it themselves on their own
invite screen. An invitation nobody opens in time (48 hours from when it was
minted, `CODE_TTL_HOURS`) comes back the same way: its code expires and the
slot is free again.

Either way the inviter is mailed their own link, which opens straight to
sending it again with no code, when guest mail is set up (`GUEST_MAIL_FROM`,
see README) and they left an address. Both invitations running out together
is one mail. Without that, they will not know unless you tell them.

- `/admin` → **FREE SLOTS** lists everyone owed a replacement, with their
  chain colour and who turned them down (`JO PASSED`) or never opened it
  (`JO NEVER OPENED IT`, or `EXPIRED` when nobody was named).
  `[COPY DM]` writes the message.
- Email or text it to them: every guest's email is in `[EXPORT CSV]`. The
  site no longer asks for Instagram handles, so DM it only to someone whose
  account you know (guests from before the change may still have a handle on
  the door list).
- They reopen their invite link, tap `[GET A NEW CODE]`, and name someone new.
- If `NTFY_TOPIC` or `RESEND_API_KEY` is set (see README), you get pushed a
  note the moment it happens instead of having to check. For invites that
  ran out, the note lists each inviter as `mailed` or `not mailed, DM them`.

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
guest, at their own invite link, and only after ADDR DROP — see "The
address" below. The Instagram account is public, so the address never goes
on it: every guest is told it drops 48 hours before at their invite link,
and that the story says when. Day-of:

1. `/admin` → `[EXPORT CSV]` — the `email` column is the list.
2. Post to the story that the address is out: *check the link in your
   invite*. Never the address itself, and nothing that gives it away — a
   street sign, the building, the view from the door. Broadcast channels
   are open to any follower of a public account, so not there either.
3. BCC the whole email list. The site no longer asks who has Instagram, so
   there's no telling who won't see the story: email everyone. The site
   already shows the address at each guest's own link once ADDR DROP passes,
   and their calendar event alerts them then if they saved it — but not
   everyone saves it, and not every calendar keeps the alert (see "Calendar
   file"). The email is the one you know arrives.
4. Nothing to do for Apple Wallet: passes say the address is out on their
   own at ADDR DROP, address included (see "Wallet passes"). Check `/admin` →
   WALLET PASSES shows it sent.

## Email

Gmail: turn on 2-Step Verification for the account, make an app password at
<https://myaccount.google.com/apppasswords>, add `GMAIL_USER` and
`GMAIL_APP_PASSWORD` in Vercel (Production), and redeploy. All mail then goes
out from that address and replies land there. Gmail limits how much a personal
account sends per day, and every mail below counts.

- A decline is mailed to the inviter only if the guest's text back was not sent
  (or its link opened) within 30 minutes; the next visit or the daily cron
  sends it.
- Guests get: the acceptance mail, invite came back, invite expired, the
  unpaid reminder, and **invite running out**: once per invitation, when it is
  unopened with 24 hours or less left. It is checked on every visit and by a
  daily cron (`vercel.json`). Its button puts the unopened invitation back on
  screen to send again, on any device.
- Once a guest has seen their chain colour on the site, their mail takes it,
  and the acceptance (when re-sent) and address mails offer Add to Wallet.
- In the same block: `[SEND TEST]` sends a picked guest mail (or all six) with
  made-up details to the address you type, and `[SEND TO GUEST]` sends a picked
  one, built from their real details, to one live guest after a confirm.
- Every guest mail ends by asking them not to forward it. Email cannot
  actually be locked against forwarding.
- `/admin` → ADDRESS EMAIL → `[SEND ADDRESS EMAILS]`, once the address is out,
  mails each confirmed guest (paid, when tickets are sold) who has no pass in
  Apple Wallet. It remembers who got it, so press again for anyone missed.
  Changing ADDRESS makes everyone due again. It replaces step 3 above for
  those guests.

## Door list

`[EXPORT CSV]` gives you every accepted guest with email, Instagram handle,
chain position, who invited them (`invited_by`, by name and seat number, and
`invited_as`, the name the invitation was sent to), and which ticket they
bought for how much
— sort by `position` and that's your door list. The `camera` column is filled
for everyone who bought a disposable camera with their ticket: hand them one
at the door. The admin door list marks them `+ CAMERA`, and its header says
how many cameras you need.
The `checked_in_at` column says when the door scanner let each guest in;
the admin door list marks them `✓ IN 9:41 PM` and its header counts how many
are in.

## At the door: scanning tickets

Every accepted guest gets a **ticket** at the end of the flow: their chain
colour, their full name, and a QR code, which they can save to Photos or
add to Apple / Google Wallet (see "Wallet passes"). Guests who accepted
before tickets existed get one too, from their own link. The QR holds only
a door token, never their code, so a photo of someone's ticket cannot get
anyone into their invitation.

**Before the night**

1. In `/admin` → **DOOR LIST** → **DOOR PASSWORD**, type something you can
   say out loud and tap `[SET]`. It opens the scanner and nothing else, and
   works straight away, no redeploy. Change it the same way any time:
   every door phone on the old one is logged out at once, which is also how
   you lock out a phone that walked off. The admin password opens the door
   too, but don't hand it out. (A `DOOR_PASSWORD` set in Vercel does the
   same job; one set in `/admin` replaces it.)
2. Log in each door phone. The easiest way needs no link: scan any
   guest's ticket QR with the phone's own camera app, type the door
   password under `DOOR STAFF`, and that guest's result comes up. (Or open
   **`hyperlink.rsvp/door`**, or `[OPEN DOOR SCANNER]` in the admin door
   list, and log in there.) It stays logged in for 24 hours, or until you
   change the door password.
3. Open it once on good signal before you get to the venue: the whole list
   is stored on the phone, so scanning keeps working in a basement.
4. Rehearse with a demo code: its ticket scans with a `DEMO TICKET · NOT
   VALID TONIGHT` banner. Demo check-ins are recorded, so a second scan says
   ALREADY IN; tap UNDO to reset it.

**Scanning**

Tap `START SCANNING` and allow the camera, then hold each ticket in the box.
A phone's ordinary camera app works too: the QR opens the ticket link, and
on a logged-in phone that goes straight to the result. Not logged in yet,
it asks for the door password first. A guest who scans their own QR sees
only `THIS IS A TICKET. SHOW IT AT THE DOOR.` and a password box they
can't use; it never shows whose ticket it is or whether it's real. After
the first guest, `START SCANNING` on the door screen is quicker than
going back to the camera app, and it is the one that works with no
signal: a camera-app scan needs signal to open the link.

The whole screen turns one colour and that colour is the instruction:

| screen | meaning |
|---|---|
| **their chain colour**, e.g. `VIOLET` | Let them in. Give them that wristband. `+ HAND OVER A CAMERA` if they bought one. |
| **amber** `ALREADY IN` | This ticket was scanned before, at the time shown. Someone may be using a screenshot of another guest's ticket: ask for ID. A camera buyer's says `CAMERA · GIVEN AT THEIR FIRST SCAN`: don't hand over a second. |
| **red** `REMOVED` | You took them off the list. Don't admit. |
| **red** `NOT PAID` | The ticket was sold in the terminal and never paid for. Don't admit on this ticket. |
| **red** `NOT A TICKET` | Not a HYPERLINK QR at all. |
| **grey** `UNDONE` | You tapped UNDO; they are not checked in. Scan again to admit. |

The result stays up until you tap `NEXT` (or anywhere): the scanner reads
nothing else meanwhile, so each guest is one clear screen. A ticket still
held up after `NEXT` is not read twice; it counts as a new scan only once it
has been out of view for 3 seconds (which is how a screenshot passed back
to a friend shows up as ALREADY IN). The phone buzzes once for a guest to
let in and twice for anything else. `UNDO` reverses a check-in made by
mistake.

After `NEXT` on a guest to let in, a large check mark with their name and
wristband flashes for under two seconds: that is the confirmation they're
in. The check-in itself was saved at the scan (offline, it says so and
sends when there is signal). The camera is already live under it, so the
next guest can scan straight away. Warnings (amber, red) close with no
check mark. If another phone already let the same guest in, the amber
`ALREADY IN` replaces the check mark.

- **No ticket on them?** Type their name or `guest list`
  in the box under the camera and tap them; it checks them in the same way.
- **Two door phones?** Fine. A ticket scanned on both gets one IN and one
  ALREADY IN.
- **No signal?** The top line goes `○ NO SIGNAL` and scans keep working off
  the list on the phone (`NO SIGNAL · SAVED ON THIS PHONE`). They're sent
  when signal comes back; `n TO SEND` counts the ones waiting. While offline,
  the phone only knows its own scans, so a ticket already scanned on another
  phone may show IN instead of ALREADY IN.
- **Counts:** `IN 41 / 120` at the top, and per wristband colour under it,
  with `CAMERAS 12/30`: cameras handed over out of cameras bought. Finding a
  guest by name marks camera buyers `+CAMERA`.

**Tap to enter?** Not possible. Wallet passes can carry an NFC payload, but
Apple only allows it for approved businesses using certified NFC terminals,
and Google's equivalent (Smart Tap) is the same. A phone can't read
another phone's Wallet pass over NFC. The QR is the fast path.

## Wallet passes

Once a wallet's keys are set, its button leads the ticket card, filled in
the guest's chain colour: iPhones see Apple Wallet, Android phones Google
Wallet, a computer both. The QR sits under it as the backup, with `SAVE QR
TO PHOTOS`. Until the keys are set, the QR is the ticket, full size. Both
passes carry the same QR, so the door scans a pass, a saved photo and the
screen the same way. Nothing at the door depends on the wallets.

The pass shows the guest's name, wristband colour, node number, date and
time, and `CAMERA: INCLUDED` if they bought one. On the night, Wallet can
offer it on the lock screen around the start time.

**Confirmation (Apple).** Safari's add sheet closes without telling the page
anything, so the iPhone itself confirms: a few seconds after the guest taps
Add, Wallet reports the pass to the site, and the button on the ticket card
turns into `✓ ADDED TO APPLE WALLET`. It stays that way when they come back
to their link, and turns back into `ADD TO APPLE WALLET` if they delete the
pass. It needs signal on the phone at that moment. Passes added before this
went live (19 Dec 2026) never report: delete one from Wallet and add it again
to see the confirmation. For this the site keeps, per pass, the Wallet
device ID and push token the phone sends, and nothing else; a purge deletes
them with the codes. Google shows its own "added" screen.

**Tagline (Apple).** Demo passes carry EVERY LINK LEADS TO ANOTHER on a row
of its own under DATE / TIME / WHERE, so it can be checked in a real Wallet
first; to give it to every guest, make `passHasTagline` in `lib/wallet.ts`
return `true`. A pass already in someone's Wallet picks it up when it next
refreshes. (Artwork behind the name was tried and taken off: with any image
there, Wallet blows the name up and squeezes WHERE onto one line.)

Guests who open their invite inside Instagram (or Facebook, TikTok) may find
the wallet button does nothing: some in-app browsers can't hand a pass to
the wallet. The card tells them to save the QR instead, and their own link
or acceptance email, opened in Safari or Chrome, adds the pass properly.

Samsung phones can use Google Wallet. Samsung Wallet itself would need a
separate Samsung partner account and is not built.

**Live passes (Apple).** An Apple pass follows the site. Save a new DATE,
TIME or WHERE in `/admin`, or colour a chain, and every phone with the pass
gets the new one within a minute or so, with a lock-screen alert for what
changed ("Time changed: 23:00 - 03:00", "Your wristband: VIOLET"). Edits to
anything a pass doesn't show send nothing. It needs the phone online, and
only works for passes added since 19 Dec 2026 (older ones: delete and add
again).

**Live passes (Google).** A Google pass is updated too, through the Wallet
API: date, time, wristband colour, and at ADDR DROP the address, with a maps
link and one notification. A removed guest's pass goes inactive and loses the
address. Only passes whose ADD TO GOOGLE WALLET was tapped since this went in
are updated. A pass saved before that stays as it was. Google limits
these notifications to three per pass per day. Failures are only in the
server log, so test on an Android phone with a demo ticket
(`[TEST ON DEMO PASSES]`) before the night.

**The address alert (Apple).** When ADDR DROP passes, the pass's WHERE
changes from the neighbourhood to the address, on a row of its own under
DATE / TIME so it has the width, and that change is the lock-screen alert:
"The address has been released: 123 MAIN ST, BROOKLYN. See you in the
dark." One alert, address included. The back of the pass (tap ⋯) has the
address in full under **THE ADDRESS**, and an **OPEN IN MAPS** link to a
page just for that ticket: the address, with Apple Maps and Google Maps
buttons. The page works only once the address is out, only for a paid
ticket where tickets are sold, shows the demo world its stand-in address,
and stops working for a guest you remove. Before the drop, the back of the
pass says when it drops. Fixing a typo in ADDRESS after the drop sends the
same alert again with the new address.

**Removing a guest with a pass (Apple).** Their phone is told to refresh the
pass at once, and gets it back voided (Wallet greys it out), with the address
off it. It needs their phone online and automatic updates left on for the
pass; nothing can reach a phone that has neither. Shown the address before
you removed them, they may still remember it.

There's no timer behind it: the alert goes out with the first request after
ADDR DROP — a guest opening the site, you opening `/admin`, the door phone,
or a phone checking its pass — usually within moments. `/admin` → **APPLE
WALLET** shows whether it has gone, with three buttons:

- **[SEND ADDRESS ALERT]** sends it again, to every pass. Only once the
  address is out. Phones that already had it stay quiet; any that missed it
  get it now. To send it early, set ADDR DROP to now and save; saving that
  sends it by itself.
- **[TEST ON DEMO PASSES]** sends it to demo passes only, any time, with the
  demo world's stand-in address. Nothing reaches a live guest. Add a demo
  pass on your own phone first. Afterwards the button becomes **[RESET DEMO
  PASSES]**, which puts them back to "not out yet" so you can test again;
  their WHERE going back to the neighbourhood says "Location changed" on
  those demo phones.
- **[SEND UPDATE NOW]** makes every pass fetch its latest details. Only what
  changed alerts.

Wallet only puts an alert on the lock screen when the words change, which
is why a phone that has had the alert stays quiet the second time.

### Apple Wallet

Needs a paid Apple Developer Program membership ($99/year).

1. developer.apple.com → Certificates, Identifiers & Profiles → Identifiers
   → `+` → **Pass Type IDs**. Name it e.g. `pass.nyc.hyperlink.ticket`: that
   is `APPLE_PASS_TYPE_ID`. Your Team ID (Membership page) is
   `APPLE_TEAM_ID`.
2. Make a key and a signing request:

   ```bash
   openssl req -new -newkey rsa:2048 -nodes -keyout pass.key -out pass.csr -subj "/CN=HYPERLINK pass"
   ```

3. Certificates → `+` → **Pass Type ID Certificate**, pick the ID, upload
   `pass.csr`, download `pass.cer`, then:

   ```bash
   openssl x509 -inform der -in pass.cer -out pass.pem
   ```

4. Download Apple's **Worldwide Developer Relations – G4** certificate from
   apple.com/certificateauthority and convert it the same way to `wwdr.pem`.
5. In Vercel, set `APPLE_PASS_CERT` to the contents of `pass.pem`,
   `APPLE_PASS_KEY` to `pass.key`, `APPLE_WWDR_CERT` to `wwdr.pem` (paste
   them as they are, or `base64 -i file` if the field mangles newlines).
   Redeploy.
6. Store `pass.key` in your password manager and delete the local copies.
   The certificate has an expiry date (shown in the developer portal); new
   passes can't be signed after it, so renew it before the night if it's
   close.

Test: open your own link on an iPhone, go to the ticket, tap `ADD TO APPLE
WALLET`.

**As set up now (Dec 2026).** Pass Type ID `pass.nyc.hyperlink.ticket`, team
`4WLGCQW4HY`. The certificate runs until **18 Jan 2028**; Apple's WWDR G4
until 10 Dec 2030. The private key exists only in Vercel (`APPLE_PASS_KEY`,
marked sensitive, so it can't be read back). To renew, or to move to another
Apple account, do steps 2 to 5 again with a fresh key and replace
`APPLE_PASS_KEY` together with `APPLE_PASS_CERT` (and `APPLE_TEAM_ID` if the
account changes). Revoking the certificate in the developer portal stops new
passes from being added; passes already in guests' wallets usually stay.
Wallet never shows it, but every pass carries the certificate in its
signature, and the certificate names the Apple account's holder: anyone who
unzips a `.pkpass` file can read it.

### Google Wallet

Free, but Google approves the issuer before everyone can save.

1. pay.google.com/business/console → **Google Wallet API**. Its Issuer ID
   is `GOOGLE_WALLET_ISSUER_ID`.
2. console.cloud.google.com → a project → enable the **Google Wallet API**
   → IAM → Service accounts → create one → Keys → Add key → JSON. Paste the
   whole JSON file into `GOOGLE_WALLET_SERVICE_ACCOUNT`.
3. Back in the Wallet console → Users, invite the service account's email
   as a Developer.
4. Redeploy. The issuer starts in **demo mode**: only accounts added as
   test users in the console can save a pass. Request publishing access
   from the console straight away; Google reviews it and that can take
   days.

The pass logo is fetched by Google from `/api/pass/mark` on the live site,
so test Google passes on the deployed site, not on localhost.

A saved pass is updated through the Wallet API (see "Live passes (Google)"),
with the same service account. Times show in New York time.

## Instagram

The account is public: anyone can follow it, see the DJ reveal and the
photos, and want in. Getting in is still by invitation only. Nothing on it
ever gives the address away (see "Announcing the address").

Rule 3, which every guest agrees to before `[ACCEPT]`, says the disposable
photos go up on the public stories a few days after. Anyone who tells the
door they're not into it stays out of them.

### Handles

The site no longer asks for them. The account is public, so there are no
follow requests to match a handle against, and one more thing to type at the
very end of the invite lost guests. The last card is the follow, live from the
start (`>> OPEN INSTAGRAM <<`, suggested, not required), what it's for, and
`SEE YOU IN THE DARK.`

Handles given before the change stay where they were: on the door list (as
a link to the profile), in `[EXPORT CSV]`, in the chain search, and in
`/admin → [COPY IG HANDLES]`. Everyone since shows `NO IG`.

A guest who chose `NOT ON INSTAGRAM? SKIP` before the change still gets their
own last card when they come back: the calendar as the step, and the address
at their invite link 48 hours before. The door list says `NO IG (CHOSE)` for
them and the CSV says `NONE`.

- **Set ADDR DROP to 48 hours before, before the invites go out** — the
  cards, the email and the calendar event all say 48 hours, and the
  calendar alert for the drop is written when the event is saved.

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
for one. The extra invites cost nothing: each person they bring buys their own
ticket. $35 comes with two and $30 with one, so the $5 step up buys something
the guest can see, not only the sponsorship.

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
(or `+2 INVITES`) itself, and drops it once the room is full. A limited tier
says `LIMITED` at the end of its description once picked; on its closed row only if the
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
  tier's row on the list shows `+1 INVITE` (`+2 INVITES` at $35), the order
  summary above PAY lists `ONE MORE INVITE · INCLUDED` (`TWO MORE INVITES`),
  and straight after the paid card the guest is handed each extra invitation
  in turn to name and send, the same way as their first two, before the
  closing cards. The done card then says `ALL THREE INVITATIONS ARE OUT.`
  (`ALL FOUR` at $35). A guest who paid and left before sending them is
  handed them again when they come back on the same phone. (On another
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

### Guest list codes

`/admin → GUEST LIST`. Type a name if you like, tap `[MAKE CODE]`, then
`[COPY]` and send the code to that person. One code is one free ticket; make
as many as you have spots (ErF's list is 12).

They still need an invite link. At the ticket step they tap `HAVE A GUEST
LIST CODE?`, enter it and their email, and get the same wristband colour, QR
and address as everyone else. A disposable camera is still paid. They show as
`GUEST LIST` on the door list and in the CSV, and they don't open more cheap
places. At `/door` their scan says `GUEST LIST` and the name you typed on the
code, which door staff can see. Typing `guest list` there lists all of them,
and typing a DJ's name lists that DJ's. A code nobody has used puts no one on
the door.

`[DELETE]` kills a code nobody has finished with. To take back a claimed one,
remove the guest. `[DELETE ALL UNUSED]` clears every code nobody has claimed
a ticket with. `[MAKE TEST CODE]` makes one that works on a demo pass only,
and `[MAKE TEST DJ KIT]` makes a whole kit in the demo world. Purging a world
deletes its codes too.

**DJ kit.** Under GUEST LIST, type the DJ's name, pick a chain color and tap
`[MAKE DJ KIT]`. It mints their seed and three codes noted with their name
(theirs and two friends'), with a message to copy and send. Three codes come
out of your guest list spots.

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
what the link in the Instagram bio is for: someone who lost their invite
text, got a new phone or never saw the post can still find out where to go.

Opening their own link on the phone they accepted on gets it too — the
calendar event and the acceptance email both carry that link. (It used to
replay their board and the closing cards instead; only a fresh browser got
the address.) That link is how the address reaches every guest; the story
only says when it is out.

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
