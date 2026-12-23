import { describe, expect, it } from 'vitest';
import { BeadsEngine } from '../src/beads/engine';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { Tuning } from '../src/tuning';
import { WireEngine } from '../src/wire/engine';
import { LOOPED, type WireEvent, type WireParams } from '../src/wire/events';
import { due, harmonicAt, keeping, NODES, over, plucks, snap, strands, trim, zoneAt, type Chord, type Layout, type Stroke } from '../src/wire/wires';
import { db, mag, REVERB, rms, SR } from './helpers';

const ladder = new Tuning({ key: 'D', scale: 'minor pentatonic', octave: 1, temperament: 'equal' });
const ROOT = 1600;
const LEAST = 84;
/** The wide layout, as start.ts has it. */
const LAYOUT: Layout = { centre: { x: 290, y: 990 }, felt: [230, 350], arc: [-5, -92], sockets: [-14, -37, -60, -83], start: 232, splay: [8, 17], near: 40, peg: 30 };

describe('snapping a length to a note', () => {
  it('gives the key note at the root length, and an octave up at half of it', () => {
    expect(snap(ROOT, ROOT, ladder, LEAST).pitch).toBe(38);
    expect(snap(ROOT / 2, ROOT, ladder, LEAST).pitch).toBe(50);
    expect(snap(ROOT / 2, ROOT, ladder, LEAST).length).toBeCloseTo(ROOT / 2);
  });
  it('lands on the nearest scale note, and says the length that sounds it exactly', () => {
    const s = snap((ROOT * 2) / 3 + 15, ROOT, ladder, LEAST);
    expect(s.pitch).toBe(45);
    expect(s.length).toBeCloseTo(ROOT * 2 ** (-7 / 12));
  });
  it('is never shorter than the least length', () => {
    expect(snap(10, ROOT, ladder, LEAST).length).toBeGreaterThanOrEqual(LEAST * 0.999);
  });
});

describe('magnets settle on nodes', () => {
  it('halfway is the octave, a third the twelfth, near the ends the note itself', () => {
    expect(harmonicAt(0.48)).toEqual({ t: 0.5, n: 2 });
    expect(harmonicAt(0.31).n).toBe(3);
    expect(harmonicAt(0.98).n).toBe(1);
    expect(harmonicAt(0.02).n).toBe(1);
  });
  it('has no node twice', () => {
    const ts = NODES.map((d) => d.t.toFixed(4));
    expect(new Set(ts).size).toBe(ts.length);
  });
});

describe('a chord of three wires', () => {
  const chord: Chord = { socket: 1, length: 900, pitch: 40 };
  it('is root, fifth and octave: full, two thirds and half as long', () => {
    const [r, f, o] = strands(LAYOUT, 1, 900).map((w) => Math.hypot(w.bx - w.ax, w.by - w.ay));
    expect(r).toBeCloseTo(900);
    expect(f).toBeCloseTo(600);
    expect(o).toBeCloseTo(450);
  });
  it('chugs on the felt, rings the chord past it, then root and fifth, then the root, then its peg', () => {
    const at = (s: number) => zoneAt(LAYOUT, 900, s, 110);
    expect([at(50), at(300), at(500), at(700), at(900), at(1000)]).toEqual(['chug', 'chord', 'two', 'one', 'peg', undefined]);
  });
  it('is found under a point along it, and not far to its side', () => {
    const [root] = strands(LAYOUT, 1, 900);
    const mid = { x: (root.ax + root.bx) / 2, y: (root.ay + root.by) / 2 };
    expect(over(LAYOUT, [chord], mid.x, mid.y)?.chord).toBe(chord);
    expect(over(LAYOUT, [chord], mid.x + 400, mid.y + 400)).toBeUndefined();
  });
  it('leaves no gap between two chords: a point between them is over the nearer', () => {
    const a: Chord = { socket: 1, length: 900, pitch: 40 };
    const b: Chord = { socket: 2, length: 900, pitch: 43 };
    const at = (deg: number, r: number) => {
      const t = (deg * Math.PI) / 180;
      return over(LAYOUT, [a, b], LAYOUT.centre.x + r * Math.cos(t), LAYOUT.centre.y + r * Math.sin(t))?.chord;
    };
    expect(at(-44, 800)).toBe(a);
    expect(at(-53, 800)).toBe(b);
    // Outside the fan it is bare slate.
    expect(at(-10, 800)).toBeUndefined();
  });
});

