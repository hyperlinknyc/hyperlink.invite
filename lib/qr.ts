// ── QR codes ─────────────────────────────────────────────────────────
// The ticket's QR, drawn as a single SVG path: one rectangle per run of dark
// modules in a row. One shape serves the terminal (as an SVG image), the
// saved ticket image (inline in next/og) and the tests (which decode it), so
// all three are the same code by construction.
//
// Black on white, always. Plenty of scanners read an inverted (light on dark)
// code, but not every one, and not iOS's camera in poor light — and the door
// is the one place this has to work first time.

import QRCode from 'qrcode';

/** The quiet zone, in modules. The spec asks for four, and a ticket held up
 *  in a dark doorway is exactly when the margin matters. */
export const QUIET = 4;

export type QrShape = {
  /** Modules across, quiet zone included. The SVG viewBox is size × size. */
  size: number;
  /** The dark modules, in viewBox units. */
  d: string;
  /** Raw access for tests and anything else that needs the grid. */
  modules: number;
  dark: (x: number, y: number) => boolean;
};

/**
 * Error correction M: survives a cracked screen or a thumb over one corner,
 * and keeps a ticket link down to a 29×29 code, large modules at any size.
 */
export function qrShape(text: string): QrShape {
  const { modules } = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const n = modules.size;
  const dark = (x: number, y: number) => modules.data[y * n + x] === 1;
  const parts: string[] = [];
  for (let y = 0; y < n; y++) {
    let x = 0;
    while (x < n) {
      if (!dark(x, y)) {
        x++;
        continue;
      }
      const start = x;
      while (x < n && dark(x, y)) x++;
      parts.push(`M${start + QUIET} ${y + QUIET}h${x - start}v1h-${x - start}z`);
    }
  }
  return { size: n + QUIET * 2, d: parts.join(''), modules: n, dark };
}

/** A standalone SVG document: white square, black modules, crisp edges. */
export function qrSvg(text: string): string {
  const { size, d } = qrShape(text);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" ` +
    `shape-rendering="crispEdges"><rect width="${size}" height="${size}" fill="#fff"/>` +
    `<path d="${d}" fill="#000"/></svg>`
  );
}

/** The same, ready for an <img src>. */
export function qrDataUri(text: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(qrSvg(text)).toString('base64')}`;
}
