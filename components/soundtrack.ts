'use client';

import {
  BAR_S, BED_S, BUILD_S, DROP_AT, END_AT, FILL_AT, FILL_S, PACK_END, QUESTION_AT, RISE_AT, RISE_S,
  HOOK_FADE_S, HOOK_PHRASE_S, HOOK_S, HOOK_END, SALE_LEAD_S, SLAM_S, VOCAL_AT, VOCAL_CUTS, VOCAL_S,
  ADLIB_AT, ADLIB_S, LEADIN_AT, LEADIN_S, LIFT_AT, PLAY_AT, PLAY_S, SEAM_S, SWELL_AT,
} from './musicCuts';

// The music under the invite: "Over the Bridge" (remix). It is unlocked by the
// first tap (phones play nothing without one). The track starts with the
// opening film, its drop lands as the mark slams shut, and guests unlock
// the layers as they go. Checkout loops the verse; a confirmed sale loops
// the hook. The chain's colour reveal gets the question and the 1:41 drop.
// The chain's analyzer reads it (see chainWave.ts).

/** The track is not committed (this repository is public): its address comes
 *  from the build's settings. Without one the site is silent. The file is
 *  SLAM_S of lead-in, the drop, then BARS that loop, at 135 BPM. */
// The mobile pack and the older 58.81s stems have different layouts.
// Never read one with the other's offsets.
const PACK = process.env.NEXT_PUBLIC_MUSIC_PACK_URL;
// Skip the stored pickup. Checkout always spans bars 32–39, even when
// the best available receipt phrase is later in an older pack.
const CHECKOUT_START = (PACK ? VOCAL_AT : 0) + BAR_S;
const CHECKOUT_END = (PACK ? VOCAL_AT : 0) + SALE_LEAD_S;
const STEMS = PACK || process.env.NEXT_PUBLIC_MUSIC_STEMS_URL;
const FULL = process.env.NEXT_PUBLIC_MUSIC_URL;
const SRC = STEMS || FULL;
/** With stems, a small clip of the whole track's start: the film opens on it,
 *  so nobody waits for the stems, which take over from it on a bar line. It
 *  runs CLIP_BARS past the drop, and goes round the last half if they are
 *  late. */
const CLIP = STEMS ? process.env.NEXT_PUBLIC_MUSIC_INTRO_URL : undefined;
// Loop the instrumental only. The answer starts in bar 6.
const CLIP_BARS = 4;
/** With stems, the one file holds the track four times over, a part every
 *  PART_S seconds, each laid out as above: drums, bass, the rest (mids and
 *  synths), vocals. They play together, and each step the guest takes brings
 *  one in (setLayers). Shorter, to spare a phone's memory: BARS after the
 *  drop, looping from LOOP_BAR, past the bars where only drums and bass play. */
const PARTS = STEMS ? 4 : 1;
const PART_S = 58.81;
const BARS = STEMS ? 32 : 88;
const LOOP_BAR = STEMS ? 4 : 0;
/** The reading cards, one step each: drums behind a closed filter, the
 *  filter opening twice, then open drums and a hint of synth. Card one
 *  is the pitch. `hz` is the cutoff on drums and bass. */
export const READING = ['pitch', 'plan', 'rules', 'decision'] as const;
type Reading = (typeof READING)[number];
const OPEN_HZ = 20000;
const BUILD = [
  { drums: 0, hz: 450, synth: 0 },
  { drums: 0.6, hz: 450, synth: 0 },
  { drums: 0.8, hz: 1500, synth: 0 },
  { drums: 1, hz: 5000, synth: 0 },
  { drums: 1, hz: OPEN_HZ, synth: 0.4 },
];
const HINT_HZ = 2500;
const BEAT_S = BAR_S / 4;
/** How far ahead of the sound a flash is set off, to be seen on it: chosen by
 *  eye on a phone. */
const LEAD_S = 0.04;
/** The longest the film waits for the sound. */
const READY_WAIT_MS = 4000;
/** The same hit in the film: the track and the film start together. */
const FILM_SLAM_S = SLAM_S;
// The second drop in the full mix (1:41.476), beyond the shorter stems.
const TICKET_DROP_S = SLAM_S + 56 * BAR_S;
const DROP_BARS = 4;
/** How loud it all plays, of the file's full level. */
const VOLUME = 0.4;
const FADE_OUT_S = 0.04;
const FADE_IN_S = 0.15;

