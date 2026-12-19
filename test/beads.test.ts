import { expect, test } from 'vitest';
import { BeadsEngine } from '../src/beads/engine';
import { MATERIALS, type BeadsEvent, type BeadsParams } from '../src/beads/events';
import { Noise } from '../src/synth/effects';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { db, mag, REVERB, rms, SR } from './helpers';

type Timed = [number, BeadsEvent];
const DRY = { space: 0 };
const [WOOD, GLASS, METAL] = [0, 1, 2];
let ids = 0;
const hit = (time: number, pitch: number, material: number, more: object = {}): BeadsEvent => ({ type: 'hit', id: ++ids, time, pitch, material, speed: 0.6, length: 0.5, x: 0.5, ...more });
const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

/** Renders seconds of audio, sending each event at its time. `each` runs after every block. */
function render(seconds: number, events: Timed[], params: Partial<BeadsParams> = {}, each?: (e: BeadsEngine, at: number) => void) {
  const e = new BeadsEngine(SR, REVERB);
  e.send({ type: 'params', values: params });
  const n = Math.floor((seconds * SR) / 128) * 128;
  const [L, R] = [new Float32Array(n), new Float32Array(n)];
  const layers = Array.from({ length: LAYERS + SOURCES }, () => new Float32Array(n));
  const todo = [...events].sort((a, b) => a[0] - b[0]);
  for (let i = 0, next = 0; i < n; i += 128) {
    while (next < todo.length && todo[next][0] * SR <= i) e.send(todo[next++][1]);
    e.process(L.subarray(i, i + 128), R.subarray(i, i + 128), layers.map((x) => x.subarray(i, i + 128)));
    each?.(e, (i + 128) / SR);
  }
  return { L, R, layers, e };
}
/** Energy between two frequencies in the 50 ms around a moment, in dB. */
function energy(x: Float32Array, at: number, from: number, to: number) {
  let p = 0;
  for (let f = from; f < to; f += 25) p += mag(x, Math.round((at - 0.025) * SR), 2400, f) ** 2;
  return 10 * Math.log10(p + 1e-20);
}
/** Above 9 kHz low beads have next to nothing, so a click stands out. */
const hiss = (x: Float32Array, at: number) => energy(x, at, 9000, 15000);
const top = (x: Float32Array) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
const own = (layers: Float32Array[], source: number) => layers[LAYERS + source];

function cents(x: Float32Array, from: number, len: number, f: number) {
  let [best, most] = [0, 0];
  for (let c = -20; c <= 20; c++) {
    const m = mag(x, from * SR, len * SR, f * 2 ** (c / 1200));
    if (m > most) [best, most] = [c, m];
  }
  return Math.abs(best);
}

for (const [material, name] of MATERIALS.entries()) {
  test.each([33, 45, 57, 69, 81, 96])(`${name} at MIDI %i is in tune, straight or bent`, (pitch) => {
    const play = (bend: number) => render(1.5, [[0, hit(0, pitch - bend, material)], [0.01, { type: 'params', values: { bend } }]], { ...DRY, ring: 0.8 }).layers[material];
    expect(cents(play(0), 0.1, 1.2, hz(pitch))).toBeLessThanOrEqual(2);
    expect(cents(play(2), 0.1, 1.2, hz(pitch))).toBeLessThanOrEqual(2);
  });

  test(`a soft ${name} bead lands without a click, and a hard one is louder and brighter but not harsh`, () => {
    const [soft, hard] = [0.15, 1].map((speed) => {
      const { L, layers } = render(0.5, [[0, hit(0.1, 57, material, { speed })]], DRY);
      // It comes up from nothing: after 0.2 ms there is next to nothing of it yet.
      expect(top(layers[material].slice(0, 0.1002 * SR)) / top(layers[material])).toBeLessThan(0.02);
      return L;
    });
    expect(hiss(soft, 0.12)).toBeLessThan(-75);
    const bright = (x: Float32Array) => energy(x, 0.12, 600, 5000) - energy(x, 0.12, 100, 300);
    expect(db(rms(hard)) - db(rms(soft))).toBeGreaterThan(12);
    expect(bright(hard) - bright(soft)).toBeGreaterThan(2.5);
    expect(energy(hard, 0.12, 5000, 15000) - energy(hard, 0.12, 100, 5000)).toBeLessThan(-30);
  });
}

