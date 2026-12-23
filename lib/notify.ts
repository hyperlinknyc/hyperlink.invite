// ── Organiser notifications ──────────────────────────────────────────
// Pushes to the ORGANISER — never to a guest. That distinction is the whole
// reason this file is simple: there is exactly one recipient, who opted in by
// setting the env var, so there is no consent problem, no carrier
// registration, and no phone number to collect at the door.
//
// Channels, picked by whichever env vars are set (both is fine):
//
//   NTFY_TOPIC                     push to a phone via https://ntfy.sh/<topic>.
//                                  No account, no key. The topic name is the
//                                  only secret, so make it long and random —
//                                  anyone who guesses it can read the pushes.
//   NOTIFY_EMAIL                   email, for a paper trail instead. Sent
//                                  through Gmail or Resend (lib/mailer.ts).
//
// With neither set this is a no-op, which is the state the repo ships in.
//
// Nothing here is allowed to affect a guest. Every call is fire-and-forget
// behind a short timeout, and failures are swallowed: a guest declining an
// invitation must not see a slow page or an error because a push failed.

import { gmailConfigured, sendGmail } from './mailer';

const TIMEOUT_MS = 2500;

export type OrganiserNote = {
  title: string;
  body: string;
  /** Deep link the organiser can tap, usually the admin console. */
  url?: string;
};

async function post(url: string, init: RequestInit): Promise<void> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** True when at least one channel is configured. */
export function notifyConfigured(): boolean {
  return Boolean(
    process.env.NTFY_TOPIC ||
      (process.env.NOTIFY_EMAIL && (gmailConfigured() || process.env.RESEND_API_KEY))
  );
}

/**
 * Send one note to the organiser. Never throws, never blocks meaningfully.
 * Call it without awaiting if the caller is on a guest's critical path.
 */
export async function notifyOrganiser(note: OrganiserNote): Promise<void> {
  const jobs: Promise<void>[] = [];

  const topic = process.env.NTFY_TOPIC;
  if (topic) {
    jobs.push(
      post(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
        method: 'POST',
        headers: {
          Title: note.title,
          Tags: 'hyperlink',
          ...(note.url ? { Click: note.url } : {}),
        },
        body: note.body,
      })
    );
  }

  const key = process.env.RESEND_API_KEY;
  const to = process.env.NOTIFY_EMAIL;
  if (to && gmailConfigured()) {
    jobs.push(
      sendGmail({
        to,
        subject: note.title,
        text: note.url ? `${note.body}\n\n${note.url}` : note.body,
      }).then(() => {})
    );
  } else if (key && to) {
    jobs.push(
      post('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: process.env.NOTIFY_FROM ?? 'HYPERLINK <onboarding@resend.dev>',
          to: [to],
          subject: note.title,
          text: note.url ? `${note.body}\n\n${note.url}` : note.body,
        }),
      })
    );
  }

  // allSettled: one channel failing must not stop the other.
  await Promise.allSettled(jobs);
}

/**
 * A guest turned an invitation down, so their inviter is owed a replacement
 * and does not know it. Worth a push: the inviter may not open the site again
 * on their own, and the sooner they refill the slot the longer the chain has
 * to grow before the room seals.
 *
 * The nudge itself goes out from @hyperlink_nyc by hand — this only tells the
 * organiser there is one to send. /admin keeps the full worklist.
 */
export function notifyDecline(ev: {
  inviterName: string;
  chainColor: string | null;
  slot: number;
  declinedBy: string | null;
  adminUrl?: string;
}): Promise<void> {
  const who = ev.declinedBy ? ev.declinedBy.toUpperCase() : 'SOMEONE';
  const chain = ev.chainColor ? ` (${ev.chainColor} chain)` : '';
  return notifyOrganiser({
    title: 'HYPERLINK — invite declined',
    body:
      `${who} declined ${ev.inviterName}'s invite ${ev.slot}${chain}.\n` +
      `${ev.inviterName} has a free slot and can send a replacement — ` +
      `DM them from the account.`,
    url: ev.adminUrl,
  });
}

/**
 * Invitations ran out unopened, which frees their slots the same way a
 * decline does. One note per sweep, not one per code: both of a guest's
 * invitations usually lapse together, and a sweep can retire several
 * guests' at once. `mailed` says which inviters were already told by
 * mail, so the organiser knows who still needs a DM.
 */
export function notifyExpired(
  notices: {
    inviterName: string;
    chainColor: string | null;
    slots: number[];
    invitedNames: (string | null)[];
    mailed: boolean;
  }[],
  adminUrl?: string
): Promise<void> {
  if (!notices.length) return Promise.resolve();
  const count = notices.reduce((s, n) => s + n.slots.length, 0);
  const lines = notices.map((n) => {
    const chain = n.chainColor ? ` (${n.chainColor} chain)` : '';
    const what = n.slots
      .map((s, i) => `invite ${s}${n.invitedNames[i] ? ` to ${n.invitedNames[i]!.toUpperCase()}` : ''}`)
      .join(', ');
    return `${n.inviterName}${chain}: ${what}${n.mailed ? ' — mailed' : ' — not mailed, DM them'}`;
  });
  return notifyOrganiser({
    title: count === 1 ? 'HYPERLINK — invite expired' : `HYPERLINK — ${count} invites expired`,
    body:
      `Nobody opened ${count === 1 ? 'this' : 'these'} in time, so the slot` +
      `${count === 1 ? ' is' : 's are'} free to send again.\n` +
      lines.join('\n'),
    url: adminUrl,
  });
}