let ctx: AudioContext | null = null;
let data: Promise<ArrayBuffer | null> | null = null;
let buffer: Promise<AudioBuffer | null> | null = null;
let clip: Promise<AudioBuffer | null> | null = null;
let dropClip: AudioBuffer | null = null;
let warmingDrop: Promise<boolean> | null = null;
let analyser: AnalyserNode | null = null;
let muteGain: GainNode | null = null;
let muted = false;
let started = false;
/** When the drop plays, or played, on the context's clock. */
let dropAt: number | null = null;
/** One gain per part, when there are stems. */
let parts: GainNode[] = [];
let sources: AudioBufferSourceNode[] = [];
let bedStarts = 0;
type Shot = { source: AudioBufferSourceNode; gain: GainNode; at: number; end: number };
let accent: Shot | null = null;
/** Kept apart from accents, so neither a fill nor checkout can cut it. */
let adlib: Shot | null = null;
/** 'due' while the adlib waits for the pack or for the page to come back. */
let adlibState: 'none' | 'due' | 'played' | 'over' = 'none';
/** Low-pass on drums, bass and synth while the reading cards build. */
let filters: (BiquadFilterNode | undefined)[] = [];
/** Everything the chain reveal started, through the end of the song. */
let reveal: AudioBufferSourceNode[] = [];
let opener: AudioBufferSourceNode | null = null;
type TicketStage = 'checkout' | 'receipt' | 'leadin';
// The screen may change while the edit downloads or the phone is muted.
let ticketStage: TicketStage | null = null;
let vocal: { stage: TicketStage; source: AudioBufferSourceNode; gain: GainNode; at: number; echo?: AudioParam } | null = null;
let vocalClip: AudioBuffer | null = null;
let warmingVocal: Promise<boolean> | null = null;
/** The film is over: from here only what has been earned plays. */
let settled = false;
/** The sound began with the film, so the film keeps to it. */
let onTime = false;
let layers = 0;
/** Index into BUILD: how many reading cards have been shown. */
let reading = 0;
let bins = new Float32Array(0);

/** Fetch early, so the film does not wait on it. */
export function preloadSound() {
  if (!SRC) return;
  if (!CLIP) return loadTrack();
  clip ??= fetch(CLIP)
    .then((r) => (r.ok ? r.arrayBuffer() : null))
    .then((d) => (d ? new OfflineAudioContext(1, 1, 48000).decodeAudioData(d) : null))
    .catch(() => null);
  // The small mobile pack can start downloading before the first tap,
  // without competing with the opener. Never put it on the card path.
  void clip.then((b) => { if (PACK || !b) loadTrack(); });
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
  else if (ctx) buffer ??= decode(ctx);
}

async function decode(c: BaseAudioContext) {
  const d = await data;
  if (!d) return null;
  const b = await c.decodeAudioData(d.slice(0)).catch(() => null);
  if (!b || !PACK) return b;
  // MP3 pre-echo can put a small click back at the start even when the
  // original cut starts on zero. Taper the actual decoded loop edges.
  const loop = receiptLoop(b);
  const edges = new Set([0, BED_S, 2 * BED_S, FILL_AT, DROP_AT, END_AT, HOOK_END]);
  // The calendar loop wraps without a gap, so only the accent beside it
  // is tapered. PACK_END has already died away.
  if (packHasTail(b)) edges.add(SWELL_AT).add(ADLIB_AT);
  if (loop) {
    edges.add(loop.start).add(loop.end);
    if (CHECKOUT_START < loop.start) edges.add(CHECKOUT_START).add(CHECKOUT_END);
  }
  for (let ch = 0; ch < b.numberOfChannels; ch++) {
    const pcm = b.getChannelData(ch);
    for (const seconds of edges) taperEdge(pcm, b.sampleRate, seconds);
  }
  return b;
}

function taperEdge(pcm: Float32Array, rate: number, seconds: number) {
  const width = Math.round(rate * 0.002);
  const edge = Math.round(seconds * rate);
  for (let i = Math.max(0, edge - width); i < Math.min(pcm.length, edge + width); i++)
    pcm[i] *= Math.abs(i - edge) / width;
}

/** After acceptance, keep the receipt loop and four bars of the drop
 *  from the long mix. Neither checkout nor the ticket waits for a download. */
