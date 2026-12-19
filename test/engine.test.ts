import { expect, test } from 'vitest';
import { Master, Noise } from '../src/synth/effects';
import { Engine, SOURCES, type SynthEvent } from '../src/synth/engine';
import { CHUNK, Voice } from '../src/synth/voice';
import { SIZE, Wavetable } from '../src/synth/wavetable';
import { db, mag, render, REVERB, rms, SR } from './helpers';

const DRY = { space: 0, motion: 0, wind: 0 };
const TABLE = new Wavetable();

/** One voice with no effects, as separate pad and string layers. */
function solo(kind: 'hold' | 'pluck', pitch: number, seconds: number, seed = 1) {
  const v = new Voice(SR, TABLE, seed);
  v.start(1, kind, pitch, 0.6, 0.4, 0.5, 0.2, 0);
  const layers = { padL: new Float32Array(SR * seconds), strL: new Float32Array(SR * seconds) };
  const bus = { padL: new Float64Array(CHUNK), padR: new Float64Array(CHUNK), strL: new Float64Array(CHUNK), strR: new Float64Array(CHUNK), farL: new Float64Array(CHUNK), farR: new Float64Array(CHUNK), own: new Float64Array(CHUNK) };
  const macros = { tone: 0.42, motion: 0, length: 0.5, wind: 0, bend: 0 };
  for (let i = 0; i < SR * seconds && v.active; i += CHUNK) {
    for (const b of Object.values(bus)) b.fill(0);
    v.render(bus, CHUNK, macros, 0);
    layers.padL.set(bus.padL, i);
    layers.strL.set(bus.strL, i);
  }
  return layers;
}

// Measured before the chorus, which moves pitch on purpose.
test.each([36, 48, 60, 72, 84, 96])('a blade at MIDI %i is in tune within 5 cents in both layers', (pitch) => {
  const { padL, strL } = solo('pluck', pitch, 2.5);
  for (const x of [padL, strL]) {
    let best = 0;
    let cents = 0;
    for (let c = -40; c <= 40; c += 1) {
      const m = mag(x, SR * 0.3, SR * 2, Voice.hz(pitch) * 2 ** (c / 1200));
      if (m > best) [best, cents] = [m, c];
    }
    expect(Math.abs(cents)).toBeLessThanOrEqual(5);
  }
});

test('the brightest wave does not alias on high notes', () => {
  const t = new Wavetable();
  for (const hz of [440.7, 1318.9, 3520.3]) {
    const lod = Wavetable.lod(hz, SR);
    const at = t.offset(5, Math.ceil(lod));
    const x = new Float32Array(SR);
    for (let i = 0; i < SR; i++) {
      const p = ((i * hz) / SR) % 1 * SIZE;
      const j = Math.floor(p);
      x[i] = t.data[at + j] + (t.data[at + j + 1] - t.data[at + j]) * (p - j);
    }
    // Between harmonics there should be nothing.
    let stray = 0;
    for (let h = 0.5; h * hz < 20000 && h < 24; h++) stray = Math.max(stray, mag(x, 0, SR, h * hz + 13.7));
    for (let h = Math.floor(SR / 2 / hz) + 1, n = 0; n < 8; h++, n++) stray = Math.max(stray, mag(x, 0, SR, Math.abs(SR - h * hz)));
    expect(db(stray)).toBeLessThan(-75);
  }
});

test('the limiter holds its ceiling on full-scale bursts', () => {
  const m = new Master(SR);
  const noise = new Noise(3);
  let peak = 0;
  for (let i = 0; i < SR * 2; i++) {
    const a = i % 9000 < 1500 ? 6 : 0.05;
    m.process(noise.next() * a, noise.next() * a);
    peak = Math.max(peak, Math.abs(m.l), Math.abs(m.r));
  }
  expect(peak).toBeLessThanOrEqual(Master.CEILING + 1e-6);
  expect(peak).toBeGreaterThan(0.5);
});

