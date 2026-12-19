import { expect, test } from 'vitest';
import { IceEngine } from '../src/ice/engine';
import { PARTIALS, SHEETS, VOICES, type IceEvent, type IceParams } from '../src/ice/events';
import { Noise } from '../src/synth/effects';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { db, mag, REVERB, rms, SR } from './helpers';

type Timed = [number, IceEvent];
const DRY = { space: 0 };

const tune = (pitch: number): IceEvent => ({ type: 'tune', pitches: Array(VOICES).fill(pitch) });
const tap = (voice: number, vel = 0.6, more: object = {}): IceEvent => ({ type: 'tap', voice, vel, bright: 0.3, ...more });
/** A hand moving for a while, as the page reports it. */
const rub = (from: number, to: number, voice: number, speed: number): Timed[] =>
  Array.from({ length: Math.ceil((to - from) * 60) }, (_, i) => [from + i / 60, { type: 'rub', voice, speed, bright: 0.3 }]);

/** Renders seconds of audio, sending each event at its time. `each` runs after every block. */
function render(seconds: number, events: Timed[], params: Partial<IceParams> = {}, each?: (e: IceEngine, at: number) => void) {
  const e = new IceEngine(SR, REVERB);
  e.send({ type: 'params', values: params });
  const n = Math.floor((seconds * SR) / 128) * 128;
  const [L, R] = [new Float32Array(n), new Float32Array(n)];
  const layers = Array.from({ length: LAYERS + SOURCES }, () => new Float32Array(n));
  const todo = [...events].sort((a, b) => a[0] - b[0]);
  let next = 0;
  for (let i = 0; i < n; i += 128) {
    while (next < todo.length && todo[next][0] * SR <= i) e.send(todo[next++][1]);
    e.process(L.subarray(i, i + 128), R.subarray(i, i + 128), layers.map((x) => x.subarray(i, i + 128)));
    each?.(e, (i + 128) / SR);
  }
  return { L, R, layers, e };
}

/** Energy above 9 kHz in the 50 ms around a moment, in dB. Soft low notes have none, so a click stands out. */
function hiss(x: Float32Array, at: number) {
  let p = 0;
  for (let hz = 9000; hz < 15000; hz += 190) p += mag(x, Math.round((at - 0.025) * SR), 2400, hz) ** 2;
  return 10 * Math.log10(p + 1e-20);
}

function cents(x: Float32Array, hz: number) {
  let [best, most] = [0, 0];
  for (let c = -15; c <= 15; c++) {
    const m = mag(x, SR, SR * 4, hz * 2 ** (c / 1200));
    if (m > most) [best, most] = [c, m];
  }
  return Math.abs(best);
}

test.each([36, 45, 57, 69, 81, 93])('a sheet at MIDI %i is in tune after gliding there and bending', (pitch) => {
  const hz = 440 * 2 ** ((pitch - 69) / 12);
  const glided = render(5.1, [[0, tune(pitch - 2)], [0.05, tap(0)], [0.2, tune(pitch - 1)], [0.3, { type: 'params', values: { bend: 1 } }]], DRY);
  expect(cents(glided.layers[0], hz)).toBeLessThanOrEqual(3);
});

test.each<[string, IceEvent]>([
  ['a tap', tap(1)],
  ['a tap on a ringing sheet', tap(0)],
  ['retuning a ringing voice', tap(0, 0.6, { pitch: 50 })],
  ['tuning', tune(47)],
  ['damping', { type: 'damp', voice: 0, amount: 1 }],
  ['a panic', { type: 'panic' }],
])('%s does not click', (_, event) => {
  const { L, layers } = render(1.5, [[0, tune(45)], [0.1, tap(0, 0.8)], [1, event]], DRY);
  // The note itself is at -21 dB. The knock of a tap is heard in the whole, but not in the body.
  expect(hiss(L, 1)).toBeLessThan(-80);
  expect(hiss(layers[0], 1)).toBeLessThan(-110);
});

