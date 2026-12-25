import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BED_S, DROP_AT, END_AT, FILL_AT, FILL_S, PACK_END, QUESTION_AT, RISE_AT, RISE_S, VOCAL_AT } from '../components/musicCuts';

const bar = 240 / 135;
const beat = bar / 4;
const part = 58.81;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.001, `${a} != ${b}`);

// Exercise the actual scheduler with an audio clock, without a browser,
// private assets or a real-time wait. Each case starts a new guest.
async function guest(mobile = false, seconds = mobile ? PACK_END : 236) {
  const starts: { at: number; offset: number; duration?: number; loopStart?: number; loopEnd?: number }[] = [];
  const requests: string[] = [];
  const stops: number[] = [];
  const ramps: number[] = [];
  const fades: { from: number; to: number; start: number; end: number }[] = [];
  let cutAt = -1;
  let receipt: Float32Array;
  const playing: Node[] = [];
  class Node {
    loop = false;
    loopStart?: number;
    loopEnd?: number;
    outputs: Node[] = [];
    type = '';
    frequency = { value: 0 };
    delayTime = { value: 0 };
    gain = {
      value: 1,
      at: 0,
      ramps: [] as { value: number; at: number }[],
      cancelScheduledValues() {},
      setValueAtTime(value: number, at: number) {
        this.value = value;
        this.at = at;
      },
      linearRampToValueAtTime(value: number, at: number) {
        this.ramps.push({ value, at });
        fades.push({ from: this.value, to: value, start: this.at, end: at });
        ramps.push(value);
        this.setValueAtTime(value, at);
      },
    };
    connect(to: Node) { this.outputs.push(to); return to; }
    start(at: number, offset: number, duration?: number) {
      playing.push(this);
      starts.push({ at, offset, duration, loopStart: this.loopStart, loopEnd: this.loopEnd });
    }
    stop(at: number) { stops.push(at); }
  }
  class Clock {
    currentTime = 0;
    outputLatency = 0.08;
    state = 'running';
    delays: Node[] = [];
    resume() { return Promise.resolve(); }
    createAnalyser() { return new Node(); }
    createGain() { return new Node(); }
    createBiquadFilter() { return new Node(); }
    createDelay() { const delay = new Node(); this.delays.push(delay); return delay; }
    createBufferSource() { return new Node(); }
    decodeAudioData() {
      return Promise.resolve({
        sampleRate: 1000, length: seconds * 1000, duration: seconds, numberOfChannels: 1,
        // Encode source time in the full mix to check the receipt edit.
        getChannelData: () => mobile ? new Float32Array(seconds * 1000)
          : Float32Array.from({ length: seconds * 1000 }, (_, i) => i / 1000),
      });
    }
    createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
      const pcm = new Float32Array(length);
      return {
        numberOfChannels, length, sampleRate, duration: length / sampleRate,
        getChannelData: () => { receipt = pcm; return pcm; },
        copyToChannel: (samples: Float32Array) => { cutAt = samples.byteOffset / 4 / 1000; },
      };
    }
  }
  const clock = new Clock();
  if (typeof navigator === 'undefined') Object.assign(globalThis, { navigator: {} });
  Object.assign(globalThis, {
    window: { addEventListener() {}, matchMedia: () => ({ matches: true }) },
    document: { addEventListener() {}, hidden: false },
    AudioContext: class { constructor() { return clock; } },
    OfflineAudioContext: Clock,
    fetch: async (url: string) => {
      requests.push(url);
      return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) };
    },
  });
  Object.assign(process.env, {
    NEXT_PUBLIC_MUSIC_PACK_URL: mobile ? 'pack' : '',
    NEXT_PUBLIC_MUSIC_URL: 'full',
    NEXT_PUBLIC_MUSIC_STEMS_URL: 'stems',
    NEXT_PUBLIC_MUSIC_INTRO_URL: 'intro',
  });
  delete require.cache[require.resolve('../components/soundtrack')];
  const music: typeof import('../components/soundtrack') = require('../components/soundtrack');
  music.unlockSound();
  await music.startSound();
  clock.currentTime = 8;
  music.settleSound();
  return { music, clock, starts, stops, ramps, fades, playing, requests, cut: () => cutAt, receipt: () => receipt };
}

