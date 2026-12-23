import { describe, expect, it } from 'vitest';
import { BeadsEngine } from '../src/beads/engine';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { Tempo } from '../src/tempo';
import { Tuning } from '../src/tuning';
import { WireEngine } from '../src/wire/engine';
import type { WireEvent, WireParams } from '../src/wire/events';
import { crossing, harmonicAt, Magnets, NODES, snap, type Wire } from '../src/wire/wires';
import { db, mag, REVERB, rms, SR } from './helpers';

const ladder = new Tuning({ key: 'D', scale: 'minor pentatonic', octave: 1, temperament: 'equal' });
const ROOT = 1600;
const LEAST = 84;
const wire = (ax: number, ay: number, bx: number, by: number): Wire => ({ ax, ay, bx, by, slot: 0, pitch: 0 });

describe('snapping a length to a note', () => {
  it('gives the key note at the root length, and an octave up at half of it', () => {
    expect(snap(ROOT, ROOT, ladder, LEAST).pitch).toBe(38);
    expect(snap(ROOT / 2, ROOT, ladder, LEAST).pitch).toBe(50);
    expect(snap(ROOT / 2, ROOT, ladder, LEAST).length).toBeCloseTo(ROOT / 2);
  });
  it('lands on the nearest scale note, and says the length that sounds it exactly', () => {
    // A fifth up is 2/3 as long; a little off still snaps to it.
    const s = snap((ROOT * 2) / 3 + 15, ROOT, ladder, LEAST);
    expect(s.pitch).toBe(45);
    expect(s.length).toBeCloseTo(ROOT * 2 ** (-7 / 12));
  });
  it('is never shorter than the least length, and longer than the root still has notes', () => {
    expect(snap(10, ROOT, ladder, LEAST).length).toBeGreaterThanOrEqual(LEAST * 0.999);
    expect(snap(ROOT * 1.4, ROOT, ladder, LEAST).pitch).toBeLessThan(38);
  });
});

describe('crossing a wire', () => {
  const w = wire(0, 0, 100, 0);
  it('finds where a move crosses it', () => {
    expect(crossing(w, 30, -5, 30, 5)).toBeCloseTo(0.3);
  });
  it('misses a move that stops short, runs alongside, or crosses at a post', () => {
    expect(crossing(w, 30, -5, 30, -1)).toBeUndefined();
    expect(crossing(w, 0, 2, 100, 2)).toBeUndefined();
    expect(crossing(w, 0.5, -5, 0.5, 5)).toBeUndefined();
  });
});

describe('magnets settle on nodes', () => {
  it('halfway is the octave, a third the twelfth, near the ends the note itself', () => {
    expect(harmonicAt(0.48)).toEqual({ t: 0.5, n: 2 });
    expect(harmonicAt(0.31).n).toBe(3);
    expect(harmonicAt(0.74)).toEqual({ t: 0.75, n: 4 });
    expect(harmonicAt(0.98).n).toBe(1);
    expect(harmonicAt(0.02).n).toBe(1);
  });
  it('has no node twice', () => {
    const ts = NODES.map((d) => d.t.toFixed(4));
    expect(new Set(ts).size).toBe(ts.length);
  });
});

describe('magnet pulses', () => {
  it('a still magnet never pulses; a tap turns it through quarters, eighths, sixteenths and back', () => {
    const tempo = new Tempo(60);
    const ms = new Magnets(tempo);
    const { m } = ms.add(wire(0, 0, 100, 0), 0.5, 0);
    const got: number[] = [];
    ms.due(4, (_, beat) => got.push(beat));
    expect(got).toEqual([]);
    ms.turn(m, 0);
    ms.due(2, (_, beat, seconds) => {
      got.push(beat);
      expect(seconds).toBeCloseTo(0.58);
    });
    expect(got).toEqual([0, 1, 2]);
    ms.turn(m, 2.2);
    got.length = 0;
    ms.due(3.6, (_, beat) => got.push(beat));
    expect(got).toEqual([2.5, 3, 3.5]);
    ms.turn(m, 4);
    ms.turn(m, 4);
    expect(m.pulse).toBe(0);
  });
  it('pulses fall on the grid of their pace, and lost ones are skipped', () => {
    const tempo = new Tempo(120);
    const ms = new Magnets(tempo);
    const { m } = ms.add(wire(0, 0, 100, 0), 0.5, 0.1, 3);
    expect(m.start).toBeCloseTo(0.25);
    ms.skip(10.1);
    const got: number[] = [];
    ms.due(tempo.timeAt(10.6), (_, beat) => got.push(beat));
    expect(got).toEqual([10.25, 10.5]);
  });
  it('keeps no more than its sources allow, and gives back the oldest', () => {
    const ms = new Magnets(new Tempo());
    const all = Array.from({ length: SOURCES - 2 }, () => ms.add(wire(0, 0, 100, 0), 0.5, 0).m);
    const { gone } = ms.add(wire(0, 0, 100, 0), 0.5, 0);
    expect(gone).toBe(all[0]);
    expect(new Set(ms.list.map((x) => x.slot)).size).toBe(ms.list.length);
  });
});