test('two minutes of frantic playing stays finite and bounded, then falls silent', () => {
  const noise = new Noise(9);
  const u = () => noise.next() * 0.5 + 0.5;
  const voice = () => Math.floor(u() * VOICES);
  const all = () => Array.from({ length: VOICES }, u);
  const e = new IceEngine(SR, REVERB);
  const [l, r] = [new Float32Array(128), new Float32Array(128)];
  let peak = 0;
  for (let i = 0; i < 165 * SR; i += 128) {
    if (i < 120 * SR) {
      if (u() < 0.1) e.send({ type: 'tap', voice: voice(), vel: u(), bright: u(), soft: u() < 0.3, source: Math.floor(u() * SOURCES), at: e.time + u(), pitch: u() < 0.3 ? 24 + u() * 90 : undefined });
      if (u() < 0.3) e.send({ type: 'rub', voice: voice(), speed: u(), bright: u() });
      if (u() < 0.02) e.send({ type: 'damp', voice: voice(), amount: u() });
      if (u() < 0.01) e.send({ type: 'tune', pitches: all().map((x) => 24 + x * 90) });
      if (u() < 0.01) e.send({ type: 'place', xs: all(), ys: all() });
      if (u() < 0.01) e.send({ type: 'params', values: { tone: u(), ring: u(), strike: u(), space: u(), volume: 1, bend: u() * 4 - 2 } });
      if (u() < 0.0005) e.send({ type: 'panic' });
    } else e.send({ type: 'params', values: { ring: 0.5 } });
    e.process(l, r);
    let now = 0;
    for (const x of [l, r]) for (const v of x) if (!((now = Math.max(now, Math.abs(v))) <= 0.9)) throw new Error(`${v} at ${i / SR} s`);
    peak = Math.max(peak, now);
    if (i > 164 * SR) expect(now).toBeLessThan(1e-4);
  }
  expect(peak).toBeGreaterThan(0.5);
  expect(e.voices.some((v) => v.active)).toBe(false);
}, 60000);

test('the layers add up to what you hear, and each player has one with nobody else in it', () => {
  const { L, R, layers } = render(3, [[0, tune(57)], [0, tap(0, 0.3, { source: 1 })], [0.5, tap(1, 0.3, { source: 4 })], ...rub(1, 2, 2, 0.4)]);
  for (const x of layers.slice(0, 4)) expect(rms(x)).toBeGreaterThan(1e-5);
  expect(rms(layers[4])).toBe(0);
  layers.slice(LAYERS).forEach((x, s) => ([0, 1, 4].includes(s) ? expect(rms(x)).toBeGreaterThan(1e-3) : expect(rms(x)).toBe(0)));
  const sum = (from: number, to: number) => L.map((_, i) => layers.slice(from, to).reduce((a, x) => a + x[i], 0));
  const parts = sum(0, 4);
  // What the players did, put together, is everything but the room.
  const dry = sum(0, 3);
  const played = sum(LAYERS, LAYERS + SOURCES);
  expect(rms(dry.map((x, i) => x - played[i]))).toBeLessThan(1e-7);
  // To quiet notes the master adds only gain, its look-ahead delay and a 24 Hz low cut. Apply the cut here too.
  let low = 0;
  for (let i = 0; i < parts.length; i++) {
    low += ((2 * Math.PI * 24) / SR) * (parts[i] - low);
    parts[i] -= low;
  }
  const alike = (late: number) => {
    let [ab, aa, bb] = [0, 0, 0];
    for (let i = 0; i < parts.length - 100; i++) {
      const out = (L[i + late] + R[i + late]) / 2;
      ab += parts[i] * out;
      aa += parts[i] ** 2;
      bb += out ** 2;
    }
    return ab / Math.sqrt(aa * bb);
  };
  expect(Math.max(...Array.from({ length: 6 }, (_, i) => alike(Math.round(SR * 0.0018) - 3 + i)))).toBeGreaterThan(0.995);
});

/** How long a partial takes to fall by 60 dB, from its level at two moments. */
function ringing(pitch: number, partial: number, more: Timed[], params: Partial<IceParams> = {}) {
  const at = [0.4, 0.6].map((t) => Math.round((t * SR) / 128) * 128 / SR);
  const seen: number[] = [];
  render(0.7, [[0, tune(pitch)], [0.05, tap(0)], ...more], params, (e, t) => at.includes(t) && seen.push(e.detail[partial]));
  return (60 * (at[1] - at[0])) / (db(seen[0]) - db(seen[1]));
}