test('intro crossfades once, then unlocks take half, one and two beats without delaying the card', async () => {
  const { music, clock, starts, stops, fades } = await guest(true);
  const [incoming, outgoing] = fades;
  near(incoming.start, starts[1].at);
  near(outgoing.start, incoming.start);
  near(incoming.end, outgoing.end);
  near(outgoing.end, stops[0]);
  near(incoming.end - incoming.start, beat);
  assert.deepEqual([incoming.from, incoming.to, outgoing.from, outgoing.to], [0, 1, 1, 0]);
  for (const n of [1, 2, 3]) {
    music.setLayers(n);
    const fade = fades.slice(-4)[n];
    near(fade.from, 0);
    near(fade.to, 1);
    near(fade.end - fade.start, [0, 0.5, 1, 2][n] * beat);
    assert.ok(fade.start >= clock.currentTime && fade.start - clock.currentTime < 0.24);
    clock.currentTime += 2;
  }
});

test('mobile: unlocks and both accents use the same preloaded edit, never the full song', async () => {
  const { music, clock, starts, ramps, fades, requests } = await guest(true);
  assert.deepEqual(ramps.slice(-4), [0.65, 0, 0, 0]);
  for (let i = 0; i < 3; i++) {
    near(starts[i + 1].loopStart!, i * BED_S);
    near(starts[i + 1].loopEnd!, (i + 1) * BED_S);
    near(starts[i + 1].offset - i * BED_S, bar);
  }
  music.setLayers(1);
  assert.deepEqual(ramps.slice(-4), [1, 1, 0, 0]);
  music.playAccent('name');
  near(starts[5].offset, FILL_AT);
  near(starts[5].duration!, FILL_S);
  assert.ok(starts[5].at - clock.currentTime < 0.24);
  near(fades.at(-1)!.end, starts[5].at + FILL_S);
  assert.deepEqual(ramps.slice(-2), [1, 0]);
  clock.currentTime += 2;
  music.setLayers(2);
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
  music.playAccent('second-send');
  near(starts[6].offset, RISE_AT);
  near(starts[6].duration!, RISE_S);
  near(fades.at(-1)!.end, starts[6].at + RISE_S);
  assert.deepEqual(ramps.slice(-2), [0.8, 0]);
  music.warmTicketSound();
  const ms = music.chainSound()!;
  near(starts[7].offset, QUESTION_AT);
  near(starts[7].offset, RISE_AT + RISE_S + 1.92);
  near(starts[7].loopStart! - starts[7].offset, 2 * bar);
  near(starts[7].loopStart!, DROP_AT);
  near(starts[7].loopEnd!, END_AT);
  near(ms / 1000, starts[7].at - clock.currentTime + 2 * bar + clock.outputLatency);
  music.setLayers(3);
  assert.equal(music.chainSound(), null);
  assert.equal(starts.length, 8);
  assert.deepEqual(requests, ['intro', 'pack']);
});

test('chain reveal ducks on the beat, then drums and synth trail under the first words', async () => {
  for (const phase of [0.02, 0.5, 0.98]) {
    const { music, clock, starts, stops, ramps } = await guest(true);
    music.setLayers(2);
    clock.currentTime = 1.92 + (32 + phase) * beat;
    const ms = music.chainSound()!;
    assert.equal(clock.delays.length, 0);
    const voice = starts[5].at;
    near(voice, 1.92 + (phase > 0.75 ? 34 : 33) * beat);
    near(stops[1], voice + beat / 2);
    near(stops[2], voice);
    near(stops[3], voice + beat * 1.5);
    near(stops[4], voice);
    assert.deepEqual(ramps.slice(-6), [0.15, 0, 0, 0.55, 0, 0]);
    near(clock.currentTime + ms / 1000, voice + DROP_AT - QUESTION_AT + clock.outputLatency);
  }
});

test('chain reveal never fades in an unearned synth', async () => {
  const { music, ramps } = await guest(true);
  music.setLayers(1);
  music.chainSound();
  assert.deepEqual(ramps.slice(-6), [0.15, 0, 0, 0, 0, 0]);
});

test('mobile: closing or restoring a ticket fades into the song without replaying the question', async () => {
  const { music, starts, ramps } = await guest(true);
  music.setLayers(3);
  music.setLayers(1);
  music.playAccent('second-send');
  assert.deepEqual(ramps.slice(-4), [0, 0, 0, 1]);
  assert.equal(starts.length, 5);
  assert.ok(starts[4].offset >= DROP_AT);
});

