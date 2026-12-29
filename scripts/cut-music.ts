// node --import tsx scripts/cut-music.ts <folder of four FLACs>
// --pack-only leaves the intro alone; --versioned names files by their SHA-1.
// Local mastering only. Needs ffmpeg; no source or rendered audio in Git.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  BAR_S, BED_S, BUILD_S, DROP_AT, END_AT, FILL_AT, FILL_S, PACK_END, QUESTION_AT, RISE_AT, RISE_S,
  HOOK_FADE_S, SLAM_S, VOCAL_AT, VOCAL_CUTS, ADLIB_AT, ADLIB_BAR, ADLIB_S, LEADIN_AT, LEADIN_S,
  LEAD_BAR, LIFT_AT, PLAY_AT, PLAY_S, PLAY_FROM_BAR, SEAM_S, SWELL_AT,
} from '../components/musicCuts';

const dir = process.argv[2];
if (!dir) throw new Error('Supply the folder containing the four stems');
const rate = 44100;
const samples = (seconds: number) => 2 * Math.round(rate * seconds);
const bar = (n: number) => SLAM_S + n * BAR_S;
function read(name: string) {
  const files = readdirSync(dir).filter(f => f.endsWith(`(${name}).flac`));
  if (files.length !== 1) throw new Error(`Expected one ${name} stem`);
  const pcm = execFileSync('ffmpeg', [
    '-v', 'error', '-i', join(dir, files[0]), '-ac', '2', '-ar', String(rate), '-f', 'f32le', '-',
  ], { maxBuffer: 80 << 20 });
  return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
}
/** A short window of one stem through an ffmpeg filter. */
function filtered(name: string, filter: string, from: number, duration: number) {
  const file = readdirSync(dir).find(f => f.endsWith(`(${name}).flac`))!;
  const first = samples(from) / 2;
  const pcm = execFileSync('ffmpeg', [
    '-v', 'error', '-i', join(dir, file),
    '-af', `aresample=${rate},${filter},atrim=start_sample=${first}:end_sample=${first + samples(duration) / 2}`,
    '-ac', '2', '-ar', String(rate), '-f', 'f32le', '-',
  ]);
  return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
}
const [drums, bass, synth, voice] = ['Drums', 'Bass', 'Other', 'Vocals'].map(read);
if ([drums, bass, synth, voice].some(w => w.length !== drums.length || w.length < samples(bar(72))))
  throw new Error('Stems must be aligned and include the full second drop');

const intro = new Float32Array(samples(bar(4)));
const pack = new Float32Array(samples(PACK_END));
// Work in stereo frames. Taper exposed edges, never the downbeat inside
// the continuous question → answer → drop cut.
function add(out: Float32Array, at: number, source: Float32Array, from: number,
  duration: number, gain: number, fadeIn = 0.002, fadeOut = 0.006) {
  const start = samples(at), offset = samples(from), n = samples(duration);
  if (start + n > out.length || offset + n > source.length) throw new Error('Cut outside track');
  for (let i = 0; i < n; i += 2) {
    const g = gain * Math.min(1, fadeIn ? i / (2 * rate * fadeIn) : 1,
      fadeOut ? (n - i - 2) / (2 * rate * fadeOut) : 1);
    out[start + i] += source[offset + i] * g;
    out[start + i + 1] += source[offset + i + 1] * g;
  }
}

// Original full mix from the aligned stems, including the vocal pickup.
// Gain 0.67, starting at zero; the drop stays at 1.92s. Keep four bars
// after the hit (9.03111s) so the later vocal at 12.587s is out of the
// handoff, even when the pack is late.
for (const stem of [drums, bass, synth, voice]) add(intro, 0, stem, 0, bar(4), 0.67, 0);

// Three phase-locked loops. Use the rhythm section from the same eight
// bars and the sustained synth from 1:20 instead of the sparse accents.
add(pack, 0, drums, bar(16), BED_S, 0.68, 0.004, 0.01);
add(pack, BED_S, bass, bar(16), BED_S, 0.76);
add(pack, 2 * BED_S, synth, bar(44), BED_S, 1.35, 0.012, 0.035);
add(pack, FILL_AT, drums, bar(56) - FILL_S, FILL_S, 0.49);
add(pack, RISE_AT, synth, bar(52), RISE_S, 1.35, 0.06, 0.12);
add(pack, RISE_AT + BAR_S, drums, bar(55), BAR_S, 0.5, 0.12);

// Leave the old pickup slot silent. Start on the dialogue, with space for
// the outgoing synth tail before the drums build into the drop.
add(pack, QUESTION_AT, voice, bar(6), BUILD_S, 1.02);
add(pack, QUESTION_AT, synth, bar(6), BUILD_S, 0.66, BAR_S / 4);
add(pack, QUESTION_AT, drums, bar(54), BUILD_S, 0.59);
for (const stem of [drums, bass, synth, voice])
  add(pack, DROP_AT, stem, bar(56), END_AT - DROP_AT, 0.7, 0.001);