test('a hit sounds at its very sample, wherever in a block, and one that is late sounds at once', () => {
  const start = (time: number, sent = 0) => render(0.4, [[sent, hit(time, 60, GLASS)]], DRY).layers[GLASS].findIndex((v) => v !== 0);
  for (const n of [4800, 4801, 4815, 4816, 4927, 9599]) expect(Math.abs(start(n / SR) - n)).toBeLessThanOrEqual(1);
  expect(start(0.05, 0.2) - 0.2 * SR).toBeLessThan(130);
});

test.each<[string, BeadsEvent[]]>([
  ['muting', [{ type: 'level', source: 0, level: 0 }]], ['letting go', [1, 2, 3].map((id) => ({ type: 'damp', id }))],
  ['the pitch wheel', [{ type: 'params', values: { bend: 2 } }]], ['every knob at once', [{ type: 'params', values: { tone: 1, ring: 0, space: 1, volume: 0.3 } }]],
  ['cancelling', [{ type: 'cancel', source: 0 }]], ['panic', [{ type: 'panic' }]],
])('%s does not click', (_, events) => {
  const chord = [45, 52, 57].map((p, i): Timed => [0, hit(0, p, i, { id: i + 1, speed: 0.8, length: 1 })]);
  const { L } = render(1, [...chord, ...events.map((e): Timed => [0.5, e])], { ring: 1 });
  const still = render(1, chord, { ring: 1 }).L;
  expect(db(rms(still, 0.45 * SR, 0.5 * SR))).toBeGreaterThan(-30);
  for (const at of [0.49, 0.5, 0.51]) expect(hiss(L, at)).toBeLessThan(hiss(still, at) + 2);
});

test('when too much rings, the quietest gives way unheard and the new one is on time', () => {
  // Enough to take every voice, one of them much the quietest.
  const many = Array.from({ length: 48 }, (_, i): Timed => [0, hit(0.001 * i, 40 + (i % 12), METAL, { id: 1000 + i, speed: i === 20 ? 0.12 : 0.5, length: 1 })]);
  const soft = hit(1.01, 45, WOOD, { speed: 0.1, source: 3 });
  const params = { ring: 1, volume: 0.3, space: 0 };
  const gone: number[] = [];
  const full = render(1.5, [...many, [1, soft]], params, (e, at) => {
    if (at > 1.03 && !gone.length) for (const [, m] of many) if (m.type === 'hit' && !e.voices.some((v) => v.active && v.id === m.id)) gone.push(m.id);
  });
  const without = render(1.5, many, params);
  expect(gone).toEqual([1020]);
  expect(hiss(full.L, 1.015)).toBeLessThan(Math.max(-95, hiss(without.L, 1.015) + 6));
  expect(Math.abs(own(full.layers, 3).findIndex((v) => v !== 0) - 1.01 * SR)).toBeLessThanOrEqual(1);
});

test('a burst of more than there are voices for drops nothing new, and is over within a few milliseconds', () => {
  const seen = new Set<number>();
  render(0.4, Array.from({ length: 100 }, (_, i): Timed => [0, hit(0.1, 40 + (i % 40), i % 3, { id: 5000 + i })]), {}, (e) => e.voices.forEach((v) => v.active && seen.add(v.id)));
  expect(seen.size).toBe(100);
});

test('two dozen beads that land together while everything rings are all on time', () => {
  const ringing = Array.from({ length: 60 }, (_, i): Timed => [0, hit(0.005 * i, 40 + (i % 24), METAL, { speed: 0.5, length: 1 })]);
  const together = Array.from({ length: 24 }, (_, i): Timed => [0.9, hit(1, 45 + i, i % 3, { id: 7000 + i })]);
  let begun = 0;
  render(1.1, [...ringing, ...together], { ring: 1 }, (e, at) => {
    // The end of the very block they land in.
    if (!begun && at > 1) begun = e.voices.filter((v) => v.active && v.id >= 7000 && v.id < 7024).length;
  });
  expect(begun).toBe(24);
});

