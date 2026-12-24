'use client';

// The music under the invite. It is unlocked by the first tap (phones play
// nothing without one). While the opening film closes the mark, the drop is
// heard from outside the door, a low-pass lifting; on the slam it plays in the
// clear, sits back under the cards and loops for as long as the guest stays.
// The chain's analyzer reads it (see chainWave.ts).

/** The licensed track is not committed (this repository is public): its
 *  address comes from the build's settings. Without one, an original stand-in
 *  loop plays. Both are cut the same way: SLAM_S of lead-in, then BARS that
 *  loop, at 130 BPM. The site makes its own lead-in from the loop, and starts
 *  the track at SLAM_S. */
const TRACK = process.env.NEXT_PUBLIC_MUSIC_URL;
const SRC = TRACK || '/music/placeholder-1.mp3';
const BARS = TRACK ? 119 : 8;
/** The kick and bass alone, FILM_SLAM_S long, cut from the track's stems:
 *  what plays until the mark snaps shut. Also not committed. Without it the
 *  lead-in is made from the loop, behind a low-pass. */
const INTRO = process.env.NEXT_PUBLIC_INTRO_URL;
const BAR_S = 240 / 130;
/** The longest the film waits for the sound. */
const READY_WAIT_MS = 4000;
/** Seconds into the track file where the drop hits. */
const SLAM_S = 1.7;
/** The same hit in the film now showing, and how long it runs. */
const FILM_SLAM_S = 60 / 30;
const FILM_END_S = 226 / 30;
/** Outside the door: the drop itself from a few bars in, so its kicks are on
 *  the beat when the door opens, under a low-pass that lifts from and to. */
const OUTSIDE_AT_S = SLAM_S + 4 * BAR_S - FILM_SLAM_S;
const OUTSIDE_HZ = [500, 2200] as const;
const OUTSIDE_LEVEL = [0.4, 0.65] as const;
/** A phone's speaker plays next to nothing under ~400 Hz, which is where a
 *  muffled club lives. Driving what gets through the walls adds harmonics
 *  higher up, so the thump is heard on a phone too. */
const OUTSIDE_DRIVE = 3;
/** How loud it all plays, of the file's full level. */
const VOLUME = 0.4;
/** Full level until the film is over, then back under the cards. */
const DUCK_AT_S = SLAM_S + FILM_END_S - FILM_SLAM_S;
const DUCK_TO = 0.65;

let ctx: AudioContext | null = null;
let data: Promise<(ArrayBuffer | null)[]> | null = null;
let buffers: Promise<(AudioBuffer | null)[]> | null = null;
let intro: Promise<AudioBuffer | null> | null = null;
let analyser: AnalyserNode | null = null;
let levelGain: GainNode | null = null;
let muteGain: GainNode | null = null;
let muted = false;
let started = false;
let bins = new Float32Array(0);

/** Fetch early, so the film does not wait on it. */
export function preloadSound() {
  data ??= Promise.all(
    [SRC].map((url) =>
      fetch(url)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null),
    ),
  );
  // Decoding a few minutes of music takes a phone a moment, so it is done
  // now, off line, rather than between the tap and the film. Where that
  // cannot be done, the tap's own context does it.
  if (typeof OfflineAudioContext === 'undefined') return;
  const off = new OfflineAudioContext(2, 1, 48000);
  buffers = data.then((all) =>
    Promise.all(all.map((d) => (d ? off.decodeAudioData(d.slice(0)).catch(() => null) : null))),
  );
  if (INTRO) intro ??= fetchIntro(off);
}

/** Its own small file, so it is ready long before the whole track is. */
const fetchIntro = (c: BaseAudioContext) =>
  fetch(INTRO!)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((d) => (d ? c.decodeAudioData(d) : null))
    .catch(() => null);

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
  buffers ??= data!.then((all) =>
    Promise.all(all.map((d) => (d ? c.decodeAudioData(d).catch(() => null) : null))),
  );
  if (INTRO) intro ??= fetchIntro(c);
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
  return Promise.race([
    Promise.all([buffers, intro]),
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

  // The intro does not wait for the long track to decode.
  const kick = fromSlam ? null : await intro;
  if (kick && c.currentTime < slam) {
    const k = c.createBufferSource();
    k.buffer = kick;
    k.connect(analyser);
    // A late start joins it where it would have been.
    k.start(c.currentTime, c.currentTime - asked);
    k.stop(slam);
  }

  const [b] = (await buffers) ?? [];
  if (!b) return;
  // A slow line: skip what has already gone by, so the music stays on the film.
  const now = c.currentTime;
  const behind = Math.max(0, now - slam);
  const wait = Math.max(0, slam - now);
  const late = FILM_SLAM_S - Math.min(FILM_SLAM_S, wait);
  // `at(s)`: when the track reaches `s` seconds.
  const at = (s: number) => Math.max(now, slam - SLAM_S + s);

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
  src.start(Math.max(now, slam), SLAM_S + behind);

  if (kick || wait <= 0) return;
  const out = c.createBufferSource();
  out.buffer = b;
  const gain = c.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(OUTSIDE_LEVEL[0], now + Math.min(0.08, wait / 2));
  gain.gain.linearRampToValueAtTime(OUTSIDE_LEVEL[1], Math.max(now + Math.min(0.08, wait / 2), slam - 0.012));
  gain.gain.linearRampToValueAtTime(0.0001, slam);
  // Two in a row: one low-pass alone lets too much of the room through.
  const walls = [0, 1].map(() => {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    // The same curve from wherever a late start joins it.
    const curve = Float32Array.from({ length: 64 }, (_, i) => {
      const q = (late + (wait * i) / 63) / FILM_SLAM_S;
      return OUTSIDE_HZ[0] * Math.pow(OUTSIDE_HZ[1] / OUTSIDE_HZ[0], Math.pow(q, 1.5));
    });
    f.frequency.setValueCurveAtTime(curve, now, wait);
    return f;
  });
  const drive = c.createWaveShaper();
  drive.curve = Float32Array.from({ length: 1025 }, (_, i) =>
    Math.tanh(OUTSIDE_DRIVE * (i / 512 - 1)),
  );
  drive.oversample = '2x';
  out.connect(walls[0]).connect(walls[1]).connect(drive).connect(gain).connect(analyser);
  out.start(now, OUTSIDE_AT_S + late);
  out.stop(slam);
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