test('two minutes of frantic playing stays finite, bounded, and falls silent', () => {
  const noise = new Noise(9);
  const u = () => noise.next() * 0.5 + 0.5;
  const events: Parameters<typeof render>[1] = [];
  for (let i = 0; i < 1800; i++) {
    const at = u() * 20;
    const id = i + 1;
    events.push([at, { type: 'on', id, kind: (['hold', 'pluck', 'swell'] as const)[i % 3], pitch: 24 + u() * 84, vel: u(), timbre: u(), x: u(), y: u() }]);
    events.push([at + u() * 0.5, { type: 'set', id, pitch: 24 + u() * 84, press: u(), timbre: u() }]);
    events.push([at + u(), { type: 'off', id }]);
    if (i % 5 === 0) events.push([at, { type: 'rustle', x: u(), energy: u() }]);
  }
  const { L, R, e } = render(45, events, { space: 1, motion: 1, length: 1, tone: 1, volume: 1 });
  for (const x of [L, R]) for (let i = 0; i < x.length; i += 1) if (!(Math.abs(x[i]) <= 0.9)) throw new Error(`sample ${i} = ${x[i]}`);
  expect(e.voices.filter((v) => v.active)).toHaveLength(0);
  expect(db(rms(L, SR * 44))).toBeLessThan(-40);
}, 60000);

test('stealing a voice never clicks', () => {
  const on = (t: number, id: number, pitch: number): Parameters<typeof render>[1][number] => [t, { type: 'on', id, kind: 'swell', pitch, vel: 0.5, timbre: 0.2, x: 0.5, y: 0.3 }];
  // Low, dark tones: any click shows up as energy above 9 kHz.
  const events = Array.from({ length: 8 }, (_, i) => on(0.05, i + 1, 40 + i * 2));
  for (let i = 0; i < 8; i++) events.push(on(3 + i * 0.12, 20 + i, 41 + i * 2));
  const { L } = render(4.5, events, { ...DRY, tone: 0 }, 8);
  const hiss = (from: number) => {
    let p = 0;
    for (let hz = 9000; hz < 15000; hz += 190) p += mag(L, Math.round(from * SR), 2400, hz) ** 2;
    return 10 * Math.log10(p);
  };
  const before = Math.max(...[2.5, 2.6, 2.7, 2.8].map(hiss));
  const during = Math.max(...Array.from({ length: 16 }, (_, i) => hiss(3 + i * 0.06)));
  expect(during).toBeLessThan(Math.max(before + 14, -72));
});

test('the pedal holds notes until it lifts', () => {
  const { e } = render(3, [
    [0, { type: 'params', values: { pedal: 1 } }],
    [0.1, { type: 'on', id: 1, kind: 'hold', pitch: 60, vel: 0.8, timbre: 0.5, x: 0.5, y: 0.3 }],
    [0.3, { type: 'off', id: 1 }],
  ]);
  expect(e.voices.some((v) => v.active && !v.released)).toBe(true);
  e.send({ type: 'params', values: { pedal: 0 } });
  expect(e.voices.some((v) => v.active && !v.released)).toBe(false);
});

test('a whole chord stolen at once never clicks', () => {
  const old = Array.from({ length: 16 }, (_, i): [number, SynthEvent] => [0.1, { type: 'on', id: i + 1, kind: 'hold', pitch: 40 + i * 2, vel: 0.6, timbre: 0.2, x: 0.5, y: 0.2 }]);
  const fresh = Array.from({ length: 10 }, (_, i): [number, SynthEvent] => [2, { type: 'on', id: 100 + i, kind: 'swell', pitch: 45 + i * 3, vel: 0.2, timbre: 0.2, x: 0.5, y: 0.2 }]);
  const { L } = render(2.5, [...old, ...fresh], DRY);
  // A click is a jump that the second difference shows and music does not.
  const jolt = (from: number, to: number) => {
    let most = 0;
    for (let i = Math.round(from * SR); i < to * SR; i++) most = Math.max(most, Math.abs(L[i] - 2 * L[i - 1] + L[i - 2]));
    return most;
  };
  expect(jolt(1.995, 2.02)).toBeLessThan(2 * jolt(1.5, 1.95));
});

