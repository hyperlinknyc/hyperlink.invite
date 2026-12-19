// ── Wallet passes ────────────────────────────────────────────────────
// The ticket as an Apple Wallet pass and a Google Wallet pass. Both carry the
// same QR code as the ticket on screen, so the door scans them the same way.
//
// Each switches itself on when its credentials are present, the way the
// ticket desk does with Stripe keys (lib/tickets.ts). Unset, the button is
// simply not offered and the guest still has the QR on screen and the saved
// image. Nothing here is needed for the door to work.
//
//   Apple   APPLE_PASS_TYPE_ID, APPLE_TEAM_ID, APPLE_PASS_CERT, APPLE_PASS_KEY,
//           APPLE_WWDR_CERT, and APPLE_PASS_KEY_PASSPHRASE if the key has one.
//           Needs a paid Apple Developer account: a Pass Type ID and its
//           certificate. PEMs may be pasted as-is or base64-encoded.
//   Google  GOOGLE_WALLET_ISSUER_ID, and GOOGLE_WALLET_SERVICE_ACCOUNT: the
//           service account's JSON key, pasted whole. Free; the issuer
//           account starts in demo mode, where only test users can save,
//           until Google approves it for everyone.
//
// See RUNBOOK → Wallet passes for setting both up.

import { createSign } from 'node:crypto';
import type { DoorGuest } from './door';
import { nyLocalToUtc } from './ical';
import { passSerial, walletAuthToken } from './walletService';

const EVENT_NAME = 'HYPERLINK';

export const TAGLINE = 'EVERY LINK LEADS TO ANOTHER';

/**
 * Whether an Apple pass carries TAGLINE, as a row of its own under DATE ·
 * TIME · WHERE. Demo passes first, to see how Wallet lays it out on a real
 * phone; to give it to everyone, return true.
 */
export const passHasTagline = (g: DoorGuest) => g.demo;

/** What a pass needs from the settings. */
export type PassEvent = {
  edition: string;
  eventDate: string;
  eventTime: string;
  hood: string;
  igHandle: string;
  startsAt: string;
  endsAt: string;
};

/** A PEM from an env var: pasted with real newlines, with "\n" escapes (as a
 *  JSON key file has them), or base64-encoded whole. */
export function pem(value: string | undefined): string {
  const v = (value ?? '').trim();
  if (!v) return '';
  if (v.includes('-----BEGIN')) return v.replace(/\\n/g, '\n');
  try {
    const decoded = Buffer.from(v, 'base64').toString('utf8');
    return decoded.includes('-----BEGIN') ? decoded : '';
  } catch {
    return '';
  }
}

export function appleWalletConfigured(): boolean {
  const e = process.env;
  return !!(
    e.APPLE_PASS_TYPE_ID &&
    e.APPLE_TEAM_ID &&
    pem(e.APPLE_PASS_CERT) &&
    pem(e.APPLE_PASS_KEY) &&
    pem(e.APPLE_WWDR_CERT)
  );
}

type ServiceAccount = { client_email: string; private_key: string };

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GOOGLE_WALLET_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const j = JSON.parse(text) as Partial<ServiceAccount>;
    if (!j.client_email || !j.private_key) return null;
    return { client_email: j.client_email, private_key: pem(j.private_key) };
  } catch {
    return null;
  }
}

export function googleWalletConfigured(): boolean {
  return !!(process.env.GOOGLE_WALLET_ISSUER_ID && serviceAccount());
}

// ── shared copy ──────────────────────────────────────────────────────

export const nodeLabel = (position: number | null) =>
  position == null ? '' : `#${String(position).padStart(3, '0')}`;