test('opening keeps the vocal pickup, then the chain reveal cuts to the question, answer and drop', async () => {
  const { music, clock, starts, stops, ramps, cut } = await guest();
  near(starts[0].offset, 0);
  near(starts[0].at, 0);
  music.setLayers(1);
  assert.deepEqual(ramps.slice(-4), [1, 1, 0, 0]);
  music.setLayers(2);
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
  await music.warmTicketSound();
  near(cut(), 101.476);
  clock.currentTime = 83.27;
  const ms = music.chainSound();
  assert.notEqual(ms, null);
  const [drums, bass, mids, dialogue, drop, ...loop] = starts.slice(5);
  const hit = dialogue.at + 2 * bar;
  near(ms! / 1000, hit - clock.currentTime + clock.outputLatency);
  near(dialogue.offset, 3 * part + 1.92 + 6 * bar);
  for (const s of [drums, bass, mids, dialogue]) near(s.at + s.duration!, hit);
  near(drop.at, hit);
  assert.equal(loop.length, 4);
  loop.forEach((s, i) => {
    near(s.at, hit + 4 * bar);
    near(s.offset, i * part + 1.92 + 20 * bar);
    near(stops[i + 1], dialogue.at + [0.5, 0, 1.5, 0][i] * beat);
  });
  assert.equal(music.chainSound(), null);
  assert.equal(starts.length, 14);
});

test('a late full mix uses the stems on the downbeat without waiting', async () => {
  const { music, clock, starts } = await guest();
  const ms = music.chainSound()!;
  const loop = starts.slice(-4);
  loop.forEach((s, i) => {
    near(s.at, clock.currentTime + ms / 1000 - clock.outputLatency);
    near(s.offset, i * part + 1.92 + 16 * bar);
  });
});

test('one half-beat start plays the sale vocal once, then loops only melatonin until a late reveal', async () => {
  const { music, clock, starts, stops, playing } = await guest(true);
  music.setLayers(2);
  clock.currentTime = 1.92 + 32.1 * beat;
  assert.equal(music.ticketBuild(), true);
  const loop = starts.at(-1)!;
  near(loop.at, 1.92 + 32.5 * beat);
  assert.equal(playing.at(-1)!.loop, true);
  near(loop.offset, VOCAL_AT);
  near(loop.loopStart! - loop.offset, 9 * bar);
  near(loop.loopEnd!, PACK_END);
  near(loop.loopEnd! - loop.loopStart!, 8 * bar);
  clock.currentTime = loop.at + 26 * bar;
  assert.equal(music.ticketBuild(), false);
  assert.equal(starts.length, 6);
  const ms = music.chainSound()!;
  near(starts.at(-1)!.at, clock.currentTime + beat / 2);
  near(stops[1], starts.at(-1)!.at);
  near(stops[3], starts.at(-1)!.at);
  near(clock.delays[0].outputs[0].gain.ramps[1].at, starts.at(-1)!.at);
  near(starts.at(-1)!.offset, QUESTION_AT);
  near(starts.at(-1)!.loopStart!, DROP_AT);
  near(starts.at(-1)!.loopEnd!, END_AT);
  near(ms / 1000, beat / 2 + 2 * bar + clock.outputLatency);
});

test('previous eight-bar packs loop at the original offset, never past decoded audio', async () => {
  const oldEnd = END_AT + 8 * bar;
  for (const seconds of [oldEnd, oldEnd - 0.001, oldEnd + 0.025]) {
    const { music, starts } = await guest(true, seconds);
    assert.equal(music.ticketBuild(), true);
    const loop = starts.at(-1)!;
    near(loop.offset, END_AT);
    near(loop.loopStart!, END_AT);
    near(loop.loopEnd!, Math.min(seconds, oldEnd));
    assert.ok(loop.loopEnd! <= seconds);
  }
});

test('short and partial packs keep the instrumental bed and still play the chain reveal', async () => {
  for (const seconds of [END_AT, END_AT + 7 * bar, PACK_END - bar]) {
    const { music, starts } = await guest(true, seconds);
    music.setLayers(2);
    const before = starts.length;
    assert.equal(music.ticketBuild(), false);
    assert.equal(starts.length, before);
    const ms = music.chainSound()!;
    near(starts.at(-1)!.offset, QUESTION_AT);
    assert.ok(ms > 0);
  }
});

