// ── Ticket artwork ───────────────────────────────────────────────────
// Images rendered on the server with next/og, the same renderer as the link
// preview (app/opengraph-image.tsx): the saved ticket image, the mark for the
// Apple pass's icon and logo, and the logo Google Wallet fetches. No binary
// assets in the repo — the mark is the same three paths as components/Logo.

import { ImageResponse } from 'next/og';
import type { DoorGuest } from './door';
import type { PassImages } from './wallet';
import { nodeLabel } from './wallet';
import { qrShape } from './qr';

const BLACK = '#08090b';
const TEXT = '#e6e6e3';
const DIM = '#82827e';
const AMBER = '#ffb000';
export const BRAND = '#3ee63e';

/** The HYPERLINK mark, in one colour. Width is 5/3 of height. */
export function Mark({ color, width }: { color: string; width: number }) {
  return (
    <svg width={width} height={(width * 3) / 5} viewBox="0 0 200 120" fill="none">
      <g stroke={color} strokeWidth={14} strokeLinecap="butt" strokeLinejoin="round">
        <path d="M86 25 H58 A25 25 0 0 0 33 50 V70 A25 25 0 0 0 58 95 H86" />
        <path d="M114 25 H142 A25 25 0 0 1 167 50 V70 A25 25 0 0 1 142 95 H114" />
        <path d="M79 60 H121" />
      </g>
    </svg>
  );
}

export async function png(el: React.ReactElement, width: number, height: number): Promise<Buffer> {
  return Buffer.from(await new ImageResponse(el, { width, height }).arrayBuffer());
}

/**
 * The mark as the site shows it at rest (components/Logo.tsx): off-white,
 * with its scanlines and a low glow. For Google Wallet's logo, which is one
 * for every guest, so it can't take a chain's colour.
 */
export function SiteMark({ width }: { width: number }) {
  return (
    <svg width={width} height={(width * 3) / 5} viewBox="0 0 200 120" fill="none">
      <defs>
        <pattern id="scan" width="4" height="4" patternUnits="userSpaceOnUse">
          <rect width="4" height="4" fill="white" />
          <rect width="4" height="1.5" y="2.5" fill="black" opacity="0.55" />
        </pattern>
        <mask id="scanmask">
          <rect width="200" height="120" fill="url(#scan)" />
        </mask>
        {/* The site's halo at its resting strength: wide, faint blurs. */}
        <filter id="halo" x="-30%" y="-50%" width="160%" height="200%">
          <feGaussianBlur in="SourceGraphic" stdDeviation="3" result="a" />
          <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="b" />
          <feComponentTransfer in="a" result="a2">
            <feFuncA type="linear" slope="0.3" />
          </feComponentTransfer>
          <feComponentTransfer in="b" result="b2">
            <feFuncA type="linear" slope="0.14" />
          </feComponentTransfer>
          <feMerge>
            <feMergeNode in="b2" />
            <feMergeNode in="a2" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      <g filter="url(#halo)">
        <g mask="url(#scanmask)" stroke={TEXT} strokeWidth={14} strokeLinecap="butt" strokeLinejoin="round">
          <path d="M86 25 H58 A25 25 0 0 0 33 50 V70 A25 25 0 0 0 58 95 H86" />
          <path d="M114 25 H142 A25 25 0 0 1 167 50 V70 A25 25 0 0 1 142 95 H114" />
          <path d="M79 60 H121" />
        </g>
      </g>
    </svg>
  );
}

/** A square of black with the mark in the middle: app-icon shaped. With no
 *  colour, the mark as the site shows it at rest. */
export function MarkSquare({ color, size }: { color?: string; size: number }) {
  const width = Math.round(size * 0.78);
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: BLACK,
      }}
    >
      {color ? <Mark color={color} width={width} /> : <SiteMark width={width} />}
    </div>
  );
}

const imageCache = new Map<string, Promise<PassImages>>();

/**
 * The images an Apple pass carries: icon (lock screen, notifications) and logo
 * (top left of the pass, beside "HYPERLINK"), at 1x, 2x and 3x, in the chain's
 * colour. Rendered once per colour per instance.
 */
