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

import { createHash, createSign } from 'node:crypto';
import type { DoorGuest } from './door';
import { nyLocalToUtc, nyLocalWithOffset } from './ical';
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

/**
 * What the pass says about the address. Once it's out, the address itself:
 * in WHERE on the front, whose change is the lock-screen alert (ADDRESS_ALERT),
 * and in full on the back, with a link to the page that shows it with maps
 * (lib/passAddress.ts).
 */
export type PassAddress =
  | { state: 'sealed' }
  | { state: 'early'; at: string }
  | { state: 'unpaid' }
  | { state: 'open'; address: string; link: string };

/** "2026-08-22T18:00" (New York) as "Sat, Aug 22, 6:00 PM". */
export function dropLabel(at: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})$/.exec(at);
  if (!m) return at;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]));
  return d.toLocaleString('en-US', {
    timeZone: 'UTC',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** The address alert as the lock screen shows it: WHERE's change message
 *  once the address is out, %@ being the address. */
export const ADDRESS_ALERT = 'The address has been released: %@. See you in the dark.';

/** An address typed over several lines (street, then city), as one. */
const oneLine = (address: string) =>
  address
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join(', ');

/** The back of the pass's THE ADDRESS field, and once it's out, the link to
 *  the guest's own address page. */
function addressFields(addr: PassAddress, ev: PassEvent): Record<string, unknown>[] {
  const base = { key: 'address', label: 'THE ADDRESS' };
  switch (addr.state) {
    case 'early':
      return [{ ...base, value: `Drops ${dropLabel(addr.at)}, New York time. This pass will tell you when it's out.` }];
    case 'unpaid':
      return [{ ...base, value: 'Pay for your ticket on your invite link and it opens here.' }];
    case 'open':
      // The address in full, as written. No change message here: the alert
      // comes from WHERE on the front (applePassJson), so it goes once. A
      // guest removed after this has their pass voided and the address taken
      // off it on its next refresh.
      return [
        { ...base, value: addr.address },
        {
          key: 'address-link',
          label: 'DIRECTIONS',
          value: addr.link,
          attributedValue: `<a href="${addr.link}">OPEN IN MAPS</a>`,
        },
      ];
    default:
      return [{ ...base, value: `Not out yet. When it drops, this pass will tell you${ev.igHandle ? `, and so will ${ev.igHandle}` : ''}.` }];
  }
}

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
  ids: { passTypeIdentifier: string; teamIdentifier: string },
  addr: PassAddress = { state: 'sealed' }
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
    // Removed from the list: Wallet greys the pass out and says VOIDED. Its
    // address state is sealed by then (passAddressFor), so the refresh that
    // voids it also takes the address off.
    ...(g.removed ? { voided: true } : {}),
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
    // A changeMessage is what a change to that field says on the lock screen
    // when the pass updates (lib/walletUpdates.ts); %@ is the new value.
    eventTicket: {
      headerFields: [
        {
          key: 'wristband',
          label: g.demo ? 'DEMO · NOT VALID' : 'WRISTBAND',
          value: g.chain?.name ?? '—',
          changeMessage: 'Your wristband: %@',
        },
      ],
      primaryFields: [{ key: 'name', label: 'GUEST', value: g.name }],
      secondaryFields: [
        { key: 'edition', label: 'EDITION', value: ev.edition },
        // Bought with the ticket: the guest sees it here, the door sees it on the scan.
        ...(g.camera ? [{ key: 'camera', label: 'CAMERA', value: 'INCLUDED' }] : []),
        ...(node ? [{ key: 'node', label: 'NODE', value: node, textAlignment: 'PKTextAlignmentRight' }] : []),
      ],
      auxiliaryFields: [
        { key: 'date', label: 'DATE', value: ev.eventDate, changeMessage: 'Date changed: %@' },
        { key: 'time', label: 'TIME', value: ev.eventTime, changeMessage: 'Time changed: %@' },
        // WHERE is the neighbourhood until the address is out, then the
        // address itself, moved to a row of its own (Wallet's row 1) so it has
        // the width. Its change is the drop alert: "The address has been
        // released: <address>. See you in the dark." Wallet alerts only when
        // the words change, so a phone already told stays quiet. A removed
        // guest's pass changes it back without a word.
        ...(addr.state === 'open'
          ? [{ key: 'hood', label: 'WHERE', value: oneLine(addr.address), row: 1, changeMessage: ADDRESS_ALERT }]
          : [
              {
                key: 'hood',
                label: 'WHERE',
                value: ev.hood,
                ...(g.removed ? {} : { changeMessage: 'Location changed: %@' }),
              },
              // Wallet's second row: centred, no label, the size of the date.
              ...(passHasTagline(g)
                ? [{ key: 'tagline', value: TAGLINE, row: 1, textAlignment: 'PKTextAlignmentCenter' }]
                : []),
            ]),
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
        ...addressFields(addr, ev),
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
  images: PassImages,
  addr?: PassAddress
): Promise<Buffer> {
  const e = process.env;
  const json = applePassJson(
    g,
    ev,
    doorLink,
    { passTypeIdentifier: String(e.APPLE_PASS_TYPE_ID), teamIdentifier: String(e.APPLE_TEAM_ID) },
    addr
  );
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

/** A short fingerprint of what a pass says, for its Google id. */
const fingerprint = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 8);

/**
 * The claims for a "save to Google Wallet" link. The class (the event) and the
 * object (this guest's ticket) travel together in the token, so nothing has
 * to be created through Google's API first: the save makes both.
 *
 * Google keeps the first version of a class or object saved under an id and
 * ignores what later saves say. So each id ends in a fingerprint of what it
 * says: change the date, time or a colour and the next save makes a new one,
 * right, instead of reusing the old.
 */
export function googleClaims(
  g: DoorGuest,
  ev: PassEvent,
  doorLink: string,
  o: {
    issuerId: string;
    email: string;
    origin: string;
    now?: Date;
    /** The address, once it's out, so a pass saved after the drop has it. */
    addr?: PassAddress;
    /** The id this ticket was first saved under (lib/googleLive.ts). */
    objectId?: string;
  }
): Record<string, unknown> {
  const open = o.addr?.state === 'open' ? o.addr : null;
  const node = nodeLabel(g.position);
  const { start, end } = times(ev);
  // New York's clock, with its offset: Google shows the clock part as
  // written, so a UTC time read 10 PM as 3 AM.
  const startAt = start ? nyLocalWithOffset(ev.startsAt) : null;
  const endAt = startAt && end ? nyLocalWithOffset(ev.endsAt) : null;
  const eventClass = {
    issuerName: EVENT_NAME,
    reviewStatus: 'UNDER_REVIEW',
    eventName: lv(`${EVENT_NAME} — ${ev.edition}`),
    hexBackgroundColor: BLACK,
    logo: {
      // The site's mark at rest. Google keeps the image it first fetched for
      // a class, so a new look needs a new address (and so a new class id).
      sourceUri: { uri: `${o.origin}/api/pass/mark?size=660&tone=plain` },
      contentDescription: lv(EVENT_NAME),
    },
    ...(startAt ? { dateTime: { start: startAt, ...(endAt ? { end: endAt } : {}) } } : {}),
  };
  const classId = `${o.issuerId}.${gid(`hyperlink_${ev.edition}`) || 'hyperlink'}_${fingerprint(eventClass)}`;
  const ticket = {
    classId,
    state: g.removed ? 'INACTIVE' : 'ACTIVE',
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
      ...(open ? [{ id: 'address', header: 'THE ADDRESS', body: oneLine(open.address) }] : []),
      { id: 'when', header: 'WHEN', body: [ev.eventDate, ev.eventTime].filter(Boolean).join(' · ') },
      ...(g.camera
        ? [{ id: 'camera', header: 'CAMERA', body: 'Included. The door hands it over when you scan in.' }]
        : []),
    ],
    ...(open ? { linksModuleData: { uris: [{ id: 'maps', uri: open.link, description: 'OPEN IN MAPS' }] } } : {}),
  };
  return {
    iss: o.email,
    aud: 'google',
    typ: 'savetowallet',
    iat: Math.floor((o.now ?? new Date()).getTime() / 1000),
    origins: [o.origin],
    payload: {
      eventTicketClasses: [{ id: classId, ...eventClass }],
      eventTicketObjects: [
        {
          id: o.objectId ?? `${o.issuerId}.${g.demo ? 'demo_' : ''}${g.token}_${fingerprint(ticket)}`,
          ...ticket,
        },
      ],
    },
  };
}

export type GoogleSave = { url: string; objectId: string; classId: string };

/** The link that opens Google Wallet's save screen, and the ids it saves
 *  under. Null when unconfigured. */
export function googleSave(
  g: DoorGuest,
  ev: PassEvent,
  doorLink: string,
  origin: string,
  extra: { addr?: PassAddress; objectId?: string } = {}
): GoogleSave | null {
  const sa = serviceAccount();
  const issuerId = process.env.GOOGLE_WALLET_ISSUER_ID;
  if (!sa || !issuerId) return null;
  const claims = googleClaims(g, ev, doorLink, { issuerId, email: sa.client_email, origin, ...extra });
  const object = (claims.payload as { eventTicketObjects: { id: string; classId: string }[] }).eventTicketObjects[0];
  return {
    url: `https://pay.google.com/gp/v/save/${signJwt(claims, sa.private_key)}`,
    objectId: object.id,
    classId: object.classId,
  };
}

export const googleSaveUrl = (g: DoorGuest, ev: PassEvent, doorLink: string, origin: string): string | null =>
  googleSave(g, ev, doorLink, origin)?.url ?? null;

function signJwt(claims: Record<string, unknown>, key: string): string {
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify(claims));
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(key);
  return `${head}.${body}.${b64url(sig)}`;
}

/** The service account's signed request for an API token. */
export function googleTokenAssertion(now = new Date()): string | null {
  const sa = serviceAccount();
  if (!sa) return null;
  const iat = Math.floor(now.getTime() / 1000);
  return signJwt(
    {
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/wallet_object.issuer',
      aud: 'https://oauth2.googleapis.com/token',
      iat,
      exp: iat + 3600,
    },
    sa.private_key
  );
}
