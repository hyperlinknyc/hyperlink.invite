/**
 * Render the six credential clips — one per chain colour.
 *
 * The credential is what a guest saves and posts to their own story, and it is
 * where the chain colour resolves: the mark holds the brand green, then turns
 * to their chain's colour, exactly as the accept screen does. A locked account
 * cannot reach anyone, but a guest's followers can, and they see something
 * they have no way to read.
 *
 * Six files rather than one per guest, deliberately. A per-node clip would
 * mean compositing a number into video at request time, which on Vercel means
 * bundling an ~80MB ffmpeg binary into a route to burn in a number that is
 * already on the screen the guest is looking at. These are rendered once, here,
 * and served as static files.
 *
 * The colour path comes from lib/oklch.ts and the timings from the Logo
 * component, so the clip and the screen cannot drift apart — change the
 * palette, run this again.
 *
 *   npx tsx scripts/credential-clips.ts
 *
 * Needs rsvg-convert and ffmpeg. Build-time only; nothing at runtime uses them.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CHAIN_PALETTE } from '../lib/config';
import { hexToOklch, oklchToRgb, colorPath } from '../lib/oklch';

const W = 1080;
const H = 1920;
const FPS = 30;
const SECONDS = 3;

// Mirrors components/Logo.tsx. Hold the green long enough to be seen as green,
// then travel. The remainder of the clip sits on the settled colour, which is
// what makes it loop without a jump.
const HOLD_MS = 400;
const TRANSITION_MS = 1600;
const SUBDUED_GLOW = 0.4;

// The halo from .logo in globals.css as [blur, alpha], scaled from the mark's
// on-screen size to this canvas.
const MARK_W = 700;
const SCALE = MARK_W / 200;
const HALO: [number, number][] = [
  [6 * SCALE, 0.75],
  [18 * SCALE, 0.35],
  [40 * SCALE, 0.18],
];

const easeInOut = (t: number) => (1 - Math.cos(Math.PI * t)) / 2;

function frameSvg(rgb: number[], glow: number): string {
  const [r, g, b] = rgb;
  const color = `rgb(${r},${g},${b})`;
  // Each layer blurs the MARK, never the layer before it. Consecutive filter
  // primitives default to taking the previous result as input, so a chain of
  // feDropShadow blurs a blur — which reads as a soft box floating behind the
  // logo rather than a halo following its edge. Built from SourceAlpha and
  // merged, this matches how the three CSS drop-shadows stack in globals.css.
  const layers = HALO.map(
    ([px, a], i) =>
      `<feGaussianBlur in="SourceAlpha" stdDeviation="${(px / 2).toFixed(2)}" result="b${i}"/>` +
      `<feFlood flood-color="${color}" flood-opacity="${Math.min(1, a * glow).toFixed(3)}" result="f${i}"/>` +
      `<feComposite in="f${i}" in2="b${i}" operator="in" result="g${i}"/>`
  ).join('');
  const merge =
    `<feMerge>` +
    HALO.map((_, i) => `<feMergeNode in="g${HALO.length - 1 - i}"/>`).join('') +
    `<feMergeNode in="SourceGraphic"/></feMerge>`;
  const shadows = layers + merge;
  const markH = (MARK_W * 120) / 200;
  const x = (W - MARK_W) / 2;
  const y = (H - markH) / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#08090b"/>
  <defs>
    <pattern id="scan" width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="white"/>
      <rect width="4" height="1.5" y="2.5" fill="black" opacity="0.55"/>
    </pattern>
    <mask id="scanmask"><rect width="200" height="120" fill="url(#scan)"/></mask>
    <filter id="halo" x="-100%" y="-100%" width="300%" height="300%">${shadows}</filter>
  </defs>
  <g transform="translate(${x} ${y}) scale(${SCALE})" filter="url(#halo)">
    <g mask="url(#scanmask)" stroke="${color}" stroke-width="14"
       stroke-linecap="butt" stroke-linejoin="round" fill="none">
      <path d="M86 25 H58 A25 25 0 0 0 33 50 V70 A25 25 0 0 0 58 95 H86"/>
      <path d="M114 25 H142 A25 25 0 0 1 167 50 V70 A25 25 0 0 1 142 95 H114"/>
      <path d="M79 60 H121"/>
    </g>
  </g>
</svg>`;
}

const outDir = join(process.cwd(), 'public', 'credential');
mkdirSync(outDir, { recursive: true });

const green = hexToOklch(CHAIN_PALETTE[0].hex);
const total = FPS * SECONDS;

for (const chain of CHAIN_PALETTE) {
  const work = mkdtempSync(join(tmpdir(), 'cred-'));
  const path = colorPath(green, hexToOklch(chain.hex));

  for (let f = 0; f < total; f++) {
    const ms = (f / FPS) * 1000;
    const raw = Math.min(1, Math.max(0, (ms - HOLD_MS) / TRANSITION_MS));
    const t = easeInOut(raw);
    const svg = frameSvg(
      oklchToRgb(path(t)),
      SUBDUED_GLOW + (chain.glow - SUBDUED_GLOW) * t
    );
    const stem = join(work, String(f).padStart(4, '0'));
    writeFileSync(`${stem}.svg`, svg);
    execFileSync('rsvg-convert', [
      '-w', String(W), '-h', String(H),
      '-o', `${stem}.png`, `${stem}.svg`,
    ]);
  }

  const out = join(outDir, `${chain.name.toLowerCase()}.mp4`);
  execFileSync('ffmpeg', [
    '-y', '-loglevel', 'error',
    '-framerate', String(FPS),
    '-i', join(work, '%04d.png'),
    // yuv420p and even dimensions, or iOS will not play it inline.
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20',
    '-movflags', '+faststart',
    // No audio track at all. Stories play muted, and a surprise sound at 1am
    // is worse than none.
    '-an',
    out,
  ]);
  rmSync(work, { recursive: true, force: true });
  console.log(`rendered ${out}`);
}
