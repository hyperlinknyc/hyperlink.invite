import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BED_S, DROP_AT, END_AT, FILL_AT, FILL_S, QUESTION_AT, RISE_AT, RISE_S } from '../components/musicCuts';

const bar = 240 / 135;
const beat = bar / 4;
const part = 58.81;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.001, `${a} != ${b}`);

// Exercise the actual scheduler with an audio clock, without a browser,
// private assets or a real-time wait. Each case starts a new guest.
async function guest(mobile = false) {
  const starts: { at: number; offset: number; duration?: number; loopStart?: number; loopEnd?: number }[] = [];
  const requests: string[] = [];
  const stops: number[] = [];
  const ramps: number[] = [];
  let cutAt = -1;
  class Node {
    loopStart?: number;
    loopEnd?: number;
    gain = {
      value: 1,
      cancelScheduledValues() {},
      setValueAtTime() {},
      linearRampToValueAtTime(value: number) {
        ramps.push(value);
        this.value = value;
      },
    };
    connect(to: Node) { return to; }
    start(at: number, offset: number, duration?: number) {
      starts.push({ at, offset, duration, loopStart: this.loopStart, loopEnd: this.loopEnd });
    }
    stop(at: number) { stops.push(at); }
  }
  class Clock {
    currentTime = 0;
    outputLatency = 0.08;
    state = 'running';
    resume() { return Promise.resolve(); }
    createAnalyser() { return new Node(); }
    createGain() { return new Node(); }
    createBufferSource() { return new Node(); }
    decodeAudioData() {
      return Promise.resolve({
        sampleRate: 1000, length: 236000, numberOfChannels: 1,
        getChannelData: () => new Float32Array(236000),
      });
    }
    createBuffer() {
      return { copyToChannel: (samples: Float32Array) => { cutAt = samples.byteOffset / 4 / 1000; } };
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
  return { music, clock, starts, stops, ramps, requests, cut: () => cutAt };
}

test('mobile: unlocks and both accents use the same preloaded edit, never the full song', async () => {
  const { music, clock, starts, ramps, requests } = await guest(true);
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
  clock.currentTime += 2;
  music.setLayers(2);
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
  music.playAccent('second-send');
  near(starts[6].offset, RISE_AT);
  near(starts[6].duration!, RISE_S);
  music.warmTicketSound();
  const ms = music.ticketSound()!;
  near(starts[7].offset, QUESTION_AT);
  near(starts[7].loopStart!, DROP_AT);
  near(starts[7].loopEnd!, END_AT);
  near(ms / 1000, starts[7].at - clock.currentTime + 1.92 + 2 * bar + clock.outputLatency);
  music.setLayers(3);
  assert.equal(music.ticketSound(), null);
  assert.equal(starts.length, 8);
  assert.deepEqual(requests, ['intro', 'pack']);
});

test('payment ducks on the beat, then drums and synth trail under the first words', async () => {
  for (const phase of [0.02, 0.5, 0.98]) {
    const { music, clock, starts, stops, ramps } = await guest(true);
    music.setLayers(2);
    clock.currentTime = 1.92 + (32 + phase) * beat;
    const ms = music.ticketSound()!;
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

test('payment never fades in an unearned synth', async () => {
  const { music, ramps } = await guest(true);
  music.setLayers(1);
  music.ticketSound();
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

test('opening skips dialogue, then a paid ticket cuts to the same question, answer and drop', async () => {
  const { music, clock, starts, stops, ramps, cut } = await guest();
  assert.ok(starts[0].offset >= 1.92);
  near(starts[1].at, 1.92);
  near(starts[1].offset, 1.92);
  assert.deepEqual(ramps.slice(-4), [0.65, 0, 0, 0]);
  music.setLayers(1);
  assert.deepEqual(ramps.slice(-4), [1, 1, 0, 0]);
  music.setLayers(2);
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
  await music.warmTicketSound();
  near(cut(), 101.476);
  clock.currentTime = 83.27;
  const ms = music.ticketSound();
  assert.notEqual(ms, null);
  const [question, drums, bass, mids, answer, drop, ...loop] = starts.slice(6);
  const hit = question.at + 1.92 + 2 * bar;
  near(ms! / 1000, hit - clock.currentTime + clock.outputLatency);
  near(question.offset, 3 * part);
  near(question.at + question.duration!, answer.at);
  near(answer.offset, 3 * part + 1.92 + 6 * bar);
  for (const s of [drums, bass, mids, answer]) near(s.at + s.duration!, hit);
  near(drop.at, hit);
  assert.equal(loop.length, 4);
  loop.forEach((s, i) => {
    near(s.at, hit + 4 * bar);
    near(s.offset, i * part + 1.92 + 20 * bar);
    near(stops[i + 1], question.at + [0.5, 0, 1.5, 0][i] * beat);
  });
  assert.equal(music.ticketSound(), null);
  assert.equal(starts.length, 16);
});

test('a late full mix uses the stems on the downbeat without waiting', async () => {
  const { music, clock, starts } = await guest();
  const ms = music.ticketSound()!;
  const loop = starts.slice(-4);
  loop.forEach((s, i) => {
    near(s.at, clock.currentTime + ms / 1000 - clock.outputLatency);
    near(s.offset, i * part + 1.92 + 16 * bar);
  });
});

test('mute and restored tickets never replay the cue or delay the cards', async () => {
  for (const muted of [true, false]) {
    const { music, starts, ramps } = await guest();
    if (muted) music.setMuted(true);
    else music.setLayers(3);
    assert.equal(music.ticketSound(), null);
    assert.deepEqual(ramps.slice(-4), [1, 1, 1, 1]);
    assert.equal(starts.length, 6);
  }
});