test('a full beat of eight streams is about as loud as the other programs, and the master does not squash it', () => {
  // Every sixteenth at 120 bpm three of them land, some hard, some on the bounce.
  const beat = Array.from({ length: 64 * 3 }, (_, i): Timed => {
    const s = (i * 3 + (i >> 4)) % 8;
    return [0, hit(0.1 + Math.floor(i / 3) / 8, [36, 43, 48, 55, 60, 67, 72, 79][s], [0, 0, 0, 1, 1, 1, 2, 2][s], { speed: [0.85, 0.6, 0.4][i % 3], source: s + 2, x: s / 7 })];
  });
  const { L, R, layers } = render(8, beat);
  const [from, to] = [2 * SR, 8 * SR];
  const loud = db(Math.hypot(rms(L, from, to), rms(R, from, to)) / Math.SQRT2);
  expect(loud).toBeGreaterThan(-19);
  expect(loud).toBeLessThan(-13.5);
  const [mix, sum] = [L.map((v, i) => (v + R[i]) / 2), L.map((_, i) => layers.slice(0, LAYERS).reduce((a, x) => a + x[i], 0) * 1.35)];
  expect(db(rms(sum, from, to)) - db(rms(mix, from, to))).toBeLessThan(5.5);
});

test('the layers add up to what you hear, and each source has one with nobody else in it', () => {
  const { L, R, layers } = render(3, [[0, hit(0.1, 45, WOOD, { speed: 0.3, source: 1, x: 0.1 })], [0, hit(0.5, 57, GLASS, { speed: 0.3, source: 4, x: 0.9 })], [0, hit(1, 64, METAL, { speed: 0.3, source: 9 })]], { space: 0.8, volume: 0.6 });
  for (const x of layers.slice(0, 4)) expect(rms(x)).toBeGreaterThan(1e-4);
  expect(rms(layers[4])).toBe(0);
  layers.slice(LAYERS).forEach((x, s) => ([1, 4, 9].includes(s) ? expect(rms(x)).toBeGreaterThan(1e-4) : expect(top(x)).toBe(0)));
  // Here every source plays one material, so the two ways of taking the sound apart agree.
  for (const [material, source] of [[WOOD, 1], [GLASS, 4], [METAL, 9]]) expect(layers[material]).toEqual(own(layers, source));
  const sum = L.map((_, i) => layers.slice(0, LAYERS).reduce((a, x) => a + x[i], 0));
  // To quiet notes the master adds only gain, its look-ahead delay and a 24 Hz low cut. Apply the cut here too.
  let low = 0;
  for (let i = 0; i < sum.length; i++) sum[i] -= low += ((2 * Math.PI * 24) / SR) * (sum[i] - low);
  const late = Math.round(SR * 0.0018) - 1;
  let [off, all] = [0, 0];
  for (let i = 0; i < sum.length - late; i++) {
    const mix = (L[i + late] + R[i + late]) / 2 / 1.35;
    off += (mix - sum[i]) ** 2;
    all += mix ** 2;
  }
  expect(db(Math.sqrt(off / all))).toBeLessThan(-25);
});

test('a level scales what already rings and what is to come, of that source alone', () => {
  const play = (level: number) => render(1.5, [[0, hit(0, 57, GLASS, { source: 2 })], [0, hit(0, 64, GLASS, { source: 3 })], [0, hit(1, 57, WOOD, { source: 2 })], [0.3, { type: 'level', source: 2, level }]], DRY).layers;
  const [whole, half, none] = [1, 0.5, 0].map(play);
  const loud = (layers: Float32Array[], from: number) => db(rms(own(layers, 2), from * SR, (from + 0.2) * SR));
  for (const from of [0.75, 1]) expect(loud(half, from) - loud(whole, from)).toBeCloseTo(-6, 1);
  expect(loud(half, 0.05)).toBe(loud(whole, 0.05));
  expect(top(own(none, 2).slice(SR))).toBe(0);
  expect(own(none, 3)).toEqual(own(whole, 3));
});