export function applePassImages(color: string): Promise<PassImages> {
  let p = imageCache.get(color);
  if (!p) {
    p = (async () => {
      const out: PassImages = {};
      for (const [suffix, k] of [['', 1], ['@2x', 2], ['@3x', 3]] as const) {
        const icon = 29 * k;
        out[`icon${suffix}.png`] = await png(<MarkSquare color={color} size={icon} />, icon, icon);
        const h = 50 * k;
        const w = Math.round((h * 5) / 3);
        out[`logo${suffix}.png`] = await png(
          <div style={{ width: '100%', height: '100%', display: 'flex' }}>
            <Mark color={color} width={w} />
          </div>,
          w,
          h
        );
      }
      return out;
    })();
    p.catch(() => imageCache.delete(color));
    imageCache.set(color, p);
  }
  return p;
}

/**
 * The ticket as an image to keep in Photos: the reveal, as the guest saw it —
 * the mark in their chain's colour, the chain's name, their full name under
 * it — and the QR code the door scans.
 */
export function TicketImage({
  guest,
  doorLink,
  edition,
  eventDate,
}: {
  guest: DoorGuest;
  doorLink: string;
  edition: string;
  eventDate: string;
}) {
  const color = guest.chain?.hex ?? BRAND;
  const qr = qrShape(doorLink);
  const node = nodeLabel(guest.position);
  const n = guest.name.length;
  const nameSize = n <= 12 ? 92 : n <= 18 ? 74 : n <= 26 ? 58 : 44;
  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        background: BLACK,
        fontFamily: 'monospace',
        padding: '84px 72px 72px',
        position: 'relative',
      }}
    >
      {guest.demo && (
        <div
          style={{
            display: 'flex',
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            justifyContent: 'center',
            background: AMBER,
            color: BLACK,
            fontSize: 30,
            letterSpacing: 4,
            padding: '12px 0',
            fontWeight: 700,
          }}
        >
          DEMO TICKET · NOT VALID AT THE DOOR
        </div>
      )}
      <Mark color={color} width={250} />
      <div style={{ display: 'flex', color: TEXT, fontSize: 44, letterSpacing: 14, fontWeight: 700, marginTop: 18 }}>
        HYPERLINK
      </div>
      <div style={{ display: 'flex', color: DIM, fontSize: 26, letterSpacing: 4, marginTop: 10 }}>
        {[edition, eventDate].filter(Boolean).join(' · ')}
      </div>
      <div style={{ display: 'flex', color, fontSize: 34, letterSpacing: 6, marginTop: 52 }}>
        {`// ${guest.chain?.name ?? 'HYPERLINK'} CHAIN`}
      </div>
      <div
        style={{
          display: 'flex',
          justifyContent: 'center',
          textAlign: 'center',
          color: TEXT,
          fontSize: nameSize,
          fontWeight: 700,
          letterSpacing: 3,
          lineHeight: 1.1,
          marginTop: 14,
          maxWidth: 936,
        }}
      >
        {guest.name}
      </div>
      <div
        style={{
          display: 'flex',
          background: '#ffffff',
          borderRadius: 28,
          padding: 16,
          marginTop: 56,
          boxShadow: `0 0 0 6px ${color}`,
        }}
      >
        <svg width={540} height={540} viewBox={`0 0 ${qr.size} ${qr.size}`} shapeRendering="crispEdges">
          <rect width={qr.size} height={qr.size} fill="#ffffff" />
          <path d={qr.d} fill="#000000" />
        </svg>
      </div>
      <div style={{ display: 'flex', color: TEXT, fontSize: 30, letterSpacing: 6, marginTop: 44 }}>
        SHOW THIS AT THE DOOR
      </div>
      <div style={{ display: 'flex', color: DIM, fontSize: 26, letterSpacing: 4, marginTop: 12 }}>
        {['ONE TICKET · ONE PERSON', node && `NODE ${node}`].filter(Boolean).join(' · ')}
      </div>
      {guest.camera && (
        <div style={{ display: 'flex', color, fontSize: 26, letterSpacing: 4, marginTop: 22 }}>
          + DISPOSABLE CAMERA · PICKED UP AT THE DOOR
        </div>
      )}
    </div>
  );
}

export const TICKET_IMAGE = { width: 1080, height: 1560 };
