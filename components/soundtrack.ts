'use client';

// The music under the invite: "Over the Bridge" (remix). It is unlocked by the
// first tap (phones play nothing without one). The track starts with the
// opening film, its drop lands as the mark slams shut, and it loops at the same
// level for as long as the guest stays.
// The chain's analyzer reads it (see chainWave.ts).

/** The track is not committed (this repository is public): its address comes
 *  from the build's settings. Without one the site is silent. The file is
 *  SLAM_S of lead-in, the drop, then BARS that loop, at 135 BPM. */
const STEMS = process.env.NEXT_PUBLIC_MUSIC_STEMS_URL;
const SRC = STEMS || process.env.NEXT_PUBLIC_MUSIC_URL;
/** With stems, a small clip of the whole track's start: the film opens on it,
 *  so nobody waits for the stems, which take over from it on a bar line. It
 *  runs CLIP_BARS past the drop, and goes round the last half if they are
 *  late. */
const CLIP = STEMS ? process.env.NEXT_PUBLIC_MUSIC_INTRO_URL : undefined;
const CLIP_BARS = 8;
/** With stems, the one file holds the track four times over, a part every
 *  PART_S seconds, each laid out as above: drums, bass, the rest (mids and
 *  synths), vocals. They play together, and each step the guest takes brings
 *  one in (setLayers). Shorter, to spare a phone's memory: BARS after the
 *  drop, looping from LOOP_BAR, past the bars where only drums and bass play. */
const PARTS = STEMS ? 4 : 1;
const PART_S = 58.81;
const BARS = STEMS ? 32 : 88;
const LOOP_BAR = STEMS ? 4 : 0;
/** The drums alone, under the cards before the yes. */
const BED = 0.65;
const BAR_S = 240 / 135;
const BEAT_S = BAR_S / 4;
/** How far ahead of the sound a flash is set off, to be seen on it: chosen by
 *  eye on a phone. */
const LEAD_S = 0.04;
/** The longest the film waits for the sound. */
const READY_WAIT_MS = 4000;
/** Seconds into the track file where the drop hits. */
const SLAM_S = 1.92;
/** The same hit in the film: the track and the film start together. */
const FILM_SLAM_S = SLAM_S;
/** How loud it all plays, of the file's full level. */
const VOLUME = 0.4;
const FADE_OUT_S = 0.04;
const FADE_IN_S = 0.15;

let ctx: AudioContext | null = null;
let data: Promise<ArrayBuffer | null> | null = null;
let buffer: Promise<AudioBuffer | null> | null = null;
let clip: Promise<AudioBuffer | null> | null = null;
let analyser: AnalyserNode | null = null;
let muteGain: GainNode | null = null;
let muted = false;
let started = false;
/** When the drop plays, or played, on the context's clock. */
let dropAt: number | null = null;
/** One gain per part, when there are stems. */
let parts: GainNode[] = [];
/** The film is over: from here only what has been earned plays. */
let settled = false;
/** The sound began with the film, so the film keeps to it. */
let onTime = false;
let layers = 0;
let bins = new Float32Array(0);

/** Fetch early, so the film does not wait on it. */
export function preloadSound() {
  if (!SRC) return;
  if (!CLIP) return loadTrack();
  clip ??= fetch(CLIP)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((d) => (d ? new OfflineAudioContext(1, 1, 48000).decodeAudioData(d) : null))
    .catch(() => null);
  // No clip after all: the whole track has to do.
  void clip.then((b) => b ?? loadTrack());
}

function loadTrack() {
  if (!SRC) return;
  data ??= fetch(SRC)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .catch(() => null);
  // Decoding a few minutes of music takes a phone a moment, so it is done
  // now, off line, rather than between the tap and the film. Where that
  // cannot be done, the tap's own context does it.
  if (typeof OfflineAudioContext !== 'undefined')
    buffer ??= decode(new OfflineAudioContext(2, 1, 48000));
}

const decode = (c: BaseAudioContext) =>
  data!.then((d) => (d ? c.decodeAudioData(d.slice(0)).catch(() => null) : null));

const resume = () => {
  if (ctx && ctx.state !== 'running' && !document.hidden) void ctx.resume().catch(() => {});
};

/** Back on the page: start the sound again and bring it up. */
function wake() {
  if (document.hidden) return;
  resume();
  fade(muted ? 0 : VOLUME, FADE_IN_S);
}

function fade(to: number, seconds: number) {
  if (!ctx || !muteGain) return;
  const g = muteGain.gain;
  g.cancelScheduledValues(ctx.currentTime);
  g.setValueAtTime(g.value, ctx.currentTime);
  g.linearRampToValueAtTime(to, ctx.currentTime + seconds);
}