// The receipt keeps the final drum build right up to bar 54, but not
// the pickup to the next lyric. Both loops finish on the beat.
for (const { bar: start, at, end, instrumentalTail } of VOCAL_CUTS) {
  for (const stem of [drums, bass, synth])
    add(pack, VOCAL_AT + at, stem, bar(start), end - at, 0.7, 0.004, 0.008);
  add(pack, VOCAL_AT + at, voice, bar(start), end - at - instrumentalTail,
    0.7, 0.004, instrumentalTail ? HOOK_FADE_S : 0.008);
}

// Tail after the end of production pack-7f73f3ec.
// Rules: keep only the top of this roll, so it can't double the bed's kick.
add(pack, LIFT_AT, filtered('Drums', 'highpass=f=350,highpass=f=350', bar(80) - FILL_S, FILL_S),
  0, FILL_S, 0.7, 0.004, 0.01);
add(pack, SWELL_AT, synth, bar(16) - FILL_S, FILL_S, 2.6, 0.02, 0.02);
// The vocal stem carries a DC offset. The hit itself sits 0.2–0.46s in,
// clear of both fades.
add(pack, ADLIB_AT, filtered('Vocals', 'highpass=f=90', bar(ADLIB_BAR), ADLIB_S),
  0, ADLIB_S, 1.05, 0.1, 0.15);

// Calendar loop. Blend the backing's last moments into what precedes
// bar 46, so wrapping from the end back to the start is continuous.
const backing = new Float32Array(samples(LEADIN_S));
for (const stem of [drums, bass, synth]) add(backing, 0, stem, bar(LEAD_BAR), LEADIN_S, 0.7, 0, 0);
const wrap = samples(0.02);
for (const stem of [drums, bass, synth]) {
  const before = samples(bar(LEAD_BAR)) - wrap;
  if (stem === drums) for (let i = 0; i < wrap; i++) backing[backing.length - wrap + i] *= 1 - (i >> 1) / (wrap / 2);
  for (let i = 0; i < wrap; i++) backing[backing.length - wrap + i] += stem[before + i] * 0.7 * ((i >> 1) / (wrap / 2));
}
add(pack, LEADIN_AT, backing, 0, LEADIN_S, 1, 0, 0);
// Trim the dialogue's pickup exactly as the receipt does.
add(pack, LEADIN_AT, voice, bar(LEAD_BAR), LEADIN_S - BAR_S / 8, 0.7, 0.01, HOOK_FADE_S);

// The stems stop at full level, so let the last half beat die away.
if (samples(bar(PLAY_FROM_BAR) + PLAY_S) > drums.length) throw new Error('Stems end before the planned play-out');
for (const stem of [drums, bass, synth, voice])
  add(pack, PLAY_AT - SEAM_S, stem, bar(PLAY_FROM_BAR) - SEAM_S, SEAM_S + PLAY_S, 0.7, 0, BAR_S / 8);

// For a self-contained preview, render into an ignored checkout of the
// staging index. Neither mode writes to the repository's public directory.
const output = process.argv.includes('--preview') ? '.data/music-preview/public' : '.data/music';
mkdirSync(output, { recursive: true });
const renders: [string, Float32Array][] = process.argv.includes('--pack-only')
  ? [['pack', pack]]
  : [['intro', intro], ['pack', pack]];
for (const [name, pcm] of renders) {
  const path = join(output, `${name}.mp3`);
  for (let i = 0; i < pcm.length; i++) {
    const x = pcm[i];
    if (!Number.isFinite(x)) throw new Error('Invalid sample');
    if (Math.abs(x) > 0.8) pcm[i] = Math.sign(x) * (0.8 + 0.14 * Math.tanh((Math.abs(x) - 0.8) / 0.14));
  }
  // Seekable output so the encoder writes the gapless trim metadata.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'f32le', '-ar', String(rate), '-ac', '2',
    '-i', '-', '-c:a', 'libmp3lame', '-b:a', '128k', '-y', path], { input: pcm });
  const decoded = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-f', 'f32le', '-'], { maxBuffer: 80 << 20 });
  if (decoded.length !== pcm.byteLength) throw new Error(`Wrong decoded length: ${name}`);
  let saved = path;
  if (process.argv.includes('--versioned')) {
    const version = createHash('sha1').update(readFileSync(path)).digest('hex').slice(0, 8);
    saved = join(output, `${name}-${version}.mp3`);
    renameSync(path, saved);
  }
  console.log(resolve(saved), pcm.length / (rate * 2), 'seconds,', statSync(saved).size, 'bytes');
}
