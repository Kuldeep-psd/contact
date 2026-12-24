import { readFileSync } from 'node:fs';
import { EXTRAS, extras, HOME, REAL, recorded } from '../src/gears/extras';
import { expect, test } from 'vitest';
import { BeadsEngine } from '../src/beads/engine';
import type { BeadsEvent } from '../src/beads/events';
import { GearsEngine } from '../src/gears/engine';
import { KINDS, KITS, SOUNDS, type GearsEvent, type GearsParams, type Kit } from '../src/gears/events';
import { force } from '../src/gears/kits';
import { apart, cellsFor, closed, compact, fineOf, LARGEST, layout, linksAt, nearest as nearestPlace, onward, PITCH, places, type Cell, type Cluster, type Item } from '../src/gears/cluster';
import { HALF, LEAN, boss, lifted, partAt, shorter, ticker, turned } from '../src/gears/float';
import { chord, feeling, first, HATS, named, offered, rung, sounds, steps, title } from '../src/gears/notes';
import { pans } from '../src/gears/pan';
import { snapped, START } from '../src/gears/start';
import { angleOf, aside, BAR, grown, MOST, nearest, place, SIZES, slotAt, Train, weight, whole } from '../src/gears/train';
import { Noise } from '../src/synth/effects';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { edges, SPREAD } from '../src/gears/stamps';
import { SCALES } from '../src/panel';
import { Tuning } from '../src/tuning';
import { db, mag, REVERB, rms, SR } from './helpers';

type Timed = [number, GearsEvent];
const [KICK, SNARE, HAT, CLAP, RIM, SHAKER, BASS, KEYS, , BELL] = SOUNDS.map((_, i) => i);
let ids = 0;
const hit = (time: number, sound: number, more: object = {}): GearsEvent => ({ type: 'hit', id: ++ids, time, sound, pitch: 0, vel: 0.8, length: 0.2, x: 0.5, ...more });
const top = (x: Float32Array) => x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
const own = (layers: Float32Array[], source: number) => layers[LAYERS + source];
const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

/** Renders seconds of audio, sending each event at its time. */
function render(seconds: number, events: Timed[], params: Partial<GearsParams> = {}) {
  const e = new GearsEngine(SR, REVERB);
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

/** The opening, as the page would send it, at one beat a second unless told otherwise. */
function opening(seconds: number, bpm = 60, swing = 0.56) {
  const train = new Train();
  train.swing = swing;
  const settings = { key: 'D', scale: 'minor pentatonic', temperament: 'equal' as const };
  const [bass, keys] = [new Tuning({ ...settings, octave: 1 }), new Tuning({ ...settings, octave: 3 })];
  for (const s of START) train.add(KINDS.indexOf(s.kind), s.size, snapped(s.teeth, s.size), 0);
  const events: Timed[] = [];
  const at = (beat: number) => (beat * 60) / bpm;
  train.due((seconds * bpm) / 60, (g, k, beat) => {
    const s = START[train.gears.indexOf(g)];
    const x = train.gears.indexOf(g) / (START.length - 1);
    for (const { sound, pitch } of sounds(s.kind, 0, bass, keys))
      events.push([Math.max(0, at(beat) - 0.15), hit(at(beat), sound, { pitch, vel: weight(s.size, k), length: at(train.gap(g, k)), x, source: g.kind + 2 })]);
  });
  return events;
}

// ---- The mechanism ----

const at16 = SIZES.indexOf(16);

test('a gear plays as many evenly spaced hits a bar as it has teeth, from the downbeat', () => {
  const train = new Train();
  const g = train.add(0, 16, 0, 0)!;
  for (const [size, teeth] of SIZES.entries()) {
    train.resize(g, size);
    const beats = train.teeth(g, -0.001, BAR - 0.001).map((t) => t.beat);
    expect(beats).toHaveLength(teeth);
    beats.forEach((b, k) => expect(b).toBeCloseTo((k * BAR) / teeth, 9));
  }
  // Bar after bar, the same.
  train.resize(g, SIZES.indexOf(4));
  expect(train.teeth(g, 7.5, 16.5).map((t) => t.beat)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16]);
});

test('swing makes every second sixteenth late, and nothing else', () => {
  const s = 0.6;
  // The second sixteenth of each eighth moves from half the eighth to 60% of it.
  for (let k = 0; k < 16; k++) expect(place(16, k, s) * BAR).toBeCloseTo(k % 2 ? (k - 1) * 0.25 + 0.5 * s : k * 0.25, 9);
  for (const teeth of [12, 8, 6, 4, 3, 2]) for (let k = 0; k < teeth; k++) expect(place(teeth, k, s)).toBe(k / teeth);
  const train = new Train();
  train.swing = s;
  const g = train.add(0, 16, 0, 0)!;
  expect(train.teeth(g, -0.01, 0.99).map((t) => +t.beat.toFixed(6))).toEqual([0, 0.3, 0.5, 0.8]);
  // A tooth is found where it now is, however it swings.
  expect(nearest(16, 0.3 / BAR, s)).toBe(1);
  expect(nearest(16, 0.26 / BAR, 0.5)).toBe(1);
  expect(nearest(16, 3.99 / BAR, 0.5)).toBe(0);
});

test('a snapped tooth is a rest, and comes back when put back', () => {
  const train = new Train();
  const g = train.add(0, 8, 0, 0)!;
  train.snap(g, 3);
  expect(whole(g, 3)).toBe(false);
  expect(train.teeth(g, -0.01, 3.99).map((t) => t.k)).toEqual([0, 1, 2, 4, 5, 6, 7]);
  // The gap it leaves is how long the one before it may ring.
  expect(train.gap(g, 2)).toBe(1);
  expect(train.snap(g, 3)).toBe(true);
  expect(train.teeth(g, -0.01, 3.99)).toHaveLength(8);
  // A stroke sets each tooth as the first: one already so is left alone.
  expect(train.set(g, 5, false)).toBe(true);
  expect(train.set(g, 5, false)).toBe(false);
  // A gear with one tooth rings for the whole bar.
  train.resize(g, SIZES.indexOf(4));
  g.snapped[g.size] = 0b1110;
  expect(train.gap(g, 0)).toBe(BAR);
  // A chord gives way to one on another gear, but not to one on a stopped gear, nor to one struck with it.
  const [one, two] = [0, 0].map(() => train.add(KINDS.indexOf('keys'), 2, 0b10, 0)!);
  expect(train.rings(one, 0)).toBe(BAR);
  two.snapped[two.size] = 0b01;
  expect([train.rings(one, 0), train.rings(two, 1)]).toEqual([BAR / 2, BAR / 2]);
  two.held = true;
  expect(train.rings(one, 0)).toBe(BAR);
});

test('a gear can play in every other bar, and what it rings for knows it', () => {
  const train = new Train();
  const one = train.add(5, 2, 0b10, -1e-9)!;
  const two = train.add(5, 2, 0b10, -1e-9)!;
  one.bars = 1;
  two.bars = 2;
  const heard: [number, number][] = [];
  train.due(16 - 1e-6, (g, _k, beat) => heard.push([train.gears.indexOf(g), Math.round(beat)]));
  expect(heard).toEqual([[0, 0], [0, 8], [1, 4], [1, 12]]);
  expect(train.gap(one, 0)).toBe(2 * BAR);
  expect(train.rings(one, 0, 0)).toBe(BAR);
  one.snapped[one.size] = 0;
  expect([train.gap(one, 0), train.gap(one, 1)]).toEqual([BAR / 2, BAR * 1.5]);
});

test('the ticker meets every tooth that sounds, and none in a bar the gear sits out', () => {
  for (const teeth of SIZES) for (const swing of [0.5, 0.66]) for (const bars of [1, 2]) {
    const train = new Train();
    const g = train.add(6, teeth, 0, -1e-9)!;
    [g.bars, train.swing] = [bars, swing];
    for (let bar = 0; bar < 4; bar++) for (let k = 0; k < teeth; k++) {
      const at = bar + place(teeth, k, swing);
      const sounds = train.teeth(g, at * BAR - 1e-6, at * BAR + 1e-6).length;
      expect(aside(g, at, swing, 0.15), `${teeth} teeth, bar ${bar}, tooth ${k}`).toBeCloseTo(1 - sounds, 9);
    }
  }
});

