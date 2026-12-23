// ── "Your invite came back", only when no text went ──────────────────
// A guest who declines is offered a text back to their inviter. The mail is
// held for a while: if their share sheet reports it sent, or the text's link
// is opened, no mail goes. Otherwise the inviter would never hear, so the
// next sweep mails them (app/api/status, and the daily cron). Live world only.

import { q } from './db';
import { WORLD_LIVE } from './defaults';
import { guestMailConfigured, sendInviteBack } from './guestmail';

/** How long the guest has to send the text before the mail goes instead. */
export const BACK_MAIL_DELAY_MIN = 30;

/** A decline just happened: mail its inviter later, unless a text goes. */
export async function holdBackMail(code: string): Promise<void> {
  await q(
    `UPDATE codes SET mail_back_due = now() + ($2 || ' minutes')::interval
      WHERE code = $1 AND status = 'declined'`,
    [code, String(BACK_MAIL_DELAY_MIN)]
  );
}

/** The text went, or its link was opened: no mail for that one. */
export async function dropBackMail(token: string): Promise<void> {
  if (!/^[a-f0-9]{32}$/.test(token)) return;
  await q(`UPDATE codes SET mail_back_due = NULL WHERE back_token = $1`, [token]);
}

export async function sendDueBackMails(origin: string): Promise<number> {
  if (!guestMailConfigured()) return 0;
  // Claimed before sending. A slot already refilled has nothing to tell.
  const rows = await q(
    `UPDATE codes c SET mail_back_due = NULL
       FROM codes p
      WHERE p.id = c.issuer_id AND c.world = $1 AND c.status = 'declined'
        AND c.mail_back_due <= now()
      RETURNING c.invited_name, p.email, p.url_token, p.status AS inviter_status,
        EXISTS (SELECT 1 FROM codes o WHERE o.issuer_id = c.issuer_id AND o.slot = c.slot
                  AND o.status IN ('unused', 'accepted')) AS refilled`,
    [WORLD_LIVE]
  );
  const sent = await Promise.all(
    rows
      .filter((r) => !r.refilled && r.inviter_status === 'accepted' && r.email && r.url_token)
      .map((r) =>
        sendInviteBack(String(r.email), {
          invitedName: (r.invited_name as string) ?? null,
          nodeUrl: `${origin}/n/${r.url_token}?back`,
        })
      )
  );
  return sent.filter(Boolean).length;
}