export function warmTicketSound() {
  if (PACK) return true; // the edit already includes the drop and vocal build
  if (!STEMS || !FULL || !ctx) return false;
  const c = ctx;
  warmingVocal ??= fetch(FULL)
    .then(async (r) => {
      if (!r.ok) return false;
      const full = await c.decodeAudioData(await r.arrayBuffer());
      const rate = full.sampleRate;
      const cut = c.createBuffer(full.numberOfChannels, Math.round(VOCAL_S * rate), rate);
      for (const { bar, at: from, end: to, instrumentalTail } of VOCAL_CUTS) {
        const start = Math.round((SLAM_S + bar * BAR_S) * rate);
        // Round absolute positions so the splice cannot shift the loop end.
        const at = Math.round(from * rate);
        const end = Math.round(to * rate);
        if (full.length < start + end - at) return false;
        for (let ch = 0; ch < full.numberOfChannels; ch++) {
          const pcm = cut.getChannelData(ch);
          pcm.set(full.getChannelData(ch).subarray(start, start + end - at), at);
          if (instrumentalTail) {
            // No separate vocal here. Crossfade to the same half beat
            // one bar earlier, before the next line's pickup.
            const tail = end - Math.round(instrumentalTail * rate);
            const fade = Math.round(HOOK_FADE_S * rate);
            const back = Math.round(BAR_S * rate);
            for (let j = tail - fade; j < end; j++) {
              const keep = Math.max(0, (tail - j) / fade);
              pcm[j] = pcm[j] * keep + pcm[j - back] * (1 - keep);
            }
          }
          for (let j = 0; j < rate * 0.004; j++) pcm[at + j] *= j / (rate * 0.004);
          for (let j = 0; j < rate * 0.008; j++) pcm[end - 1 - j] *= j / (rate * 0.008);
        }
      }
      for (let ch = 0; ch < cut.numberOfChannels; ch++) {
        const pcm = cut.getChannelData(ch);
        taperEdge(pcm, rate, CHECKOUT_START);
        taperEdge(pcm, rate, SALE_LEAD_S);
      }
      vocalClip = cut;
      syncTicketSound();
      return true;
    })
    .catch(() => false);
  return (warmingDrop ??= fetch(FULL)
    .then(async (r) => {
      if (!r.ok) return false;
      const full = await c.decodeAudioData(await r.arrayBuffer());
      const start = Math.round(TICKET_DROP_S * full.sampleRate);
      const length = Math.ceil(DROP_BARS * BAR_S * full.sampleRate);
      if (full.length < start + length) return false;
      const cut = c.createBuffer(full.numberOfChannels, length, full.sampleRate);
      for (let ch = 0; ch < full.numberOfChannels; ch++)
        cut.copyToChannel(full.getChannelData(ch).subarray(start, start + length), ch);
      dropClip = cut;
      return true;
    })
    .catch(() => false));
}

export const hasTicketDrop = () => !!PACK || !!dropClip;

const resume = () => {
  if (ctx && ctx.state !== 'running' && !document.hidden) void ctx.resume().then(syncTicketSound).catch(() => {});
  else syncTicketSound();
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
  window.addEventListener('pagehide', (e) => {
    fade(0, FADE_OUT_S);
    // A page kept for the back button resumes; one being torn down lets go
    // of the reveal once it has faded.
    if (!(e as PageTransitionEvent | undefined)?.persisted && reveal.length)
      setTimeout(() => endReveal(c.currentTime), 100);
  });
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

  const opening = await clip;
  if (opening) return openWith(c, opening, slam);
  loadTrack();
  const b = await buffer;
  if (!b) return;
  // When the file's first moment plays, or played: a slow line, or no film,
  // skips what has already gone by, so the music stays on the film.
  const now = c.currentTime;
  const zero = slam - SLAM_S;
  const start = Math.max(now, zero);
  dropAt = slam;
  play(c, b, start, start - zero);
  onTime = now - zero < 0.1;
  if (settled) mix(BAR_S);
  syncTicketSound();
  pulse();
}

/** The clip now, with the film, and the stems in its place once they land. */
async function openWith(c: AudioContext, b: AudioBuffer, slam: number) {
  const now = c.currentTime;
  const zero = slam - SLAM_S;
  const src = c.createBufferSource();
  opener = src;
  src.onended = () => { opener = null; };
  src.buffer = b;
  src.loop = true;
  src.loopStart = SLAM_S + (CLIP_BARS / 2) * BAR_S;
  src.loopEnd = Math.min(b.duration, SLAM_S + CLIP_BARS * BAR_S);
  const level = c.createGain();
  src.connect(level).connect(analyser!);
  src.start(Math.max(now, zero), Math.max(0, now - zero));
  dropAt = slam;
  onTime = now - zero < 0.1;
  pulse();

  loadTrack();
  const track = await buffer;
  if (!track) return;
  // Hold the pack until the original four-bar intro has played, then take
  // the next count. Waiting for the next bar or the next loop would miss the beat.
  const beat = Math.max(CLIP_BARS * 4, Math.ceil((c.currentTime + 0.012 - slam) / BEAT_S));
  const at = slam + beat * BEAT_S;
  const bar = beat / 4;
  const round = BARS - LOOP_BAR;
  const from = PACK || bar < BARS ? bar : LOOP_BAR + ((bar - LOOP_BAR) % round);
  // Crossfade the two phase-aligned rhythm sections over one beat. Keep
  // this gain separate so a quick ACCEPT can't cancel the handoff.
  const incoming = c.createGain();
  incoming.connect(analyser!);
  incoming.gain.setValueAtTime(0, at);
  incoming.gain.linearRampToValueAtTime(1, at + BEAT_S);
  play(c, track, at, SLAM_S + from * BAR_S, incoming);
  level.gain.setValueAtTime(1, at);
  level.gain.linearRampToValueAtTime(0, at + BEAT_S);
  src.stop(at + BEAT_S);
  if (settled) mix(BAR_S, at);
  syncTicketSound();
}