test('the pack is there, each of it in range and none of it silent', () => {
  const pack = extras(48000);
  expect(pack).toHaveLength(EXTRAS.length);
  for (const [i, bit] of pack.entries()) {
    if (REAL[EXTRAS[i]]) {
      expect(bit).toHaveLength(0);
      continue;
    }
    const most = top(bit);
    expect(bit.every(Number.isFinite), EXTRAS[i]).toBe(true);
    expect(most, EXTRAS[i]).toBeGreaterThan(0.4);
    expect(most, EXTRAS[i]).toBeLessThanOrEqual(1.0001);
    expect(Math.abs(bit.at(-1)!)).toBeLessThan(0.02);
  }
  for (const name of [...Object.keys(HOME), ...Object.keys(REAL)]) expect(EXTRAS).toContain(name);
});

test('the recordings lie end to end over the whole of their file, and play once they are there', () => {
  // How long a FLAC file is, is in its first block: a rate of 20 bits, and at the end of the same eight bytes 36 bits of samples.
  const head = readFileSync('src/gears/extras.flac').readBigUInt64BE(18);
  const seconds = Number(head & 0xfffffffffn) / Number(head >> 44n);
  let at = 0;
  for (const [from, long] of Object.values(REAL).map((r) => r!)) {
    expect(from).toBeCloseTo(at, 9);
    at = from + long;
  }
  expect(seconds).toBeCloseTo(at, 2);
  const all = Float32Array.from({ length: Math.round(at * SR) }, (_, i) => 0.5 * Math.sin(i / 10));
  expect(recorded(all, 'Uhh', SR)).toHaveLength(Math.round(0.54 * SR));
  const engine = new GearsEngine(SR, REVERB);
  const heard = () => {
    engine.send(hit(engine.time, SOUNDS.indexOf('extra'), { bit: EXTRAS.indexOf('Uhh'), source: 2 }));
    const [l, r] = [new Float32Array(SR / 5 - (SR / 5) % 128), new Float32Array(SR / 5 - (SR / 5) % 128)];
    engine.process(l, r);
    engine.time += l.length / SR;
    return top(l);
  };
  expect(heard()).toBeLessThan(1e-6);
  engine.send({ type: 'pack', data: all });
  expect(heard()).toBeGreaterThan(0.05);
});

test('a gear made bigger or smaller keeps its groove, and is as it was when it comes back to a size', () => {
  // Coarser: a tooth stays where one was. Finer: one between two is there only if both were.
  expect(grown(4, snapped([1, 3], 4), 8)).toBe(snapped([2, 6], 8));
  expect(grown(8, 0, 16)).toBe(0);
  expect(grown(16, snapped([0, 7, 10], 16), 4)).toBe(snapped([0], 4));
  expect(grown(4, snapped([0, 1], 4), 8)).toBe(snapped([0, 1, 2], 8));
  const train = new Train();
  const g = train.add(0, 16, snapped([0, 7, 10], 16), 0)!;
  train.resize(g, SIZES.indexOf(4));
  expect(train.teeth(g, -0.01, 3.99).map((t) => t.beat)).toEqual([0]);
  train.snap(g, 2);
  train.resize(g, at16);
  expect(train.teeth(g, -0.01, 3.99).map((t) => t.k)).toEqual([0, 7, 10]);
  // And the four it had, it has again.
  train.resize(g, SIZES.indexOf(4));
  expect(train.teeth(g, -0.01, 3.99).map((t) => t.beat)).toEqual([0, 2]);
});

test('resizing a gear changes the beat from that moment, on the grid', () => {
  const train = new Train();
  const g = train.add(0, 4, 0, 0)!;
  const heard: number[] = [];
  const play = (to: number) => train.due(to, (_, __, beat) => heard.push(beat));
  play(2.15);
  // Changed in the middle of beat two: what was sent ahead is taken back and sent again.
  train.resize(g, at16);
  train.again(1.6, g);
  play(4);
  expect(heard).toEqual([1, 2, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4].filter((b, i) => i < 2 || b > 1.6));
  expect(heard.slice(2)[0]).toBe(1.75);
});

test('a gear stopped is silent while its teeth are changed, and started it comes back in at once, in time', () => {
  const train = new Train();
  const g = train.add(0, 8, 0, 0)!;
  const heard: number[] = [];
  const play = (to: number) => train.due(to, (_, __, beat) => heard.push(beat));
  play(1.2);
  train.stop(g);
  play(2.6);
  // Edited while stopped: the and of one and of three snapped off.
  train.set(g, 1, false);
  train.set(g, 5, false);
  play(3);
  // Started in the middle of the bar, it plays from the next tooth, where it would have been had it never stopped.
  expect(train.start(g, 3.1)).toBe(3.1);
  train.again(3.1, g);
  play(8.1);
  expect(heard).toEqual([0.5, 1, 3.5, 4, 5, 5.5, 6, 7, 7.5, 8]);
});

test('a tooth put back on a stopped gear is heard at once, and one snapped off, or on a turning gear, is not', () => {
  const train = new Train();
  const g = train.add(0, 4, snapped([0], 4), 0)!;
  train.set(g, 2, true);
  expect(train.preview(g, 2)).toBe(false);
  train.stop(g);
  train.set(g, 1, true);
  expect(train.preview(g, 1)).toBe(true);
  train.set(g, 0, false);
  expect(train.preview(g, 0)).toBe(false);
});

test('a gear put on mid-bar comes in at once, in time', () => {
  const train = new Train();
  train.add(0, 4, 0, 0);
  const g = train.add(1, 4, 0, 5.3, 0, 5.3)!;
  const heard: number[] = [];
  train.due(9.5, (gear, _, beat) => gear === g && heard.push(beat));
  expect(heard).toEqual([6, 7, 8, 9]);
});

test('while the tickers are off nothing is sent, and back on the next tooth sounds where it would have been', () => {
  const train = new Train();
  train.add(0, 4, 0, 0);
  const heard: number[] = [];
  const play = (_g: unknown, _k: number, beat: number) => heard.push(beat);
  train.due(1.5, play);
  // Off for a bar and a bit, in which the gears go on round.
  train.skip(6.3);
  train.due(8.5, play);
  expect(heard).toEqual([1, 7, 8]);
  expect(train.turns(8)).toBeCloseTo(8 / BAR, 9);
});

test('the train holds sixteen gears, two or more of a kind among them, and no more', () => {
  const train = new Train();
  for (let i = 0; i < MOST; i++) expect(train.add(i % 3, 8, 0, 0)).toBeDefined();
  expect(MOST).toBe(16);
  expect(train.add(0, 8, 0, 0)).toBeUndefined();
  expect(train.gears).toHaveLength(16);
  train.remove(train.gears[3]);
  expect(train.add(5, 2, 0, 0)?.kind).toBe(5);
});

// ---- The cluster ----

