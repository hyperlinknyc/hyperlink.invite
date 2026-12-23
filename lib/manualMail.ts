// ── One mail, by hand ────────────────────────────────────────────────
// /admin picks a kind and a live guest. The mail is built from what is true
// for that guest now, and refused where it would not be (nothing unopened to
// nudge about, address not out, and so on).

import { q } from './db';
import { CODE_TTL_HOURS } from './config';
import { WORLD_LIVE } from './defaults';
import { getSettings } from './settings';
import { ticketsOnFor } from './tickets';
import { nyLocalToUtc } from './ical';
import { hasNoInstagram, tokenForCode } from './invites';
import {
  guestMailConfigured,
  sendAcceptance,
  sendAddress,
  sendInviteBack,
  sendInviteExpired,
  sendNudge,
  sendTicketReminder,
} from './guestmail';

export const MAIL_KINDS = [
  ['acceptance', 'YOU ARE IN'],
  ['nudge', 'INVITE RUNNING OUT'],
  ['declined', 'INVITE DECLINED'],
  ['expired', 'INVITE UNOPENED'],
  ['reminder', 'UNPAID REMINDER'],
  ['address', 'THE ADDRESS'],
] as const;

export type MailKind = (typeof MAIL_KINDS)[number][0];

export const isMailKind = (v: unknown): v is MailKind => MAIL_KINDS.some(([k]) => k === v);

/** Live guests who can be mailed: seated, with an address on file. */
export async function mailableGuests() {
  const rows = await q(
    `SELECT id, position, guest_name, email FROM codes
      WHERE world = $1 AND status = 'accepted' AND email IS NOT NULL
      ORDER BY position`,
    [WORLD_LIVE]
  );
  return rows.map((r) => ({
    id: Number(r.id),
    position: r.position === null ? null : Number(r.position),
    name: String(r.guest_name ?? ''),
    email: String(r.email),
  }));
}

export type ManualResult = { ok: true; to: string } | { ok: false; error: string };

export async function sendToGuest(kind: MailKind, id: number, origin: string): Promise<ManualResult> {
  const no = (error: string): ManualResult => ({ ok: false, error });
  if (!guestMailConfigured()) return no('Mail is not set up.');
  const [me] = await q(
    `SELECT code, email, position, ticket_status FROM codes
      WHERE id = $1 AND world = $2 AND status = 'accepted' AND email IS NOT NULL`,
    [id, WORLD_LIVE]
  );
  if (!me) return no('No such guest, or no email on file.');
  const code = String(me.code);
  const to = String(me.email);
  const position = me.position === null ? null : Number(me.position);
  const s = await getSettings();
  const token = await tokenForCode(code);
  if (!token) return no('That guest has no link.');
  const nodeUrl = `${origin}/n/${token}`;
  const owes = ticketsOnFor(s) && me.ticket_status !== 'paid';
  const night = { eventDate: s.eventDate, eventTime: s.eventTime };
  const done = (ok: boolean): ManualResult =>
    ok ? { ok: true, to } : no('The mail service refused it. Check the Vercel logs.');

  if (kind === 'acceptance') {
    return done(
      await sendAcceptance(to, {
        position,
        nodeUrl,
        ...night,
        hood: s.hood,
        ticketUnpaid: owes,
        noInstagram: await hasNoInstagram(code),
        igHandle: s.igHandle,
        igUrl: s.igUrl,
      })
    );
  }
  if (kind === 'reminder') {
    if (!owes) return no('They do not owe a ticket.');
    return done(await sendTicketReminder(to, { position, nodeUrl, cover: s.cover }));
  }
  if (kind === 'address') {
    const address = s.address.trim();
    const at = s.addressAt.trim() ? nyLocalToUtc(s.addressAt) : null;
    if (!address || !at || at > new Date()) return no("The address isn't out yet.");
    if (owes) return no('They have not paid, so they do not get the address.');
    const ok = await sendAddress(to, { address, nodeUrl, ...night });
    if (ok) await q(`UPDATE codes SET address_mailed = $2 WHERE id = $1`, [id, address]);
    return done(ok);
  }

  // The rest are about one of their invitations. Newest first per slot, so a
  // slot already refilled is not reported as come back.
  const invites = await q(
    `SELECT DISTINCT ON (slot) slot, status, invited_name, declined_reason,
            EXTRACT(EPOCH FROM (
              COALESCE(code_expires_at, created_at + ($2 || ' hours')::interval) - now()
            ))::int AS left_s
       FROM codes WHERE issuer_id = $1 AND slot IS NOT NULL
      ORDER BY slot, id DESC`,
    [id, String(CODE_TTL_HOURS)]
  );
  const name = (r: Record<string, unknown>) => (r.invited_name as string) ?? null;
  if (kind === 'nudge') {
    const open = invites.filter((r) => r.status === 'unused' && Number(r.left_s) > 0);
    if (!open.length) return no('They have no unopened invite.');
    const ok = await sendNudge(to, {
      invitedNames: open.map(name),
      hoursLeft: Math.round(Math.min(...open.map((r) => Number(r.left_s))) / 3600),
      nodeUrl: `${nodeUrl}?nudge`,
    });
    if (ok) {
      // So the automatic nudge does not repeat it.
      await q(`UPDATE codes SET nudged_at = now() WHERE issuer_id = $1 AND status = 'unused'`, [id]);
    }
    return done(ok);
  }
  const expired = kind === 'expired';
  const back = invites.filter(
    (r) => r.status === 'declined' && (r.declined_reason === 'expired') === expired
  );
  if (!back.length) {
    return no(expired ? 'None of their invites ran out.' : 'None of their invites was declined.');
  }
  return done(
    expired
      ? await sendInviteExpired(to, { invitedNames: back.map(name), nodeUrl: `${nodeUrl}?back` })
      : await sendInviteBack(to, { invitedName: name(back[0]), nodeUrl: `${nodeUrl}?back` })
  );
}
