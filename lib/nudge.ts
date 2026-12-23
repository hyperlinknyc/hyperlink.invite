// ── "Nudge them" ─────────────────────────────────────────────────────
// An invitation still unopened near its deadline: its inviter is mailed
// once, to chase who it is for before the slot comes back (lib/expiry.ts).
// Live world only.

import { q } from './db';
import { CODE_TTL_HOURS, NUDGE_BEFORE_HOURS } from './config';
import { WORLD_LIVE } from './defaults';
import { guestMailConfigured, sendNudge } from './guestmail';

/** Mail every inviter who is due. Returns how many mails went. */
export async function sendNudges(origin: string): Promise<number> {
  if (!guestMailConfigured()) return 0;
  // Claimed before sending, so two sweeps at once cannot both mail.
  const rows = await q(
    `UPDATE codes c SET nudged_at = now()
       FROM codes p
      WHERE p.id = c.issuer_id AND p.status = 'accepted'
        AND p.email IS NOT NULL AND p.url_token IS NOT NULL
        AND c.world = $1 AND c.status = 'unused' AND c.nudged_at IS NULL
        AND COALESCE(c.code_expires_at, c.created_at + ($2 || ' hours')::interval)
            BETWEEN now() AND now() + ($3 || ' hours')::interval
      RETURNING c.slot, c.invited_name, p.email, p.url_token,
        EXTRACT(EPOCH FROM (
          COALESCE(c.code_expires_at, c.created_at + ($2 || ' hours')::interval) - now()
        ))::int AS left_s`,
    [WORLD_LIVE, String(CODE_TTL_HOURS), String(NUDGE_BEFORE_HOURS)]
  );
  // One mail per inviter, however many of theirs are due.
  const by = new Map<string, typeof rows>();
  for (const r of [...rows].sort((a, b) => Number(a.slot) - Number(b.slot))) {
    const k = String(r.url_token);
    by.set(k, [...(by.get(k) ?? []), r]);
  }
  const sent = await Promise.all(
    [...by].map(([token, mine]) =>
      sendNudge(String(mine[0].email), {
        invitedNames: mine.map((r) => (r.invited_name as string) ?? null),
        hoursLeft: Math.round(Math.min(...mine.map((r) => Number(r.left_s))) / 3600),
        // ?nudge opens on the unopened invitations, ready to send again.
        nodeUrl: `${origin}/n/${token}?nudge`,
      })
    )
  );
  return sent.filter(Boolean).length;
}
