import { expect, test, vi } from 'vitest';
import { BeadsEngine } from '../src/beads/engine';
import { Saturator } from '../src/synth/effects';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { TapeEngine } from '../src/tape/engine';
import type { TapeEvent, TapeParams } from '../src/tape/events';
import { chords, make, SAMPLES, type By, type Made } from '../src/tape/samples';
import { sound, tape } from '../src/tape/tapes';
import { Tine } from '../src/tape/tine';
import { db, mag, REVERB, rms, SR } from './helpers';

vi.setConfig({ testTimeout: 60000 });

type Timed = [number, TapeEvent];
const BY: By = { key: 'D', scale: 'minor pentatonic', temperament: 'equal', a4: 440, bpm: 72 };
const DRY = { space: 0, wow: 0, age: 0 };
const made = new Map<string, ReturnType<typeof make>>();
const sample = (name: Made) => made.get(name) ?? made.set(name, make(name, BY, SR)).get(name)!;
/** A loop of one sample, as the page sends it. */
const loop = (slot: number, name: Made, beats: number, more: Partial<Extract<TapeEvent, { type: 'tape' }>> = {}): TapeEvent => ({
  type: 'tape', source: slot + 2, data: sound(tape(slot, beats, name, 0), new Map([[name, sample(name)]]), BY.bpm, SR), beats, start: 0, at: 0, ...more,
});
const TEMPO: Timed = [0, { type: 'tempo', beat: 0, time: 0, bpm: BY.bpm }];
/** What it first plays: four bars of keys, two of drums, three of voices. */
const OPENING: Timed[] = [TEMPO, [0, loop(0, 'keys', 16)], [0, loop(1, 'drums', 8)], [0, loop(2, 'ooh', 12)]];
const own = (layers: Float32Array[], slot: number) => layers[LAYERS + slot + 2];
const top = (x: Float32Array, from = 0, to = x.length) => x.subarray(from, to).reduce((a, v) => Math.max(a, Math.abs(v)), 0);

function render(seconds: number, events: Timed[], params: Partial<TapeParams> = {}, engine: { send(e: never): void; process: TapeEngine['process'] } = new TapeEngine(SR, REVERB)) {
  engine.send({ type: 'params', values: params } as never);
  const n = Math.floor((seconds * SR) / 128) * 128;
  const [L, R] = [new Float32Array(n), new Float32Array(n)];
  const layers = Array.from({ length: LAYERS + SOURCES }, () => new Float32Array(n));
  const todo = [...events].sort((a, b) => a[0] - b[0]);
  for (let i = 0, next = 0; i < n; i += 128) {
    while (next < todo.length && todo[next][0] * SR <= i) engine.send(todo[next++][1] as never);
    engine.process(L.subarray(i, i + 128), R.subarray(i, i + 128), layers.map((x) => x.subarray(i, i + 128)));
  }
  return { L, R, layers, engine };
}

test('every sample is the length it says, in beats at the tempo, and goes round with no seam', () => {
  for (const { name, beats } of SAMPLES)
    for (const bpm of [72, 93]) {
      const { data } = make(name, { ...BY, bpm }, SR);
      expect(data.length).toBe(Math.round(beats * (60 / bpm) * SR));
      expect(data.every(Number.isFinite)).toBe(true);
      expect(top(data)).toBeLessThan(0.91);
      // The end runs into the start as any two samples run into each other.
      const step = (i: number) => Math.abs(data[(i + 1) % data.length] - data[i]);
      let usual = 0;
      for (let i = 0; i < data.length - 1; i++) usual = Math.max(usual, step(i));
      expect(step(data.length - 1)).toBeLessThanOrEqual(usual);
    }
});

test('the keys play their chords in the key, with the root below', () => {
  const [first] = chords(BY);
  expect(first.root % 12).toBe(2);
  // F, A, C and E: its third, fifth, seventh and ninth, close together.
  expect(first.upper.map((p) => p % 12).sort((a, b) => a - b)).toEqual([0, 4, 5, 9]);
  expect(first.upper.at(-1)! - first.upper[0]).toBeLessThan(12);
  const { data } = sample('keys');
  const hz = (p: number) => 440 * 2 ** ((p - 69) / 12);
  // In the first bar the notes of the chord are loud, and those of no chord here are not.
  const level = (p: number) => db(mag(data, 4800, 24000, hz(p)));
  const quiet = Math.max(...[61, 63, 68, 70, 71].map(level));
  for (const p of first.upper) expect(level(p)).toBeGreaterThan(quiet + 10);
  expect(chords({ ...BY, scale: 'major', key: 'C' })[2].root % 12).toBe(0);
});

