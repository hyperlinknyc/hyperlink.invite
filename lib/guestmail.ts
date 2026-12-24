// ── Guest email ──────────────────────────────────────────────────────
// Deliberately separate from lib/notify.ts, which opens by saying it pushes to
// the organiser and never to a guest. That invariant is worth keeping: one
// recipient who set an env var needs no consent story and no deliverability
// work, and the moment the same file writes to guests both of those stop being
// true. This file is the one that writes to guests.
//
// Needs GMAIL_USER and GMAIL_APP_PASSWORD, or RESEND_API_KEY and
// GUEST_MAIL_FROM (lib/mailer.ts). There is no fallback Resend sender on
// purpose — notify.ts can get away with resend.dev because it mails one person
// who is expecting it, but mail to guests from an unverified domain lands in
// spam, and this address is the only way back in for someone who has lost
// their code. Unset, guest mail is simply off and the flow still works: the
// original invitation text still carries the code.

import { gmailConfigured, sendGmail } from './mailer';
import { mailHtml, type MailLook } from './mailHtml';
import { personalFor } from './mailPersonal';

const TIMEOUT_MS = 4000;

export function guestMailConfigured(): boolean {
  return (
    gmailConfigured() || Boolean(process.env.RESEND_API_KEY && process.env.GUEST_MAIL_FROM)
  );
}

type Mail = {
  to: string;
  subject: string;
  text: string;
  offerWallet?: boolean;
  /** Ask them to rescue it from spam: on the first mail a guest gets. */
  spamNote?: boolean;
} & MailLook;

/** No mail can stop being forwarded, so each one asks. */
export const NO_FORWARD = "DON'T FORWARD THIS. THE LINK IS YOURS ALONE.";
export const SPAM_NOTE = ['IN SPAM OR JUNK? MOVE IT TO YOUR INBOX,', "SO YOU DON'T MISS THE NEXT ONE."];

/**
 * Never throws. A guest has already taken their seat by the time anything here
 * runs, and losing a confirmation mail must not read to them as losing the
 * seat. Failures are the organiser's problem to see in the logs or in
 * Resend, not the guest's to meet as an error.
 */
async function send(mail: Mail): Promise<boolean> {
  if (!guestMailConfigured()) return false;
  const me = await personalFor(mail.text);
  const offered = mail.offerWallet ? me.wallet : [];
  const note = mail.spamNote ? ['', ...SPAM_NOTE] : [];
  const text = [mail.text, ...(offered.length ? ['', ...offered.map(([url]) => url)] : []), ...note, '', NO_FORWARD].join('\n');
  const html = mailHtml(text, {
    big: mail.big,
    small: [...SPAM_NOTE, NO_FORWARD],
    chain: me.chain,
    buttons: { ...mail.buttons, ...Object.fromEntries(offered) },
  });
  if (gmailConfigured()) {
    return sendGmail({ to: mail.to, subject: mail.subject, text, html });
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.GUEST_MAIL_FROM,
        to: [mail.to],
        subject: mail.subject,
        text,
        html,
      }),
      signal: ctl.signal,
    });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/** The words of the mail. send() adds the branded version (lib/mailHtml.ts);
 *  the plain text goes along for clients that show no HTML. */
export function acceptanceMail(opts: {
  position: number | null;
  nodeUrl: string;
  eventDate: string;
  eventTime: string;
  hood: string;
  ticketUnpaid: boolean;
  /** They have no Instagram, so there is no story to tell them the address
   *  is out: they are told to open the link then. */
  noInstagram?: boolean;
  /** The party's account, from /admin: they are asked to follow it. */
  igHandle?: string;
  igUrl?: string;
}): { subject: string; text: string } & MailLook {
  const node = opts.position === null ? '' : `NODE #${String(opts.position).padStart(3, '0')}`;
  const lines = [
    'YOU ARE IN.',
    '',
    node,
    [opts.eventDate, opts.eventTime].filter(Boolean).join(' · '),
    opts.hood,
    '',
    'KEEP THIS. IT IS HOW YOU GET BACK IN:',
    opts.nodeUrl,
    '',
    'THE ADDRESS DROPS 48 HOURS BEFORE,',
    // At this link, for everyone. The account is public, so the address is
    // never posted there: the story only says when it is out.
    ...(opts.noInstagram
      ? ['AT THIS LINK. OPEN IT THEN.']
      : ['AT THIS LINK. OUR STORY SAYS WHEN.']),
  ];
  // Nobody can tell from here who already follows, so it says "if".
  if (!opts.noInstagram && opts.igHandle && opts.igUrl) {
    lines.push('', 'NOT FOLLOWING YET?', opts.igUrl);
  }
  if (opts.ticketUnpaid) {
    lines.push('', 'YOUR SPOT IS NOT HELD UNTIL THE', 'TICKET IS PAID FOR.');
  }
  return {
    subject: node ? `YOU ARE IN — ${node}` : 'YOU ARE IN',
    buttons: {
      [opts.nodeUrl]: 'OPEN MY NODE',
      ...(opts.igUrl ? { [opts.igUrl]: `FOLLOW ${(opts.igHandle ?? '').toUpperCase()}` } : {}),
    },
    text: lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n'),
  };
}