test('a panic is silent within a tenth of a second, echo and reverb included, and playing still works after', () => {
  const on = (id: number): SynthEvent => ({ type: 'on', id, kind: 'hold', pitch: 60, vel: 0.9, timbre: 0.5, x: 0.5, y: 0.5 });
  const { L } = render(3, [[0.1, on(1)], [1.5, { type: 'panic' }], [2.2, on(2)]], { space: 1 });
  expect(db(rms(L, 1.6 * SR, 2.1 * SR))).toBeLessThan(-100);
  expect(db(rms(L, 2.5 * SR, 3 * SR))).toBeGreaterThan(-45);
});

test('the pedal does not catch the wind', () => {
  const { e } = render(12, [[0.1, { type: 'on', id: 1, kind: 'swell', pitch: 50, vel: 0.4, timbre: 0.2, x: 0.5, y: 0.5 }], [1, { type: 'off', id: 1 }]], { pedal: 1, length: 0 });
  expect(e.voices.some((v) => v.active && !v.released)).toBe(false);
});

test('the layers the Sound panel shows add up to what you hear', () => {
  const e = new Engine(SR, REVERB);
  e.send({ type: 'on', id: 1, kind: 'hold', pitch: 57, vel: 0.3, timbre: 0.4, x: 0.5, y: 0.4 });
  const n = 128;
  const all = Array.from({ length: 5 + SOURCES }, () => new Float32Array(n));
  const layers = all.slice(0, 5);
  const [l, r] = [new Float32Array(n), new Float32Array(n)];
  const sum: number[] = [];
  const out: number[] = [];
  const seen = layers.map(() => 0);
  for (let i = 0; i < SR * 3; i += n) {
    e.process(l, r, all);
    for (let j = 0; j < n; j++) {
      sum.push(layers.reduce((a, x) => a + x[j], 0));
      out.push((l[j] + r[j]) / 2);
    }
    layers.forEach((x, k) => (seen[k] = Math.max(seen[k], rms(x))));
  }
  for (const level of seen) expect(level).toBeGreaterThan(1e-5);
  // To a quiet note the master adds only gain, its look-ahead delay and a 24 Hz low cut. Apply the cut here too.
  let low = 0;
  for (let i = 0; i < sum.length; i++) {
    low += ((2 * Math.PI * 24) / SR) * (sum[i] - low);
    sum[i] -= low;
  }
  const alike = (late: number) => {
    let [ab, aa, bb] = [0, 0, 0];
    for (let i = SR; i < sum.length - 100; i++) {
      ab += sum[i] * out[i + late];
      aa += sum[i] ** 2;
      bb += out[i + late] ** 2;
    }
    return ab / Math.sqrt(aa * bb);
  };
  expect(Math.max(...Array.from({ length: 6 }, (_, i) => alike(Math.round(SR * 0.0018) - 3 + i)))).toBeGreaterThan(0.995);
  expect(e.inside.cutoff).toBeGreaterThan(60);
  expect(e.inside.reverb).toBeGreaterThan(1);
});

test('each player has a channel of its own, with nobody else in it', () => {
  const play = (sources: number[]) => {
    const e = new Engine(SR, REVERB);
    for (const source of sources) e.send({ type: 'on', id: source + 1, source, kind: 'pluck', pitch: 50 + source * 4, vel: 0.6, timbre: 0.4, x: 0.5, y: 0.3 });
    const all = Array.from({ length: 5 + SOURCES }, () => new Float32Array(128));
    const peaks = new Float32Array(SOURCES);
    const [l, r] = [new Float32Array(128), new Float32Array(128)];
    for (let i = 0; i < SR; i += 128) {
      e.process(l, r, all);
      for (let s = 0; s < SOURCES; s++) for (const v of all[5 + s]) peaks[s] = Math.max(peaks[s], Math.abs(v));
    }
    return peaks;
  };
  for (const sources of [[0], [1, 4], [2, 3, 9]]) play(sources).forEach((p, s) => (sources.includes(s) ? expect(p).toBeGreaterThan(0.005) : expect(p).toBe(0)));
});