function render(seconds: number, events: [number, WireEvent][], params: Partial<WireParams> = {}) {
  const e = new WireEngine(SR, REVERB);
  e.send({ type: 'params', values: params });
  const n = Math.floor((seconds * SR) / 128) * 128;
  const [L, R] = [new Float32Array(n), new Float32Array(n)];
  const layers = Array.from({ length: LAYERS + SOURCES }, () => new Float32Array(n));
  const todo = [...events].sort((a, b) => a[0] - b[0]);
  for (let i = 0, next = 0; i < n; i += 128) {
    while (next < todo.length && todo[next][0] * SR <= i) e.send(todo[next++][1]);
    e.process(L.subarray(i, i + 128), R.subarray(i, i + 128), layers.map((x) => x.subarray(i, i + 128)));
  }
  return { L, R, layers, e };
}
const hz = (p: number) => 440 * 2 ** ((p - 69) / 12);
const top = (x: Float32Array) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
const finite = (x: Float32Array) => x.every(Number.isFinite);
const tune = (string: number, pitch: number): WireEvent => ({ type: 'tune', string, pitch, x: 0.5 });
const pluck = (string: number, time: number, force = 0.7): WireEvent => ({ type: 'pluck', id: string + time * 1000, string, time, force, at: 0.3 });
/** Harmonic 0 takes the magnet off. */
const magnet = (string: number, harmonic: number, source: number): WireEvent => ({ type: 'magnet', string, harmonic, id: source, source, pulsed: false });
function cents(x: Float32Array, from: number, len: number, f: number) {
  let [best, most] = [0, 0];
  for (let c = -30; c <= 30; c++) {
    const m = mag(x, from * SR, len * SR, f * 2 ** (c / 1200));
    if (m > most) [best, most] = [c, m];
  }
  return best;
}
/** The opening: key note, fifth, octave and the fifth above, a drone on the first two, then a strum. */
const OPENING: [number, WireEvent][] = [
  [0, tune(0, 38)], [0, tune(1, 45)], [0, tune(2, 50)], [0, tune(3, 57)], [0, magnet(0, 1, 2)], [0, magnet(1, 2, 3)],
  [4, pluck(2, 4)], [4.03, pluck(3, 4.03)], [6, pluck(0, 6)], [6.02, pluck(1, 6.02)], [6.04, pluck(2, 6.04)],
];

