# HYPERLINK × Stripe Connect — integration plan

*Drafted 2026-12-18. Not yet confirmed with the venue — see **M. Open questions**.*

*Status: built on this branch (sections A–H, J steps 2–4, and the review items 1–5). How to operate
it: RUNBOOK → Selling through the venue's account.*

*Sandbox test, 2026-12-22, against a Stripe sandbox with a test venue ("ErF (test)"), all passing:
venue created (full dashboard, Stripe-collected fees and losses); payments refused until Stripe cleared
card payments; hosted onboarding with test data, then card payments and payouts active; a $20 ticket +
$10 camera paid on the venue's account with a $19.27 application fee, as the formula gives;
`payment_intent.succeeded`, `charge.refunded` and `account.updated` (real events, re-signed locally)
handled; SETTLE VENUE refunded $2.50 of the fee, and a second press refunded nothing; a full refund from
the venue's side turned the ticket `refunded`. Not covered: the browser card form (Stripe.js), real webhook
delivery to a deployed endpoint, Apple Pay domains, a restricted key's permissions. Found: a refund made
by the venue leaves the application fee with the organiser (here $16.77 kept on a fully refunded $30
sale) — see M.*

*Refund buttons, same sandbox, same day, all passing: `[RETURN FEE]` on that venue-refunded sale handed
the $16.77 back and took its $2.50 SETTLE slice off the settled total; `[REFUND]` on a sale whose fee
SETTLE had already cut into refunded the guest $30 and Stripe returned the remaining $16.77 of the fee
in the same call; the next SETTLE then took the $2.50 first cut from the ticket still sold, leaving the
organiser exactly the formula's $7.06; pressing either button again, and Stripe's refund event, moved
nothing.*

**How this plan was made.** Stripe's `stripe_implementation_planner` was not reachable from the session that wrote it:
the Stripe MCP needs a session reload and sign-in, and the CLI planner needs an API key. So it follows Stripe's own
Connect guidance instead (the `connect-recommend` and `stripe-best-practices` skills from docs.stripe.com), applied
to this repo. Run the planner over it once a key is in place (`stripe tools plan --message "…"`) and reconcile any
differences.

**The business, as this repo describes it.** An invite-only night (around 200 seats) sells tickets inside the
terminal: a sliding scale of $5–$35 tiers, plus an optional $15 disposable camera on the same charge. The venue
deal in `/admin` is `YOURS = (NET − venue first $350) × 50%`, and the camera money is yours alone. There is one
venue per edition and nobody else is paid out. You don't have an LLC on your Stripe account.

---

## Recommended Connect integration

### A. Account configuration

- Accounts API: `/v2/core/accounts`. No legacy account `type`.
- Dashboard: **full** (`dashboard: "full"`). The venue logs in at dashboard.stripe.com.
- Fee collection: **Stripe** (`defaults.responsibilities.fees_collector: "stripe"`). Stripe bills processing fees to the venue.
- Negative balance liability: **Stripe** (`defaults.responsibilities.losses_collector: "stripe"`).

The venue is the seller for the night, so it gets its own Stripe account with its own dashboard, receipts, refunds
and disputes. With Stripe holding negative-balance liability, a venue's chargebacks never become your personal debt.
That matters more than usual while there's no LLC between you and the platform account.

Each connected account needs the merchant configuration (`configuration.merchant`) with `card_payments` requested,
because it accepts direct charges.

*Alternative:* the Express dashboard (`dashboard: "express"`) with Stripe-managed pricing and Stripe-managed
liability is also generally available for direct charges, on API version `2026-11-18.endive`, which this repo's SDK
already pins. Pick it if the venue doesn't want a full Stripe account. You would then hand them dashboard links
yourself (section D). The dashboard choice is permanent for each account.

### B. Charge pattern: direct charges

The venue wants the money in its account, which makes it the merchant of record: its name is on the guest's
statement and receipt. Direct charges do exactly that. The PaymentIntent is created on the venue's account, and your
cut comes back as an `application_fee_amount`. This is Stripe's "SaaS platform" shape: the seller collects directly,
and you supply the software and take a fee.

*If the venue says otherwise* (you sell and pay them after the night), switch to **separate charges and transfers**:
recipient configuration (`configuration.recipient` with `stripe_balance.stripe_transfers`), the Express dashboard,
and platform-managed fees and liability. Transfers then follow the RUNBOOK formula exactly, and no
`application_fee_amount` is used. In that setup you are the seller, and you carry refunds, disputes and negative
balances.

### C. Venue onboarding flow

Onboarding method: **Stripe-hosted** (Account Links v2, `use_case.type: "account_onboarding"`).