test('what it first plays is clean and as loud as the others, with no sound out of nothing', () => {
  const { L, R, layers } = render(10, OPENING);
  expect(L.every(Number.isFinite) && R.every(Number.isFinite)).toBe(true);
  // Well under the limiter: once it went to it, as the first sound into the saturation came out as a bang.
  expect(Math.max(top(L), top(R))).toBeLessThan(0.7);
  // As loud as Beads with a few streams going.
  const beads = new BeadsEngine(SR, REVERB);
  const notes = [45, 57, 60, 62, 64, 67, 69, 72, 74, 76, 79];
  const hits: [number, never][] = Array.from({ length: 72 }, (_, i) => [i * 0.139, { type: 'hit', id: i + 1, time: i * 0.139, pitch: notes[(i * 7) % 11], material: i % 3, speed: 0.7, length: 0.6, x: 0.5, source: 2 + (i % 3) } as never]);
  const them = db(rms(render(10, hits, {}, beads).L, SR));
  expect(Math.abs(db(rms(L, SR)) - them)).toBeLessThan(3);
  // Each tape is heard on its own, and above 16 kHz there is next to nothing: nothing has folded back.
  for (const slot of [0, 1, 2]) expect(db(rms(own(layers, slot), SR))).toBeGreaterThan(-40);
  const high = Math.hypot(...[16500, 18000, 20000].map((f) => mag(L, 2 * SR, 8192, f)));
  expect(db(high / rms(L, 2 * SR, 2 * SR + 8192))).toBeLessThan(-45);
});

test('held, a tape slows to a stop with its pitch falling; let go, it comes back where it would have been', () => {
  const tone = (f: number): TapeEvent => {
    const n = 8 * 40000;
    return { type: 'tape', source: 2, beats: 8, start: 0, at: 0, data: Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin((2 * Math.PI * f * i) / SR)) };
  };
  const plain = render(6, [TEMPO, [0, tone(300)]], DRY);
  const held = render(6, [TEMPO, [0, tone(300)], [1, { type: 'hand', source: 2, speed: 0 }], [3, { type: 'hand', source: 2, speed: null }]], DRY);
  const [a, b] = [own(plain.layers, 0), own(held.layers, 0)];
  // Half a beat in, it is turning at about half speed: an octave down, and quieter.
  const at = 1 + 0.5 * (60 / 72) - 0.05;
  expect(mag(b, at * SR, 4800, 150) * 2).toBeGreaterThan(mag(b, at * SR, 4800, 300));
  expect(rms(b, 2 * SR, 2.9 * SR)).toBeLessThan(1e-3);
  // Back up to speed within a quarter of a second, and from then on exactly as if nothing had happened.
  let most = 0;
  for (let i = 3.3 * SR; i < 6 * SR - 128; i++) most = Math.max(most, Math.abs(a[i] - b[i]));
  expect(most).toBeLessThan(1e-4);
  // Coming back, nothing clicks: no step bigger than the tone itself makes.
  for (let i = 2.9 * SR; i < 3.3 * SR; i++) expect(Math.abs(b[i + 1] - b[i])).toBeLessThan(0.3 * 2 * Math.PI * 300 / SR * 1.5);
});

test('dragged against its way it runs slow, then catches up again', () => {
  const plain = render(8, [TEMPO, [0, loop(0, 'keys', 16)]], DRY);
  const dragged = render(8, [TEMPO, [0, loop(0, 'keys', 16)], [1, { type: 'hand', source: 2, speed: 0.9 }], [1.5, { type: 'hand', source: 2, speed: null }]], DRY);
  const lag = (dragged.engine as TapeEngine).detail[0];
  expect(Math.abs(lag)).toBeLessThan(0.01);
  const [a, b] = [own(plain.layers, 0), own(dragged.layers, 0)];
  expect(rms(a.map((v, i) => v - b[i]), 7 * SR, 8 * SR)).toBeLessThan(0.05 * rms(a, 7 * SR, 8 * SR));
});