export function sendAcceptance(
  to: string,
  opts: Parameters<typeof acceptanceMail>[0]
): Promise<boolean> {
  return send({ to, ...acceptanceMail(opts), offerWallet: true, spamNote: true });
}

/**
 * An invitation they sent came back: the guest it was for declined. Sent to
 * the inviter alone, with their own link, which opens their node with no
 * code, straight to the board where the freed slot waits as a new code.
 * The guest who declined also texts them (sendBackMessage in app/cards.ts),
 * but that text can carry nothing of the inviter's; this can.
 */
export function inviteBackMail(opts: {
  invitedName: string | null;
  nodeUrl: string;
}): { subject: string; text: string } & MailLook {
  const who = opts.invitedName?.trim().toUpperCase();
  return {
    // Named, so two that came back do not stack into one conversation.
    subject: who ? `HYPERLINK — ${who} CAN'T MAKE IT` : 'HYPERLINK — YOUR INVITE CAME BACK',
    buttons: { [opts.nodeUrl]: 'NAME SOMEONE NEW' },
    text: [
      'YOUR INVITE CAME BACK.',
      '',
      who ? `${who} CAN'T MAKE IT.` : 'THEY CAN\'T MAKE IT.',
      'THE INVITATION IS YOURS AGAIN —',
      'NAME SOMEONE NEW AND SEND IT.',
      '',
      'THIS LINK OPENS YOUR NODE. NO CODE NEEDED:',
      opts.nodeUrl,
    ].join('\n'),
  };
}

export function sendInviteBack(
  to: string,
  opts: Parameters<typeof inviteBackMail>[0]
): Promise<boolean> {
  return send({ to, ...inviteBackMail(opts) });
}

/**
 * Invitations they sent ran out unopened, so they came back the way a
 * decline does (expireStaleCodes in lib/invites.ts). Nobody said no, so it
 * never says anyone can't make it, and it says "in time" rather than a
 * number of hours: an extension from admin moves a code's own deadline.
 *
 * One mail for every invitation of theirs that ran out in the same sweep.
 * The link opens /back, which takes one returned invitation at a time.
 */
export function inviteExpiredMail(opts: {
  /** Who each was addressed to; null where nobody was named. */
  invitedNames: (string | null)[];
  nodeUrl: string;
}): { subject: string; text: string } & MailLook {
  const n = Math.max(1, opts.invitedNames.length);
  const named = opts.invitedNames
    .map((w) => w?.trim().toUpperCase() || null)
    .filter((w): w is string => !!w);
  const head =
    n === 1
      ? named.length
        ? [`${named[0]} DIDN'T OPEN IT IN TIME,`, "SO IT'S YOURS AGAIN —", 'NAME SOMEONE NEW AND SEND IT.']
        : ['NOBODY OPENED IT IN TIME,', "SO IT'S YOURS AGAIN —", 'NAME SOMEONE NEW AND SEND IT.']
      : named.length === n
        ? [
            `${named.slice(0, -1).join(', ')} AND ${named[n - 1]}`,
            "DIDN'T OPEN THEIRS IN TIME,",
            "SO THEY'RE YOURS AGAIN —",
            'NAME SOMEONE NEW FOR EACH.',
          ]
        : [
            `${n} OF YOUR INVITES WENT UNOPENED,`,
            "SO THEY'RE YOURS AGAIN —",
            'NAME SOMEONE NEW FOR EACH.',
          ];
  return {
    subject: n === 1 ? 'HYPERLINK — YOUR INVITE WENT UNOPENED' : 'HYPERLINK — YOUR INVITES WENT UNOPENED',
    buttons: { [opts.nodeUrl]: 'NAME SOMEONE NEW' },
    text: [
      n === 1 ? 'YOUR INVITE CAME BACK.' : 'YOUR INVITES CAME BACK.',
      '',
      ...head,
      '',
      ...(n === 1 ? [] : ['OPEN THE LINK ONCE FOR EACH ONE.', '']),
      'THIS LINK OPENS YOUR NODE. NO CODE NEEDED:',
      opts.nodeUrl,
    ].join('\n'),
  };
}

