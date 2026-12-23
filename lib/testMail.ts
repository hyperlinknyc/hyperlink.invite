// ── [SEND ME TEST EMAILS] ────────────────────────────────────────────
// One of every guest mail, with made-up details, to an address the organiser
// types in /admin. Nothing is read from or written to the guest list, so the
// links lead nowhere personal and there is no chain colour or wallet button.

import {
  guestMailConfigured,
  sendAcceptance,
  sendAddress,
  sendInviteBack,
  sendInviteExpired,
  sendNudge,
  sendTicketReminder,
} from './guestmail';
import { getSettings } from './settings';
import type { MailKind } from './manualMail';

export type TestMailResult =
  | { ok: true; sent: number }
  | { ok: false; error: string; sent: number };

/** One of each, or only the kind asked for. */
export async function sendTestMails(to: string, origin: string, only?: MailKind): Promise<TestMailResult> {
  if (!guestMailConfigured()) {
    return { ok: false, sent: 0, error: 'Mail is not set up: add GMAIL_USER and GMAIL_APP_PASSWORD.' };
  }
  const s = await getSettings();
  const nodeUrl = `${origin}/n/EXAMPLE`;
  const night = { eventDate: s.eventDate, eventTime: s.eventTime };
  const all: Record<MailKind, () => Promise<boolean>> = {
    acceptance: () =>
      sendAcceptance(to, {
        position: 12,
        nodeUrl,
        ...night,
        hood: s.hood,
        ticketUnpaid: false,
        igHandle: s.igHandle,
        igUrl: s.igUrl,
      }),
    nudge: () => sendNudge(to, { invitedNames: ['JESS'], hoursLeft: 23, nodeUrl }),
    declined: () => sendInviteBack(to, { invitedName: 'JESS', nodeUrl }),
    expired: () => sendInviteExpired(to, { invitedNames: ['JESS'], nodeUrl }),
    reminder: () => sendTicketReminder(to, { position: 12, nodeUrl, cover: s.cover }),
    // Never the real address: this can be sent before the drop, to anyone.
    address: () => sendAddress(to, { address: '123 EXAMPLE ST, BROOKLYN', nodeUrl, ...night }),
  };
  let sent = 0;
  for (const one of only ? [all[only]] : Object.values(all)) {
    if (!(await one())) {
      return { ok: false, sent, error: `Stopped after ${sent}: the mail service refused one. Check the settings and Vercel logs.` };
    }
    sent++;
  }
  return { ok: true, sent };
}