test('muting, taking a tape off and stopping all fade out, and stop the hiss with them', () => {
  const muted = render(3, [...OPENING, [1, { type: 'level', source: 3, level: 0 }]], { age: 1 });
  expect(rms(own(muted.layers, 1), 1.8 * SR, 3 * SR)).toBe(0);
  const off = render(3, [...OPENING, [1, { type: 'erase', source: 2 }], [1, { type: 'erase', source: 3 }], [1, { type: 'erase', source: 4 }]], { age: 1 });
  expect(rms(off.layers[0], 1.05 * SR, 3 * SR)).toBe(0);
  expect(rms(off.layers[2], 1.05 * SR, 3 * SR)).toBe(0);
  expect(top(off.L, 1.1 * SR + 0.5 * SR)).toBeLessThan(0.01);
  const panic = render(3, [...OPENING, [1, { type: 'panic' }]]);
  expect(top(panic.L, 1.2 * SR)).toBeLessThan(1e-3);
  // Nothing jumps as it fades: the drums are the steepest of it, and the fade is not steeper.
  const step = (x: Float32Array, from: number, to: number) => {
    let m = 0;
    for (let i = from; i < to; i++) m = Math.max(m, Math.abs(x[i + 1] - x[i]));
    return m;
  };
  expect(step(off.L, SR - 480, SR + 960)).toBeLessThan(step(off.L, 0, SR));
});

test('a loop that is to begin on a beat begins on its sample', () => {
  const at = 1.25;
  const { layers } = render(2, [TEMPO, [0, loop(1, 'drums', 8, { at })]], DRY);
  const sound = own(layers, 1);
  const first = sound.findIndex((v) => Math.abs(v) > 1e-6);
  expect(Math.abs(first - at * SR)).toBeLessThanOrEqual(16);
});

test('a key sounds its note, in tune, bends with the wheel, and goes when let go', () => {
  const play = (bend: number) => render(2, [TEMPO, [0, { type: 'note', id: 1, pitch: 57, vel: 0.7 }], [1, { type: 'damp', id: 1 }]], { ...DRY, bend }).layers[1];
  const keys = play(0);
  const at = (f: number) => mag(keys, 0.2 * SR, 24000, f);
  expect(at(220)).toBeGreaterThan(10 * at(220 * 2 ** (1 / 12)));
  expect(mag(play(12), 0.2 * SR, 24000, 440)).toBeGreaterThan(10 * mag(play(12), 0.2 * SR, 24000, 220));
  expect(rms(keys, 1.6 * SR, 2 * SR)).toBeLessThan(rms(keys, 0.4 * SR, 0.8 * SR) * 0.01);
});

test('saturation starts from rest: its first sound comes out as it went in, softened, not as a bang', () => {
  const sat = new Saturator();
  const y = sat.process(0.01);
  expect(y).toBeGreaterThan(0);
  expect(y).toBeLessThanOrEqual(0.01);
});

test('the ping of a tine is not in tune with its note, as in a bell', () => {
  const tine = new Tine(SR);
  const f = 1046.5;
  tine.start(1, 84, f, 1);
  const x = Float32Array.from({ length: 4800 }, () => tine.next());
  expect(mag(x, 0, 2048, f * 6.98)).toBeGreaterThan(1.5 * mag(x, 0, 2048, f * 7));
});

test('a tape taken off while held lets go of the hand, so the next loop there runs', () => {
  const { engine } = render(3, [TEMPO, [0, loop(0, 'keys', 4)], [0.5, { type: 'hand', source: 2, speed: 0 }], [1.5, { type: 'erase', source: 2 }], [1.5, loop(0, 'bass', 4)]], DRY);
  expect((engine as TapeEngine).detail[1]).toBe(1);
});

test('a hand on a tape before its sound has come holds it once it does, as on the first touch of a visit', () => {
  const { engine } = render(2, [TEMPO, [0, { type: 'hand', source: 2, speed: 0 }], [0.1, loop(0, 'keys', 4)]], DRY);
  expect((engine as TapeEngine).detail[1]).toBe(0);
});

test('stopping everything lets go of every hand, so the next loop runs', () => {
  const { engine } = render(3, [TEMPO, [0, loop(0, 'keys', 4)], [0.5, { type: 'hand', source: 2, speed: 0 }], [1.5, { type: 'panic' }], [1.6, loop(0, 'bass', 4)]], DRY);
  expect((engine as TapeEngine).detail[1]).toBe(1);
});