test('low ice rings about 9 s and high ice about 3 s, the upper partials far less, and damping closes it', () => {
  expect(ringing(40, 0, [])).toBeCloseTo(9, 0);
  expect(ringing(82, 0, [])).toBeCloseTo(3, 0);
  expect(ringing(57, PARTIALS - 1, [])).toBeLessThan(ringing(57, 0, []) / 5);
  expect(ringing(57, 0, [], { ring: 1 }) / ringing(57, 0, [])).toBeCloseTo(3, 1);
  expect(ringing(57, 0, [], { ring: 0 }) / ringing(57, 0, [])).toBeCloseTo(1 / 3, 1);
  const damped = ringing(40, 0, [[0.1, { type: 'damp', voice: 0, amount: 1 }]]);
  expect(damped).toBeGreaterThan(0.6);
  expect(damped).toBeLessThan(1.1);
});

test('rubbing is heard within 10 ms, then the ice swells, and rings on when the hand has gone', () => {
  const body: number[] = [];
  const speeds: number[] = [];
  const ids = new Set<number>();
  const { L, e } = render(4, [[0, tune(57)], ...rub(0.5, 2, 0, 0.6)], {}, (e) => {
    body.push(e.detail[0]);
    speeds.push(e.voices[0].speed);
    if (e.voices[0].active) ids.add(e.voices[0].id);
  });
  expect(db(rms(L, SR * 0.502, SR * 0.51))).toBeGreaterThan(-55);
  const top = Math.max(...body);
  const reach = (share: number) => (body.findIndex((x) => x > top * share) * 128) / SR - 0.5;
  expect(reach(0.1)).toBeLessThan(0.03);
  expect(reach(0.9)).toBeGreaterThan(0.25);
  expect(reach(0.9)).toBeLessThan(0.45);
  // It lapses 0.15 s after the last news of the hand.
  const lifted = (speeds.lastIndexOf(0.6) * 128) / SR;
  expect(lifted).toBeGreaterThan(2.1);
  expect(lifted).toBeLessThan(2.16);
  expect(e.voices[0].active).toBe(true);
  expect(body.at(-1)! / top).toBeGreaterThan(0.03);
  expect(ids.size).toBe(1);
});

test('faster rubbing is louder, and a rub after a pause is a new note', () => {
  const ids: number[] = [];
  const play = (speed: number) => render(3, [[0, tune(57)], ...rub(0, 1, 0, speed), ...rub(1.6, 2, 0, speed)], {}, (e) => ids.push(e.voices[0].id)).L;
  const [slow, fast] = [play(0.2), play(0.9)].map((x) => db(rms(x, SR * 0.5, SR)));
  expect(fast - slow).toBeGreaterThan(6);
  expect(new Set(ids).size).toBe(2);
});

test('waves still on their way come at their time, or not at all after a calm', () => {
  const starts = (calm: boolean) => {
    const at: number[] = [];
    const waves = [0.3, 0.6, 0.9].map((t, i): Timed => [0, tap(i, 0.4, { soft: true, source: 1, at: t })]);
    render(1.2, [...waves, ...(calm ? [[0.5, { type: 'calm' }] as Timed] : [])], {}, (e, t) => e.voices.forEach((v, i) => v.active && (at[i] ??= t)));
    return at;
  };
  starts(false).forEach((t, i) => expect(Math.abs(t - 0.3 * (i + 1))).toBeLessThan(0.004));
  expect(starts(true)).toHaveLength(1);
});

test('a panic silences everything within 0.1 s, and a tap straight after it is heard', () => {
  const played: Timed[] = [...Array.from({ length: SHEETS }, (_, i): Timed => [0, tap(i, 1)]), ...rub(0, 1, 3, 1), [0.5, tap(1, 1, { at: 1.5 })], [1, { type: 'panic' }]];
  const { L, e } = render(2, played, { space: 1, ring: 1 });
  expect(L.slice(SR * 1.1).reduce((a, b) => Math.max(a, Math.abs(b)), 0)).toBeLessThan(1e-6);
  expect(e.voices.some((v) => v.active)).toBe(false);
  expect(rms(render(2, [...played, [1.001, tap(0)]]).L, SR * 1.25, SR * 1.5)).toBeGreaterThan(0.01);
});