test('an early reveal during the sale vocal echoes once without waiting for the hook or moving the drop', async () => {
  for (const mobile of [true, false]) {
    const { music, clock, starts, stops, playing } = await guest(mobile);
    music.setLayers(2);
    await music.warmTicketSound();
    assert.equal(music.ticketBuild(), true);
    const dry = playing.at(-1)!.outputs[0];
    const [analyser, high] = dry.outputs;
    assert.equal(high.type, 'highpass');
    assert.ok(high.frequency.value >= 500);
    const [delay] = clock.delays;
    assert.equal(high.outputs[0], delay);
    near(delay.delayTime.value, beat / 2);
    const [wet] = delay.outputs;
    assert.equal(wet.outputs.length, 1);
    assert.equal(wet.outputs[0], analyser);
    assert.equal(wet.gain.value, 0);
    assert.equal(wet.gain.ramps.length, 0);

    clock.currentTime = 1.92 + 32.5 * beat;
    const ms = music.chainSound()!;
    const why = starts[mobile ? 6 : 9];
    near(why.at, 1.92 + 33 * beat);
    near(why.offset, mobile ? QUESTION_AT : 3 * part + 1.92 + 6 * bar);
    near(stops[1], why.at); // dry loop
    near(stops[3], why.at); // bass
    near(clock.currentTime + ms / 1000, why.at + 2 * bar + clock.outputLatency);
    near(music.msToDrop()!, ms);
    const tail = wet.gain.ramps;
    assert.deepEqual(tail.map(r => r.value), [0.16, 0.03, 0]);
    near(tail[0].at, why.at - beat / 8);
    near(tail[1].at, why.at);
    near(tail[2].at, why.at + beat / 8);
    assert.equal(music.chainSound(), null);
    assert.equal(tail.length, 3);
  }
});

test('mute and restoring a ticket leave an active receipt echo silent', async () => {
  for (const muted of [true, false]) {
    const { music, clock } = await guest(true);
    music.ticketBuild();
    clock.currentTime += 2;
    if (muted) music.setMuted(true);
    else music.setLayers(3);
    assert.equal(music.chainSound(), null);
    assert.equal(clock.delays[0].outputs[0].gain.ramps.length, 0);
  }
});

test('unavailable delay leaves the dry loop and on-beat reveal intact', async () => {
  const { music, clock, starts } = await guest(true);
  clock.createDelay = () => { throw new Error('no delay'); };
  assert.equal(music.ticketBuild(), true);
  clock.currentTime = 1.92 + 32.98 * beat;
  const ms = music.chainSound()!;
  near(starts.at(-1)!.offset, QUESTION_AT);
  near(starts.at(-1)!.at, 1.92 + 34 * beat);
  near(ms / 1000, starts.at(-1)!.at + 2 * bar + clock.outputLatency - clock.currentTime);
});

test('fast reveal before the loop starts skips the echo but not Why', async () => {
  const { music, clock, starts } = await guest(true);
  music.setLayers(2);
  music.ticketBuild();
  clock.currentTime += 0.05;
  assert.ok(clock.currentTime < starts.at(-1)!.at);
  const ms = music.chainSound()!;
  assert.equal(clock.delays[0].outputs[0].gain.ramps.length, 0);
  near(starts.at(-1)!.offset, QUESTION_AT);
  assert.ok(ms > 0);
});

test('stems: keep the full sale pickup and transition, looping only the two melatonin passes', async () => {
  const { music, starts, receipt } = await guest();
  music.setLayers(2);
  await music.warmTicketSound();
  await Promise.resolve();
  assert.equal(music.ticketBuild(), true);
  const pcm = receipt();
  const hook = Math.round(9 * bar * 1000);
  const splice = Math.round(13 * bar * 1000);
  near(pcm.length / 1000, 17 * bar);
  near(pcm[100], 57.031 + 0.1);
  near(pcm[hook - 100], 73.031 - 0.1);
  near(pcm[hook + 100], 73.031 + 0.1);
  near(pcm[splice + 100], 87.253 + 0.1);
  assert.deepEqual([pcm[0], pcm[hook], pcm[splice - 1], pcm[splice], pcm.at(-1)], [0, 0, 0, 0, 0]);
  const loop = starts.at(-1)!;
  near(loop.offset, 0);
  near(loop.loopStart!, 9 * bar);
  near(loop.loopEnd!, pcm.length / 1000);
  const ms = music.chainSound()!;
  near(starts.at(-6)!.offset, 3 * part + 1.92 + 6 * bar);
  assert.ok(ms > 0);
});

test('mute and restored payments never start the vocal build or the reveal cue', async () => {
  for (const muted of [true, false]) {
    const { music, starts } = await guest(true);
    music.setLayers(2);
    if (muted) music.setMuted(true);
    else music.setLayers(3);
    const before = starts.length;
    assert.equal(music.ticketBuild(), false);
    assert.equal(music.chainSound(), null);
    assert.equal(starts.length, before);
  }
});

test('mute and restored reveals never replay the cue or delay the cards', async () => {
  for (const muted of [true, false]) {
    const { music, starts, ramps } = await guest();
    if (muted) music.setMuted(true);
    else music.setLayers(3);
    assert.equal(music.chainSound(), null);
    assert.deepEqual(ramps.slice(-4), [1, 1, 1, 1]);
    assert.equal(starts.length, 5);
  }
});