describe('strokes', () => {
  it('go down root first and up octave first, an up a little softer', () => {
    const down = plucks({ zone: 'chord', scratch: false, accent: false, down: true });
    const up = plucks({ zone: 'chord', scratch: false, accent: false, down: false });
    expect(down.map((p) => p.wire)).toEqual([0, 1, 2]);
    expect(up.map((p) => p.wire)).toEqual([2, 1, 0]);
    expect(up[0].force).toBeLessThan(down[0].force);
    expect(up[1].delay).toBeGreaterThan(0);
  });
  it('ring open on the steel, chug on the felt, and are dead when scratched; out on the wire they reach fewer wires', () => {
    expect(plucks({ zone: 'chord', scratch: false, accent: false, down: true })[0].mute).toBe(0);
    expect(plucks({ zone: 'chug', scratch: false, accent: false, down: true })[0].mute).toBeCloseTo(0.8);
    expect(plucks({ zone: 'chord', scratch: true, accent: false, down: true })[0].mute).toBe(1);
    expect(plucks({ zone: 'two', scratch: false, accent: false, down: true }).length).toBe(2);
    expect(plucks({ zone: 'one', scratch: false, accent: true, down: true })).toEqual([{ wire: 0, delay: 0, force: 1, mute: 0 }]);
  });
});