test('cancel forgets what one source has yet to play, and leaves the rest', () => {
  const asked: Timed[] = [hit(0, 50, GLASS), hit(0.5, 50, GLASS), hit(0.5, 57, GLASS, { source: 2 }), hit(0.6, 62, GLASS, { source: 2 }), hit(0.5, 60, GLASS, { source: 3 })].map((e) => [0, e]);
  const heard = (more: Timed[]) => [0, 2, 3].map((s) => top(own(render(1, [...asked, ...more], DRY).layers, s).slice(0.49 * SR)) > 0.005);
  expect(heard([])).toEqual([true, true, true]);
  const { layers } = render(1, [...asked, [0.2, { type: 'cancel', source: 2 }]], DRY);
  expect(top(own(layers, 2))).toBe(0);
  expect(top(own(layers, 3))).toBeGreaterThan(0.005);
  // The one of yours that had begun rings on, the one that had not is gone.
  const mine = own(render(1, [...asked, [0.2, { type: 'cancel', source: 0 }]], DRY).layers, 0);
  expect(top(mine.slice(0.2 * SR, 0.4 * SR))).toBeGreaterThan(0.01);
  expect(top(mine.slice(0.5 * SR, 0.6 * SR))).toBeLessThan(top(mine.slice(0.4 * SR, 0.5 * SR)));
});

/** How long a source takes to fall by 60 dB, from its level at two moments. */
const ringing = (x: Float32Array, a = 0.3, b = 0.8) => (60 * (b - a)) / (db(rms(x, a * SR, (a + 0.05) * SR)) - db(rms(x, b * SR, (b + 0.05) * SR)));

test('damp lets go of one hit, even before it has landed, and of no other', () => {
  const play = (at: number) => render(1.5, [[0, hit(0.1, 50, METAL, { id: 7 })], [0, hit(0.1, 57, METAL, { id: 8, source: 1 })], [at, { type: 'damp', id: 7 }]], DRY).layers;
  const [free, before, after] = [2, 0.05, 0.2].map(play);
  expect(ringing(own(free, 0))).toBeGreaterThan(3);
  for (const x of [before, after]) {
    expect(ringing(own(x, 0), 0.25, 0.45)).toBeGreaterThan(0.2);
    expect(ringing(own(x, 0), 0.25, 0.45)).toBeLessThan(0.5);
    expect(own(x, 1)).toEqual(own(free, 1));
  }
});

test('wood is short, glass and metal sing; a longer rod, a lower note and Ring all ring longer', () => {
  const last = (pitch: number, material: number, length = 0.5, ring = 0.45) => ringing(own(render(1, [[0, hit(0, pitch, material, { length })]], { ...DRY, ring }).layers, 0));
  expect(last(60, WOOD)).toBeGreaterThan(0.7);
  expect(last(60, WOOD)).toBeLessThan(1.6);
  expect(last(60, GLASS)).toBeGreaterThan(2);
  expect(last(60, METAL)).toBeGreaterThan(last(60, GLASS));
  for (const m of [WOOD, GLASS, METAL]) {
    expect(last(60, m, 1) / last(60, m, 0)).toBeGreaterThan(2);
    expect(last(60, m, 0.5, 1)).toBeGreaterThan(2 * last(60, m));
    expect(last(45, m)).toBeGreaterThan(1.2 * last(60, m));
  }
});

test('the same hit again is never quite the same, but as loud and in tune', () => {
  const { layers } = render(8.2, Array.from({ length: 8 }, (_, i): Timed => [0, hit(i, 69, WOOD)]), { ...DRY, ring: 0.2 });
  const takes = Array.from({ length: 8 }, (_, i) => layers[WOOD].slice(i * SR, (i + 0.5) * SR));
  const loud = takes.map((x) => db(rms(x)));
  expect(Math.max(...loud) - Math.min(...loud)).toBeLessThan(2);
  for (const [i, x] of takes.entries()) {
    expect(cents(x, 0.02, 0.4, 440)).toBeLessThanOrEqual(2);
    if (i) expect(db(rms(x.map((v, k) => v - takes[i - 1][k])) / rms(x))).toBeGreaterThan(-35);
  }
});