test('a muted player goes quiet without a click, and nobody else changes', () => {
  const run = (mute: boolean) => {
    const e = new Engine(SR, REVERB);
    for (const source of [0, 2]) e.send({ type: 'on', id: source + 1, source, kind: 'hold', pitch: 50 + source * 4, vel: 0.6, timbre: 0.4, x: 0.5, y: 0.3 });
    const all = Array.from({ length: 5 + SOURCES }, () => new Float32Array(128));
    const [l, r] = [new Float32Array(128), new Float32Array(128)];
    const heard: number[][] = [[], []];
    for (let i = 0; i < SR * 2; i += 128) {
      if (mute && i === SR - (SR % 128)) e.send({ type: 'gains', values: Array.from({ length: SOURCES }, (_, s) => +(s !== 2)) });
      e.process(l, r, all);
      heard[0].push(...all[5]);
      heard[1].push(...all[7]);
    }
    return heard;
  };
  const [open, muted] = [run(false), run(true)];
  expect(muted[0]).toEqual(open[0]);
  const jump = (x: number[]) => x.reduce((most, v, i) => (i ? Math.max(most, Math.abs(v - x[i - 1])) : 0), 0);
  expect(jump(muted[1].slice(SR - 200, SR * 1.1))).toBeLessThan(jump(open[1].slice(SR - 200, SR * 1.1)) * 1.2);
  expect(Math.max(...muted[1].slice(SR * 1.2).map(Math.abs))).toBeLessThan(1e-6);
  expect(Math.max(...open[1].slice(SR * 1.2).map(Math.abs))).toBeGreaterThan(0.005);
});

test('a trail that takes the place of a muted one does not let out its last notes', () => {
  const e = new Engine(SR, REVERB);
  const only = (gain: number) => e.send({ type: 'gains', values: Array.from({ length: SOURCES }, (_, s) => (s === 2 ? gain : 1)) });
  const play = (seconds: number) => {
    const [l, r] = [new Float32Array(128), new Float32Array(128)];
    let peak = 0;
    for (let i = 0; i < SR * seconds; i += 128) {
      e.process(l, r);
      for (const v of l) peak = Math.max(peak, Math.abs(v));
    }
    return peak;
  };
  const pluck = (id: number, at: number): SynthEvent => ({ type: 'on', id, source: 2, kind: 'pluck', pitch: 60, vel: 0.5, timbre: 0.4, x: 0.5, y: 0.5, at });
  only(0);
  play(0.1);
  e.send(pluck(1, 0));
  e.send(pluck(2, e.time + 0.1));
  play(0.05);
  e.send({ type: 'drop', source: 2 });
  play(0.016);
  only(1);
  expect(play(1)).toBeLessThan(1e-5);
  // One that can be heard is left to ring.
  e.send(pluck(3, 0));
  e.send({ type: 'drop', source: 2 });
  expect(play(0.5)).toBeGreaterThan(0.01);
});

test('a held note of a trail that is removed dies away, long before it would have ended', () => {
  const e = new Engine(SR, REVERB);
  const out = new Float32Array(128);
  const run = (seconds: number) => {
    for (let i = 0; i < SR * seconds; i += 128) e.process(out, out);
  };
  e.send({ type: 'on', id: 1, source: 2, kind: 'hold', pitch: 60, vel: 0.5, timbre: 0.4, x: 0.5, y: 0.5 });
  e.send({ type: 'off', id: 1, at: 27 });
  run(1);
  expect(e.voices.some((v) => v.active && v.source === 2)).toBe(true);
  e.send({ type: 'drop', source: 2 });
  run(0.05);
  expect(e.voices.some((v) => v.active && v.source === 2)).toBe(true);
  run(12);
  expect(e.voices.some((v) => v.active && v.source === 2)).toBe(false);
});

test('the pedal does not hold on to what a trail plays', () => {
  const e = new Engine(SR, REVERB);
  e.send({ type: 'params', values: { pedal: 1 } });
  e.send({ type: 'on', id: 1, source: 2, kind: 'hold', pitch: 60, vel: 0.5, timbre: 0.4, x: 0.5, y: 0.5 });
  e.send({ type: 'off', id: 1 });
  expect(e.voices.some((v) => v.sustained)).toBe(false);
});
