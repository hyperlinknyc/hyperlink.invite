'use client';

// The music under the invite: "Over the Bridge" (remix). It is unlocked by the
// first tap (phones play nothing without one). The track starts with the
// opening film, its drop lands as the mark slams shut, it sits back under the
// cards and loops for as long as the guest stays.
// The chain's analyzer reads it (see chainWave.ts).

/** The track is not committed (this repository is public): its address comes
 *  from the build's settings. Without one the site is silent. The file is
 *  SLAM_S of lead-in, the drop, then BARS that loop, at 135 BPM. */
const SRC = process.env.NEXT_PUBLIC_MUSIC_URL;
const BARS = 88;
const BAR_S = 240 / 135;
/** The longest the film waits for the sound. */
const READY_WAIT_MS = 4000;
/** Seconds into the track file where the drop hits. */
const SLAM_S = 2.013;
/** The same hit in the film, and how long the film runs. */
const FILM_SLAM_S = 60 / 30;
const FILM_END_S = 214 / 30;
/** How loud it all plays, of the file's full level. */
const VOLUME = 0.4;
/** Full level until the film is over, then back under the cards. */
const DUCK_AT_S = SLAM_S + FILM_END_S - FILM_SLAM_S;
const DUCK_TO = 0.65;

let ctx: AudioContext | null = null;
let data: Promise<ArrayBuffer | null> | null = null;
let buffer: Promise<AudioBuffer | null> | null = null;
let analyser: AnalyserNode | null = null;
let levelGain: GainNode | null = null;
let muteGain: GainNode | null = null;
let muted = false;
let started = false;
let bins = new Float32Array(0);

/** Fetch early, so the film does not wait on it. */
export function preloadSound() {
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

/** Call inside a tap. */
export function unlockSound() {
  if (ctx || typeof AudioContext === 'undefined') return resume();
  preloadSound();
  const c = new AudioContext();
  ctx = c;
  void c.resume().catch(() => {});
  if (data) buffer ??= decode(c);
  // Coming back from another app (sending the link) picks up where it left off.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) void c.suspend().catch(() => {});
    else resume();
  });
  document.addEventListener('pointerdown', resume);
}

/** Resolves once the sound can start, so the film does not run ahead of it
 *  and cost the guest the club before the slam. Never holds longer than
 *  READY_WAIT_MS. */
export function soundReady(): Promise<unknown> {
  return Promise.race([buffer, new Promise((r) => setTimeout(r, READY_WAIT_MS))]);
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

  const b = await buffer;
  if (!b) return;
  // When the file's first moment plays, or played: a slow line, or no film,
  // skips what has already gone by, so the music stays on the film.
  const now = c.currentTime;
  const zero = slam - SLAM_S;
  // `at(s)`: when the track reaches `s` seconds.
  const at = (s: number) => Math.max(now, zero + s);

  const src = c.createBufferSource();
  src.buffer = b;
  src.loop = true;
  src.loopStart = SLAM_S;
  src.loopEnd = SLAM_S + BARS * BAR_S;
  const level = c.createGain();
  level.gain.setValueAtTime(1, now);
  level.gain.setValueAtTime(1, at(DUCK_AT_S));
  level.gain.linearRampToValueAtTime(DUCK_TO, at(DUCK_AT_S + 1.5));
  levelGain = level;
  src.connect(level).connect(analyser);
  src.start(at(0), Math.max(0, now - zero));
}

/** The film was skipped: bring the music back under the cards now. */
export function duckSound() {
  if (!ctx || !levelGain) return;
  const g = levelGain.gain;
  g.cancelScheduledValues(ctx.currentTime);
  g.setValueAtTime(g.value, ctx.currentTime);
  g.linearRampToValueAtTime(DUCK_TO, ctx.currentTime + 1.5);
}

export function setMuted(m: boolean) {
  muted = m;
  if (ctx && muteGain) muteGain.gain.setTargetAtTime(m ? 0 : VOLUME, ctx.currentTime, 0.02);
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