const WIDE = { x: 56, y: 112, w: 1808, h: 830 };
const TALL = { x: 6, y: 66, w: 378, h: 600 };
const FRAME = { x: 0, y: 0, w: 1920, h: 1012 };
const STAGES = [[WIDE, 1], [TALL, 0.36]] as const;
const RADII = [96, 108, 120, 136, 152, 172, 192];
const of = (radii: number[]): Item[] => radii.map((r) => ({ r }));
/** Gears of sizes picked by a fixed sequence, the same every run. */
let seed = 7;
const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const any = () => RADII[Math.floor(next() * RADII.length)];
const AROUND: Cell[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const beside = (a: Cell, b: Cell) => AROUND.some(([q, r]) => a[0] + q === b[0] && a[1] + r === b[1]);
/** Cells that grow anyhow, as somebody might add gears. */
function grow(n: number) {
  const cells: Cell[] = [[0, 0]];
  while (cells.length < n) {
    const [[q, r], [a, b]] = [cells[Math.floor(next() * cells.length)], AROUND[Math.floor(next() * 6)]];
    if (!cells.some((c) => c[0] === q + a && c[1] === r + b)) cells.push([q + a, r + b]);
  }
  return cells;
}
const MIXES = [...Array.from({ length: 160 }, (_, i) => Array.from({ length: 1 + (i % 16) }, any)), ...Array.from({ length: 48 }, (_, i) => Array.from({ length: 1 + (i % 16) }, () => (next() < 0.5 ? 96 : 192))), Array(16).fill(192), Array(16).fill(96), [192, 120, 152, 192, 96]].map(of);
const GROWN = Array.from({ length: 160 }, (_, i) => {
  const cells = grow(2 + (i % 15));
  return cells.map((cell) => ({ r: any(), cell }));
});
const far = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);
const kept = (items: Item[], c: Cluster): Item[] => items.map(({ r }, i) => ({ r, cell: c.cells[i] }));

/** Checks all that must hold of any cluster: one whole, every link meshed, nothing on anything else. */
function sound(items: Item[], c: Cluster) {
  const name = JSON.stringify(items);
  const { gears, links, cells } = c;
  expect(gears.map((g) => g.r)).toEqual(items.map((i) => i.r));
  expect(new Set(cells.map(String)).size, name).toBe(items.length);
  const on = new Set([0]);
  for (let n = 0; n < items.length; n++) for (const l of links) if (on.has(l.a) || on.has(l.b)) on.add(l.a).add(l.b);
  expect(on.size, name).toBe(Math.max(1, items.length));
  const wheels = links.map((l) => {
    expect(beside(cells[l.a], cells[l.b]), name).toBe(true);
    const [A, B] = [gears[l.a], gears[l.b]];
    const [pa, pb] = [A.r - PITCH, B.r - PITCH];
    const [ra, rb] = [pa * l.lam, pb * l.lam];
    // Centre to centre is the two pitch radii, on both sides, to a tenth of a unit.
    expect(Math.abs(far(l, A) - pa - ra), name).toBeLessThan(0.1);
    expect(Math.abs(far(l, B) - pb - rb), name).toBeLessThan(0.1);
    // Whole teeth, the same size as those of the gear each wheel meshes.
    for (const n of l.n) expect(Number.isInteger(n) && n >= 10).toBe(true);
    expect(ra / l.n[0]).toBeCloseTo(pa / fineOf(A.r), 9);
    expect(rb / l.n[1]).toBeCloseTo(pb / fineOf(B.r), 9);
    // Both gears turn equally fast: one drives a wheel, and the other on its axle drives the other gear.
    expect((fineOf(A.r) / l.n[0]) * (l.n[1] / fineOf(B.r))).toBeCloseTo(1, 12);
    return { ...l, r: Math.max(ra, rb) };
  });
  gears.forEach((g, i) => {
    for (const o of gears.slice(i + 1)) expect(far(g, o), name).toBeGreaterThan(g.r + o.r + 13);
    for (const l of wheels) if (l.a !== i && l.b !== i) expect(far(g, l), `${name} gear ${i} link ${l.a} ${l.b}`).toBeGreaterThan(g.r + l.r);
  });
  wheels.forEach((l, i) => {
    for (const o of wheels.slice(i + 1)) expect(far(l, o), name).toBeGreaterThan(l.r + o.r + 3);
  });
}

test('one to sixteen gears of any sizes stand together, meshed, with nothing on anything else, centred and inside the frame', () => {
  for (const [area, unit] of STAGES)
    for (const items of [...MIXES, ...GROWN]) {
      const c = layout(items, area, unit, MOST);
      sound(items, c);
      const b = c.bounds;
      expect(b.x).toBeGreaterThanOrEqual(area.x - 1e-6);
      expect(b.y).toBeGreaterThanOrEqual(area.y - 1e-6);
      expect(b.x + b.w).toBeLessThanOrEqual(area.x + area.w + 1e-6);
      expect(b.y + b.h).toBeLessThanOrEqual(area.y + area.h + 1e-6);
      expect(b.x + b.w / 2).toBeCloseTo(area.x + area.w / 2, 6);
      expect(b.y + b.h / 2).toBeCloseTo(area.y + area.h / 2, 6);
    }
  // One gear is as big as anything is drawn, and sixteen are not tiny.
  expect(layout(of([120]), WIDE, 1, MOST).k).toBe(LARGEST);
  expect(layout(of(Array(16).fill(152)), WIDE, 1, MOST).k).toBeGreaterThan(0.75);
}, 30000);

test('gears of one size stand at exactly sixty degrees, and every triangle of them is closed', () => {
  for (const r of RADII)
    for (const cells of [undefined, grow(16)]) {
      const items = Array.from({ length: 16 }, (_, i) => ({ r, cell: cells?.[i] }));
      const c = layout(items, WIDE, 1, MOST);
      let pairs = 0;
      c.cells.forEach((a, i) => c.cells.slice(i + 1).forEach((b) => (pairs += +beside(a, b))));
      expect(c.links).toHaveLength(pairs);
      for (const l of c.links) {
        const [A, B] = [c.gears[l.a], c.gears[l.b]];
        const sixths = (Math.atan2(B.y - A.y, B.x - A.x) / Math.PI) * 3;
        expect(Math.abs(sixths - Math.round(sixths))).toBeLessThan(1e-6);
      }
    }
  // Seven are a flower: one in the middle, and six round it.
  const c = layout(of(Array(7).fill(136)), WIDE, 1, MOST);
  expect(c.links.filter((l) => l.a === 0 || l.b === 0)).toHaveLength(6);
});

test('three gears round a nook are all joined to each other, whatever their sizes, and stand level', () => {
  let open = 0;
  for (const a of RADII)
    for (const b of RADII)
      for (const r of RADII) {
        const items: Item[] = [{ r: a, cell: [0, 0] }, { r: b, cell: [1, 0] }, { r, cell: [0, 1] }];
        const c = layout(items, WIDE, 1, MOST);
        sound(items, c);
        open += +(c.links.length < 3);
        if (a === b) expect(Math.abs(c.gears[0].y - c.gears[1].y)).toBeLessThan(0.5);
      }
  expect(open).toBe(0);
  // And in any cluster, most neighbours are.
  let [linked, all] = [0, 0];
  for (const items of MIXES) {
    const c = layout(items, WIDE, 1, MOST);
    linked += c.links.length;
    c.cells.forEach((a, i) => c.cells.slice(i + 1).forEach((b) => (all += +beside(a, b))));
  }
  expect(linked / all).toBeGreaterThan(0.75);
});

test('the same gears always fall the same way, and one more leaves the rest in their cells', () => {
  const items = MIXES[11];
  const a = layout(items, WIDE, 1, MOST);
  for (let i = 0; i < 80; i++) layout(of([96 + i]), WIDE, 1);
  const b = layout(items, WIDE, 1, MOST);
  expect(b).not.toBe(a);
  expect(b).toEqual(a);
  const more = layout([...kept(items, a), { r: 96 }], WIDE, 1, MOST);
  expect(more.cells.slice(0, -1)).toEqual(a.cells);
  // Left to itself, a gear takes a nook, where it touches two or more.
  for (const m of MIXES.filter((m) => m.length > 2)) {
    const cells = cellsFor(m, WIDE);
    cells.slice(2).forEach((c, i) => expect(cells.slice(0, i + 2).filter((o) => beside(o, c)).length).toBeGreaterThan(1));
  }
  // Wide on a wide stage, tall on a tall one.
  const shape = (area: typeof WIDE, unit: number) => (({ w, h }) => w / h)(layout(of(Array(16).fill(136)), area, unit, MOST).bounds);
  expect(shape(WIDE, 1)).toBeGreaterThan(1.5);
  expect(shape(TALL, 0.36)).toBeLessThan(1);
});