/** Every part, together, from `offset` seconds in. */
function play(c: AudioContext, b: AudioBuffer, when: number, offset: number, output: AudioNode = analyser!) {
  bedStarts = when;
  for (let i = 0; i < PARTS; i++) {
    const src = c.createBufferSource();
    src.buffer = b;
    src.loop = true;
    // The fourth mobile loop is the finished four-stem mix. Crossfade
    // into it for returning guests and the no-ticket closing cards.
    if (PACK) {
      src.loopStart = i === 3 ? DROP_AT : i * BED_S;
      src.loopEnd = i === 3 ? END_AT : (i + 1) * BED_S;
    } else {
      src.loopStart = i * PART_S + SLAM_S + LOOP_BAR * BAR_S;
      src.loopEnd = i * PART_S + SLAM_S + BARS * BAR_S;
    }
    if (PARTS > 1) {
      sources[i] = src;
      parts[i] = c.createGain();
      // A very late hand-off may be in the middle of the dialogue.
      if (PACK) parts[i].gain.value = settled ? levelFor(i) : openingLevel(i);
      else if (settled) parts[i].gain.value = levelFor(i);
      else parts[i].gain.value = openingLevel(i);
      if (i === 3 && settled && layers < 3) parts[i].gain.value = 0;
      filters[i] = PACK && i < 3 ? lowpass(c, i) : undefined;
      (filters[i] ? src.connect(filters[i]!) : src).connect(parts[i]).connect(output);
    } else src.connect(output);
    const position = PACK
      ? src.loopStart + (Math.max(0, offset - SLAM_S) % (src.loopEnd - src.loopStart))
      : i * PART_S + offset;
    src.start(when, position);
  }
}

/** After the intro the bass is already in. Drums wait for a win. */
function openingLevel(i: number) {
  return i === 1 ? 1 : 0;
}

function cutoff(i: number) {
  if (layers) return OPEN_HZ;
  return i === 2 ? HINT_HZ : BUILD[reading].hz;
}

function lowpass(c: AudioContext, i: number) {
  try {
    const f = c.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = 0; // Flat: no resonant bump that could click on a sweep.
    f.frequency.value = cutoff(i);
    return f;
  } catch {
    return undefined; // Levels alone still carry the build.
  }
}

function packSeconds(b: AudioBuffer) {
  return b.duration || b.length / b.sampleRate;
}

function packHasTail(b: AudioBuffer) {
  return Math.abs(packSeconds(b) - PACK_END) <= 0.08;
}

function levelFor(i: number) {
  if (PACK && layers === 3) return Number(i === 3);
  // Bass stays from the first count after the intro. Drums build through
  // the reading cards, and ACCEPT brings the synths.
  if (i === 1) return 1;
  if (i === 0) return layers ? 1 : BUILD[reading].drums;
  if (i === 2) return layers ? 1 : BUILD[reading].synth;
  return Number(i <= layers);
}

/** Pin the audible level before replacing an unfinished fade on a fast tap. */
function hold(g: AudioParam, now: number) {
  const level = g.value;
  g.cancelScheduledValues(now);
  g.setValueAtTime(level, now);
  return level;
}

/** The next count on the music clock. A count is a beat, not a half beat
 *  and not the next bar or loop. */
function nextBeat(c: AudioContext) {
  const from = dropAt ?? c.currentTime;
  return from + Math.ceil((c.currentTime + 0.012 - from) / BEAT_S) * BEAT_S;
}

/** The next time the music clock lands on `count` (0 = downbeat), no
 *  earlier than `after`. Clips cut from a fixed place in the bar start
 *  here, so they keep that place. */
function nextCount(c: AudioContext, count: number, after = 0) {
  const from = dropAt ?? c.currentTime;
  let n = Math.ceil((Math.max(c.currentTime + 0.012, after - 0.001) - from) / BEAT_S);
  while (((n % 4) + 4) % 4 !== count) n++;
  return from + n * BEAT_S;
}

/** Start on the next count. The drop gets a bar of the whole track first. */
function mix(seconds: number, after = 0) {
  if (!ctx || dropAt === null) return;
  const now = ctx.currentTime;
  const t = Math.max(nextBeat(ctx), dropAt + BAR_S, after);
  parts.forEach((p, i) => {
    const level = hold(p.gain, now);
    p.gain.setValueAtTime(level, t);
    p.gain.linearRampToValueAtTime(levelFor(i), t + seconds);
    const hz = filters[i]?.frequency;
    if (!hz) return;
    const closed = hold(hz, now);
    hz.setValueAtTime(closed, t);
    hz.exponentialRampToValueAtTime(cutoff(i), t + Math.max(seconds, 2 * BEAT_S));
  });
}