/** Call inside a tap. */
export function unlockSound() {
  if (ctx || typeof AudioContext === 'undefined') return resume();
  preloadSound();
  // Most phones sit on silent, so an iPhone is told this is music being
  // played, which sounds through the ring switch. It also stops whatever else
  // was playing. Browsers without the setting are left as they are.
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';
  const c = new AudioContext();
  ctx = c;
  void c.resume().catch(() => {});
  if (data) buffer ??= decode(c);
  // Coming back from another app (sending the link) picks up where it left off.
  // Stopping the sound mid-wave squeals on some phones, so it is faded out
  // first.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return wake();
    fade(0, FADE_OUT_S);
    setTimeout(() => {
      if (document.hidden) void c.suspend().catch(() => {});
    }, 100);
  });
  // Closing or reloading the page.
  window.addEventListener('pagehide', () => fade(0, FADE_OUT_S));
  // Every way back. Not every way out is matched by the same way in, and an
  // iPhone may only let sound restart from a tap, which it counts when the
  // finger lifts, not when it lands. Caught on the way down the page, so a
  // button that keeps its tap to itself still counts.
  window.addEventListener('pageshow', wake);
  window.addEventListener('focus', wake);
  for (const tap of ['touchend', 'pointerup', 'click', 'keydown'])
    window.addEventListener(tap, wake, true);
}

/** Resolves once the sound can start, so the film does not run ahead of it
 *  and cost the guest the club before the slam. Never holds longer than
 *  READY_WAIT_MS. */
export function soundReady(): Promise<unknown> {
  const sound = (clip ?? Promise.resolve(null)).then((b) => b ?? buffer);
  // The clock has to be running too, or the film would leave without it.
  return Promise.race([
    Promise.all([sound, ctx?.resume().catch(() => {})]),
    new Promise((r) => setTimeout(r, READY_WAIT_MS)),
  ]);
}

/** `fromSlam`: no film to build up through, so begin where the door opens. */
export async function startSound(fromSlam = false) {
  if (started || !ctx) return;
  started = true;
  const c = ctx;
  const asked = c.currentTime;
  const slam = asked + (fromSlam ? 0 : FILM_SLAM_S);

  analyser = c.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.5;
  bins = new Float32Array(analyser.frequencyBinCount);
  muteGain = c.createGain();
  muteGain.gain.value = muted ? 0 : VOLUME;
  // The analyzer sits before the mute, so the chain keeps moving on silent.
  analyser.connect(muteGain).connect(c.destination);

  const opener = await clip;
  if (opener) return openWith(c, opener, slam);
  loadTrack();
  const b = await buffer;
  if (!b) return;
  // When the file's first moment plays, or played: a slow line, or no film,
  // skips what has already gone by, so the music stays on the film.
  const now = c.currentTime;
  const zero = slam - SLAM_S;
  play(c, b, Math.max(now, zero), Math.max(0, now - zero));
  dropAt = slam;
  onTime = now - zero < 0.1;
  if (settled) mix(BAR_S);
  pulse();
}

/** The clip now, with the film, and the stems in its place once they land. */
async function openWith(c: AudioContext, b: AudioBuffer, slam: number) {
  const now = c.currentTime;
  const zero = slam - SLAM_S;
  const src = c.createBufferSource();
  src.buffer = b;
  src.loop = true;
  src.loopStart = SLAM_S + (CLIP_BARS / 2) * BAR_S;
  src.loopEnd = SLAM_S + CLIP_BARS * BAR_S;
  const level = c.createGain();
  src.connect(level).connect(analyser!);
  src.start(Math.max(now, zero), Math.max(0, now - zero));
  dropAt = slam;
  onTime = now - zero < 0.1;
  pulse();

  loadTrack();
  const track = await buffer;
  if (!track) return;
  // The next bar line, at the place the song would have reached by then.
  const bar = Math.max(1, Math.ceil((c.currentTime + 0.1 - slam) / BAR_S));
  const at = slam + bar * BAR_S;
  const round = BARS - LOOP_BAR;
  const from = bar < BARS ? bar : LOOP_BAR + ((bar - LOOP_BAR) % round);
  play(c, track, at, SLAM_S + from * BAR_S);
  level.gain.setValueAtTime(1, at);
  level.gain.linearRampToValueAtTime(0, at + 0.01);
  src.stop(at + 0.02);
  if (settled) mix(BAR_S, at);
}

/** Every part, together, from `offset` seconds in. */
function play(c: AudioContext, b: AudioBuffer, when: number, offset: number) {
  for (let i = 0; i < PARTS; i++) {
    const src = c.createBufferSource();
    src.buffer = b;
    src.loop = true;
    src.loopStart = i * PART_S + SLAM_S + LOOP_BAR * BAR_S;
    src.loopEnd = i * PART_S + SLAM_S + BARS * BAR_S;
    if (PARTS > 1) {
      parts[i] = c.createGain();
      src.connect(parts[i]).connect(analyser!);
    } else src.connect(analyser!);
    src.start(when, i * PART_S + offset);
  }
}