test('gears stay in the cells a file gives them, and one whose cell makes no sense is put in another', () => {
  for (const items of GROWN) expect(cellsFor(items, WIDE)).toEqual(items.map((i) => i.cell));
  for (const items of MIXES) expect(layout(kept(items, layout(items, WIDE, 1, MOST)), WIDE, 1, MOST).cells).toEqual(layout(items, WIDE, 1, MOST).cells);
  const bad = [
    [[0, 0], [0, 0], [0, 0]],
    [[0, 0], [0.5, 0], [NaN, 1], [Infinity, 0], [1e300, 0]],
    [[0, 0], [1], 'no', { 0: 1, 1: 0 }, null, [0, 1, 2]],
    [[0, 0], [1, 0], [40, 7], [-9, 3], [500, 500]],
    [['0', '0'], [[], []], undefined],
  ];
  for (const cells of bad) {
    const items = cells.map((cell) => ({ r: any(), cell: cell as unknown as Cell }));
    sound(items, layout(items, WIDE, 1, MOST));
  }
  // Those that make sense stay; one far off comes in to the nearest side.
  const cells = cellsFor([{ r: 96, cell: [0, 0] }, { r: 96, cell: [1, 0] }, { r: 96, cell: [40, 0] }], WIDE);
  expect(cells).toEqual([[0, 0], [1, 0], [2, 0]]);
  expect(layout([], WIDE, 1, MOST)).toMatchObject({ at: [], x: WIDE.x + WIDE.w / 2, y: WIDE.y + WIDE.h / 2 });
});