/** The film is over, or was skipped: strip back to what has been earned. */
export function settleSound() {
  if (settled) return;
  settled = true;
  mix(BAR_S);
}

/** Each reading card adds one step on the next count. Going back keeps it. */
export function readingCue(step: Reading) {
  const n = READING.indexOf(step) + 1;
  if (n <= reading || layers) return;
  reading = n;
  if (settled) mix(BEAT_S);
  if (step === 'rules') playAccent('rules');
}

/** How far the guest has got: 1 said yes (synths in), 2 sent an invitation,
 *  3 in, with their ticket (vocals: the whole track).
 *  Bass is already in after the intro. Only ever adds. */
export function setLayers(n: number) {
  if (n <= layers) return;
  layers = n;
  // A quick synth swell on ACCEPT, then a two-beat crossfade for the
  // full mix on return or closing. Card navigation never waits.
  if (n === 3) {
    ticketStage = null;
    stopAdlib((ctx?.currentTime ?? 0) + 2 * BEAT_S);
    endVocal(ctx?.currentTime ?? 0, (ctx?.currentTime ?? 0) + 2 * BEAT_S);
  }
  if (settled) mix(n === 3 ? 2 * BEAT_S : BEAT_S);
}

function receiptLoop(b: AudioBuffer) {
  const duration = b.duration || b.length / b.sampleRate;
  if (!PACK) return { start: SALE_LEAD_S, end: duration };
  // Allow decoder padding only around known layouts. The oldest pack
  // has a receipt alone; the previous checkout pack ends at bar 52,
  // so use its last available pair (50–51), not its first refrain.
  const oldEnd = VOCAL_AT + 8 * BAR_S;
  if (Math.abs(duration - oldEnd) <= 0.05)
    return { start: VOCAL_AT, end: Math.min(duration, oldEnd) };
  const previousEnd = oldEnd + SALE_LEAD_S;
  if (Math.abs(duration - previousEnd) <= 0.05)
    return { start: previousEnd - HOOK_S, end: Math.min(duration, previousEnd) };
  if (Math.abs(duration - PACK_END) <= 0.08 || Math.abs(duration - HOOK_END) <= 0.05)
    return { start: CHECKOUT_END, end: HOOK_END };
  return null;
}

/** Prime a single half-beat repeat while the receipt plays. Take it after
 *  the fade and filter out the mixed-in kick and bass. No feedback path. */
function receiptEcho(c: AudioContext, gain: GainNode) {
  try {
    const high = c.createBiquadFilter();
    high.type = 'highpass';
    high.frequency.value = 650;
    const delay = c.createDelay();
    delay.delayTime.value = BEAT_S / 2;
    const wet = c.createGain();
    wet.gain.value = 0;
    gain.connect(high).connect(delay).connect(wet).connect(analyser!);
    return wet.gain;
  } catch {
    // An unavailable effect must not silence the dry loop or the reveal.
    return undefined;
  }
}

function endVocal(now: number, end: number, reveal = false, fadeFrom = now) {
  if (!vocal) return;
  // Payment or reveal may beat the scheduled first note. Cancel that
  // source instead of fading in a fragment of the previous screen.
  if (now <= vocal.at) {
    try { vocal.source.stop(now); } catch { /* already stopped */ }
    vocal = null;
    return;
  }
  const level = hold(vocal.gain.gain, now);
  if (fadeFrom > now) vocal.gain.gain.setValueAtTime(level, fadeFrom);
  vocal.gain.gain.linearRampToValueAtTime(0, end);
  if (reveal && vocal.echo) {
    // Peak before “Why”, then leave just 56 ms of quiet tail under it.
    vocal.echo.setValueAtTime(0, Math.max(now, end - BEAT_S / 2));
    vocal.echo.linearRampToValueAtTime(0.16, end - BEAT_S / 8);
    vocal.echo.linearRampToValueAtTime(0.03, end);
    vocal.echo.linearRampToValueAtTime(0, end + BEAT_S / 8);
  }
  try { vocal.source.stop(end); } catch { /* already stopped */ }
  vocal = null;
}

/** Only a screen transition can request vocals. Warming the desk cannot
 *  advance checkout, and a late mount cannot undo a confirmed sale. */
