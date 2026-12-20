// ── Guest email ──────────────────────────────────────────────────────
// Deliberately separate from lib/notify.ts, which opens by saying it pushes to
// the organiser and never to a guest. That invariant is worth keeping: one
// recipient who set an env var needs no consent story and no deliverability
// work, and the moment the same file writes to guests both of those stop being
// true. This file is the one that writes to guests.
//
// Needs RESEND_API_KEY and GUEST_MAIL_FROM. There is no fallback sender on
// purpose — notify.ts can get away with resend.dev because it mails one person
// who is expecting it, but mail to guests from an unverified domain lands in
// spam, and this address is the only way back in for someone who has lost
// their code. Unset, guest mail is simply off and the flow still works: the
// original invitation text still carries the code.

const TIMEOUT_MS = 4000;

export function guestMailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY && process.env.GUEST_MAIL_FROM);
}

type Mail = { to: string; subject: string; text: string };

/**
 * Never throws. A guest has already taken their seat by the time anything here
 * runs, and losing a confirmation mail must not read to them as losing the
 * seat. Failures are the organiser's problem to see in Resend, not the
 * guest's to meet as an error.
 */
async function send(mail: Mail): Promise<boolean> {
  if (!guestMailConfigured()) return false;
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
        text: mail.text,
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

/** Plain text, not HTML. It matches the terminal, it cannot render wrong in
 *  anyone's client, and it is the format least likely to be filtered. */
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
}): { subject: string; text: string } {
  const node = opts.position === null ? '' : `NODE #${String(opts.position).padStart(3, '0')}`;
  const lines = [
    'YOU ARE IN.',
    '',
    node,
    [opts.eventDate, opts.eventTime].filter(Boolean).join(' · '),
    opts.hood,
    '',
    'THIS LINK IS HOW YOU GET BACK IN:',
    opts.nodeUrl,
    '',
    'KEEP IT. YOUR CODE ONLY OPENS ONCE.',
    '',
    'THE ADDRESS DROPS 48 HOURS BEFORE,',
    // At this link, for everyone. The account is public, so the address is
    // never posted there: the story only says when it is out.
    ...(opts.noInstagram
      ? ['AT THIS LINK. OPEN IT THEN.']
      : ['AT THIS LINK. OUR STORY SAYS WHEN.']),
  ];
  if (opts.ticketUnpaid) {
    lines.push('', 'YOUR SPOT IS NOT HELD UNTIL THE', 'TICKET IS PAID FOR.');
  }
  return {
    subject: node ? `HYPERLINK — ${node}` : 'HYPERLINK',
    text: lines.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n'),
  };
}

export function sendAcceptance(
  to: string,
  opts: Parameters<typeof acceptanceMail>[0]
): Promise<boolean> {
  return send({ to, ...acceptanceMail(opts) });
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
}): { subject: string; text: string } {
  const who = opts.invitedName?.trim().toUpperCase();
  return {
    subject: 'HYPERLINK — YOUR INVITE CAME BACK',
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