test('the gap a gear leaves is closed, and nothing moves when one comes off the edge', () => {
  const pairs = (cells: Cell[]) => cells.reduce((n, c, i) => n + cells.slice(0, i).filter((o) => beside(o, c)).length, 0);
  // Three left in a bend become a triangle; four round an empty middle fill it.
  expect(pairs(closed([[1, 0], [0, 1], [-1, 1]], [0, 0]))).toBe(3);
  expect(pairs(closed([[1, 0], [0, 1], [-1, 1], [-1, 0]], [0, 0]))).toBe(5);
  const ring: Cell[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
  expect(closed(ring, [0, 0])).toContainEqual([0, 0]);
  const rest: Cell[] = [[0, 0], ...ring.slice(1)];
  expect(closed(rest, ring[0])).toEqual(rest);
  for (const items of GROWN)
    for (const gone of items.keys()) {
      const left = items.filter((_, i) => i !== gone).map((o) => o.cell!);
      const now = closed(left, items[gone].cell!);
      expect(new Set(now.map(String)).size).toBe(left.length);
      if (now !== left) expect(pairs(now)).toBeGreaterThan(pairs(left));
      // None is left with a hole all the way round where it was.
      expect([[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]].every(([a, b]) => now.some((c) => c[0] === items[gone].cell![0] + a && c[1] === items[gone].cell![1] + b)) && !now.some((c) => String(c) === String(items[gone].cell))).toBe(false);
    }
});

test('those left with their cells stay in them, unless some are cut off, which move in', () => {
  for (const items of GROWN.slice(0, 60))
    for (const gone of items.keys()) {
      const left = items.filter((_, i) => i !== gone);
      const c = layout(left, WIDE, 1, MOST);
      sound(left, c);
      const groups = left.map((_, from) => {
        const on = [from];
        for (const i of on) left.forEach((o, j) => !on.includes(j) && beside(left[i].cell, o.cell) && on.push(j));
        return on;
      });
      const main = groups.reduce((a, g) => (g.length > a.length ? g : a), []);
      for (const i of main) if (cellsFor(left, WIDE)[i] !== undefined) expect(cellsFor(left, WIDE)[i]).toEqual(left[i].cell);
    }
}, 30000);

test('sizing a gear keeps every gear in its cell, and the scale and that gear held still', () => {
  for (const items of MIXES.filter((m) => m.length > 1 && m.length < 10).slice(0, 40)) {
    const c = layout(items, WIDE, 1, MOST);
    for (const i of items.keys()) {
      const grown = kept(items, c).map((g, j) => (j === i ? { ...g, r: 192 } : g));
      const held = layout(grown, WIDE, 1, MOST, { k: c.k, i, ...c.at[i] });
      sound(grown, held);
      expect(held.k).toBeLessThanOrEqual(c.k);
      if (held.k < c.k) expect(Math.min(held.bounds.x - WIDE.x, held.bounds.y - WIDE.y, WIDE.x + WIDE.w - held.bounds.x - held.bounds.w, WIDE.y + WIDE.h - held.bounds.y - held.bounds.h)).toBeCloseTo(-40, 6);
      expect(far(held.at[i], c.at[i])).toBeLessThan(1e-6);
    }
  }
});

test('the outline stands in the free place nearest a hand, in a nook before beside one gear, and a gear put there meshes with those it showed', () => {
  const two = layout([{ r: 120, cell: [0, 0] }, { r: 120, cell: [1, 0] }], WIDE, 1, MOST);
  const all = places(two, 96, FRAME);
  // Eight cells round a pair: above and below, between the two, it meets both.
  expect(all).toHaveLength(8);
  const nooks = all.filter((p) => p.beside === 2);
  expect(nooks.map((p) => String(p.cell)).sort()).toEqual(['0,1', '1,-1']);
  for (const p of nooks) expect(linksAt(two, p).map((l) => l.a)).toEqual([0, 1]);
  const on = (p: { x: number; y: number }) => [two.x + p.x * two.s, two.y + p.y * two.s] as const;
  for (const p of all) expect(nearestPlace(two, all, ...on(p), 210)).toBe(p);
  // Half way between a nook and a place beside one gear, the nook.
  const [nook, side] = [nooks[0], all.filter((p) => p.beside === 1).sort((a, b) => far(a, nooks[0]) - far(b, nooks[0]))[0]];
  expect(nearestPlace(two, all, ...on({ x: (nook.x + side.x) / 2, y: (nook.y + side.y) / 2 }), 210)).toBe(nook);
  expect(nearestPlace(two, all, 5, 5, 210)).toBeUndefined();
  // The arrow keys go from one to the next, and stop at the last.
  const right = onward(all, nooks[0], 1, 0)!;
  expect(right.x).toBeGreaterThan(nooks[0].x);
  expect(onward(all, all.reduce((a, p) => (p.x > a.x ? p : a)), 1, 0)).toBeUndefined();
  expect(compact(two, all, WIDE)!.beside).toBe(2);
  for (const items of GROWN.filter((m) => m.length < MOST).slice(0, 40)) {
    const c = layout(items, WIDE, 1, MOST);
    for (const p of places(c, 96, FRAME)) {
      for (const g of c.gears) expect(far(g, p)).toBeGreaterThan(g.r + p.r);
      const links = linksAt(c, p);
      const then = layout([...kept(items, c), { r: 96, cell: p.cell }], WIDE, 1, MOST);
      if (links.length) expect(then.cells.at(-1)).toEqual(p.cell);
      // The rest keep every link they had.
      if (links.length) for (const l of c.links) expect(then.links.some((o) => o.a === l.a && o.b === l.b)).toBe(true);
      expect(then.links.filter((l) => l.b === items.length).map((l) => l.a)).toEqual(links.map((l) => l.a));
    }
  }
});

test('a gear put on anywhere beside the opening joins every gear it touches, whatever it is, and nothing there comes apart', () => {
  const items = of([192, 120, 152, 192, 96]);
  const c = layout(items, WIDE, 1, MOST);
  const all = places(c, 96, FRAME);
  expect(all.length).toBeGreaterThan(8);
  for (const p of all)
    for (const r of RADII.slice(0, 5)) {
      const then = layout([...kept(items, c), { r, cell: p.cell }], WIDE, 1, MOST);
      expect(then.cells).toEqual([...c.cells, p.cell]);
      let pairs = 0;
      then.cells.forEach((a, i) => then.cells.slice(i + 1).forEach((b) => (pairs += +beside(a, b))));
      expect(then.links).toHaveLength(pairs);
    }
});

test('where the next gear may stand is brought whole into view, and moves nothing if it is', () => {
  const items = of([192, 120, 152, 192, 96]);
  const c = layout(items, WIDE, 1, MOST);
  const [inside, below] = [{ x: 0, y: 0, r: 96 }, { x: 0, y: 900, r: 152 }];
  expect(layout(items, WIDE, 1, MOST, undefined, [inside]).at).toEqual(c.at);
  const to = layout(items, WIDE, 1, MOST, undefined, [below]);
  expect(to.y + (below.y + below.r) * to.s).toBeLessThanOrEqual(WIDE.y + WIDE.h + 1e-6);
  expect(to.y + Math.min(...to.gears.map((g) => g.y - g.r)) * to.s).toBeGreaterThanOrEqual(WIDE.y - 1e-6);
});

test('every gear sounds as far to the left or right as it did when they stood in rows', () => {
  expect(pans([192, 120, 152, 192, 96], MOST, false).map((x) => +x.toFixed(4)).slice(0, 5)).toEqual([0.3519, 0.5168, 0.6649, 0.3855, 0.5404]);
  expect(pans([], MOST, true)).toHaveLength(1);
});

test('laying out is quick, and looking for a place far quicker than a frame', () => {
  const items = of(Array.from({ length: 16 }, (_, i) => RADII[i % 7]));
  const time = (n: number, run: (i: number) => void) => {
    const from = performance.now();
    for (let i = 0; i < n; i++) run(i);
    return (performance.now() - from) / n;
  };
  expect(time(20, (i) => layout(items, { ...WIDE, x: i }, 1, MOST))).toBeLessThan(60);
  const c = layout(items.slice(1), WIDE, 1, MOST);
  expect(time(20, () => places(c, 96, FRAME))).toBeLessThan(60);
  const all = places(c, 96, FRAME);
  expect(time(500, (i) => nearestPlace(c, all, (i * 97) % 1920, (i * 61) % 1012, 210))).toBeLessThan(1);
});

test('at the moment a tooth plays, it is at the place its gear is struck, wherever round it that is', () => {
  const train = new Train();
  train.swing = 0.6;
  train.origin = 3.7;
  for (const teeth of SIZES) {
    const g = train.add(0, teeth, 0, 0)!;
    for (const strike of [0, 1 / 6, -0.31, 0.5])
      for (const { k, beat } of train.teeth(g, 7, 7 + BAR)) {
        // Drawn turned as far as the drive, and on by the way to its link.
        const off = angleOf(teeth, k, train.turns(beat) + strike, train.swing) - strike;
        expect(off - Math.round(off)).toBeCloseTo(0, 9);
      }
    train.remove(g);
  }
});

test('the tooth drawn in a direction is the one a press there changes, for every size, with swing or without', () => {
  for (const swing of [0.5, 0.56, 0.66])
    for (const teeth of SIZES)
      for (const turn of [0, 1, 2.25, -0.4, 7.83])
        for (let k = 0; k < teeth; k++) {
          const a = angleOf(teeth, k, turn, swing);
          expect(a).toBeGreaterThanOrEqual(0);
          expect(a).toBeLessThan(1);
          expect(slotAt(teeth, turn, a, swing)).toBe(k);
          // A little to either side is still that tooth.
          expect(slotAt(teeth, turn, a + 0.2 / 16, swing)).toBe(k);
          expect(slotAt(teeth, turn, a - 0.2 / 16, swing)).toBe(k);
        }
  // Stopped on a bar line, the first tooth is at the top, and the gear turns clockwise: the second beat is on the left.
  expect(angleOf(4, 0, 3, 0.5)).toBe(0);
  expect(angleOf(4, 1, 3, 0.5)).toBe(0.75);
});

test('a stopped gear lifts off its axle bigger and higher, and is pressed where it is drawn', () => {
  const area = { x: 0, y: 0, w: 1920, h: 1012 };
  const home = { x: 600, y: 500, r: 120, u: 1 };
  // Down, it is where it sat.
  expect(lifted([home], [0], area)[0]).toEqual(home);
  // Up, a quarter bigger, parts and all, and a little higher, over its axle.
  const [up] = lifted([home], [1], area);
  expect(up.r).toBeCloseTo(150, 9);
  expect(up.u).toBeCloseTo(1.25, 9);
  expect(up.x).toBe(600);
  expect(up.y).toBeLessThan(500);
  // Half its growth goes up, so its foot stays near the shaft.
  expect(up.y + up.r - (home.y + home.r)).toBeLessThan(0.15 * home.r);
  // A press is taken where it is drawn: past where its teeth were, but inside where they are now, is a tooth.
  const y = home.y - 135;
  expect(partAt(home, 600, y, 16, true)).toBe('edge');
  expect(partAt(up, 600, y, 16, true)).toBe('tooth');
  // Just outside its teeth now is its edge; in its middle, its hub, and right from there out, its teeth.
  expect(partAt(up, 600, up.y - up.r - 8, 16, true)).toBe('edge');
  expect(partAt(up, 600, up.y + 5, 16, true)).toBe('body');
  expect(partAt(up, 600, up.y + boss(up.r, up.u) - 2, 16, true)).toBe('body');
  expect(partAt(up, 600, up.y + boss(up.r, up.u) + 2, 16, true)).toBe('tooth');
  expect(partAt(up, 600, up.y - up.r - 60, 16, true)).toBeUndefined();
  // Turning, a gear is one target.
  expect(partAt(home, 600, 500 - 100, 16, false)).toBe('body');
});

test('gears lifted together keep apart and inside the frame, and many are lifted less', () => {
  const area = { x: 0, y: 0, w: 1000, h: 600 };
  // Neighbours on a shaft, 40 apart at their tips, and one against the edge of the frame.
  const homes = [{ x: 140, y: 300, r: 120, u: 1 }, { x: 400, y: 300, r: 120, u: 1 }, { x: 860, y: 460, r: 136, u: 1 }];
  const two = lifted(homes, [1, 1, 0], area);
  expect(Math.hypot(two[1].x - two[0].x, two[1].y - two[0].y)).toBeGreaterThanOrEqual(two[0].r + two[1].r);
  for (const s of two.slice(0, 2)) {
    expect(s.x - s.r).toBeGreaterThanOrEqual(0);
    expect(s.y - s.r).toBeGreaterThanOrEqual(0);
  }
  // One not lifted is left alone.
  expect(two[2]).toEqual(homes[2]);
  const all = lifted(homes, [1, 1, 1], area);
  expect(all[2].x + all[2].r).toBeLessThanOrEqual(1000);
  expect(all[2].y + all[2].r).toBeLessThanOrEqual(600);
  expect(all[0].r).toBeLessThan(two[0].r);
  // Part way up, part way bigger.
  expect(lifted([homes[1]], [0.5], area)[0].r).toBeCloseTo(135, 9);
});

test('a step stops at the ends of what there is', () => {
  expect(turned(0, 1, -5, 5)).toBe(1);
  expect(turned(4, 3, -5, 5)).toBe(5);
  expect(turned(-4, -3, -5, 5)).toBe(-5);
  expect(turned(2, 0.4, 0, 2)).toBe(2);
  expect(turned(1, -0.6, 0, 2)).toBe(0);
});

test('a ticker is touched as a tooth sounds, rides it, slips off and comes to rest', () => {
  const at = (past: number) => ticker(27, 9, past, 320, 1);
  // At rest until it is touched, within a few units, or hundredths of a second, of the tooth being there.
  expect(at(-HALF)).toBe(LEAN);
  expect(at(-5)).toBe(LEAN);
  expect(at(0)).toBeGreaterThan(LEAN);
  // Pushed further the further the tooth goes, and let go before the tooth has gone by.
  expect(at(8)).toBeGreaterThan(at(0));
  expect(at(12)).toBeGreaterThan(at(8));
  expect(at(20)).toBeLessThan(at(12));
  // It swings past where it rests, and is at rest again within a sixteenth at any tempo there is.
  expect(Math.min(...Array.from({ length: 60 }, (_, i) => at(12 + i)))).toBeLessThan(LEAN);
  expect(at(12 + 320 * 0.3)).toBeCloseTo(LEAN, 2);
  // A tooth that passes right over its pin is no trouble, nor is one standing still.
  expect(Number.isFinite(ticker(24, -9, 3, 320, 1))).toBe(true);
  expect(ticker(27, 9, 40, 0, 1)).toBe(LEAN);
});

test('on a gear with few teeth they stop short of the axle of any link beside it', () => {
  const radii = [96, 108, 120, 136, 152, 172, 192];
  SIZES.forEach((teeth, i) => {
    if (teeth > 4) return expect(shorter(teeth)).toBe(0);
    const pitch = radii[i] - PITCH;
    // The smallest link there is to each size of gear: how far its axle is from the teeth's tips.
    const room = radii.map((r) => pitch * (apart(radii[i], r) / (pitch + r - PITCH) - 1) - PITCH + shorter(teeth));
    expect(Math.min(...room), `${teeth} teeth`).toBeGreaterThan(0);
  });
});

test('an engraved letter is kept as how far each point is from its edge', () => {
  // A bar four wide, in the middle of a strip.
  const [w, h] = [30, 9];
  const kept = edges(Array.from({ length: w * h }, (_, i) => (i % w >= 13 && i % w < 17 ? 255 : 0)), w, h);
  const at = (x: number) => ((kept[4 * w + x] - 127.5) / 127.5) * SPREAD;
  expect([13, 14, 15, 16].map((x) => Math.round(at(x)))).toEqual([1, 2, 2, 1]);
  expect([12, 10, 17, 20].map((x) => Math.round(at(x)))).toEqual([-1, -3, -1, -4]);
  expect(at(0)).toBeCloseTo(-SPREAD, 5);
});

test('with note names hidden, every note and chord of a scale has a word of its own, short enough for a hub', () => {
  for (const scale of SCALES) for (const key of ['C', 'F#', 'Bb']) {
    const tuning = new Tuning({ key, scale, octave: 3, temperament: 'equal' });
    for (const kind of ['bass', 'keys'] as const) {
      const [low, high] = steps(kind, tuning, tuning);
      const words = Array.from({ length: high - low + 1 }, (_, i) => feeling(kind, low + i, tuning));
      expect(new Set(words).size, `${kind} ${scale}`).toBe(words.length);
      for (const w of words) expect(w).toMatch(/^[A-Z][a-z]{2,6}$/);
    }
  }
  const tuning = new Tuning({ key: 'D', scale: 'minor pentatonic', octave: 1, temperament: 'equal' });
  expect([-5, 0, 5].map((s) => feeling('bass', s, tuning))).toEqual(['Floor', 'Home', 'Sky']);
});

// ---- Notes ----

test('the 808 and the keys are stepped through the scale, and Perc through its sounds', () => {
  const t = (octave: number) => new Tuning({ key: 'D', scale: 'minor pentatonic', octave, temperament: 'equal' });
  const [bass, keys] = [t(1), t(3)];
  // The 808 starts on the root, with an octave either side; the keys on the i chord.
  expect(sounds('bass', 0, bass, keys)[0].pitch).toBe(38);
  expect(sounds('bass', 1, bass, keys)[0].pitch).toBe(41);
  expect(sounds('bass', -1, bass, keys)[0].pitch).toBe(36);
  expect(steps('bass', bass, keys)).toEqual([-5, 5]);
  expect(sounds('bass', 99, bass, keys)[0].pitch).toBe(50);
  expect(title('bass', 2, bass, keys, true)).toBe('808 G2');
  expect(title('bass', 2, bass, keys, false)).toBe('808');
  expect(sounds('keys', 0, bass, keys).map((s) => s.pitch)).toEqual(chord(keys, 0));
  expect(sounds('keys', 3, bass, keys).map((s) => s.pitch)).toEqual(chord(keys, 3));
  expect(steps('keys', bass, keys)).toEqual([0, 4]);
  expect([0, 1, 2].map((i) => title('perc', i, bass, keys, false))).toEqual(['Perc', 'Perc', 'Perc']);
  expect([0, 1, 2].map((i) => sounds('perc', i, bass, keys)[0].sound)).toEqual([CLAP, RIM, SHAKER]);
  expect(sounds('perc', 1, bass, keys)[0].sound).toBe(RIM);
  expect(steps('kick', bass, keys)).toEqual([0, 0]);
});

test('no gear has more to choose from than fits in a row: each a different sound it can make, lowest first, with home among the notes', () => {
  for (const scale of SCALES) for (const key of ['C', 'F#', 'Bb']) {
    const at = (octave: number) => new Tuning({ key, scale, octave, temperament: 'equal' });
    const [bass, keys] = [at(1), at(3)];
    for (const kind of KINDS) {
      const all = offered(kind, bass, keys);
      const [low, high] = steps(kind, bass, keys);
      expect(all.length, `${kind} ${scale}`).toBeLessThanOrEqual(7);
      expect(all).toEqual([...new Set(all)].sort((a, b) => a - b));
      expect(all[0]).toBeGreaterThanOrEqual(low);
      expect(all.at(-1)).toBeLessThanOrEqual(high);
      expect(all, 'what a new one starts on').toContain(first(kind));
    }
    expect(offered('bass', bass, keys)).toHaveLength(7);
    expect(offered('bass', bass, keys)[0], 'the root an octave down').toBe(-bass.size);
  }
  const minor = new Tuning({ key: 'A', scale: 'minor', octave: 1, temperament: 'equal' });
  expect(offered('bass', minor, minor)).toEqual([-7, -3, -1, 0, 2, 3, 4]);
});

test('the beats are struck hardest and what comes between them softer', () => {
  expect(weight(16, 0)).toBe(1);
  expect(weight(16, 4)).toBeLessThan(1);
  expect(weight(16, 2)).toBeLessThan(weight(16, 4));
  expect(weight(16, 1)).toBeLessThan(weight(16, 2));
  expect(weight(12, 3)).toBe(weight(16, 4));
});

test('the opening is a boom bap beat: kick on one and around three, snare on two and four, hats on the eighths, the 808 under the kick', () => {
  const train = new Train();
  train.swing = 0.56;
  for (const s of START) train.add(KINDS.indexOf(s.kind), s.size, snapped(s.teeth, s.size), 0);
  expect(START.map((s) => s.kind)).toEqual(['kick', 'snare', 'hat', 'bass', 'keys']);
  const of = (kind: string) => train.teeth(train.gears[START.findIndex((s) => s.kind === kind)], -0.01, 3.99).map((t) => +t.beat.toFixed(3));
  expect(of('kick')).toEqual([0, 1.78, 2.5]);
  expect(of('snare')).toEqual([1, 3]);
  expect(of('hat')).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
  expect(of('bass')).toEqual(of('kick'));
  expect(of('keys')).toEqual([0, 2]);
});

test('chords are voiced as lo-fi players voice them, in any scale', () => {
  const t = (scale: string) => new Tuning({ key: 'D', scale, octave: 3, temperament: 'equal' });
  expect(named(chord(t('minor'), 0))).toBe('Dm9no5');
  expect(chord(t('minor'), 0)).toEqual([50, 53, 60, 64]);
  expect(named(chord(t('major'), 3))).toBe('Gmaj9no5');
  expect(named(chord(t('minor pentatonic'), 0))).toBe('Dm7add11');
  for (const scale of ['whole tone', 'hirajoshi', 'chromatic', 'in-sen']) for (let i = 0; i < 6; i++) expect(chord(t(scale), i).length).toBeGreaterThanOrEqual(3);
});

// ---- The sound ----

test('a hit sounds at its very sample, wherever in a block, and one that is late sounds at once', () => {
  const start = (time: number, sent = 0) => own(render(0.4, [[sent, hit(time, SNARE, { source: 3 })]]).layers, 3).findIndex((v) => v !== 0);
  for (const n of [4800, 4801, 4815, 4816, 4927, 9599]) expect(Math.abs(start(n / SR) - n)).toBeLessThanOrEqual(1);
  expect(start(0.05, 0.2) - 0.2 * SR).toBeLessThan(130);
});

function cents(x: Float32Array, from: number, len: number, f: number) {
  let [best, most] = [0, 0];
  for (let c = -30; c <= 30; c++) {
    const m = mag(x, from * SR, len * SR, f * 2 ** (c / 1200));
    if (m > most) [best, most] = [c, m];
  }
  return Math.abs(best);
}

test.each([26, 31, 38])('the 808 at MIDI %i settles in tune after its drop, and the next note slides to its own', (pitch) => {
  const { layers } = render(2, [[0, hit(0, BASS, { pitch, length: 0.9 })], [0, hit(1, BASS, { pitch: pitch + 5, length: 0.9 })]], { space: 0 });
  expect(cents(layers[3], 0.25, 0.6, hz(pitch))).toBeLessThanOrEqual(3);
  expect(cents(layers[3], 1.25, 0.6, hz(pitch + 5))).toBeLessThanOrEqual(3);
});

test('the keys play in tune', () => {
  const { layers } = render(1.5, [[0, hit(0, KEYS, { pitch: 57, length: 2 })]], { space: 0 });
  expect(cents(layers[3], 0.2, 0.8, 440)).toBeLessThanOrEqual(3);
});

test('every sound starts without a click and ends in silence', () => {
  for (const kit of KITS.keys()) for (let sound = 0; sound < SOUNDS.length; sound++) {
    const { layers, e } = render(4, [[0, hit(0.1, sound, { pitch: sound === BASS ? 33 : sound === KEYS ? 60 : sound === BELL ? 66 : 0, length: 0.5, source: 2, kit, bit: 1 })]], { space: 0 });
    const x = own(layers, 2);
    // Nothing before it, and it rises from next to nothing.
    expect(top(x.slice(0, 0.1 * SR))).toBe(0);
    expect(top(x.slice(0.1 * SR, 0.1 * SR + 1)) / top(x), SOUNDS[sound]).toBeLessThan(0.15);
    expect(top(x)).toBeGreaterThan(0.005);
    expect(e.voices.some((v) => v.active)).toBe(false);
  }
}, 30000);

test('a hit starts at its own level wherever in a block it falls, and an 808 that slides does not jump', () => {
  for (let sound = 0; sound < SOUNDS.length; sound++) {
    const peak = (n: number) => top(own(render(0.5, [[0, hit(n / SR, sound, { pitch: sound === BASS ? 38 : sound === KEYS ? 62 : sound === BELL ? 66 : 0, length: 0.4, source: 2, bit: 1 })]], { space: 0 }).layers, 2));
    // Noise differs a little from one start to another.
    expect(Math.abs(db(peak(0) / peak(100))), SOUNDS[sound]).toBeLessThan(1.5);
  }
  const slid = own(render(1, [[0, hit(0, BASS, { pitch: 38, length: 1, source: 2 })], [0, hit(0.5, BASS, { pitch: 43, length: 1, source: 2 })]], { space: 0 }).layers, 2);
  expect(top(slid.slice(0.5 * SR, 0.5 * SR + 128))).toBeLessThan(top(slid.slice(0.3 * SR, 0.5 * SR)) * 1.5);
});

test('a hat stays open as long as the gap after it, and the next one closes it', () => {
  const tail = (length: number) => rms(render(1, [[0, hit(0, HAT, { length })]], { space: 0 }).layers[2], 0.15 * SR, 0.3 * SR);
  expect(db(tail(2)) - db(tail(0.15))).toBeGreaterThan(20);
  const choked = render(1, [[0, hit(0, HAT, { length: 2, source: 2 })], [0, hit(0.2, HAT, { length: 0.1, source: 2 })]], { space: 0 });
  expect(db(rms(choked.layers[2], 0.35 * SR, 0.5 * SR))).toBeLessThan(db(tail(2)) - 20);
});

test('a hat stays shut, rings open or rolls as it is set, and left to itself rings as long as the gap after it', () => {
  const at = (way: string, gap: number, teeth: number) => rung(HATS.indexOf(way), gap, teeth, 0.5);
  expect(at('Auto', 2, 8)).toEqual({ length: 1 });
  expect(at('Closed', 2, 8)).toEqual({ length: 0 });
  expect(at('Open', 0.25, 16).length).toBeGreaterThan(0.5);
  // Four strikes fill a sixteenth or an eighth, and on a gear with few teeth they are a quick burst.
  expect([16, 8, 4, 2].map((teeth) => at('Roll', 1, teeth).roll! * 2)).toEqual([1 / 16, 1 / 8, 1 / 8, 1 / 8]);
  const x = render(0.5, [[0, hit(0, HAT, { length: 0, roll: 0.06 })]], { space: 0 }).layers[2];
  const about = (ms: number) => rms(x, Math.round(ms * SR / 1000), Math.round((ms + 10) * SR / 1000));
  for (const ms of [60, 120, 180]) expect(about(ms + 1)).toBeGreaterThan(about(ms - 11) * 1.3);
  expect(about(400)).toBeLessThan(1e-4);
});

test('another hat on the same tooth leaves a roll to finish, and a sliding 808 never drops out', () => {
  const roll = hit(0, HAT, { length: 0, roll: 0.06, source: 4 }), shut = hit(0, HAT, { length: 0, source: 4 });
  for (const both of [[roll, shut], [shut, roll]]) {
    const x = render(0.4, both.map((h) => [0, h] as Timed), { space: 0 }).layers[2];
    for (const ms of [61, 121, 181]) expect(rms(x, Math.round((ms * SR) / 1000), Math.round(((ms + 10) * SR) / 1000))).toBeGreaterThan(1e-3);
  }
  for (const kit of KITS.keys()) {
    // Off the start of a chunk, where the gap was.
    const x = own(render(0.6, [[0, hit(0, BASS, { pitch: 30, length: 1, source: 6, kit })], [0, hit(0.3 + 9 / SR, BASS, { pitch: 38, length: 1, source: 6, kit })]], { space: 0 }).layers, 6);
    let still = 0, most = 0;
    for (let i = Math.round(0.29 * SR); i < 0.31 * SR; i++) most = Math.max(most, (still = x[i] === 0 ? still + 1 : 0));
    expect(most).toBeLessThan(3);
  }
});

test('Heavy plays one bell to a chord, evens its drums out, and its 808 is heard on small speakers and steps back for the kick', () => {
  const t = (octave: number) => new Tuning({ key: 'F#', scale: 'minor', octave, temperament: 'equal' });
  expect(sounds('keys', 2, t(1), t(3), 'heavy').map((s) => s.pitch)).toEqual([sounds('keys', 2, t(1), t(3))[0].pitch + 12]);
  expect(title('keys', 2, t(1), t(3), true, 'heavy')).toMatch(/^Keys A\d$/);
  for (const w of [1, 0.9, 0.78, 0.62]) {
    expect(force('classic', 'kick', w)).toBe(w);
    expect(force('heavy', 'kick', w)).toBeCloseTo(Math.max(w, 0.9), 9);
  }
  const HEAVY = KITS.indexOf('heavy');
  const low = (kit: number, kick = false) => own(render(0.6, [[0, hit(0, BASS, { pitch: 30, length: 1, source: 6, kit })], ...(kick ? [[0, hit(0.3, KICK, { source: 2, kit })] as Timed] : [])], { space: 0 }).layers, 6);
  const highs = (x: Float32Array) => [7, 9, 11].reduce((a, k) => a + mag(x, 0.1 * SR, 0.2 * SR, hz(30) * k), 0);
  expect(db(highs(low(HEAVY)) / highs(low(0)))).toBeGreaterThan(6);
  const under = (kit: number) => db(rms(low(kit, true), 0.31 * SR, 0.36 * SR) / rms(low(kit), 0.31 * SR, 0.36 * SR));
  expect(under(0)).toBeCloseTo(0, 9);
  expect(under(HEAVY)).toBeLessThan(-3);
});

test('the bells and the pack are tuned with everything else', () => {
  const up = (sound: number, pitch: number, bend: number) => own(render(0.5, [[0, hit(0, sound, { pitch, bit: 1, length: 0.4, source: 2 })]], { space: 0, bend }).layers, 2);
  for (const [sound, pitch] of [[BELL, 66], [SOUNDS.indexOf('extra'), 0]]) {
    const [bent, higher] = [up(sound, pitch, 5), up(sound, pitch + 5, 0)];
    expect(top(bent.map((x, i) => x - higher[i])), SOUNDS[sound]).toBeLessThan(1e-3);
  }
});

test('Crunchy stops a chord at the seventh and cuts it short, and Dark holds three notes that rise slowly', () => {
  const t = (octave: number) => new Tuning({ key: 'A', scale: 'minor', octave, temperament: 'equal' });
  expect([undefined, 'crunchy', 'dark'].map((kit) => sounds('keys', 0, t(1), t(3), kit as Kit).length)).toEqual([4, 4, 3]);
  const at = (kit: Kit, from: number, to: number) => rms(own(render(1.4, [[0, hit(0, KEYS, { pitch: 57, length: 1, source: 7, kit: KITS.indexOf(kit) })]], { space: 0 }).layers, 7), from * SR, to * SR);
  expect(at('crunchy', 0.45, 0.6)).toBeLessThan(at('crunchy', 0.1, 0.25) / 30);
  expect(at('dark', 0, 0.05)).toBeLessThan(at('dark', 0.4, 0.6) / 3);
});

test('the opening is about as loud as Beads, and nothing is lost to the limiter', () => {
  const { L, R, layers } = render(10, opening(10, 90));
  const [from, to] = [2 * SR, 10 * SR];
  const loud = db(Math.hypot(rms(L, from, to), rms(R, from, to)) / Math.SQRT2);
  // What Beads' own test plays: a full beat of eight streams.
  const beads = new BeadsEngine(SR, REVERB);
  const n = 10 * SR;
  const [bl, br] = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < 64 * 3; i++) {
    const s = (i * 3 + (i >> 4)) % 8;
    beads.send({ type: 'hit', id: i, time: 0.1 + Math.floor(i / 3) / 8, pitch: [36, 43, 48, 55, 60, 67, 72, 79][s], material: [0, 0, 0, 1, 1, 1, 2, 2][s], speed: [0.85, 0.6, 0.4][i % 3], length: 0.5, x: s / 7, source: s + 2 } as BeadsEvent);
  }
  for (let i = 0; i < n; i += 128) beads.process(bl.subarray(i, i + 128), br.subarray(i, i + 128));
  const theirs = db(Math.hypot(rms(bl, 2 * SR, 8 * SR), rms(br, 2 * SR, 8 * SR)) / Math.SQRT2);
  console.log(`gears ${loud.toFixed(1)} dB, beads ${theirs.toFixed(1)} dB, peak ${db(Math.max(top(L), top(R))).toFixed(1)} dB`, ['kick', 'snare', 'hats', 'tonal', 'room'].map((name, k) => `${name} ${db(rms(layers[k], from, to)).toFixed(1)}`).join(', '));
  expect(Math.abs(loud - theirs)).toBeLessThan(3);
  expect(Math.max(top(L), top(R))).toBeLessThan(0.9);
  for (const x of [L, R]) expect(x.every(Number.isFinite)).toBe(true);
  const [mix, sum] = [L.map((v, i) => (v + R[i]) / 2), L.map((_, i) => layers.slice(0, LAYERS).reduce((a, x) => a + x[i], 0) * 1.35)];
  expect(db(rms(sum, from, to)) - db(rms(mix, from, to))).toBeLessThan(5.5);
}, 30000);