export function ticketBuild(stage: TicketStage) {
  if (layers >= 3 || (stage === 'checkout' && (ticketStage === 'receipt' || ticketStage === 'leadin'))) return false;
  if (stage === 'receipt' && ticketStage === 'leadin') return false;
  if (stage !== 'checkout') stopAdlib((ctx?.currentTime ?? 0) + BEAT_S);
  // The stage is remembered until it can play.
  ticketStage = stage;
  const started = syncTicketSound();
  // If confirmation arrived while muted or suspended, never wake back
  // into an unpaid verse. The current stage will retry on resume.
  // The lead-in and the receipt it may fall back to are both melatonin.
  if (vocal && vocal.stage !== sounding(stage)) releaseTicketSound();
  return started;
}

/** A form leaving without a sale, or a receipt that leads to the address
 *  instead of a chain reveal. Ignore the old form's cleanup after payment. */
export function leaveTicket(stage: TicketStage) {
  if (ticketStage !== stage) return;
  ticketStage = null;
  releaseTicketSound();
}

function releaseTicketSound() {
  if (!ctx || !vocal) return;
  endVocal(ctx.currentTime, ctx.currentTime + FADE_OUT_S);
  mix(BEAT_S);
}

/** Older packs have no eight-bar build and stay on the receipt hook. */
function sounding(stage: TicketStage): TicketStage {
  const pack = sources[0]?.buffer;
  if (stage !== 'leadin' || !pack) return stage;
  return PACK && packHasTail(pack) ? stage : 'receipt';
}

function syncTicketSound() {
  syncAdlib();
  const stage = ticketStage && sounding(ticketStage);
  if (!stage || vocal?.stage === stage || layers >= 3) return false;
  const c = ctx;
  const pack = sources[0]?.buffer;
  if (!c || !pack || !analyser || muted || document.hidden || c.state !== 'running')
    return false;
  const clip = PACK ? pack : vocalClip;
  if (!clip) return false;
  const hook = receiptLoop(clip);
  if (!hook) return false;
  const start = stage === 'leadin' ? LEADIN_AT : stage === 'receipt' ? hook.start : CHECKOUT_START;
  const end = stage === 'leadin' ? LEADIN_AT + LEADIN_S : stage === 'receipt' ? hook.end : Math.min(CHECKOUT_END, hook.start);
  if (end <= start) return false; // Older eight-bar packs have no checkout verse.
  // Current receipt loop is two bars. The sung hook starts on count 2,
  // so enter there instead of at the silent downbeat of the clip.
  const duration = clip.duration || clip.length / clip.sampleRate;
  const laidOut = PACK ? Math.abs(duration - PACK_END) <= 0.08 || Math.abs(duration - HOOK_END) <= 0.05 : true;
  const phrase = stage === 'receipt' && laidOut ? start + HOOK_PHRASE_S : start;
  if (end <= phrase) return false;
  try {
    const now = c.currentTime;
    // Checkout and the calendar build belong on the downbeat, melatonin
    // on count 2. Checkout lets a playing or scheduled adlib finish.
    const after = stage === 'checkout' && adlib ? adlib.end : 0;
    const at = nextCount(c, stage === 'receipt' && phrase > start ? 1 : 0, after);
    if (stage === 'checkout') adlibState = 'over';
    const src = c.createBufferSource();
    const gain = c.createGain();
    src.connect(gain).connect(analyser);
    // Open on the sung phrase. Crossfade the bed on that count instead
    // of fading through the first word.
    const fadeIn = stage === 'checkout' || stage === 'leadin' || phrase > start ? 0.02 : vocal ? BEAT_S / 8 : BEAT_S / 2;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(1, at + fadeIn);
    src.buffer = clip;
    src.loop = true;
    src.loopStart = start;
    src.loopEnd = end;
    src.start(at, phrase);
    if (vocal) {
      // Fade the verse out by the hook's first count. The bed is already
      // ducked. The hook itself carries on up to the calendar build.
      endVocal(now, at, false, stage === 'leadin' ? at - BEAT_S / 8 : now);
    } else {
      endAccent(now, at);
      parts.forEach((part, i) => {
        const g = part.gain;
        const level = hold(g, now);
        if (stage === 'checkout' || stage === 'leadin') g.setValueAtTime(level, at);
        g.linearRampToValueAtTime(levelFor(i) * (i === 0 ? 0.2 : 0.08), at + fadeIn);
      });
    }
    vocal = { stage, source: src, gain, at, echo: stage === 'checkout' ? undefined : receiptEcho(c, gain) };
    src.onended = () => { if (vocal?.source === src) vocal = null; };
    return true;
  } catch {
    return false;
  }
}

/** Calendar / done card: the last eight melatonin bars, looping from
 *  their first downbeat. Muted or still loading, it starts on resume. */
export function ticketLeadIn(paid: boolean, revealAhead: boolean) {
  return paid && revealAhead && ticketBuild('leadin');
}

