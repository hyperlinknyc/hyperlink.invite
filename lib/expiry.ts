// ── Telling inviters an invitation ran out ───────────────────────────
// expireStaleCodes (lib/invites.ts) retires an invitation nobody opened in
// time as a decline, so its slot comes back to the inviter exactly as when a
// guest says no. A decline also tells them (the guest texts them, and
// /api/decline mails them their own link); this is that telling for expiry,
// where there is no guest to do it.

import { expiryNotices, type ExpiredInvite } from './invites';
import { guestMailConfigured, sendInviteExpired } from './guestmail';
import { notifyExpired } from './notify';

/**
 * Mail each inviter whose invitations just ran out, privately, with their
 * own link to /back — the same link the decline mail carries, which opens
 * their node with no code, straight to resending. One mail per inviter
 * however many of theirs ran out. Then tell the organiser once, saying
 * who was mailed and who still needs a DM.
 *
 * Never throws. Live world only, which is the only world the sweep in
 * /api/status runs on.
 */
export async function tellExpired(
  expired: ExpiredInvite[],
  origin: string
): Promise<void> {
  const notices = expiryNotices(expired);
  if (!notices.length) return;
  const mailed = await Promise.all(
    notices.map((n) =>
      n.email && n.urlToken && guestMailConfigured()
        ? sendInviteExpired(n.email, {
            invitedNames: n.invitedNames,
            nodeUrl: `${origin}/n/${n.urlToken}?back`,
          }).catch(() => false)
        : Promise.resolve(false)
    )
  );
  await notifyExpired(
    notices.map((n, i) => ({ ...n, mailed: mailed[i] })),
    `${origin}/admin`
  ).catch(() => {});
}