describe('the loop pedal keeps whole bars', () => {
  const at = (...beats: number[]) => beats.map((beat) => ({ beat }));
  it('keeps nothing before anything is played', () => {
    expect(keeping([], 5)).toBeUndefined();
  });
  it('keeps up to the last bar played in, playing it through first if it is the bar it is pressed in', () => {
    expect(keeping(at(0, 1, 2, 3, 4, 5, 6, 7), 8.3)).toEqual({ from: 0, to: 2 });
    expect(keeping(at(0, 1, 2, 3, 4, 5), 5.5)).toEqual({ from: 0, to: 2 });
    // Played up to a bar line and then stopped: the bar it is pressed in is left out, so the loop has no empty bar.
    expect(keeping(at(4, 5, 6, 7), 9.5)).toEqual({ from: 1, to: 2 });
  });
  it('leaves out bars of silence after a riff, and the riff before a whole bar of rest', () => {
    expect(keeping(at(0, 2, 4, 6), 17)).toEqual({ from: 0, to: 2 });
    expect(keeping(at(0, 1, 12, 13), 14)).toEqual({ from: 3, to: 4 });
  });
  it('keeps the last two of three bars, and the last four of more', () => {
    expect(keeping(at(0, 4, 8), 8.5)).toEqual({ from: 1, to: 3 });
    expect(keeping(at(0, 4, 8, 12, 16, 20), 20.5)).toEqual({ from: 2, to: 6 });
  });
  it('cuts what it was keeping down to the bars played in, when the hand let go early', () => {
    expect(trim(at(0, 1, 2, 3, 4), 0, 4)).toEqual({ from: 0, to: 2 });
    expect(trim(at(4, 5), 0, 2)).toEqual({ from: 1, to: 2 });
    expect(trim(at(), 0, 2)).toBeUndefined();
  });
  it('plays a loop round and round from where it begins', () => {
    const s = (beat: number): Stroke => ({ beat, socket: 0, zone: 'chug', scratch: false, accent: false, down: true, per: 2, s: 0.05 });
    const loop = { start: 0, beats: 4, begin: 8, strokes: [s(0), s(2.5)] };
    expect(due(loop, 0, 16).map((x) => x.beat)).toEqual([8, 10.5, 12, 14.5, 16]);
    expect(due(loop, 12, 13).map((x) => x.beat)).toEqual([]);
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
const tune = (string: number, pitch: number): WireEvent => ({ type: 'tune', string, pitch, x: 0.3 });
let id = 0;
const pluck = (string: number, time: number, mute = 0, force = 0.7, source = 0): WireEvent => ({ type: 'pluck', id: ++id, string, time, force, at: 0.12, mute, source });
/** Harmonic 0 takes the magnet off. */
const magnet = (string: number, harmonic: number, source: number): WireEvent => ({ type: 'magnet', string, harmonic, id: source, source });
const chord = (strings: number[], pitch: number) => strings.map((s, k): [number, WireEvent] => [0, tune(s, pitch + [0, 7, 12][k])]);
const stroke = (strings: number[], time: number, mute = 0, source = 0) => strings.map((s, k): [number, WireEvent] => [0, pluck(s, time + k * 0.006, mute, 0.7, source)]);
function cents(x: Float32Array, from: number, len: number, f: number) {
  let [best, most] = [0, 0];
  for (let c = -30; c <= 30; c++) {
    const m = mag(x, from * SR, len * SR, f * 2 ** (c / 1200));
    if (m > most) [best, most] = [c, m];
  }
  return best;
}
/** The opening as it plays: an E5 riff of eighths, a chug on every one and the chord now and then, and a magnet's drone. */
const LIVE = [0, 1, 2];
const LOOP = [LOOPED(0), LOOPED(1), LOOPED(2)];
const OPENING: [number, WireEvent][] = [...chord(LIVE, 40), ...chord(LOOP, 40), [0, magnet(0, 2, 3)]];
for (let k = 0; k < 24; k++) OPENING.push(...stroke(LOOP, 0.2 + k * 0.3125, k % 4 === 3 ? 0 : 0.8, 2));

describe('the wire engine', () => {
  it('plucks in tune from low to high', () => {
    for (const p of [33, 50, 74, 96]) {
      const own = render(1.5, [[0, tune(0, p)], [0, pluck(0, 0.05)]], { drive: 0 }).layers[LAYERS];
      expect(Math.abs(cents(own, 0.3, 1, hz(p)))).toBeLessThanOrEqual(3);
    }
  }, 30000);

  it('a chug is gone in a tenth of a second, a scratch sooner, an open stroke rings on', () => {
    const after = (mute: number) => {
      const own = render(1.5, [...chord(LIVE, 40), ...stroke(LIVE, 0.2, mute)], { space: 0 }).layers[LAYERS];
      return [db(rms(own, Math.round(0.21 * SR), Math.round(0.23 * SR))), db(rms(own, Math.round(0.35 * SR), Math.round(0.4 * SR)))];
    };
    const [open, chug, scratch] = [after(0), after(0.8), after(1)];
    expect(open[1]).toBeGreaterThan(open[0] - 10);
    expect(chug[1]).toBeLessThan(chug[0] - 40);
    expect(scratch[1]).toBeLessThan(scratch[0] - 35);
    // A chug still has its punch.
    expect(chug[0]).toBeGreaterThan(open[0] - 12);
  }, 30000);

  it('picked fast on one wire, each stroke is heard as its own: the pick stops the string before it strikes again', () => {
    const ev: [number, WireEvent][] = [[0, tune(0, 40)]];
    // Sixteenths at 96 a minute.
    const [{ mute }] = plucks({ zone: 'one', scratch: false, accent: false, down: true, per: 4 });
    for (let k = 0; k < 12; k++) ev.push([0, pluck(0, 0.2 + k * 0.15625, mute, 0.62)]);
    const own = render(2.2, ev, { space: 0 }).layers[LAYERS];
    // Just before each stroke against the loudest just after it.
    const dips: number[] = [];
    for (let k = 4; k < 11; k++) {
      const t = 0.2 + k * 0.15625;
      const peak = rms(own, Math.round((t + 0.003) * SR), Math.round((t + 0.02) * SR));
      const before = rms(own, Math.round((t - 0.012) * SR), Math.round((t - 0.001) * SR));
      dips.push(db(peak) - db(before));
    }
    expect(Math.min(...dips)).toBeGreaterThan(3);
  }, 30000);

  it('a magnet sings the harmonic of its node', () => {
    for (const n of [1, 2, 3]) {
      const own = render(4, [[0, tune(0, 38)], [0, magnet(0, n, 2)]], { drive: 0 }).layers[LAYERS + 2];
      const at = (k: number) => db(mag(own, 3.2 * SR, 0.5 * SR, hz(38) * k));
      expect(db(rms(own, 3 * SR, 4 * SR - 128))).toBeGreaterThan(-55);
      if (n > 1) expect(at(n) - at(1)).toBeGreaterThan(30);
    }
  }, 30000);

  it('a magnet keeps singing through the strokes that still the wire under it', () => {
    const ev: [number, WireEvent][] = [...chord(LIVE, 40), [0, magnet(0, 2, 2)], ...stroke(LIVE, 2, 0.8), ...stroke(LIVE, 2.3, 0.8)];
    const own = render(4, ev, { drive: 0 }).layers[LAYERS + 2];
    expect(db(rms(own, 3 * SR, 3.5 * SR))).toBeGreaterThan(-55);
  }, 30000);

  it('plays the opening clean, under the ceiling, and about as loud as Beads', () => {
    const { L, R, e } = render(8, OPENING);
    expect(finite(L) && finite(R)).toBe(true);
    expect(Math.max(top(L), top(R))).toBeLessThan(1);
    const b = new BeadsEngine(SR, REVERB);
    const n = 8 * SR;
    const [BL, BR] = [new Float32Array(n), new Float32Array(n)];
    let k = 0;
    for (let t = 0; t < 8; t += 0.25) b.send({ type: 'hit', id: ++k, time: t, pitch: [62, 65, 69, 72, 74][k % 5], material: 1, speed: 0.6, length: 0.5, x: 0.5 });
    for (let i = 0; i < n; i += 128) b.process(BL.subarray(i, i + 128), BR.subarray(i, i + 128));
    const ours = db(rms(L, 2 * SR) + rms(R, 2 * SR));
    const theirs = db(rms(BL, 2 * SR) + rms(BR, 2 * SR));
    expect(Math.abs(ours - theirs)).toBeLessThan(6);
    expect(e.inside.singing).toBe(1);
  }, 30000);

  it('stays bounded with drive and feedback all the way up', () => {
    const ev: [number, WireEvent][] = [...OPENING, ...stroke(LIVE, 4)];
    const { L, R } = render(10, ev, { drive: 1, feedback: 1, space: 1, volume: 1 });
    expect(finite(L) && finite(R)).toBe(true);
    expect(Math.max(top(L), top(R))).toBeLessThan(1);
    expect(rms(L, 8.5 * SR)).toBeLessThan(rms(L, 4 * SR, 5 * SR) * 1.5);
  }, 30000);

  it('cancel forgets strokes that have not played yet, and only those of its source', () => {
    const ev: [number, WireEvent][] = [...chord(LIVE, 40), ...chord(LOOP, 40), ...stroke(LIVE, 1, 0, 0), ...stroke(LOOP, 1, 0, 2), [0.5, { type: 'cancel', source: 0 }]];
    const { layers } = render(1.6, ev, { space: 0 });
    const part = (x: Float32Array) => db(rms(x, Math.round(1.1 * SR), Math.round(1.5 * SR)));
    expect(part(layers[LAYERS])).toBeLessThan(-100);
    expect(part(layers[LAYERS + 2])).toBeGreaterThan(-60);
  }, 30000);

  it('damping, letting go of the magnets and panic all bring it to silence', () => {
    const quiet = (ev: [number, WireEvent][]) => {
      const { L } = render(5, [...chord(LIVE, 40), [0, magnet(0, 1, 2)], ...stroke(LIVE, 0.5), ...ev], { space: 0 });
      return db(rms(L, 4.5 * SR));
    };
    expect(quiet([[2, { type: 'panic' }]])).toBeLessThan(-80);
    expect(quiet([[2, magnet(0, 0, 2)], ...LIVE.map((string): [number, WireEvent] => [2, { type: 'damp', string, on: true }])])).toBeLessThan(-70);
  }, 30000);
});