function shot(c: AudioContext, pack: AudioBuffer, at: number, offset: number, length: number,
  peak: number, fadeIn: number, fadeOut: number): Shot {
  const source = c.createBufferSource();
  source.buffer = pack;
  const gain = c.createGain();
  source.connect(gain).connect(analyser!);
  gain.gain.value = 0;
  gain.gain.setValueAtTime(0, at);
  gain.gain.linearRampToValueAtTime(peak, at + fadeIn);
  gain.gain.setValueAtTime(peak, at + length - fadeOut);
  gain.gain.linearRampToValueAtTime(0, at + length);
  source.start(at, offset, length);
  return { source, gain, at, end: at + length };
}

/** Once per visit, from the second invite or on the way into checkout,
 *  whichever comes first. Both call this, so it never plays twice. */
export function playAdlib() {
  if (!PACK || muted || layers >= 3 || adlibState !== 'none') return false;
  if (ticketStage && (ticketStage !== 'checkout' || vocal)) return false;
  adlibState = 'due';
  syncAdlib();
  return !!adlib;
}

function syncAdlib() {
  const c = ctx;
  const pack = sources[0]?.buffer;
  if (adlibState !== 'due') return;
  if (pack && !packHasTail(pack)) { adlibState = 'over'; return; }
  // Coming back from the share sheet, or waiting on the download.
  if (!c || !pack || !analyser || muted || document.hidden || c.state !== 'running') return;
  adlibState = 'played';
  try {
    // The clip is cut from a downbeat, which keeps the hit on the offbeat
    // it has in the song. Both fades fall in silence around it.
    const playing = shot(c, pack, nextCount(c, 0, bedStarts), ADLIB_AT, ADLIB_S, 1, 0.05, BEAT_S / 4);
    adlib = playing;
    playing.source.onended = () => { if (adlib === playing) adlib = null; };
  } catch {
    adlib = null;
  }
}

function stopAdlib(end: number) {
  adlibState = 'over';
  if (adlib && ctx) endShot(adlib, ctx.currentTime, end);
  adlib = null;
}

function endShot(s: Shot, now: number, end: number) {
  try {
    if (now <= s.at) { s.source.stop(now); return; }
    if (end >= s.end) return; // Already fading out on its own.
    hold(s.gain.gain, now);
    s.gain.gain.linearRampToValueAtTime(0, end);
    s.source.stop(end);
  } catch { /* already stopped */ }
}

/** Only live confirmations get an accent; restoring a session just sets
 *  layers. Every clip was cut to end on a downbeat, so each one starts
 *  where it sits in the bar. */
export function playAccent(kind: 'name' | 'first-send' | 'second-send' | 'rules') {
  const c = ctx;
  const pack = sources[0]?.buffer;
  if (!PACK) return;
  const tail = !!pack && packHasTail(pack);
  // The second invite is carried by the vocal. Older packs keep the rise.
  if (kind === 'second-send' && (tail || !pack)) { playAdlib(); return; }
  if (!c || !pack || !analyser || muted || layers === 3 || document.hidden || ticketStage) return;
  if (kind === 'rules' && !tail) return;
  const fill = kind !== 'second-send';
  const length = fill ? FILL_S : RISE_S;
  const offset = !fill ? RISE_AT
    : kind === 'rules' ? LIFT_AT
    : kind === 'name' && tail ? SWELL_AT
    : FILL_AT;
  const when = nextCount(c, fill ? 2 : 0, bedStarts);
  endAccent(c.currentTime, when);
  const playing = fill
    ? shot(c, pack, when, offset, length, 1, BEAT_S / 8, BEAT_S / 8)
    : shot(c, pack, when, offset, length, 0.8, BEAT_S / 2, BEAT_S);
  accent = playing;
  playing.source.onended = () => { if (accent === playing) accent = null; };
}

function endAccent(now: number, end: number) {
  if (accent) endShot(accent, now, end);
  accent = null;
}

/** The chain's colour reveal, never a restored session. Return the time to
 *  the drop as heard at the speaker, or null to keep the ordinary reveal. */
export function chainSound(): number | null {
  const c = ctx;
  const stems = sources[0]?.buffer;
  if (layers >= 3) return null;
  ticketStage = null;
  if (c && stems && analyser && !muted && !document.hidden && c.state === 'running') {
    try {
      const now = c.currentTime;
      // Start pulling the mix back immediately. Give it at least a quarter
      // beat to soften, even when the reveal lands right before a kick.
      const grid = dropAt ?? now;
      const at = grid + Math.ceil((now + BEAT_S / 4 - grid) / BEAT_S) * BEAT_S;
      endVocal(now, at, true);
      if (adlib) endShot(adlib, now, at);
      adlib = null;
      adlibState = 'over';
      if (PACK) playTicketEdit(c, stems, at);
      else scheduleTicket(c, stems, at);
      dropAt = at + BUILD_S;
      return (dropAt - c.currentTime + (c.outputLatency || 0)) * 1000;
    } catch {
      // Keep the colour reveal available even if another source won't start.
    }
  }
  setLayers(3);
  return null;
}