test('every source has a layer with nobody else in it, and a level and cancel act on it alone', () => {
  const events: Timed[] = [[0, hit(0.1, KICK, { source: 2 })], [0, hit(0.1, CLAP, { source: 3 })], [0, hit(0.5, KEYS, { pitch: 60, source: 4 })], [0, hit(0.6, RIM, { source: 2 })], [0.3, { type: 'level', source: 3, level: 0 }], [0.3, { type: 'cancel', source: 2 }]];
  const { layers } = render(1.5, events);
  // The kick that had begun rings on, the rim that had not is gone.
  const alone = own(render(1.5, [events[0]]).layers, 2);
  expect(Math.abs(db(rms(own(layers, 2), 0.6 * SR, 0.7 * SR)) - db(rms(alone, 0.6 * SR, 0.7 * SR)))).toBeLessThan(0.5);
  expect(top(own(layers, 3).slice(0.95 * SR))).toBe(0);
  expect(top(own(layers, 4))).toBeGreaterThan(0.005);
  for (const s of [0, 1, 5, 6, 7, 8, 9]) expect(top(own(layers, s))).toBe(0);
});

test('a cancel from a time on keeps what comes before it, so a hit already on its way is not heard twice', () => {
  const { layers } = render(1, [[0, hit(0.2, RIM, { source: 2 })], [0, hit(0.6, RIM, { source: 2 })], [0.1, { type: 'cancel', source: 2, after: 0.25 }]], { space: 0 });
  const x = own(layers, 2);
  expect(top(x.slice(0.2 * SR, 0.3 * SR))).toBeGreaterThan(0.01);
  expect(top(x.slice(0.55 * SR))).toBe(0);
});