function rgb(hex: string): string {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

const BLACK = '#08090b';
const DIM = '#82827e';
const BRAND = '#3ee63e';

function times(ev: PassEvent): { start: Date | null; end: Date | null } {
  const start = ev.startsAt ? nyLocalToUtc(ev.startsAt) : null;
  const end = ev.endsAt ? nyLocalToUtc(ev.endsAt) : null;
  return { start, end: start && end && end > start ? end : null };
}

// ── Apple ────────────────────────────────────────────────────────────

/**
 * pass.json for an event ticket. Black, like the terminal, with the guest's
 * name and wristband in their chain's colour: the pass itself reads as the
 * wristband at a glance, before anyone scans it.
 */
export function applePassJson(
  g: DoorGuest,
  ev: PassEvent,
  doorLink: string,
  ids: { passTypeIdentifier: string; teamIdentifier: string }
): Record<string, unknown> {
  const color = g.chain?.hex ?? BRAND;
  const node = nodeLabel(g.position);
  const { start, end } = times(ev);
  const serial = passSerial(g.token, g.demo);
  // Where the phone reports the pass added or deleted (lib/walletService.ts).
  // Wallet only talks to https, so a pass made on localhost goes without.
  const origin = new URL(doorLink).origin;
  return {
    formatVersion: 1,
    ...ids,
    // One pass per ticket. Saving it twice replaces it rather than adding a
    // second copy to the wallet.
    serialNumber: serial,
    ...(origin.startsWith('https://')
      ? { webServiceURL: `${origin}/api/wallet`, authenticationToken: walletAuthToken(serial) }
      : {}),
    organizationName: EVENT_NAME,
    description: `${EVENT_NAME} — ${ev.edition}`,
    logoText: EVENT_NAME,
    backgroundColor: rgb(BLACK),
    foregroundColor: rgb(color),
    labelColor: rgb(DIM),
    sharingProhibited: true,
    ...(start ? { relevantDate: start.toISOString() } : {}),
    // Greyed out in the wallet the morning after.
    ...(end ? { expirationDate: new Date(end.getTime() + 12 * 3600e3).toISOString() } : {}),
    barcodes: [
      {
        format: 'PKBarcodeFormatQR',
        message: doorLink,
        messageEncoding: 'iso-8859-1',
        ...(node ? { altText: `NODE ${node}` } : {}),
      },
    ],
    eventTicket: {
      headerFields: [
        { key: 'wristband', label: g.demo ? 'DEMO · NOT VALID' : 'WRISTBAND', value: g.chain?.name ?? '—' },
      ],
      primaryFields: [{ key: 'name', label: 'GUEST', value: g.name }],
      secondaryFields: [
        { key: 'edition', label: 'EDITION', value: ev.edition },
        // Bought with the ticket: the guest sees it here, the door sees it on the scan.
        ...(g.camera ? [{ key: 'camera', label: 'CAMERA', value: 'INCLUDED' }] : []),
        ...(node ? [{ key: 'node', label: 'NODE', value: node, textAlignment: 'PKTextAlignmentRight' }] : []),
      ],
      auxiliaryFields: [
        { key: 'date', label: 'DATE', value: ev.eventDate },
        { key: 'time', label: 'TIME', value: ev.eventTime },
        { key: 'hood', label: 'WHERE', value: ev.hood },
        // Wallet's second row (row 1): centred, no label, the size of the date.
        ...(passHasTagline(g)
          ? [{ key: 'tagline', value: TAGLINE, row: 1, textAlignment: 'PKTextAlignmentCenter' }]
          : []),
      ],
      backFields: [
        {
          key: 'door',
          label: 'AT THE DOOR',
          value: 'Show this code. One ticket, one person — it only scans in once.',
        },
        ...(g.camera
          ? [{ key: 'camera-note', label: 'YOUR CAMERA', value: 'A disposable camera comes with your ticket. The door hands it over when you scan in.' }]
          : []),
        {
          key: 'address',
          label: 'THE ADDRESS',
          value: `Drops 48 hours before, on ${ev.igHandle} and at your invite link. Not on this pass.`,
        },
      ],
    },
  };
}

export type PassImages = Record<string, Buffer>;

/** The signed .pkpass. Throws if the credentials are missing or wrong. */
export async function buildApplePass(
  g: DoorGuest,
  ev: PassEvent,
  doorLink: string,
  images: PassImages
): Promise<Buffer> {
  const e = process.env;
  const json = applePassJson(g, ev, doorLink, {
    passTypeIdentifier: String(e.APPLE_PASS_TYPE_ID),
    teamIdentifier: String(e.APPLE_TEAM_ID),
  });
  const { PKPass } = await import('passkit-generator');
  const pass = new PKPass(
    { 'pass.json': Buffer.from(JSON.stringify(json)), ...images },
    {
      wwdr: pem(e.APPLE_WWDR_CERT),
      signerCert: pem(e.APPLE_PASS_CERT),
      signerKey: pem(e.APPLE_PASS_KEY),
      ...(e.APPLE_PASS_KEY_PASSPHRASE ? { signerKeyPassphrase: e.APPLE_PASS_KEY_PASSPHRASE } : {}),
    }
  );
  return pass.getAsBuffer();
}

// ── Google ───────────────────────────────────────────────────────────

const b64url = (b: Buffer | string) =>
  Buffer.from(b).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

const lv = (value: string) => ({ defaultValue: { language: 'en-US', value } });

/** Google allows letters, digits, '.', '_' and '-' after the issuer id. */
const gid = (s: string) => s.toLowerCase().replace(/[^a-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');

/**
 * The claims for a "save to Google Wallet" link. The class (the event) and the
 * object (this guest's ticket) travel together in the token, so nothing has
 * to be created through Google's API first: the save makes both.
 */
export function googleClaims(
  g: DoorGuest,
  ev: PassEvent,
  doorLink: string,
  o: { issuerId: string; email: string; origin: string; now?: Date }
): Record<string, unknown> {
  const node = nodeLabel(g.position);
  const { start, end } = times(ev);
  const classId = `${o.issuerId}.${gid(`hyperlink_${ev.edition}`) || 'hyperlink'}`;
  return {
    iss: o.email,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor((o.now ?? new Date()).getTime() / 1000),
    origins: [o.origin],
    payload: {
      eventTicketClasses: [
        {
          id: classId,
          issuerName: EVENT_NAME,
          reviewStatus: 'UNDER_REVIEW',
          eventName: lv(`${EVENT_NAME} — ${ev.edition}`),
          hexBackgroundColor: BLACK,
          logo: {
            sourceUri: { uri: `${o.origin}/api/pass/mark?size=660` },
            contentDescription: lv(EVENT_NAME),
          },
          ...(start ? { dateTime: { start: start.toISOString(), ...(end ? { end: end.toISOString() } : {}) } } : {}),
        },
      ],
      eventTicketObjects: [
        {
          id: `${o.issuerId}.${g.demo ? 'demo_' : ''}${g.token}`,
          classId,
          state: 'ACTIVE',
          ticketHolderName: g.name,
          ...(node ? { ticketNumber: node } : {}),
          // The pass itself in the wristband's colour: Google picks the text
          // colour to read on it.
          hexBackgroundColor: g.chain?.hex ?? BRAND,
          barcode: { type: 'QR_CODE', value: doorLink, ...(node ? { alternateText: `NODE ${node}` } : {}) },
          textModulesData: [
            {
              id: 'wristband',
              header: g.demo ? 'DEMO · NOT VALID' : 'WRISTBAND',
              body: g.chain?.name ?? '—',
            },
            { id: 'when', header: 'WHEN', body: [ev.eventDate, ev.eventTime].filter(Boolean).join(' · ') },
            ...(g.camera
              ? [{ id: 'camera', header: 'CAMERA', body: 'Included. The door hands it over when you scan in.' }]
              : []),
          ],
        },
      ],
    },
  };
}

/** The link that opens Google Wallet's save screen. Null when unconfigured. */
export function googleSaveUrl(g: DoorGuest, ev: PassEvent, doorLink: string, origin: string): string | null {
  const sa = serviceAccount();
  const issuerId = process.env.GOOGLE_WALLET_ISSUER_ID;
  if (!sa || !issuerId) return null;
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(googleClaims(g, ev, doorLink, { issuerId, email: sa.client_email, origin })));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(sa.private_key);
  return `https://pay.google.com/gp/v/save/${head}.${body}.${b64url(sig)}`;
}
