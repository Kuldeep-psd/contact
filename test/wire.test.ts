import { describe, expect, it } from 'vitest';
import { BeadsEngine } from '../src/beads/engine';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { Tempo } from '../src/tempo';
import { Tuning } from '../src/tuning';
import { WireEngine } from '../src/wire/engine';
import type { WireEvent, WireParams } from '../src/wire/events';
import { across, keepable, MOST_BEATS, phrase, strokesAlong, Strums, swept, texture, tightened, turns, type Dot } from '../src/wire/strums';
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

describe('kept strums', () => {
  // Three upright wires, 100 apart, and a hand going sideways across them.
  const wires = [0, 1, 2].map((k) => ({ ...wire(100 + 100 * k, 0, 100 + 100 * k, 400), slot: k }));
  /** A hand from x0 to x1 and back, `passes` times, each pass taking `each` seconds, at height 200. */
  const strumming = (passes: number, each: number, x0 = 40, x1 = 360): Dot[] => {
    const dots: Dot[] = [];
    for (let p = 0; p < passes; p++)
      for (let i = 0; i < 12; i++) {
        const k = i / 12;
        dots.push({ x: p % 2 ? x1 + (x0 - x1) * k : x0 + (x1 - x0) * k, y: 200 + 3 * Math.sin(i), t: (p + k) * each });
      }
    dots.push({ x: passes % 2 ? x1 : x0, y: 200, t: passes * each });
    return dots;
  };

  it('finds where a hand turned back', () => {
    expect(turns(strumming(4, 0.2)).length).toBe(4);
    expect(turns(strumming(1, 0.2)).length).toBe(1);
  });
  it('keeps a strum gone back and forth three times or more, and not a single sweep or two', () => {
    expect(keepable(strumming(1, 0.2), wires, 0.5)).toBeUndefined();
    expect(keepable(strumming(2, 0.2), wires, 0.5)).toBeUndefined();
    const kept = keepable(strumming(4, 0.2), wires, 0.5)!;
    // Along the way it went, from the end it began at.
    expect(kept.ax).toBeCloseTo(40, 0);
    expect(kept.bx).toBeCloseTo(360, 0);
    expect(Math.abs(kept.ay - 200)).toBeLessThan(5);
    expect(kept.passes.length).toBe(4);
    expect(across(kept, wires).map((h) => h.wire.slot)).toEqual([0, 1, 2]);
  });
  it('does not keep back and forth that crosses no wire, or that stopped long before it was let go', () => {
    expect(keepable(strumming(5, 0.2, 400, 600), wires, 0.5)).toBeUndefined();
    expect(keepable(strumming(5, 0.2), wires, 0.5, 5)).toBeUndefined();
  });

  // At 120 bpm: a beat is half a second.
  const beatOf = (t: number) => t * 2;
  /** Every wire a kept strum strikes from beat `from` to `to`: on which beat, and how fast. */
  const heard = (passes: Dot[][], from = 0, to = 16) => {
    const got = tightened(passes, wires, beatOf);
    const ss = new Strums();
    ss.add(wires[0], got.moves, got.start, got.beats, 0, 0, from);
    const out: { slot: number; beat: number; speed: number }[] = [];
    ss.due(to, wires, (_, w, __, beat, speed) => out.push({ slot: w.slot, beat, speed }));
    return { ...got, out };
  };
  it('keeps one sweep just as it went, round and round, and one that crossed nothing or stopped first not at all', () => {
    const got = swept(strumming(1, 0.6).map((d) => ({ ...d, t: d.t + 1 })), wires, beatOf)!;
    expect(got.beats).toBe(2);
    expect(got.start % 0.5).toBe(0);
    const ss = new Strums();
    ss.add(got, got.moves, got.start, got.beats, 0, 0, got.start - 0.01);
    const out: { slot: number; beat: number }[] = [];
    ss.due(got.start + 3.9, wires, (_, w, __, beat) => out.push({ slot: w.slot, beat: beat - got.start }));
    expect(out.map((o) => o.slot)).toEqual([0, 1, 2, 0, 1, 2]);
    // 100 units of the 320 it went in 0.6 s, at two beats a second.
    [0, 0.375, 0.75, 2, 2.375, 2.75].forEach((b, i) => expect(out[i].beat).toBeCloseTo(b, 1));
    // A slow one has as long a loop as it needs, and a very slow one is cut where the longest loop ends.
    expect(swept(strumming(1, 5), wires, beatOf)!.beats).toBe(8);
    const long = swept(strumming(1, 40), wires, beatOf)!;
    expect(long.beats).toBe(MOST_BEATS);
    expect(Math.max(...long.moves.map((m) => m.b))).toBeLessThan(MOST_BEATS);
    expect(swept(strumming(1, 0.6, 400, 600), wires, beatOf)).toBeUndefined();
    expect(swept(strumming(1, 0.6), wires, beatOf, 3)).toBeUndefined();
  });

  it('goes on strumming after a while away, or when the beat has gone back, and plays none of what it missed', () => {
    const got = swept(strumming(1, 0.6), wires, beatOf)!;
    const ss = new Strums();
    ss.add(got, got.moves, got.start, got.beats, 0, 0, got.start - 0.01);
    const count = (until: number) => { let n = 0; ss.due(until, wires, () => n++); return n; };
    expect(count(got.start + 3.9)).toBe(6);
    ss.skip(got.start + 99.5);
    expect(count(got.start + 101.9)).toBe(3);
    ss.skip(got.start + 9.5);
    expect(count(got.start + 11.9)).toBe(3);
  });

  const passesOf = (dots: Dot[]) => turns(dots).map((p) => dots.slice(p.from, p.to + 1));

  it('lands each stroke on the step of the beat the hand mostly kept, as fast as it went, round and round', () => {
    // Eighths, a little loose: 0.27 s a pass where 0.25 is an eighth.
    const dots = strumming(8, 0.27).map((d) => ({ ...d, x: d.x + 0.3, t: d.t + 0.41 }));
    const { step, beats, start, out } = heard(passesOf(dots), 0, 15.9);
    expect(step).toBe(0.5);
    expect(beats).toBe(4);
    // The first wire of every stroke falls on an eighth, exactly.
    const firsts = out.filter((_, i) => i % 3 === 0);
    for (const h of firsts) expect(Math.abs((h.beat - start) * 2 - Math.round((h.beat - start) * 2))).toBeLessThan(1e-6);
    expect(firsts.length).toBeGreaterThanOrEqual(24);
    // Each stroke still sweeps across all three, as fast as the hand: 320 units in 0.27 s, which is 0.54 of a beat.
    expect(out.length % 3).toBe(0);
    expect(out[0].speed).toBeCloseTo(320 / 0.54, -1);
    // Down and up take turns: never the same wire twice in a row at the turn.
    for (let i = 3; i < out.length; i += 3) expect(out[i].slot).toBe(out[i - 1].slot);
  });
  it('leaves out a hand slowing as it stops, so the loop never limps', () => {
    // Six quick passes on sixteenths, then two slow ones as the hand stops.
    const quick = strumming(6, 0.125);
    const slow = strumming(2, 0.6).map((d) => ({ ...d, t: d.t + 0.75 }));
    const passes = [...passesOf(quick), ...passesOf(slow)];
    const { step, beats, out } = heard(passes);
    expect(step).toBe(0.25);
    expect([1, 2]).toContain(beats);
    // Strokes no further apart than a step, all the way round.
    const firsts = out.filter((_, i) => i % 3 === 0).map((h) => h.beat);
    for (let i = 1; i < firsts.length; i++) expect(firsts[i] - firsts[i - 1]).toBeCloseTo(0.25, 6);
  });
  it('fills a loop that fell short with the same strokes, down and up in turn', () => {
    // Three passes a beat apart: a loop of four beats, the fourth stroke made like the second.
    const dots = strumming(3, 0.5);
    const { beats, out } = heard(passesOf(dots), 0, 3.9);
    expect(beats).toBe(4);
    const firsts = out.filter((_, i) => i % 3 === 0);
    expect(firsts.map((h) => h.beat)).toEqual([0, 1, 2, 3].map((b) => expect.closeTo(b, 6)));
    expect(firsts.map((h) => h.slot)).toEqual([0, 2, 0, 2]);
  });
  it('a ghost plays over every wire, harder and busier as it rises, from ringing notes to hard strums', () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const n = 6;
    const play = (tex: number, it: number) => phrase(n, tex, it, it, rand);
    for (const tex of [1, 3]) expect(new Set(play(tex, 0.7).map((x) => x.i)).size).toBe(n);
    // Over a few of its quieter phrases, too, every wire is played.
    expect(new Set([0, 1, 2, 3].flatMap(() => play(0, 0.2)).map((x) => x.i)).size).toBe(n);
    const mean = (xs: { force: number }[]) => xs.reduce((a, x) => a + x.force, 0) / xs.length;
    expect(play(3, 1).length).toBeGreaterThan(play(1, 0.5).length);
    expect(play(1, 0.5).length).toBeGreaterThan(play(0, 0.1).length);
    expect(mean(play(3, 1))).toBeGreaterThan(0.75);
    expect(mean(play(3, 1))).toBeGreaterThan(mean(play(0, 0.1)) + 0.25);
    // Every note in its two bars, on a wire there is, and in order.
    for (const tex of [0, 1, 2, 3]) {
      const p = play(tex, 0.9);
      expect(p.every((x) => x.b >= 0 && x.b < 8.2 && x.i >= 0 && x.i < n && x.force > 0 && x.force <= 1)).toBe(true);
      expect(p.every((x, k) => !k || p[k - 1].b <= x.b)).toBe(true);
    }
    // Each instrument's ghost is its own player: a rock guitarist, a singer with an acoustic, a sitar player through a raga.
    expect(texture(0.1, 1)).toBe(0);
    expect([8, 9]).toContain(texture(0.9, 1));
    expect([2, 3, 4]).toContain(texture(0.95, 0));
    expect([texture(0.1, 2), texture(0.5, 2), texture(0.9, 2)]).toEqual([5, 6, 7]);
    for (let tex = 4; tex < 10; tex++) {
      const p = play(tex, 0.8);
      expect(p.length).toBeGreaterThan(8);
      expect(p.every((x) => x.b >= 0 && x.b < 8.2 && x.i >= 0 && x.i < n && x.force > 0 && x.force <= 1)).toBe(true);
    }
    // A riff chugs, muted, on the lowest wires; a jhala keeps striking the chikari, the highest; a singer never strikes hard.
    expect(play(4, 0.6).filter((x) => x.kind === 1).every((x) => x.i <= 1)).toBe(true);
    expect(play(7, 0.9).filter((x) => x.i === n - 1).length).toBeGreaterThan(10);
    expect(Math.max(...play(9, 0.6).map((x) => x.force))).toBeLessThan(0.75);
    // With one wire, it plays that one.
    expect(phrase(1, 3, 1, 1, rand).every((x) => x.i === 0)).toBe(true);
  });

  it('makes quick strokes on the grid for a strum no hand played', () => {
    const moves = strokesAlong({ ax: 40, ay: 200, bx: 360, by: 200 }, 0.5);
    const ss = new Strums();
    ss.add({ ax: 40, ay: 200, bx: 360, by: 200 }, moves, 0, 4, 1, 0, 0);
    const beats: number[] = [];
    ss.due(4, wires, (_, w, __, beat) => w.slot === 0 && beats.push(beat));
    expect(beats.length).toBe(8);
    beats.forEach((b, k) => expect(b - 0.5 * k).toBeLessThan(0.12));
  });
  it('plays only the wires it crosses, whatever they are now', () => {
    const line = { ax: 40, ay: 200, bx: 260, by: 200 };
    const ws = wires.map((w) => ({ ...w }));
    expect(across(line, ws).map((h) => h.wire.slot)).toEqual([0, 1]);
    ws[2].ax = ws[2].bx = 250;
    expect(across(line, ws).map((h) => h.wire.slot)).toEqual([0, 1, 2]);
    ws[0].ay = ws[0].by = 600;
    ws[0].by = 900;
    expect(across(line, ws).map((h) => h.wire.slot)).toEqual([1, 2]);
  });
  it('magnets and strums share the eight parts', () => {
    const tempo = new Tempo();
    const ss = new Strums();
    const ms = new Magnets(tempo, () => ss.list);
    for (let k = 0; k < 3; k++) ss.add({ ax: 0, ay: 0, bx: 1, by: 1 }, [], 0, 4, 0, k, 0);
    const { m } = ms.add(wire(0, 0, 100, 0), 0.5, 0);
    expect(m.slot).toBe(3);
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

  it('every instrument plays a strummed chord bounded, and about as loud as the electric', () => {
    const chord = (instrument: number) => {
      const ev: [number, WireEvent][] = [[0, { type: 'params', values: { instrument } }]];
      [38, 45, 50, 57, 62, 69].forEach((pitch, k) => ev.push([0, tune(k, pitch)]));
      for (let t = 0.1; t < 6; t += 0.5) for (let k = 0; k < 6; k++) ev.push([t + k * 0.012, pluck(k, t + k * 0.012, 0.6)]);
      const { L, R } = render(7, ev);
      expect(finite(L) && finite(R)).toBe(true);
      expect(Math.max(top(L), top(R))).toBeLessThan(1);
      return db(rms(L, SR, 6 * SR) + rms(R, SR, 6 * SR));
    };
    const electric = chord(0);
    for (const k of [1, 2]) expect(Math.abs(chord(k) - electric)).toBeLessThan(4);
  }, 60000);

  it('the acoustic sounds as a plucked string in a box does, and the raga buzzes and rings, both steady in pitch', () => {
    // The first wire is the scale's root, which a raga's drone sounds: a tritone off, so the drone is not on the note measured.
    const one = (instrument: number, pitch: number, seconds = 3) =>
      render(seconds, [[0, tune(0, pitch + 6)], [0, tune(1, pitch)], [0.05, { ...pluck(1, 0.05, 0.7), at: 0.2 } as WireEvent]], { instrument, space: 0 }).L;
    const at = (x: Float32Array, t: number, f: number) => mag(x, Math.round(t * SR), Math.round(0.06 * SR), f);
    // Where its note is, in cents, now and then over two seconds.
    const drift = (x: Float32Array, f0: number) => {
      const found: number[] = [];
      for (let t = 0.15; t < 2.4; t += 0.3) {
        let best = -1;
        let c0 = 0;
        for (let c = -40; c <= 40; c += 2) {
          const m = mag(x, Math.round(t * SR), Math.round(0.12 * SR), f0 * 2 ** (c / 1200));
          if (m > best) [best, c0] = [m, c];
        }
        found.push(c0);
      }
      return Math.max(...found) - Math.min(...found);
    };
    const centre = (x: Float32Array, t: number, f0: number) => {
      const h = Array.from({ length: 24 }, (_, k) => at(x, t, f0 * (k + 1)));
      return h.reduce((a, b, k) => a + b * (k + 1), 0) / h.reduce((a, b) => a + b, 0);
    };
    // Measured after the first, quicker fall of the way it swings toward the body.
    const t60 = (x: Float32Array, f: number) => 48 / (db(at(x, 0.6, f)) - db(at(x, 1.4, f)));
    // An acoustic: partials falling away above the note, as a real pluck's do; its highs gone long before it; and steady.
    const low = one(1, 40);
    expect(db(at(low, 0.1, hz(40) * 8))).toBeLessThan(db(at(low, 0.1, hz(40))) - 8);
    // Struck in the middle it is not hollow: its octave is there. And no note is swallowed by the hum of its box.
    const middle = render(1, [[0, tune(0, 45)], [0.05, { ...pluck(0, 0.05, 1), at: 0.5 } as WireEvent]], { instrument: 1, space: 0 }).L;
    expect(db(at(middle, 0.1, hz(45) * 2))).toBeGreaterThan(db(at(middle, 0.1, hz(45))) - 12);
    // A dead stroke keeps the thump of the box: low, under the note.
    const dead = render(1, [[0, tune(0, 57)], [0.05, { ...pluck(0, 0.05, 0.7), kind: 2 } as WireEvent]], { instrument: 1, space: 0 }).L;
    expect(db(at(dead, 0.06, 101))).toBeGreaterThan(db(at(dead, 0.06, hz(57))));
    const mid = one(1, 52);
    expect(t60(mid, hz(52) * 8)).toBeLessThan(0.6 * t60(mid, hz(52)));
    expect(drift(mid, hz(52))).toBeLessThanOrEqual(6);
    // A raga string: steady in pitch, long, and buzzing brightest as it is struck, darker as it dies.
    for (const pitch of [40, 52, 64]) expect(drift(one(2, pitch), hz(pitch))).toBeLessThanOrEqual(6);
    const raga = one(2, 40, 4);
    expect(t60(raga, hz(40))).toBeGreaterThan(4);
    expect(centre(raga, 0.08, hz(40))).toBeGreaterThan(centre(raga, 1.5, hz(40)) + 1.2);
    expect(centre(raga, 0.08, hz(40))).toBeGreaterThan(centre(one(0, 40), 0.08, hz(40)) - 2);
    // Its hidden strings ring on after its own is stilled.
    const stilled = (instrument: number) => {
      const x = render(2, [[0, tune(0, 62)], [0.05, pluck(0, 0.05, 0.7)], [1, { type: 'damp', string: 0, on: true }]], { instrument, space: 0 }).L;
      return db(rms(x, Math.round(1.3 * SR), Math.round(1.6 * SR))) - db(rms(x, Math.round(0.8 * SR), SR));
    };
    expect(stilled(2)).toBeGreaterThan(stilled(0) + 8);
    for (const x of [low, mid, raga]) expect(finite(x)).toBe(true);
  }, 90000);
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
    // Or one a palm-muted chug has just struck.
    const muted = level([[0.1, { ...pluck(0, 0.1), kind: 1 } as WireEvent]]);
    expect(Math.abs(muted - level([]))).toBeLessThan(3);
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

  it('strikes four ways: a palm-muted chug dies fast, a dead scratch has almost no note, a slide glides up into it', () => {
    const struck = (kind: number, seconds = 1.5) => render(seconds, [[0, tune(0, 45)], [0.05, { ...pluck(0, 0.05, 0.8), kind } as WireEvent]], { drive: 0, space: 0 }).layers[LAYERS];
    const ring = struck(0);
    const chug = struck(1);
    const scratch = struck(2);
    const part = (x: Float32Array, a: number, b: number) => db(rms(x, Math.round(a * SR), Math.round(b * SR)));
    // As loud as it begins, a chug is gone in a few tenths of a second; an open wire rings on.
    expect(part(chug, 0.05, 0.1)).toBeGreaterThan(part(ring, 0.05, 0.1) - 12);
    expect(part(ring, 0.6, 0.8) - part(ring, 0.05, 0.1)).toBeGreaterThan(-20);
    expect(part(chug, 0.6, 0.8) - part(chug, 0.05, 0.1)).toBeLessThan(-35);
    // Dead strings: the note in it is much weaker than in a chug, for the same strike.
    const note = (x: Float32Array) => db(mag(x, Math.round(0.06 * SR), Math.round(0.08 * SR), hz(45)));
    expect(note(scratch)).toBeLessThan(note(chug) - 6);
    expect(part(scratch, 0.4, 0.6)).toBeLessThan(part(scratch, 0.05, 0.1) - 40);
    // A slide begins under the note and is on it a moment later.
    const slide = struck(3);
    expect(Math.abs(cents(slide, 0.5, 0.8, hz(45)))).toBeLessThanOrEqual(5);
    const f = (x: Float32Array, at: number) => [-200, -100, 0].map((c) => mag(x, Math.round(at * SR), Math.round(0.05 * SR), hz(45) * 2 ** (c / 1200)));
    const early = f(slide, 0.055);
    expect(early[0] + early[1]).toBeGreaterThan(early[2]);
    for (const x of [ring, chug, scratch, slide]) expect(finite(x)).toBe(true);
  }, 30000);

  it('plays the opening groove, a chug in eighths under rung strums, under the ceiling and with no wire lost', () => {
    const ev: [number, WireEvent][] = [[0, tune(0, 38)], [0, tune(1, 45)], [0, tune(2, 50)], [0, tune(3, 57)], [0, magnet(2, 1, 2)]];
    const at = (beat: number) => (beat * 60) / 72;
    for (let b = 0; b < 12; b += 0.5) {
      const down = b % 1 === 0;
      const [x, y] = down ? [0, 1] : [1, 0];
      ev.push([at(b), { ...pluck(x, at(b), down ? 0.8 : 0.56), kind: 1, source: 3 } as WireEvent], [at(b) + 0.02, { ...pluck(y, at(b) + 0.02, down ? 0.8 : 0.56), kind: 1, source: 3 } as WireEvent]);
      if (down) ev.push([at(b), { ...pluck(2, at(b), 0.7), source: 4 } as WireEvent], [at(b) + 0.015, { ...pluck(3, at(b) + 0.015, 0.7), source: 4 } as WireEvent]);
    }
    const { L, R, layers } = render(10, ev, { drive: 0.4, feedback: 0.35 });
    expect(finite(L) && finite(R)).toBe(true);
    expect(Math.max(top(L), top(R))).toBeLessThan(1);
    expect(db(rms(layers[LAYERS + 3], 4 * SR))).toBeGreaterThan(-45);
    expect(db(rms(layers[LAYERS + 4], 4 * SR))).toBeGreaterThan(-45);
    // The chug is short: between its strokes it has all but stopped.
    const chug = layers[LAYERS + 3];
    const quarter = Math.round(at(0.5) * SR);
    const start = Math.round(at(8) * SR);
    expect(db(rms(chug, start + quarter - 2400, start + quarter - 400))).toBeLessThan(db(rms(chug, start, start + 2400)) - 12);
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