/** Bring the parts to where the guest has got to, over `seconds`, from the
 *  next beat. The drop always gets a bar of the whole track first. */
function mix(seconds: number, after = 0) {
  if (!ctx || dropAt === null) return;
  const t = Math.max(ctx.currentTime + msToBeat() / 1000, dropAt + BAR_S, after);
  parts.forEach((p, i) => {
    const to = i === 0 ? (layers ? 1 : BED) : i <= layers ? 1 : 0;
    p.gain.cancelScheduledValues(ctx!.currentTime);
    p.gain.setValueAtTime(p.gain.value, t);
    p.gain.linearRampToValueAtTime(to, t + seconds);
  });
}

/** The film is over, or was skipped: strip back to what has been earned. */
export function settleSound() {
  if (settled) return;
  settled = true;
  mix(BAR_S);
}

/** How far the guest has got: 1 said yes (bass), 2 sent an invitation (mids
 *  and synths), 3 in, with their ticket (vocals: the whole track). Only ever
 *  adds. */
export function setLayers(n: number) {
  if (n <= layers) return;
  layers = n;
  if (settled) mix(0.05);
}

/** Where the film should be, in ms, to sit on what the guest is hearing: the
 *  same clock the beats use. Null when there is no sound for it to keep to. */
export function soundMs(): number | null {
  const n = onTime ? heard() : null;
  return n === null ? null : (n + FILM_SLAM_S) * 1000;
}

/** Seconds since the drop as the guest hears it, on mute too. */
function heard(): number | null {
  if (!ctx || dropAt === null || ctx.state !== 'running') return null;
  return ctx.currentTime - (ctx.outputLatency || 0) - dropAt + LEAD_S;
}

/** Beats since the drop as the guest hears it, or null when nothing is heard.
 *  The loop is a whole number of bars, so it stays true round and round. */
function beats(): number | null {
  const s = muted ? null : heard();
  return s === null ? null : s / BEAT_S;
}

/** How long until the next beat lands, so a hit can be put on it. */
export function msToBeat(): number {
  const n = beats();
  return n === null ? 0 : (Math.ceil(n) - n) * BEAT_S * 1000;
}

/** Sets --beat on the chain, 1 as a beat lands and dying away after it, for
 *  the chain to glow with (globals.css). */
function pulse() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let last = '';
  let on: Element | null = null;
  const frame = () => {
    const n = beats();
    // Still while the card form is up: the phone has enough to do, and so has
    // the guest.
    const paying = !!document.querySelector('.pay-email');
    const v = n === null || n < 0 || paying ? '0' : Math.exp(-(n % 1) * 4).toFixed(2);
    // On the chain alone: set any higher, every element on the screen would be
    // styled again on every frame.
    const bar = document.querySelector<HTMLElement>('.chainbar');
    if (bar && (v !== last || bar !== on)) {
      bar.style.setProperty('--beat', v);
      bar.toggleAttribute('data-beat', n !== null);
      last = v;
      on = bar;
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export function setMuted(m: boolean) {
  muted = m;
  fade(m ? 0 : VOLUME, FADE_OUT_S);
  if (!m) resume();
}

/** Music holds far more energy in the lows than the highs, so read flat the
 *  bars all pile up at the left. As studio analyzers do, lift each band by
 *  this much per octave above PIVOT_HZ (and lower it below): what moves is
 *  still the song, without the lean. */
const TILT_DB = 3.5;
const PIVOT_HZ = 600;
/** The levels, after the tilt, that draw no bar and a full one. */
const FLOOR_DB = -62;
const CEIL_DB = -26;

/** The playing song at each frequency in `hz`, 0 to 1, into `out`. False when
 *  nothing is playing, and the chain draws its own song instead. */
export function liveSpectrum(hz: ArrayLike<number>, out: Float32Array): boolean {
  if (!ctx || !analyser || ctx.state !== 'running') return false;
  analyser.getFloatFrequencyData(bins);
  const per = ctx.sampleRate / analyser.fftSize;
  const top = bins.length - 1;
  const bin = (f: number) => Math.min(top, Math.max(1, Math.round(f / per)));
  for (let i = 0; i < hz.length; i++) {
    // The loudest of a third of an octave, so a bar up in the highs is not
    // one thin slice that happens to fall between notes.
    let db = -Infinity;
    for (let k = bin(hz[i] / 1.122); k <= bin(hz[i] * 1.122); k++) db = Math.max(db, bins[k]);
    db += TILT_DB * Math.log2(hz[i] / PIVOT_HZ);
    const v = Math.min(1, Math.max(0, (db - FLOOR_DB) / (CEIL_DB - FLOOR_DB)));
    out[i] = Math.pow(v, 1.5);
  }
  return true;
}