export function sendInviteExpired(
  to: string,
  opts: Parameters<typeof inviteExpiredMail>[0]
): Promise<boolean> {
  return send({ to, ...inviteExpiredMail(opts) });
}

/** The nudge for a seat that accepted and never paid. The only channel that
 *  reaches someone who has not paid — Instagram cannot, since the follow is a
 *  request waiting on approval. */
export function sendTicketReminder(
  to: string,
  opts: { position: number | null; nodeUrl: string; cover: string }
): Promise<boolean> {
  const node =
    opts.position === null ? 'YOUR NODE' : `NODE #${String(opts.position).padStart(3, '0')}`;
  return send({
    to,
    subject: `HYPERLINK — ${node} IS UNPAID`,
    buttons: { [opts.nodeUrl]: 'PAY FOR MY TICKET' },
    text: [
      `${node} IS STILL UNPAID.`,
      '',
      `COVER: ${opts.cover}`,
      '',
      'YOUR SPOT IS NOT HELD UNTIL THE',
      'TICKET IS PAID FOR.',
      '',
      opts.nodeUrl,
    ].join('\n'),
  });
}

/** An invitation of theirs is still unopened and will soon run out: asked
 *  once, so they can nudge who it is for (lib/nudge.ts). Never carries the
 *  invitation's code. */
export function nudgeMail(opts: {
  /** Who each was addressed to; null where nobody was named. */
  invitedNames: (string | null)[];
  /** Hours left on the one that runs out first. */
  hoursLeft: number;
  nodeUrl: string;
}): { subject: string; text: string } & MailLook {
  const n = opts.invitedNames.length;
  const names = opts.invitedNames.map((x) => x?.trim().toUpperCase()).filter(Boolean) as string[];
  const h = Math.max(1, opts.hoursLeft);
  const left = `${h} ${h === 1 ? 'HOUR' : 'HOURS'}`;
  // Named only when every one of them is, or the headline leaves one out.
  const who = names.length === n ? names.join(' AND ') : '';
  const headline = who
    ? `${who} ${n === 1 ? "HASN'T" : "HAVEN'T"} OPENED IT.`
    : n === 1
      ? 'YOUR INVITE IS STILL UNOPENED.'
      : `${n} OF YOUR INVITES ARE UNOPENED.`;
  return {
    subject: `HYPERLINK — ${left} LEFT ON YOUR ${n === 1 ? 'INVITE' : 'INVITES'}`,
    buttons: { [opts.nodeUrl]: 'SEND IT AGAIN' },
    text: [
      headline,
      '',
      n === 1 ? `IT EXPIRES IN ABOUT ${left}.` : `THE FIRST EXPIRES IN ABOUT ${left}.`,
      'SEND IT AGAIN, OR TEXT THEM.',
      '',
      opts.nodeUrl,
    ].join('\n'),
  };
}

export function sendNudge(to: string, opts: Parameters<typeof nudgeMail>[0]): Promise<boolean> {
  return send({ to, ...nudgeMail(opts) });
}

export function addressMail(opts: { address: string; nodeUrl: string; eventDate: string; eventTime: string }): {
  subject: string;
  text: string;
} & MailLook {
  const address = opts.address.trim().replace(/\s*\n\s*/g, ', ');
  const maps = `https://maps.google.com/?q=${encodeURIComponent(address)}`;
  return {
    subject: 'HYPERLINK — THE ADDRESS',
    big: address,
    buttons: { [opts.nodeUrl]: 'OPEN MY TICKET', [maps]: 'OPEN IN MAPS' },
    text: [
      'THE ADDRESS IS OUT.',
      '',
      address,
      [opts.eventDate, opts.eventTime].filter(Boolean).join(' · '),
      '',
      opts.nodeUrl,
      maps,
    ].join('\n'),
  };
}

export function sendAddress(to: string, opts: Parameters<typeof addressMail>[0]): Promise<boolean> {
  return send({ to, ...addressMail(opts), offerWallet: true });
}
