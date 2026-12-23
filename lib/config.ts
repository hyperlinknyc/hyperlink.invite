// ── Build-time configuration ─────────────────────────────────────────
// Event details (date, time, neighborhood, Instagram, capacity) are NOT
// here — they live in the database and are edited from /admin so the site
// can be reused for the next party without a code change. Their first-run
// seed values are in lib/defaults.ts.
//
// What stays here is the stuff that only changes if the mechanics change.

// Code format: 6 chars from an unambiguous charset (no 0/O, 1/l/I).
export const CODE_LENGTH = 6;
export const CODE_CHARSET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// ── Invitations per guest ────────────────────────────────────────────
// How many invites an accepted guest is handed. Each one is a separate code
// in its own numbered slot (1..INVITES_PER_GUEST), so a decline can be
// replaced in place without ever giving anyone more live invites than slots.
//
// Changing this number changes what NEW guests get. Guests who already
// accepted keep the slots they were given — nothing is minted retroactively.
// The slot column and its unique index are in lib/db.ts; the one function
// that decides how many a guest gets is invitesFor() in lib/invites.ts.
export const INVITES_PER_GUEST = 2;

// The most extra invitations a ticket tier can come with — the perk on the
// pricier tiers ("pay $30 and you get one more invite"). Minted once the
// ticket is paid, in the slots after INVITES_PER_GUEST, so they refill on a
// decline like any other. See grantBonusInvites() in lib/invites.ts.
export const MAX_BONUS_INVITES = 2;

// ── Expiry ───────────────────────────────────────────────────────────
// A code nobody passes on is worth less than one back in the inviter's hands,
// and a seat nobody has paid for is worth less than one offered to the next
// person. Both get a deadline — the point is not tidiness, it is that a
// deadline is what makes someone send the code tonight instead of leaving it
// in a text thread until the party has happened.
//
// Read against created_at and decided_at rather than stamped onto each row at
// mint time, so changing these numbers moves every live deadline at once
// instead of only the codes minted afterwards. The per-code columns in
// lib/db.ts override these when set, which is how admin grants an extension.
export const CODE_TTL_HOURS = 48;
export const NODE_TTL_HOURS = 72;

// With this long or less left on an unopened invitation, its inviter is
// mailed once to nudge who it is for. A whole day, so the once-a-day cron
// (vercel.json) still catches every code when nobody visits the site.
export const NUDGE_BEFORE_HOURS = 24;

// How long picking a limited ticket tier holds a place in it before paying.
// Long enough to find a card; short enough that someone who picks the last
// cheap ticket and walks away hands it back the same evening.
export const TIER_HOLD_MINUTES = 20;

// Rate limiting: max attempts per IP per window (guards brute-forcing).
// A single guest costs ~4 requests, and friends share networks — at 12 the
// third person on the same wifi would be locked out mid-invite. 40 leaves
// enumeration hopeless anyway: 31^6 is ~887M codes, so even 5,760 guesses a
// day have a ~1-in-4,000 chance of touching any live code.
export const RATE_LIMIT_MAX = 40;
export const RATE_LIMIT_WINDOW_MIN = 10;

// ── Chain colours ────────────────────────────────────────────────────
// Every seed starts a chain with a colour and everyone it brings in inherits
// it. Several seeds can share one colour on purpose: that is a group, and the
// whole group wears one wristband. The colour is the wristband at the door,
// so each name must match a glow stick or band you can actually buy.
//
// The database stores the NAME. `hex` and `glow` are only how the terminal
// draws it, so tune those freely. Renaming or removing an entry strands any
// chain that already carries the old name, so record the old name in
// CHAIN_RENAMED below and the next boot rewrites the stored rows.
//
// No amber or orange: amber is reserved for peak moments (the warning colour
// in the terminal). YELLOW is a pale lemon, kept greenish so it is not taken
// for that amber. The hues are muted to sit in the grey-green terminal, then
// lifted until each reads on near-black — blue, violet and pink needed it
// most. `glow` scales the logo's halo; 1 is the brand green's.
//
// Kept out of every production client bundle: a chain's colour reaches the
// browser only in the response to a successful accept. (The dev-only
// ?chainPreview imports it, inside a branch the production build strips.)
export type ChainColor = { name: string; hex: string; glow: number };

export const CHAIN_PALETTE: readonly ChainColor[] = [
  { name: 'GREEN', hex: '#3ee63e', glow: 1 }, // the brand green; first seed
  { name: 'BLUE', hex: '#73b6fa', glow: 1.4 },
  { name: 'YELLOW', hex: '#f4ea68', glow: 0.9 },
  { name: 'WHITE', hex: '#e9e8e2', glow: 0.85 },
  { name: 'VIOLET', hex: '#bb9af4', glow: 1.5 },
  { name: 'PINK', hex: '#f496bb', glow: 1.25 },
];

/** Colours that were renamed, old name to new. Chains stored under the old name
 *  are rewritten on boot, but only while the old name is not a palette entry,
 *  so bringing a name back never turns its chains into something else. */
export const CHAIN_RENAMED: Readonly<Record<string, string>> = { CYAN: 'YELLOW' };

export function chainColor(name: string | null | undefined): ChainColor | null {
  return CHAIN_PALETTE.find((c) => c.name === name) ?? null;
}