test('a spare voice is retuned before it sounds again', () => {
  const { e, layers } = render(5.1, [[0, tap(SHEETS, 0.6, { pitch: 50 })], [0.5, tap(SHEETS, 0.6, { pitch: 57 })]], DRY);
  expect(e.voices[SHEETS].pitch).toBe(57);
  expect(cents(layers[0], 220)).toBeLessThanOrEqual(3);
});

test('the knock stays low and woody on the highest notes', () => {
  const { layers } = render(0.5, [[0, tune(100)], [0.1, tap(0, 0.8)]], DRY);
  const at = (hz: number) => mag(layers[2], SR * 0.1, 960, hz);
  const power = (from: number, to: number) => Array.from({ length: 40 }, (_, i) => at(from + ((to - from) * i) / 40) ** 2).reduce((a, b) => a + b);
  expect(power(400, 2000)).toBeGreaterThan(2 * power(2000, 3600));
});

test.each([0.35, 1])('at space %d the room rings as long as it says', (space) => {
  const { layers, e } = render(4, [[0, tune(81)], [0.1, tap(0, 1)], [0.2, { type: 'damp', voice: 0, amount: 1 }]], { space, ring: 0 });
  const fell = db(rms(layers[3], SR * 1.25, SR * 1.5)) - db(rms(layers[3], SR * 2.25, SR * 2.5));
  expect(60 / fell / e.inside.reverb).toBeGreaterThan(0.7);
  expect(60 / fell / e.inside.reverb).toBeLessThan(1.3);
});

test('rubbing can be asked for ahead of time, by whoever kept it, and one part can be called off alone', () => {
  const kept = (at: number, source: number, voice: number): Timed[] => Array.from({ length: 30 }, (_, i) => [0, { type: 'rub', voice, speed: 0.6, bright: 0.3, source, at: at + i * 0.05 }]);
  const all = render(3, [...kept(0.5, 4, 0), ...kept(0.5, 5, 1)], DRY);
  const [a, b] = [all.layers[LAYERS + 4], all.layers[LAYERS + 5]];
  expect(rms(a, 0, 0.45 * SR)).toBe(0);
  expect(rms(a, 1.5 * SR, 1.75 * SR)).toBeGreaterThan(0.001);
  expect(all.layers[LAYERS].every((x) => x === 0)).toBe(true);
  const one = render(3, [...kept(0.5, 4, 0), ...kept(0.5, 5, 1), [0.1, { type: 'calm', source: 4 }]], DRY);
  expect(one.layers[LAYERS + 4].every((x) => x === 0)).toBe(true);
  expect(rms(one.layers[LAYERS + 5], 1.5 * SR, 1.75 * SR)).toBeGreaterThan(rms(b, 1.5 * SR, 1.75 * SR) * 0.8);
});

test('a faint answer on a sheet that a part still has ringing stays in the part', () => {
  const source = (answer: number) => render(0.6, [[0, tap(0, 0.6, { source: 3 })], [0.4, tap(0, answer, { source: 1, soft: true })]], DRY).e.voices[0].source;
  expect(source(0.1)).toBe(3);
  expect(source(0.9)).toBe(1);
});

test('the rustle of a hand is heard while you rub, and never when a kept part comes round', () => {
  const hands = rub(0, 1, 0, 0.6);
  const touch = (events: Timed[]) => rms(render(1, events, DRY).layers[2]);
  expect(touch(hands)).toBeGreaterThan(1e-4);
  expect(touch(hands.map(([at, e]) => [at, { ...e, source: 2 } as IceEvent]))).toBe(0);
});

test('what is on its way can be dropped for one sheet, or only the answers to a hand', () => {
  const asked: Timed[] = [[0, tap(0, 0.6, { source: 2, at: 0.1 })], [0, tap(1, 0.6, { source: 1, at: 0.1, hand: true })], [0, tap(2, 0.6, { source: 1, at: 0.1 })]];
  const sounding = (e: IceEvent) => render(0.3, [...asked, [0.05, e]], DRY).e.voices.slice(0, 3).map((v) => v.active);
  expect(sounding({ type: 'calm', voice: 0 })).toEqual([false, true, true]);
  expect(sounding({ type: 'calm', hand: true })).toEqual([true, false, true]);
  expect(sounding({ type: 'calm', source: 1 })).toEqual([true, false, false]);
  expect(sounding({ type: 'calm' })).toEqual([false, false, false]);
});
