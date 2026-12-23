// ── How mail leaves ──────────────────────────────────────────────────
// Gmail when GMAIL_USER and GMAIL_APP_PASSWORD are set, otherwise Resend.
// Who is written to, and what, is decided by the callers (lib/guestmail.ts,
// lib/notify.ts).

import { randomUUID } from 'node:crypto';
import nodemailer, { type Transporter } from 'nodemailer';

const SMTP_TIMEOUT_MS = 10_000;

export function gmailConfigured(): boolean {
  return Boolean(process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD);
}

let transport: { key: string; t: Transporter } | null = null;
let stand: Transporter | null = null;
/** Tests: catch Gmail mail in a stand-in transport. */
export function setMailTransport(t: Transporter | null) {
  stand = t;
}

function gmail(): Transporter {
  if (stand) return stand;
  const user = process.env.GMAIL_USER!;
  // Google shows app passwords in groups of four; the spaces are not part of it.
  const pass = process.env.GMAIL_APP_PASSWORD!.replace(/\s+/g, '');
  const key = `${user}:${pass}`;
  if (transport?.key !== key) {
    transport = {
      key,
      t: nodemailer.createTransport({
        service: 'gmail',
        auth: { user, pass },
        connectionTimeout: SMTP_TIMEOUT_MS,
        greetingTimeout: SMTP_TIMEOUT_MS,
        socketTimeout: SMTP_TIMEOUT_MS,
      }),
    };
  }
  return transport.t;
}

/** Send one plain-text mail through Gmail. False if Gmail did not take it. */
export async function sendGmail(mail: {
  to: string;
  subject: string;
  text: string;
  html?: string;
}): Promise<boolean> {
  try {
    await gmail().sendMail({
      from: { name: 'HYPERLINK', address: process.env.GMAIL_USER! },
      to: mail.to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      // Gmail folds what repeats down a conversation behind "…". This, with
      // the unseen marker in mailHtml, keeps each mail shown whole.
      headers: { 'X-Entity-Ref-ID': randomUUID() },
    });
    return true;
  } catch (e) {
    console.error('gmail send failed:', e instanceof Error ? e.message : e);
    return false;
  }
}