describe('the wire engine', () => {
  it('plucks in tune from low to high', () => {
    for (const p of [33, 50, 74, 96]) {
      const own = render(1.5, [[0, tune(0, p)], [0, pluck(0, 0.05)]], { drive: 0 }).layers[LAYERS];
      expect(Math.abs(cents(own, 0.3, 1, hz(p)))).toBeLessThanOrEqual(3);
    }
  }, 30000);

  it('a magnet sings the harmonic of its node and holds the note itself down', () => {
    for (const n of [1, 2, 3]) {
      const own = render(4, [[0, tune(0, 38)], [0, magnet(0, n, 2)]], { drive: 0 }).layers[LAYERS + 2];
      const at = (k: number) => db(mag(own, 3.2 * SR, 0.5 * SR, hz(38) * k));
      expect(db(rms(own, 3 * SR, 4 * SR - 128))).toBeGreaterThan(-55);
      if (n > 1) expect(at(n) - at(1)).toBeGreaterThan(30);
    }
  }, 30000);

  it('plays the opening clean, under the ceiling, and about as loud as Beads', () => {
    const { L, R, e } = render(10, OPENING, { drive: 0.4, feedback: 0.35 });
    expect(finite(L) && finite(R)).toBe(true);
    expect(Math.max(top(L), top(R))).toBeLessThan(1);
    const b = new BeadsEngine(SR, REVERB);
    const n = 10 * SR;
    const [BL, BR] = [new Float32Array(n), new Float32Array(n)];
    let id = 0;
    for (let t = 0; t < 10; t += 0.25) b.send({ type: 'hit', id: ++id, time: t, pitch: [62, 65, 69, 72, 74][id % 5], material: 1, speed: 0.6, length: 0.5, x: 0.5 });
    for (let i = 0; i < n; i += 128) b.process(BL.subarray(i, i + 128), BR.subarray(i, i + 128));
    const ours = db(rms(L, 2 * SR) + rms(R, 2 * SR));
    const theirs = db(rms(BL, 2 * SR) + rms(BR, 2 * SR));
    expect(Math.abs(ours - theirs)).toBeLessThan(5);
    expect(e.inside.singing).toBe(2);
  }, 30000);

  it('stays bounded with drive and feedback all the way up', () => {
    const { L, R } = render(10, OPENING, { drive: 1, feedback: 1, space: 1, volume: 1 });
    expect(finite(L) && finite(R)).toBe(true);
    expect(Math.max(top(L), top(R))).toBeLessThan(1);
    // The last seconds are no louder than the strum: nothing runs away.
    expect(rms(L, 8.5 * SR)).toBeLessThan(rms(L, 6 * SR, 7 * SR) * 1.5);
  }, 30000);

  it('a pulsed magnet sings only in its pulses', () => {
    const ev: [number, WireEvent][] = [[0, tune(0, 38)], [0, { ...magnet(0, 1, 2), pulsed: true } as WireEvent]];
    for (let k = 0; k < 8; k++) ev.push([0, { type: 'pulse', string: 0, time: 0.5 + k * 0.25, length: 0.145 }]);
    const own = render(3, ev, { space: 0 }).layers[LAYERS + 2];
    const part = (a: number, b: number) => db(rms(own, Math.round(a * SR), Math.round(b * SR)));
    expect(part(0.1, 0.45)).toBeLessThan(-150);
    expect(part(2.2, 2.24)).toBeLessThan(part(2.02, 2.12) - 25);
  }, 30000);

  it('a magnet sings as well on a string a key has just stilled', () => {
    const level = (ev: [number, WireEvent][]) => db(rms(render(4, [[0, tune(0, 45)], ...ev, [0.5, magnet(0, 2, 2)]]).layers[LAYERS + 2], 3 * SR));
    const stilled = level([[0.1, pluck(0, 0.1)], [0.3, { type: 'damp', string: 0, on: true }]]);
    expect(Math.abs(stilled - level([]))).toBeLessThan(3);
  }, 30000);

  it('a wire put back on the string it had while that still sounds, as when a file is opened, sings again', () => {
    const ev: [number, WireEvent][] = [[0, tune(0, 38)], [0, magnet(0, 1, 2)], [2, magnet(0, 0, 2)], [2, tune(0, 0)], [2, tune(0, 38)], [2, magnet(0, 1, 2)]];
    const own = render(5, ev).layers[LAYERS + 2];
    expect(db(rms(own, 4.5 * SR))).toBeGreaterThan(-55);
  }, 30000);

  it('a new wire on a string is not bent by the hand that held the one before', () => {
    const ev: [number, WireEvent][] = [[0, tune(0, 50)], [0, { type: 'push', string: 0, semitones: 3 }], [0.2, tune(0, 0)], [0.2, tune(0, 50)], [0.3, pluck(0, 0.3)]];
    const own = render(2, ev, { drive: 0 }).layers[LAYERS];
    expect(Math.abs(cents(own, 0.8, 1, hz(50)))).toBeLessThanOrEqual(3);
  }, 30000);

  it('damping, letting go of the magnets and panic all bring it to silence', () => {
    const quiet = (ev: [number, WireEvent][]) => {
      const { L } = render(5, [...OPENING.slice(0, 6), [0.5, pluck(2, 0.5)], ...ev], { space: 0 });
      return db(rms(L, 4.5 * SR));
    };
    expect(quiet([[2, { type: 'panic' }]])).toBeLessThan(-80);
    const off = (string: number): [number, WireEvent][] => [[2, magnet(string, 0, string + 2)], [2, { type: 'damp', string, on: true }]];
    expect(quiet([...off(0), ...off(1), ...off(2)])).toBeLessThan(-70);
  }, 30000);
});