test('a panic silences everything within 0.1 s, what was to come as well, and a hit straight after it is heard', () => {
  const played: Timed[] = [...Array.from({ length: 200 }, (_, i): Timed => [0, hit(i / 100, 36 + (i % 50), i % 3, { source: i % SOURCES, length: 1 })]), [1, { type: 'panic' }]];
  const { L, e } = render(2, played, { space: 1, ring: 1 });
  expect(top(L.slice(1.1 * SR))).toBeLessThan(1e-6);
  expect(e.voices.some((v) => v.active)).toBe(false);
  expect(rms(render(2, [...played, [1.001, hit(0, 57, GLASS)]]).L, 1.2 * SR, 1.4 * SR)).toBeGreaterThan(0.01);
});

test.each([0.35, 1])('at space %d the room rings as long as it says', (space) => {
  const { layers, e } = render(4, [[0, hit(0.1, 81, WOOD, { speed: 1, length: 0 })]], { space, ring: 0 });
  const fell = db(rms(layers[3], SR * 0.75, SR)) - db(rms(layers[3], SR * 1.75, SR * 2));
  expect(60 / fell / e.inside.reverb).toBeGreaterThan(0.7);
  expect(60 / fell / e.inside.reverb).toBeLessThan(1.3);
});

test('it is heard from where it landed', () => {
  const side = (x: number) => {
    const { L, R } = render(0.5, [[0, hit(0, 57, GLASS, { x })]], DRY);
    return db(rms(L) / rms(R));
  };
  expect(side(0)).toBeGreaterThan(5);
  expect(Math.abs(side(0.5))).toBeLessThan(1.5);
  expect(side(1)).toBeLessThan(-5);
});

test('the page is told which hits ring, and how busy it is', () => {
  const { e } = render(4, [...Array.from({ length: 40 }, (_, i): Timed => [0, hit(i / 10, 60, WOOD)]), [0, hit(3.9, 45, GLASS, { id: 99, x: 0.2, source: 5 })]], { bend: 1 });
  expect(e.voices.find((v) => v.active && v.id === 99)).toMatchObject({ x: 0.2, y: 0.5, source: 5, pitch: 45 });
  expect(e.voices.find((v) => v.id === 99)!.level).toBeGreaterThan(0.01);
  expect(e.inside.hits).toBeGreaterThan(7);
  expect(e.inside.hits).toBeLessThan(12);
  expect(e.inside.low).toBeCloseTo(hz(46), 3);
  expect(e.inside.ringing).toBeGreaterThan(1);
  expect(e.inside.reverb).toBeGreaterThan(0.5);
});

test('half a minute of anything at all stays finite and below the ceiling, then falls silent', () => {
  const noise = new Noise(9);
  const u = () => noise.next() * 0.5 + 0.5;
  const e = new BeadsEngine(SR, REVERB);
  const [l, r] = [new Float32Array(128), new Float32Array(128)];
  let peak = 0;
  for (let i = 0; i < 50 * SR; i += 128) {
    if (i < 30 * SR) {
      if (u() < 0.3) e.send(hit(e.time + u() * 2 - 0.2, 20 + u() * 100, Math.floor(u() * 3), { speed: u() ** 0.3, length: u(), x: u(), source: Math.floor(u() * SOURCES) }));
      // More than it can hold, all at once.
      if (u() < 0.0005) for (let k = 0; k < 700; k++) e.send(hit(e.time + u(), 60, k % 3));
      if (u() < 0.02) e.send({ type: 'damp', id: ids - Math.floor(u() * 50) });
      if (u() < 0.01) e.send({ type: 'level', source: Math.floor(u() * SOURCES), level: u() });
      if (u() < 0.005) e.send({ type: 'cancel', source: Math.floor(u() * SOURCES) });
      if (u() < 0.01) e.send({ type: 'params', values: { tone: u(), ring: u(), space: u(), volume: 1, bend: u() * 24 - 12 } });
      if (u() < 0.0005) e.send({ type: 'panic' });
    } else e.send({ type: 'params', values: { ring: 0.5 } });
    e.process(l, r);
    let now = 0;
    for (const x of [l, r]) for (const v of x) if (!((now = Math.max(now, Math.abs(v))) <= 0.9)) throw new Error(`${v} at ${i / SR} s`);
    peak = Math.max(peak, now);
    if (i > 49 * SR) expect(now).toBeLessThan(1e-4);
  }
  expect(peak).toBeGreaterThan(0.5);
  expect(e.voices.some((v) => v.active)).toBe(false);
}, 60000);