test('a key let go stops its 808 and its chord, and a panic silences everything within 0.1 s', () => {
  const held = render(2, [[0, hit(0, BASS, { id: 900, pitch: 33, length: 30 })], [0, hit(0, KEYS, { id: 901, pitch: 60, length: 30 })], [0.5, { type: 'damp', id: 900 }], [0.5, { type: 'damp', id: 901 }]], { space: 0 });
  expect(top(held.L.slice(1 * SR)) / top(held.L)).toBeLessThan(0.005);
  const played: Timed[] = [...Array.from({ length: 200 }, (_, i): Timed => [0, hit(i / 100, i % 8, { pitch: i % 8 === BASS ? 30 : i % 8 === KEYS ? 64 : 0, source: i % SOURCES, length: 1 })]), [1, { type: 'panic' }]];
  const { L, e } = render(2, played, { space: 1 });
  expect(top(L.slice(1.1 * SR))).toBeLessThan(1e-6);
  expect(e.voices.some((v) => v.active)).toBe(false);
});

test('half a minute of anything at all stays finite and below the ceiling', () => {
  const noise = new Noise(5);
  const u = () => noise.next() * 0.5 + 0.5;
  const e = new GearsEngine(SR, REVERB);
  const [l, r] = [new Float32Array(128), new Float32Array(128)];
  let peak = 0;
  for (let i = 0; i < 30 * SR; i += 128) {
    if (u() < 0.3) e.send(hit(e.time + u() * 0.3, Math.floor(u() * SOUNDS.length), { pitch: u() * 60 + 20, vel: u(), length: u() * 3, x: u(), kit: Math.floor(u() * KITS.length), roll: u() < 0.3 ? u() * 0.1 : 0, source: Math.floor(u() * SOURCES) }));
    if (u() < 0.01) e.send({ type: 'params', values: { tone: u(), space: u(), volume: 1, bend: u() * 4 - 2 } });
    if (u() < 0.005) e.send({ type: 'cancel', source: Math.floor(u() * SOURCES) });
    if (u() < 0.0005) e.send({ type: 'panic' });
    e.process(l, r);
    for (const x of [l, r]) for (const v of x) if (!((peak = Math.max(peak, Math.abs(v))) <= 0.9)) throw new Error(`${v} at ${i / SR} s`);
  }
  expect(peak).toBeGreaterThan(0.3);
}, 60000);

void [HAT, SHAKER];
