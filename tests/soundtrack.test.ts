import { test } from 'node:test';
import assert from 'node:assert/strict';

const bar = 240 / 135;
const part = 58.81;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.001, `${a} != ${b}`);

// Exercise the actual scheduler with an audio clock, without a browser,
// private assets or a real-time wait. Each case starts a new guest.
async function guest() {
  const starts: { at: number; offset: number; duration?: number }[] = [];
  const stops: number[] = [];
  const ramps: number[] = [];
  let cutAt = -1;
  class Node {
    gain = {
      value: 1,
      cancelScheduledValues() {},
      setValueAtTime() {},
      linearRampToValueAtTime(value: number) { ramps.push(value); },
    };
    connect(to: Node) { return to; }
    start(at: number, offset: number, duration?: number) { starts.push({ at, offset, duration }); }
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
    fetch: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) }),
  });
  Object.assign(process.env, {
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
  return { music, clock, starts, stops, ramps, cut: () => cutAt };
}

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
  const hit = clock.currentTime + 0.04 + 1.92 + 2 * bar;
  const ms = music.ticketSound();
  assert.notEqual(ms, null);
  near(ms! / 1000, hit - clock.currentTime + clock.outputLatency);
  const [question, drums, bass, mids, answer, drop, ...loop] = starts.slice(6);
  near(question.offset, 3 * part);
  near(question.at + question.duration!, answer.at);
  near(answer.offset, 3 * part + 1.92 + 6 * bar);
  for (const s of [drums, bass, mids, answer]) near(s.at + s.duration!, hit);
  near(drop.at, hit);
  assert.equal(loop.length, 4);
  loop.forEach((s, i) => {
    near(s.at, hit + 4 * bar);
    near(s.offset, i * part + 1.92 + 20 * bar);
    near(stops[i + 1], question.at);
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
