'use client';

// The music under the invite. It is unlocked by the first tap (phones play
// nothing without one), starts with the opening film, muffled as if through a
// door, opens up on the slam, sits back under the cards and loops for as long
// as the guest stays. The chain's analyzer reads it (see chainWave.ts).

/** The licensed track is not committed (this repository is public): its
 *  address comes from the build's settings. Without one, an original stand-in
 *  loop plays. Both are cut the same way: SLAM_S of lead-in, then BARS that
 *  loop, at 130 BPM. */
const TRACK = process.env.NEXT_PUBLIC_MUSIC_URL;
const SRC = TRACK || '/music/placeholder-1.mp3';
/** The licensed file comes with the club outside the door already mixed into
 *  its lead-in, so it plays as it is. The stand-in gets it added here. */
const BAKED = !!TRACK;
const BARS = TRACK ? 119 : 8;
/** The club behind the door: our own effects, over the lead-in and the slam. */
const DOOR_SRC = '/music/door-1.mp3';
const BAR_S = 240 / 130;
/** The longest the film waits for the sound. */
const READY_WAIT_MS = 4000;
/** The club behind the door, and how far the song sits back to leave it room. */
const DOOR_LEVEL = 1.8;
const LEAD_IN_LEVEL = 0.4;
/** Seconds into the track file where the drop hits. */
const SLAM_S = 1.7;
/** The same hit in the film now showing, and how long it runs. The film joins
 *  the track this far into its lead-in, so the two hits land together. */
const FILM_SLAM_S = 35 / 30;
const FILM_END_S = 201 / 30;
const FILM_FROM_S = SLAM_S - FILM_SLAM_S;
/** How loud it all plays, of the file's full level. */
const VOLUME = 0.4;
/** Full level until the film is over, then back under the cards. */
const DUCK_AT_S = FILM_FROM_S + FILM_END_S;
const DUCK_TO = 0.65;

let ctx: AudioContext | null = null;
let data: Promise<(ArrayBuffer | null)[]> | null = null;
let buffers: Promise<(AudioBuffer | null)[]> | null = null;
let analyser: AnalyserNode | null = null;
let levelGain: GainNode | null = null;
let muteGain: GainNode | null = null;
let muted = false;
let started = false;
let bins = new Float32Array(0);

/** Fetch early, so the film does not wait on it. */
export function preloadSound() {
  data ??= Promise.all(
    [SRC, BAKED ? null : DOOR_SRC].map((url) =>
      (url ? fetch(url) : Promise.reject())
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
}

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
  return Promise.race([buffers, new Promise((r) => setTimeout(r, READY_WAIT_MS))]);
}

/** `fromSlam`: no film to build up through, so begin where the door opens. */
export async function startSound(fromSlam = false) {
  if (started || !ctx) return;
  started = true;
  const c = ctx;
  const asked = performance.now();
  const [b, fx] = (await buffers) ?? [];
  if (!b) return;
  // A slow line: skip what has already gone by, so the slam still lines up.
  const late = Math.max(0, (performance.now() - asked) / 1000);
  const offset = fromSlam ? SLAM_S : Math.min(FILM_FROM_S + late, SLAM_S);
  const t0 = c.currentTime - offset;
  const at = (s: number) => Math.max(c.currentTime, t0 + s);

  const src = c.createBufferSource();
  src.buffer = b;
  src.loop = true;
  src.loopStart = SLAM_S;
  src.loopEnd = SLAM_S + BARS * BAR_S;

  const outside = !BAKED && offset < SLAM_S;
  const door = c.createBiquadFilter();
  door.type = 'lowpass';
  if (outside) {
    door.frequency.setValueAtTime(750, c.currentTime);
    door.frequency.setValueAtTime(750, at(SLAM_S - 0.006));
    door.frequency.exponentialRampToValueAtTime(20000, at(SLAM_S));
  } else door.frequency.value = 20000;

  const level = c.createGain();
  level.gain.setValueAtTime(0.0001, c.currentTime);
  if (outside) {
    level.gain.linearRampToValueAtTime(LEAD_IN_LEVEL, at(0.25));
    level.gain.setValueAtTime(LEAD_IN_LEVEL, at(SLAM_S - 0.006));
    level.gain.linearRampToValueAtTime(1, at(SLAM_S));
  } else level.gain.linearRampToValueAtTime(1, c.currentTime + 0.25);
  level.gain.setValueAtTime(1, at(DUCK_AT_S));
  level.gain.linearRampToValueAtTime(DUCK_TO, at(DUCK_AT_S + 1.5));

  levelGain = level;
  analyser = c.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.5;
  bins = new Float32Array(analyser.frequencyBinCount);
  muteGain = c.createGain();
  muteGain.gain.value = muted ? 0 : VOLUME;

  // The analyzer sits before the mute, so the chain keeps moving on silent.
  src.connect(door).connect(level).connect(analyser).connect(muteGain).connect(c.destination);
  src.start(0, offset);
  if (fx && !fromSlam) {
    const club = c.createBufferSource();
    club.buffer = fx;
    const boost = c.createGain();
    boost.gain.value = DOOR_LEVEL;
    club.connect(boost).connect(analyser);
    club.start(0, offset);
  }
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
