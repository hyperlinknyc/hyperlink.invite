import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADLIB_AT, ADLIB_S, BED_S, DROP_AT, END_AT, FILL_AT, FILL_S, HOOK_END, HOOK_PHRASE_S, LEAD_BAR, LEADIN_AT, LEADIN_S, LIFT_AT, PACK_END, PLAY_AT, PLAY_S, QUESTION_AT, RISE_AT, RISE_S, SEAM_S, SWELL_AT, VOCAL_AT } from '../components/musicCuts';

const bar = 240 / 135;
const beat = bar / 4;
const part = 58.81;
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.001, `${a} != ${b}`);
const nextCountAt = (now: number, count: number) => {
  let n = Math.ceil((now + 0.012 - 1.92) / beat);
  while (((n % 4) + 4) % 4 !== count) n++;
  return 1.92 + n * beat;
};

// Exercise the actual scheduler with an audio clock, without a browser,
// private assets or a real-time wait. Each case starts a new guest.
async function guest(mobile = false, seconds = mobile ? PACK_END : 236, settle = true) {
  const starts: { at: number; offset: number; duration?: number; loopStart?: number; loopEnd?: number }[] = [];
  const requests: string[] = [];
  const stops: number[] = [];
  const ramps: number[] = [];
  const fades: { from: number; to: number; start: number; end: number }[] = [];
  let cutAt = -1;
  let receipt: Float32Array;
  const playing: Node[] = [];
  const events: Record<string, (e?: object) => void> = {};
  class Node {
    buffer?: { getChannelData(ch: number): Float32Array };
    loop = false;
    onended?: () => void;
    loopStart?: number;
    loopEnd?: number;
    outputs: Node[] = [];
    type = '';
    frequency = {
      value: 0,
      sweeps: [] as number[],
      cancelScheduledValues() {},
      setValueAtTime(value: number) { this.value = value; },
      exponentialRampToValueAtTime(value: number, at: number) {
        assert.ok(value > 0 && at > 0);
        this.sweeps.push(value);
        this.value = value;
      },
    };
    Q = { value: 1 };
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
      // Nonzero pack samples expose edge tapers. Encode source time in
      // the full mix to check which phrase the fallback plays.
      const pcm = mobile ? new Float32Array(seconds * 1000).fill(1)
        : Float32Array.from({ length: seconds * 1000 }, (_, i) => i / 1000);
      return Promise.resolve({
        sampleRate: 1000, length: seconds * 1000, duration: seconds, numberOfChannels: 1,
        getChannelData: () => pcm,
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
    window: { addEventListener(type: string, f: (e?: object) => void) { events[type] = f; }, matchMedia: () => ({ matches: true }) },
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
  if (settle) {
    clock.currentTime = 12;
    music.settleSound();
  }
  return { music, events, clock, starts, stops, ramps, fades, playing, requests, cut: () => cutAt, receipt: () => receipt };
}

test('intro crossfades once, then unlocks wait for the next count without delaying the card', async () => {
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
    const fade = fades.slice(-4)[n === 1 ? 2 : n];
    if (n !== 2) {
      near(fade.from, 0);
      near(fade.to, 1);
    }
    near(fade.end - fade.start, [0, 1, 1, 2][n] * beat);
    assert.ok(fade.start >= clock.currentTime && fade.start - clock.currentTime < beat + 0.02);
    const phase = (fade.start - 1.92) / beat;
    near(phase, Math.round(phase));
    clock.currentTime += 2;
  }
});

test('opening hand-off waits until the original four-bar intro has played, then bass is first', async () => {
  const { music, clock, starts, ramps, playing } = await guest(true, PACK_END, false);
  // The pack cannot take over on the first bar line: the original four-bar
  // intro still has to play, then the handoff lands on the next count.
  near(starts[0].loopStart!, 1.92 + 2 * bar);
  near(starts[0].loopEnd!, 1.92 + 4 * bar);
  near(starts[1].at, 1.92 + 4 * bar);
  assert.ok(starts[1].at > 1.92 + bar);
  clock.currentTime = 1.92 + 4 * bar + 0.05;
  music.settleSound();
  assert.deepEqual(ramps.slice(-4), [0, 1, 0, 0]);
  assert.equal(playing[0].loop, true);
});

test('after the intro the bass is first, the pitch card adds drums, and ACCEPT brings the synths', async () => {
  const { music, clock, ramps, fades } = await guest(true);
  assert.deepEqual(ramps.slice(-4), [0, 1, 0, 0]);
  clock.currentTime = 1.92 + 32.1 * beat;
  music.readingCue('pitch');
  assert.deepEqual(ramps.slice(-4), [0.6, 1, 0, 0]);
  const fade = fades.slice(-4)[0];
  near(fade.start, 1.92 + 33 * beat);
  near(fade.from, 0);
  near(fade.to, 0.6);
  clock.currentTime = fade.start + 0.05;
  music.setLayers(1);
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
});

test('mobile: unlocks and both accents use the same preloaded edit, never the full song', async () => {
  const { music, clock, starts, ramps, fades, requests } = await guest(true);
  assert.deepEqual(ramps.slice(-4), [0, 1, 0, 0]);
  for (let i = 0; i < 3; i++) {
    near(starts[i + 1].loopStart!, i * BED_S);
    near(starts[i + 1].loopEnd!, (i + 1) * BED_S);
    near(starts[i + 1].offset - i * BED_S, 4 * bar);
  }
  music.readingCue('pitch');
  music.setLayers(1);
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
  music.playAccent('first-send');
  near(starts[5].offset, FILL_AT);
  near(starts[5].duration!, FILL_S);
  near(starts[5].at, nextCountAt(clock.currentTime, 2));
  near(fades.at(-1)!.end, starts[5].at + FILL_S);
  assert.deepEqual(ramps.slice(-2), [1, 0]);
  clock.currentTime += 2;
  music.setLayers(2);
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
  music.playAccent('second-send');
  near(starts[6].offset, ADLIB_AT);
  near(starts[6].duration!, ADLIB_S);
  near(fades.at(-1)!.end, starts[6].at + ADLIB_S);
  assert.deepEqual(ramps.slice(-2), [1, 0]);
  music.warmTicketSound();
  const ms = music.chainSound()!;
  near(starts[7].offset, QUESTION_AT);
  near(starts[7].offset, RISE_AT + RISE_S + 1.92);
  near(starts[7].duration!, END_AT - QUESTION_AT);
  near(starts[8].offset, PLAY_AT - SEAM_S);
  near(starts[8].duration!, SEAM_S + PLAY_S);
  near(starts[8].at, starts[7].at + END_AT - QUESTION_AT - SEAM_S);
  near(ms / 1000, starts[7].at - clock.currentTime + 2 * bar + clock.outputLatency);
  music.setLayers(3);
  assert.equal(music.chainSound(), null);
  assert.equal(starts.length, 9);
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
  music.readingCue('pitch');
  music.chainSound();
  assert.deepEqual(ramps.slice(-6), [0.6 * 0.15, 0, 0, 0, 0, 0]);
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
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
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

test('checkout waits for the downbeat and melatonin enters on count 2, not the clip start', async () => {
  const { music, clock, starts } = await guest(true);
  music.setLayers(2);
  clock.currentTime = 1.92 + 32.1 * beat;
  assert.equal(music.ticketBuild('checkout'), true);
  const verse = starts.at(-1)!;
  near(verse.at, 1.92 + 36 * beat);
  near(((verse.at - 1.92) / beat) % 4, 0);
  near(verse.offset, VOCAL_AT + bar);
  clock.currentTime = verse.at + 0.05;
  assert.equal(music.ticketBuild('receipt'), true);
  const hook = starts.at(-1)!;
  near(hook.at, verse.at + beat);
  near(((hook.at - 1.92) / beat) % 4, 1);
  near(hook.offset, VOCAL_AT + 9 * bar + HOOK_PHRASE_S);
  near(hook.loopStart!, VOCAL_AT + 9 * bar);
  assert.ok(hook.offset > hook.loopStart!);
});

test('checkout skips the pickup on entry and every wrap; payment changes to the hook until reveal', async () => {
  const { music, clock, starts, stops, playing, fades } = await guest(true);
  music.setLayers(2);
  clock.currentTime = 1.92 + 32.1 * beat;
  assert.equal(music.ticketBuild('checkout'), true);
  const verse = starts.at(-1)!;
  near(verse.at, 1.92 + 36 * beat);
  assert.equal(playing.at(-1)!.loop, true);
  near(verse.offset, VOCAL_AT + bar);
  near(verse.loopStart!, VOCAL_AT + bar);
  near(verse.loopEnd!, VOCAL_AT + 9 * bar);
  near(verse.loopEnd! - verse.loopStart!, 8 * bar);
  const edge = Math.round(verse.offset * 1000);
  const pcm = playing.at(-1)!.buffer!.getChannelData(0);
  assert.deepEqual([...pcm.slice(edge, edge + 3)], [0, 0.5, 1]);
  const [incoming, outgoing] = fades.slice(-5);
  near(incoming.start, verse.at);
  near(incoming.end, verse.at + 0.02);
  near(outgoing.start, incoming.start);
  near(outgoing.end, incoming.end);
  clock.currentTime = verse.at + 37 * bar + beat / 2;
  assert.equal(music.ticketBuild('checkout'), false);
  assert.equal(starts.length, 6);
  assert.equal(clock.delays.length, 0);
  assert.equal(music.ticketBuild('receipt'), true);
  const loop = starts.at(-1)!;
  near(loop.at, nextCountAt(clock.currentTime, 1));
  near(stops[1], loop.at);
  near(loop.offset, verse.loopEnd! + HOOK_PHRASE_S);
  near(loop.loopStart!, verse.loopEnd!);
  near(loop.loopEnd!, HOOK_END);
  near(loop.loopEnd! - loop.loopStart!, 2 * bar);
  assert.equal(pcm[Math.round(loop.loopStart! * 1000)], 0);
  near(((loop.at - 1.92) / beat) % 4, 1);
  // Late form cleanup and the old source's ended event can't kill the receipt.
  music.leaveTicket('checkout');
  playing[5].onended?.();
  clock.currentTime = loop.at + 26 * bar + beat / 2;
  assert.equal(music.ticketBuild('checkout'), false);
  assert.equal(music.ticketBuild('receipt'), false);
  assert.equal(starts.length, 7);
  const ms = music.chainSound()!;
  near(starts.at(-2)!.at, clock.currentTime + beat / 2);
  near(stops[2], starts.at(-2)!.at);
  near(stops[4], starts.at(-2)!.at);
  near(clock.delays[0].outputs[0].gain.ramps[1].at, starts.at(-2)!.at);
  near(starts.at(-2)!.offset, QUESTION_AT);
  near(starts.at(-2)!.duration!, END_AT - QUESTION_AT);
  near(starts.at(-1)!.offset, PLAY_AT - SEAM_S);
  near(starts.at(-1)!.duration!, SEAM_S + PLAY_S);
  near(ms / 1000, beat / 2 + 2 * bar + clock.outputLatency);
});

test('instant settlement cancels the scheduled checkout before its first note', async () => {
  const { music, clock, starts, stops } = await guest(true);
  music.ticketBuild('checkout');
  const verse = starts.at(-1)!;
  near(verse.offset, VOCAL_AT + bar);
  clock.currentTime += 0.02;
  assert.equal(music.ticketBuild('receipt'), true);
  assert.ok(stops[1] < verse.at);
  near(starts.at(-1)!.at, verse.at + beat);
  near(starts.at(-1)!.offset, verse.loopEnd! + HOOK_PHRASE_S);
  assert.equal(music.ticketBuild('receipt'), false);
  assert.ok(music.chainSound()! > 0);
  assert.ok(stops[2] < verse.at);
  near(starts.at(-2)!.offset, QUESTION_AT);
  near(starts.at(-1)!.offset, PLAY_AT - SEAM_S);
});

test('a fast checkout takes over from the invite accent; a muted reveal retires the receipt', async () => {
  const { music, clock, starts, stops } = await guest(true, HOOK_END);
  music.setLayers(2);
  music.playAccent('second-send');
  clock.currentTime = starts.at(-1)!.at + 0.1;
  music.ticketBuild('checkout');
  near(stops[1], starts.at(-1)!.at);
  clock.currentTime += 1;
  music.ticketBuild('receipt');
  clock.currentTime += 1;
  music.setMuted(true);
  const before = starts.length;
  assert.equal(music.chainSound(), null);
  music.setMuted(false);
  assert.equal(starts.length, before);
  assert.equal(clock.delays[0].outputs[0].gain.ramps.length, 0);
});

test('a return to checkout can restart the verse; payment during mute resumes only the hook', async () => {
  const { music, clock, starts, stops } = await guest(true);
  music.setMuted(true);
  assert.equal(music.ticketBuild('checkout'), false);
  music.setMuted(false);
  near(starts.at(-1)!.offset, VOCAL_AT + bar);
  clock.currentTime += 2;
  music.leaveTicket('checkout');
  assert.ok(stops[1] < clock.currentTime + beat);
  clock.currentTime += 2;
  assert.equal(music.ticketBuild('checkout'), true);
  clock.currentTime += 2;
  music.setMuted(true);
  assert.equal(music.ticketBuild('receipt'), false);
  assert.ok(stops[2] < clock.currentTime + beat);
  assert.equal(starts.length, 7);
  music.setMuted(false);
  near(starts.at(-1)!.offset, VOCAL_AT + 9 * bar + HOOK_PHRASE_S);
  music.leaveTicket('receipt'); // address-only return
  music.setMuted(true);
  music.setMuted(false);
  assert.equal(starts.length, 8);
});

test('warming alone never plays ticket vocals and a free closing cannot start them later', async () => {
  for (const mobile of [true, false]) {
    const { music, starts, clock } = await guest(mobile);
    await music.warmTicketSound();
    music.setLayers(2);
    clock.currentTime += 45;
    assert.equal(starts.length, 5);
    music.setLayers(3);
    assert.equal(music.ticketBuild('checkout'), false);
    assert.equal(music.ticketBuild('receipt'), false);
    assert.equal(starts.length, 5);
  }
});

test('a late full mix follows only the latest screen, never an abandoned checkout', async () => {
  for (const stage of ['checkout', 'receipt', 'left']) {
    const { music, starts } = await guest();
    const ready = music.warmTicketSound();
    assert.equal(music.ticketBuild('checkout'), false);
    if (stage === 'left') music.leaveTicket('checkout');
    if (stage === 'receipt') music.ticketBuild('receipt');
    await ready;
    assert.equal(starts.length, stage === 'left' ? 5 : 6);
    if (stage !== 'left') near(starts.at(-1)!.offset, stage === 'checkout' ? bar : 9 * bar + HOOK_PHRASE_S);
  }
});

test('previous checkout pack keeps the eight-bar verse but uses only its last two hook bars', async () => {
  const previousEnd = VOCAL_AT + 17 * bar;
  for (const seconds of [previousEnd, previousEnd - 0.001, previousEnd + 0.025]) {
    const { music, starts, playing } = await guest(true, seconds);
    assert.equal(music.ticketBuild('checkout'), true);
    const verse = starts.at(-1)!;
    near(verse.offset, VOCAL_AT + bar);
    near(verse.loopEnd!, VOCAL_AT + 9 * bar);
    assert.equal(music.ticketBuild('receipt'), true);
    const hook = starts.at(-1)!;
    near(hook.offset, previousEnd - 2 * bar);
    near(hook.loopStart!, hook.offset);
    near(hook.loopEnd!, Math.min(seconds, previousEnd));
    const pcm = playing.at(-1)!.buffer!.getChannelData(0);
    for (const edge of [verse.loopStart!, verse.loopEnd!, hook.loopStart!])
      assert.equal(pcm[Math.round(edge * 1000)], 0);
  }
});

test('previous eight-bar packs loop at the original offset, never past decoded audio', async () => {
  const oldEnd = END_AT + 8 * bar;
  for (const seconds of [oldEnd, oldEnd - 0.001, oldEnd + 0.025]) {
    const { music, starts, playing } = await guest(true, seconds);
    assert.equal(music.ticketBuild('checkout'), false);
    assert.equal(starts.length, 5);
    assert.equal(music.ticketBuild('receipt'), true);
    const loop = starts.at(-1)!;
    near(loop.offset, END_AT);
    near(loop.loopStart!, END_AT);
    // This is all hook: there must be no new checkout taper inside it.
    assert.equal(playing.at(-1)!.buffer!.getChannelData(0)[Math.round((VOCAL_AT + bar) * 1000)], 1);
    near(loop.loopEnd!, Math.min(seconds, oldEnd));
    assert.ok(loop.loopEnd! <= seconds);
  }
});

test('short and partial packs keep the instrumental bed and still play the chain reveal', async () => {
  for (const seconds of [END_AT, END_AT + 7 * bar, PACK_END - bar, PACK_END + bar]) {
    const { music, starts } = await guest(true, seconds);
    music.setLayers(2);
    const before = starts.length;
    assert.equal(music.ticketBuild('checkout'), false);
    assert.equal(music.ticketBuild('receipt'), false);
    assert.equal(starts.length, before);
    const ms = music.chainSound()!;
    near(starts.at(-1)!.offset, QUESTION_AT);
    assert.ok(ms > 0);
  }
});

test('a confirmed or restored receipt starts at the hook, then echoes once without moving the drop', async () => {
  for (const mobile of [true, false]) {
    const { music, clock, starts, stops, playing } = await guest(mobile);
    music.setLayers(2);
    await music.warmTicketSound();
    assert.equal(music.ticketBuild('receipt'), true);
    near(starts.at(-1)!.offset, (mobile ? VOCAL_AT : 0) + 9 * bar + HOOK_PHRASE_S);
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
    music.ticketBuild('receipt');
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
  assert.equal(music.ticketBuild('receipt'), true);
  clock.currentTime = 1.92 + 32.98 * beat;
  const ms = music.chainSound()!;
  near(starts.at(-2)!.offset, QUESTION_AT);
  near(starts.at(-2)!.at, 1.92 + 34 * beat);
  near(starts.at(-1)!.offset, PLAY_AT - SEAM_S);
  near(ms / 1000, starts.at(-2)!.at + 2 * bar + clock.outputLatency - clock.currentTime);
});

test('fast reveal before the loop starts skips the echo but not Why', async () => {
  const { music, clock, starts } = await guest(true);
  music.setLayers(2);
  music.ticketBuild('receipt');
  clock.currentTime += 0.05;
  assert.ok(clock.currentTime < starts.at(-1)!.at);
  const ms = music.chainSound()!;
  assert.equal(clock.delays[0].outputs[0].gain.ramps.length, 0);
  near(starts.at(-2)!.offset, QUESTION_AT);
  near(starts.at(-1)!.offset, PLAY_AT - SEAM_S);
  assert.ok(ms > 0);
});

test('stems: receipt uses bars 52–53 and excludes the pickup into bar 54', async () => {
  const { music, clock, starts, stops, receipt } = await guest();
  music.setLayers(2);
  await music.warmTicketSound();
  await Promise.resolve();
  assert.equal(music.ticketBuild('checkout'), true);
  const verse = starts.at(-1)!;
  near(verse.offset, bar);
  near(verse.loopStart!, bar);
  near(verse.loopEnd!, 9 * bar);
  near(verse.loopEnd! - verse.loopStart!, 8 * bar);
  clock.currentTime = verse.at + 0.1;
  assert.equal(music.ticketBuild('receipt'), true);
  near(starts.at(-1)!.at, verse.at + beat);
  const pcm = receipt();
  const hook = Math.round(9 * bar * 1000);
  near(pcm.length / 1000, 11 * bar);
  const edge = Math.round(verse.offset * 1000);
  assert.equal(pcm[edge], 0);
  near(pcm[edge + 20], 58.809 + 0.02);
  near(pcm[hook - 100], 73.031 - 0.1);
  near(pcm[hook + 100], 94.364 + 0.1);
  near(pcm.at(-300)!, 97.92 - 0.3);
  near(pcm.at(-100)!, 97.92 - 0.1 - bar);
  assert.deepEqual([pcm[0], pcm[hook - 1], pcm[hook], pcm.at(-1)], [0, 0, 0, 0]);
  const loop = starts.at(-1)!;
  near(loop.at, verse.at + beat);
  near(stops[1], loop.at);
  near(loop.offset, 9 * bar + HOOK_PHRASE_S);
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
    assert.equal(music.ticketBuild('receipt'), false);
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

const countAt = (t: number) => ((t - 1.92) / beat + 1e-6) % 4;

test('every reading card takes its own step on the next count and going back keeps it', async () => {
  const { music, clock, ramps, starts, fades, playing } = await guest(true);
  const [drums, , synth] = playing.slice(1, 4).map(s => s.outputs[0]);
  assert.equal(drums.type, 'lowpass');
  assert.equal(playing[4].outputs[0].type, '');
  const seen = new Set<string>();
  let open = 0;
  for (const card of music.READING) {
    clock.currentTime += 2.1;
    const before = fades.length;
    music.readingCue(card);
    const fade = fades[before];
    const phase = (fade.start - 1.92) / beat;
    near(phase, Math.round(phase));
    assert.ok(fade.start - clock.currentTime < beat + 0.02 && fade.end > fade.start);
    seen.add(`${ramps.slice(-4)} ${drums.frequency.value}`);
    assert.ok(drums.frequency.value >= open);
    open = drums.frequency.value;
  }
  assert.equal(seen.size, 4);
  assert.equal(starts.length, 6);
  near(starts[5].offset, LIFT_AT); // Rules, not the first invite's fill.
  near(countAt(starts[5].at), 2);
  const hint = ramps.at(-2)!;
  assert.ok(hint > 0 && hint < 0.5);
  assert.ok(synth.frequency.value < open);
  const settledAt = fades.length;
  music.readingCue('rules');
  assert.equal(fades.length, settledAt);
  music.setLayers(1);
  assert.deepEqual(ramps.slice(-4), [1, 1, 1, 0]);
  assert.equal(synth.frequency.value, open);
});

test('accents differ from one another and always end on a downbeat', async () => {
  for (const offset of [0.1, 1.3, 2.2, 3.6]) {
    const { music, clock, starts } = await guest(true);
    music.setLayers(1);
    for (const [kind, clip] of [['name', SWELL_AT], ['first-send', FILL_AT]] as const) {
      clock.currentTime += 4 * bar;
      clock.currentTime = nextCountAt(clock.currentTime, 0) + offset * beat;
      music.playAccent(kind);
      const s = starts.at(-1)!;
      near(s.offset, clip);
      near(s.at, nextCountAt(clock.currentTime, 2));
      near(countAt(s.at + s.duration! + 1e-9), 0);
    }
  }
});

test('checkout waits for a scheduled or playing adlib, then takes its downbeat', async () => {
  for (const into of [-0.1, 0.3]) {
    const { music, clock, starts, stops } = await guest(true);
    music.setLayers(2);
    clock.currentTime = 1.92 + 32.5 * beat;
    music.playAccent('second-send');
    const adlib = starts.at(-1)!;
    near(adlib.offset, ADLIB_AT);
    near(adlib.at, 1.92 + 36 * beat);
    assert.equal(music.playAdlib(), false);
    clock.currentTime = adlib.at + into;
    assert.equal(music.ticketBuild('checkout'), true);
    assert.equal(stops.length, 1); // Only the intro has been stopped.
    const verse = starts.at(-1)!;
    near(verse.offset, VOCAL_AT + bar);
    near(verse.at, adlib.at + bar);
    assert.equal(music.playAdlib(), false);
  }
});

test('without a second invite the way into checkout plays the adlib, even after a late resume', async () => {
  const direct = await guest(true);
  assert.equal(direct.music.playAdlib(), true);
  near(direct.starts.at(-1)!.offset, ADLIB_AT);

  const { music, starts } = await guest(true);
  music.setLayers(2);
  const page = document as { hidden: boolean };
  page.hidden = true;
  music.playAccent('second-send');
  music.playAdlib();
  assert.equal(music.ticketBuild('checkout'), false);
  page.hidden = false;
  music.setMuted(false);
  const [adlib, verse] = starts.slice(5);
  near(adlib.offset, ADLIB_AT);
  near(verse.offset, VOCAL_AT + bar);
  assert.ok(verse.at >= adlib.at + ADLIB_S);
  near(countAt(verse.at), 0);
});

test('the calendar build is eight aligned bars and only for paid guests before the reveal', async () => {
  assert.equal(LEAD_BAR + LEADIN_S / bar, 54);
  const { music, clock, starts, stops, fades } = await guest(true);
  music.setLayers(2);
  assert.equal(music.ticketLeadIn(false, true), false);
  assert.equal(music.ticketLeadIn(true, false), false);
  music.setMuted(true);
  music.setMuted(false);
  assert.equal(starts.length, 5);
  music.ticketBuild('receipt');
  clock.currentTime += 4;
  assert.equal(music.ticketLeadIn(true, true), true);
  const loop = starts.at(-1)!;
  near(loop.offset, LEADIN_AT);
  near(loop.loopStart!, LEADIN_AT);
  near(loop.loopEnd! - loop.loopStart!, 8 * bar);
  near(loop.at, nextCountAt(clock.currentTime, 0));
  near(stops[1], loop.at);
  near(fades.at(-1)!.start, loop.at - beat / 8);
  assert.equal(music.ticketBuild('receipt'), false);
  assert.equal(starts.length, 7);
});

test('a calendar build asked for while muted or hidden starts on resume', async () => {
  for (const how of ['muted', 'hidden']) {
    const { music, starts, events } = await guest(true);
    const page = document as { hidden: boolean };
    if (how === 'muted') music.setMuted(true);
    else page.hidden = true;
    assert.equal(music.ticketLeadIn(true, true), false);
    assert.equal(music.ticketBuild('receipt'), false);
    page.hidden = false;
    if (how === 'muted') music.setMuted(false);
    else events.focus();
    near(starts.at(-1)!.offset, LEADIN_AT);
  }
});

test('older packs stay on melatonin for the calendar card and keep the old accents', async () => {
  const { music, clock, starts } = await guest(true, HOOK_END);
  music.readingCue('rules');
  assert.equal(starts.length, 5);
  music.setLayers(1);
  music.playAccent('name');
  near(starts.at(-1)!.offset, FILL_AT);
  clock.currentTime += 4;
  music.playAccent('second-send');
  near(starts.at(-1)!.offset, RISE_AT);
  near(countAt(starts.at(-1)!.at), 0);
  assert.equal(music.playAdlib(), false);
  music.ticketBuild('receipt');
  clock.currentTime += 4;
  const heard = starts.length;
  music.ticketLeadIn(true, true);
  assert.equal(starts.length, heard);
  music.chainSound();
  near(starts.at(-1)!.offset, QUESTION_AT);
  near(starts.at(-1)!.loopStart!, DROP_AT);
  near(starts.at(-1)!.loopEnd!, END_AT);

  const late = await guest(true, HOOK_END);
  late.music.setMuted(true);
  late.music.ticketLeadIn(true, true);
  late.music.setMuted(false);
  near(late.starts.at(-1)!.offset, VOCAL_AT + 9 * bar + HOOK_PHRASE_S);
});

test('the drop crossfades into a tracked outro that plays once and follows mute and teardown', async () => {
  const { music, clock, starts, stops, playing, events, fades } = await guest(true);
  music.setLayers(2);
  music.chainSound();
  const [drop, outro] = playing.slice(-2);
  const [a, b] = starts.slice(-2);
  assert.ok(!drop.loop && !outro.loop);
  // Both sources sit on the same moment of the song across the overlap.
  near(a.at + END_AT - a.offset, b.at + PLAY_AT - b.offset);
  const [out, into] = fades.slice(-8, -6);
  near(out.start, into.start);
  near(out.end, into.end);
  assert.deepEqual([out.from, out.to, into.from, into.to], [1, 0, 0, 1]);
  assert.ok(out.start >= b.at - 1e-9 && out.end < a.at + a.duration!);
  const master = outro.outputs[0].outputs[0].outputs[0];
  assert.equal(master, drop.outputs[0].outputs[0].outputs[0]);
  music.setMuted(true);
  assert.equal(master.gain.value, 0);
  music.setMuted(false);
  clock.currentTime += 40;
  drop.onended!();
  const before = stops.length;
  events.pagehide({ persisted: false });
  await new Promise(r => setTimeout(r, 150));
  assert.deepEqual(stops.slice(before), [clock.currentTime]);
});