The venue never logs into `/admin` (it's your password), so the easiest path is a link you send them. Embedded
onboarding would mean building a venue-facing page and Connect.js account sessions, which is a lot for one
onboarding per edition.

1. `/admin` → **CONNECT VENUE**: enter the venue's name and email → `v2.core.accounts.create(...)` → store the `acct_…` per mode (test and live IDs differ).
2. **[COPY ONBOARDING LINK]** → `v2.core.accountLinks.create({ account, use_case: { type: 'account_onboarding', account_onboarding: { refresh_url, return_url } } })`. The `refresh_url` mints a fresh link, because links expire.
3. The venue completes verification on Stripe and returns to the `return_url`.
4. `/admin` shows the account's requirement and capability status, kept current by webhooks.
5. Tickets switch to the venue's account only once `card_payments` is `active` (section G). Until then, the live world behaves as it does today.

### D. Payments dashboard access for the venue

On the full dashboard, the venue logs in directly at dashboard.stripe.com and sees payments, refunds, disputes and
payouts. Optionally, `/admin` can mint an account-scoped Dashboard Account Link
(`use_case.type: "account_dashboard"`) to hand them. It doesn't bypass Stripe's login.

### E. Embedded components

There's no venue-facing page in this app yet, and on the full dashboard the venue works in Stripe directly, so
phase 1 needs none. If a venue page is built later, use the
[Connect embedded components](https://docs.stripe.com/connect/supported-embedded-components):

- `account_onboarding`
- `notification_banner` (required on any venue page; it keeps the account aware of new requirements so it stays enabled)
- `account_management`
- `payments`, `payouts`

With direct charges, payment and dispute views show full detail.

### F. Webhook integration

Use webhooks as the authority on payment status, and verify every signature before acting on an event. Connect
events from the venue's account arrive at a separate endpoint with its own signing secret (see the build order).

### G. Onboarding status gating

Before selling through the venue's account, check `stripe.v2.core.accounts.retrieve(id, { include: ['configuration.merchant', 'requirements'] })`:

- Direct charges: `configuration.merchant.capabilities.card_payments.status === 'active'`. Check payouts in the same merchant subtree.
- Do **not** use the deprecated v1 `charges_enabled` or `payouts_enabled`.

Re-check on account-status webhooks and before each sale. `ticketMode()` in `lib/tickets.ts` already has the right
shape for this: "not ready" behaves like "no keys".

### H. Fee structure

- Platform fee model: a revenue share of ticket net (the existing `/admin` split), plus 100% of the camera.
- `application_fee_amount` strategy: **platform fee only**. On direct charges with Stripe-managed pricing, the venue pays Stripe's processing fees, so your fee isn't reduced by them. No margin warning applies.
- Per charge (computed on the server, never from the browser):
  - `ticketNet = ticket − est. Stripe fee` (the 2.9% + 30¢ already in `lib/tierMath.ts`)
  - `ticketFee = round(ticketNet × split%)`
  - `cameraFee = camera − round(camera × 2.9%)`, so the camera's share of the processing fee isn't left on the venue
  - `application_fee_amount = ticketFee + cameraFee`
- **Venue first $350.** It can't be exact per charge without races, so it's settled once after the night. `/admin` → **SETTLE VENUE** refunds `split% × min(totalNet, venueFirst)` of application fees to the venue (Application Fee Refunds API), spread across that night's fees. The result equals `yourShare()` exactly.
- Refunds issued through the API pass `refund_application_fee: true`, so your share goes back pro rata.
- Pricing varies by payment method. Check [stripe.com/pricing](https://stripe.com/pricing) and the Connect [margin report](https://docs.stripe.com/connect/margin-reports.md).

```
 Guest pays $25 ticket + $15 camera = $40
            │
            ▼
 ┌──────────────────────────────┐
 │ Venue's Stripe account       │── merchant of record; Stripe's processing
 │ (direct charge)              │   fee comes out here (~$1.46)
 └──────────────┬───────────────┘
                │ application fee: ~$11.99 ticket share + ~$14.56 camera
                ▼
 ┌──────────────────────────────┐
 │ HYPERLINK (platform account) │── after the night: SETTLE VENUE returns
 └──────────────────────────────┘   split% of the venue's first $350
```

### I. SaaS monetization

Transaction fees only, through `application_fee_amount` (not the Platform Pricing Tool as well). There's no
recurring fee to venues, so `customer_account` billing doesn't apply.

### J. Implementation plan

1. **Account setup:** enable Connect on your platform account (Dashboard → Connect) and complete the platform profile. Run development in a Stripe sandbox. For live, use a restricted key (`rk_live_…`) scoped to PaymentIntents, Accounts v2, Account Links, Payment Method Domains, Application Fees and webhooks.
2. **Onboarding:** add CONNECT VENUE and the onboarding link to `/admin`, and store the venue account per mode in `settings`.
3. **Payments:** create, update and cancel PaymentIntents with `{ stripeAccount }`. Add `application_fee_amount` per section H. Pass `stripeAccount` to `loadStripe` in `components/TicketForm.tsx`. Register the payment-method domain on the venue account through the API, which replaces the manual Apple Pay step in RUNBOOK.
4. **Webhooks and gating:** add a Connect webhook endpoint. Settle tickets only for events whose `event.account` is the configured venue. Handle refunds (the `refunded` status already exists in the schema and is never set). Gate `ticketMode()` on capability status.
5. **Go-live checks:** a full test-mode run on a demo code (4242, 3DS 3155, decline 9995); a refund in the venue dashboard; SETTLE VENUE on test data; capability `active` on the live venue account; Radar for Platforms on; Stripe's [go-live checklist](https://docs.stripe.com/get-started/checklist/go-live.md).

### K. Risk and liability

**Negative balance liability:** Stripe (`losses_collector: "stripe"`). This enables Stripe's Managed Risk product
for the venue account. If the venue's balance goes negative (refunds or disputes after a payout), Stripe recovers
it, not you.

**Risk management:** enable **Radar for Platforms** alongside it. Managed Risk assumes Radar is catching card fraud.
The existing per-IP rate limits and server-side pricing stay.

### L. Why this fits your business

- The venue wants the money in its own account, and direct charges make it the merchant of record.
- You have no LLC, and with Stripe-managed liability the venue's chargebacks never land on you.
- The camera and your share come back as one application fee per charge, so the guest still pays once and Apple Pay still shows one total.
- The `/admin` split (`yourShare()`, `split_pct`, `venue_first`) stays the single source of the deal's math.

### M. Open questions

1. **Does the venue want the money in its account?** You're checking this. If not, use separate charges and transfers (section B).
2. **Is the deal still "venue first $350, then 50%" of net?** The fee math reads `/admin`, so only confirm the shape.
3. **Is the camera fine on the venue's receipt?** On a direct charge the venue is the seller of the whole basket. The alternative is a second charge on your account, which costs the guest a second payment.
4. **Can your platform account run Connect as an individual?** Stripe reviews the platform profile when Connect is enabled, so confirm there before launch.
5. **Who handles refunds?** Confirmed in the sandbox: a refund made in the venue's dashboard does not return your application fee. On a fully refunded $30 sale the venue paid back all $30 and you kept $16.77. Built since: `[REFUND]` on the door list refunds the guest and returns the fee together, and `[RETURN FEE]` hands the fee back after a venue-side refund (`lib/refund.ts`). Still agree with the venue that refunds go through you, or that they tell you when they refund.

---

## Review of the current integration

What's already solid and carries over unchanged:

- Prices are read on the server only, and tier holds and sold-out checks happen before Stripe is called.
- One PaymentIntent per seat, updated in place when the tier or camera changes, and cancelled when it can't be reused.
- A signed webhook is the authority. The confirm route is a fast path that hits the same guarded `markTicketPaid`.
- A test key only ever sells to the demo world (`ticketMode`). Keep this per connected account too.
- Metadata (`code`, `tier_id`, `camera`, `bonus_invites`) is the join key. That matters even more once the payment row lives in the venue's account.
- The SDK (stripe 23.3.0) pins API version `2026-11-18.endive`, the newest.

Improvements, most important first:

1. **Connect routing** (the work above): `stripeAccount` on every PaymentIntent call and in `loadStripe`, plus `application_fee_amount`.
2. **Connect webhook:** today only platform events are handled. Direct-charge events come from the venue's account, need a second signing secret, and should be accepted only from the configured `event.account`.
3. **Refunds and disputes are invisible:** nothing sets `ticket_status = 'refunded'` or releases the tier place. Handle the refund and dispute events.
4. **Restricted live key:** `STRIPE_SECRET_KEY` is assumed to be a full `sk_`. Use a restricted key in production.
5. **Apple Pay domain by API:** register `hyperlink.nyc` on the venue account with `paymentMethodDomains.create(..., { stripeAccount })` instead of asking the venue to do it in their dashboard.
6. *Later, optional:* Stripe now recommends backing the Payment Element with Checkout Sessions (`ui_mode: 'custom'`) over raw PaymentIntents. The current PaymentIntent flow is careful and works, so this is not a launch blocker.

## Build order (files)

| Step | Files |
|---|---|
| Venue account per mode in settings (`stripe_account_test`, `stripe_account_live`) | `lib/db.ts`, `lib/settings.ts` |
| Account create, onboarding link, status | `lib/connect.ts` (new), `app/api/admin/connect/route.ts` (new), `app/admin/page.tsx` |
| Fee math and SETTLE VENUE | `lib/tierMath.ts` (`applicationFee()`), `app/api/admin/settle/route.ts` (new), tests in `tests/` |
| Route charges to the venue | `app/api/ticket/intent/route.ts`, `app/api/ticket/confirm/route.ts`, `lib/stripe.ts` |
| Client on the venue account | `components/TicketForm.tsx` (publishable key + `stripeAccount`, served by the intent route) |
| Connect webhook and refunds | `app/api/ticket/webhook/route.ts` (second secret `STRIPE_CONNECT_WEBHOOK_SECRET`), `lib/invites.ts` |
| Gating | `lib/tickets.ts` (`ticketMode` asks "is the venue ready") |
| Docs | `.env.example`, `RUNBOOK.md` (Going live, Apple Pay) |