/** Milliseconds until the scheduled reveal drop, as heard at the speaker. */
export function msToDrop(): number | null {
  if (!ctx || dropAt === null || ctx.state !== 'running') return null;
  return (dropAt - ctx.currentTime + (ctx.outputLatency || 0)) * 1000;
}

function track(src: AudioBufferSourceNode) {
  reveal.push(src);
  src.onended = () => { reveal = reveal.filter((s) => s !== src); };
}

function endReveal(now: number) {
  for (const src of reveal) try { src.stop(now); } catch { /* already stopped */ }
  reveal = [];
}

/** No fetch or seek between the question and the drop. The song then runs
 *  on to its end and falls silent. Older packs repeat the sixteen bars
 *  after the hit instead. Either way the dialogue plays exactly once. */
function playTicketEdit(c: AudioContext, pack: AudioBuffer, at: number) {
  endReveal(c.currentTime);
  const src = c.createBufferSource();
  src.buffer = pack;
  if (packHasTail(pack)) {
    // Both sides hold the same audio across the overlap, so opposite
    // straight fades add back to one unbroken signal. Finish before the
    // taper that the drop's loop point carries.
    const length = END_AT - QUESTION_AT;
    const seam = at + length;
    const from = seam - SEAM_S;
    const to = seam - 0.012;
    const out = c.createGain();
    const into = c.createGain();
    src.connect(out).connect(analyser!);
    out.gain.setValueAtTime(1, from);
    out.gain.linearRampToValueAtTime(0, to);
    src.start(at, QUESTION_AT, length);
    track(src);
    const outro = c.createBufferSource();
    outro.buffer = pack;
    outro.connect(into).connect(analyser!);
    into.gain.value = 0;
    into.gain.setValueAtTime(0, from);
    into.gain.linearRampToValueAtTime(1, to);
    outro.start(from, PLAY_AT - SEAM_S, SEAM_S + PLAY_S);
    track(outro);
  } else {
    src.connect(analyser!);
    track(src);
    src.loop = true;
    src.loopStart = DROP_AT;
    src.loopEnd = END_AT;
    src.start(at, QUESTION_AT);
  }
  endAccent(c.currentTime, at);
  if (opener && at < bedStarts) opener.stop(at);
  finishBed(c.currentTime, at);
}

/** Bass is gone on “Why”. Let a soft kick and then the synth tail carry
 *  across the first words. Only fade what's already audible. */
function finishBed(now: number, voiceAt: number) {
  parts.forEach((part, i) => {
    if (!sources[i]) return;
    const g = part.gain;
    const level = hold(g, now);
    const underVoice = i === 0 ? 0.15 : i === 2 ? 0.55 : 0;
    const tailBeats = i === 0 ? 0.5 : i === 2 ? 1.5 : 0;
    const end = voiceAt + tailBeats * BEAT_S;
    g.linearRampToValueAtTime(level * underVoice, voiceAt);
    if (tailBeats) g.linearRampToValueAtTime(0, end);
    try { sources[i].stop(end); } catch { /* already stopped */ }
  });
  layers = 3;
}

function scheduleTicket(c: AudioContext, stems: AudioBuffer, at: number) {
  // Both lines fit in two bars. Use the same cut as the mobile pack.
  const hit = at + BUILD_S;
  const shot = (b: AudioBuffer, offset: number, when: number, duration: number) => {
    const src = c.createBufferSource();
    src.buffer = b;
    const level = c.createGain();
    src.connect(level).connect(analyser!);
    level.gain.setValueAtTime(0, when);
    level.gain.linearRampToValueAtTime(1, when + 0.004);
    level.gain.setValueAtTime(1, when + duration - 0.012);
    level.gain.linearRampToValueAtTime(0, when + duration);
    src.start(when, offset, duration);
  };
  for (let i = 0; i < PARTS; i++) {
    const bar = i < 2 ? 14 : 6;
    shot(stems, i * PART_S + SLAM_S + bar * BAR_S, at, BUILD_S);
  }
  if (dropClip) shot(dropClip, 0, hit, DROP_BARS * BAR_S);
  finishBed(c.currentTime, at);
  // If the long mix isn't ready, the stems have a matching downbeat at
  // bar 16. Either path continues with all four layers in phase.
  const bars = dropClip ? DROP_BARS : 0;
  play(c, stems, hit + bars * BAR_S, SLAM_S + (16 + bars) * BAR_S);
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
