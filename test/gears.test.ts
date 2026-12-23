import { expect, test } from 'vitest';
import { BeadsEngine } from '../src/beads/engine';
import type { BeadsEvent } from '../src/beads/events';
import { GearsEngine } from '../src/gears/engine';
import { KINDS, SOUNDS, type GearsEvent, type GearsParams } from '../src/gears/events';
import { LARGEST, layout, SEAT } from '../src/gears/box';
import { boss, detentAt, detentGap, lifted, partAt, turned } from '../src/gears/float';
import { chord, degree, named, numeral, sounds, steps, title } from '../src/gears/notes';
import { snapped, START } from '../src/gears/start';
import { angleOf, BAR, count, grown, MOST, nearest, place, SIZES, slotAt, Train, weight, whole } from '../src/gears/train';
import { Noise } from '../src/synth/effects';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { Tuning } from '../src/tuning';
import { db, mag, REVERB, rms, SR } from './helpers';

type Timed = [number, GearsEvent];
const [KICK, SNARE, HAT, CLAP, RIM, SHAKER, BASS, KEYS] = SOUNDS.map((_, i) => i);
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

test('stopping the drive and starting it again goes on from where it stood', () => {
  const train = new Train();
  const g = train.add(0, 4, 0, 0)!;
  train.restart(1.5, 10);
  expect(train.origin).toBe(8.5);
  expect(train.turns(10)).toBeCloseTo(1.5 / BAR, 9);
  expect(train.teeth(g, 10, 12).map((t) => t.beat)).toEqual([10.5, 11.5]);
});

test('the box holds sixteen gears, two or more of a kind among them, and no more', () => {
  const train = new Train();
  for (let i = 0; i < MOST; i++) expect(train.add(i % 3, 8, 0, 0)).toBeDefined();
  expect(MOST).toBe(16);
  expect(train.add(0, 8, 0, 0)).toBeUndefined();
  expect(train.gears).toHaveLength(16);
  train.remove(train.gears[3]);
  expect(train.add(5, 2, 0, 0)?.kind).toBe(5);
});

// ---- The box ----

const AREA = { x: 56, y: 92, w: 1808, h: 900 };
const inside = (l: ReturnType<typeof layout>) => l.box.x >= AREA.x - 1e-6 && l.box.y >= AREA.y - 1e-6 && l.box.x + l.box.w <= AREA.x + AREA.w + 1e-6 && l.box.y + l.box.h <= AREA.y + AREA.h + 1e-6;
/** Which row an item is in, by the shaft it sits on: its axle is its radius, less what reaches below, above the shaft. */
const rowOf = (l: ReturnType<typeof layout>, i: number, r: number) => l.rows.findIndex((row) => Math.abs(l.at[i].y + (r - SEAT) * l.k - row.y) < 1e-6);

test('the box lays its gears out in order on shafts, each gear sitting on one, centred, and fills the frame', () => {
  const radii = [192, 120, 152, 192, 96, 96];
  const l = layout(radii, AREA, 1);
  expect(inside(l)).toBe(true);
  // Every gear sits on a shaft, in order, left to right along it and row after row, none over another.
  const rows = radii.map((r, i) => rowOf(l, i, r));
  expect(rows.every((r) => r >= 0)).toBe(true);
  for (let i = 1; i < radii.length; i++) {
    expect(rows[i]).toBeGreaterThanOrEqual(rows[i - 1]);
    if (rows[i] === rows[i - 1]) expect(l.at[i].x - l.at[i - 1].x).toBeGreaterThan((radii[i] + radii[i - 1]) * l.k);
  }
  expect(l.box.x + l.box.w / 2).toBeCloseTo(AREA.x + AREA.w / 2, 6);
  // The case takes most of the height there is.
  expect(l.box.h).toBeGreaterThan(AREA.h * 0.9);
  // The snare grows: the case makes room for it.
  const grown = layout(radii.map((r, i) => (i === 1 ? 192 : r)), AREA, 1);
  expect(grown.k).toBeLessThanOrEqual(l.k);
  // Held by a hand, the gear being sized keeps its place on its shaft, and nothing else changes scale.
  const row = l.rows[rows[1]];
  const held = layout(radii.map((r, i) => (i === 1 ? 192 : r)), AREA, 1, { k: l.k, rows: l.rows.length, i: 1, x: l.at[1].x, y: row.y });
  expect(held.k).toBe(l.k);
  expect(held.rows).toHaveLength(l.rows.length);
  expect(held.at[1].x).toBeCloseTo(l.at[1].x, 9);
  expect(held.rows[rowOf(held, 1, 192)].y).toBeCloseTo(row.y, 9);
});

test('a simple box is small with big gears, and a complex one takes more rows', () => {
  const one = layout([120, 96], AREA, 1);
  expect(one.rows).toHaveLength(1);
  expect(one.k).toBe(LARGEST);
  const many = layout(Array(16).fill(152), AREA, 1);
  expect(one.box.w).toBeLessThan(many.box.w);
  expect(many.rows.length).toBeGreaterThan(1);
  expect(inside(many)).toBe(true);
  // Rows keep the order, and are as even as they can be.
  const counts = many.rows.map((_, r) => many.at.filter((__, i) => rowOf(many, i, 152) === r).length);
  expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
  for (let i = 1; i < 16; i++) expect(many.at[i].y > many.at[i - 1].y || many.at[i].x > many.at[i - 1].x).toBe(true);
  // On a phone, the opening wraps to two rows or more.
  expect(layout([192, 120, 152, 192, 96, 96], { x: 6, y: 66, w: 378, h: 600 }, 0.36).rows.length).toBeGreaterThan(1);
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

test('a stopped gear lifts off its arbor bigger and higher, and is pressed where it is drawn', () => {
  const area = { x: 0, y: 0, w: 1920, h: 1012 };
  const home = { x: 600, y: 500, r: 120, u: 1 };
  // Down, it is where it sat.
  expect(lifted([home], [0], area)[0]).toEqual(home);
  // Up, a quarter bigger, parts and all, and a little higher, over its arbor.
  const [up] = lifted([home], [1], area);
  expect(up.r).toBeCloseTo(150, 9);
  expect(up.u).toBeCloseTo(1.25, 9);
  expect(up.x).toBe(600);
  expect(up.y).toBeLessThan(500);
  // Half its growth goes up, so its foot stays near the shaft.
  expect(up.y + up.r - (home.y + home.r)).toBeLessThan(0.15 * home.r);
  // A press is taken where it is drawn: past where its teeth were, but inside where they are now, is a tooth.
  const y = home.y - 135;
  expect(partAt(home, 600, y, 16, true, false)).toBe('edge');
  expect(partAt(up, 600, y, 16, true, false)).toBe('tooth');
  // Just outside its teeth now is its edge; in its middle, its hub, or its dial if it has one.
  expect(partAt(up, 600, up.y - up.r - 8, 16, true, false)).toBe('edge');
  expect(partAt(up, 600, up.y + 5, 16, true, false)).toBe('body');
  expect(partAt(up, 600, up.y + boss(up.r, up.u, true) - 2, 16, true, true)).toBe('dial');
  expect(partAt(up, 600, up.y - up.r - 60, 16, true, false)).toBeUndefined();
  // Turning, a gear is one target, but its dial is still its dial.
  expect(partAt(home, 600, 500 - 100, 16, false, true)).toBe('body');
  expect(partAt(home, 600, 500, 16, false, true)).toBe('dial');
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

test('a dial clicks between its detents, the middle one at the top, and stops at its ends', () => {
  // The 808 in a pentatonic scale: eleven detents, the root at the top.
  expect(detentAt(5, 11)).toBe(0);
  expect(detentAt(0, 11)).toBeCloseTo(-0.375, 9);
  expect(detentAt(10, 11)).toBeCloseTo(0.375, 9);
  // Few detents are never more than an eighth of a turn apart.
  expect(detentGap(3)).toBe(0.125);
  expect(detentAt(0, 3)).toBe(-0.125);
  expect(detentGap(1)).toBe(0);
  expect(turned(0, 1, -5, 5)).toBe(1);
  expect(turned(4, 3, -5, 5)).toBe(5);
  expect(turned(-4, -3, -5, 5)).toBe(-5);
  expect(turned(2, 0.4, 0, 2)).toBe(2);
  expect(turned(1, -0.6, 0, 2)).toBe(0);
});

test('with note names hidden, the 808 is told by how far from the root it is, and a chord by its number', () => {
  expect(degree(0)).toBe('root');
  expect(degree(7)).toBe('fifth');
  expect(degree(3)).toBe('third');
  expect(degree(-5)).toBe('low fifth');
  expect(degree(12)).toBe('up an octave');
  expect(degree(-12)).toBe('down an octave');
  expect([0, 3, 4].map(numeral)).toEqual(['I', 'IV', 'V']);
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

test('the beats are struck hardest and what comes between them softer', () => {
  expect(weight(16, 0)).toBe(1);
  expect(weight(16, 4)).toBeLessThan(1);
  expect(weight(16, 2)).toBeLessThan(weight(16, 4));
  expect(weight(16, 1)).toBeLessThan(weight(16, 2));
  expect(weight(12, 3)).toBe(weight(16, 4));
});

test('teeth are counted as a drummer counts them', () => {
  expect([0, 1, 2, 3, 7, 10].map((k) => count(16, k))).toEqual(['1', '1 e', '1 and', '1 a', '2 a', '3 and']);
  expect([1, 2, 5].map((k) => count(12, k))).toEqual(['1 trip', '1 let', '2 let']);
  expect([0, 1].map((k) => count(2, k))).toEqual(['1', '3']);
  expect([1, 2].map((k) => count(3, k))).toEqual(['2 trip', '3 let']);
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
  for (let sound = 0; sound < SOUNDS.length; sound++) {
    const { layers, e } = render(4, [[0, hit(0.1, sound, { pitch: sound === BASS ? 33 : sound === KEYS ? 60 : 0, length: 0.5, source: 2 })]], { space: 0 });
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
    const peak = (n: number) => top(own(render(0.5, [[0, hit(n / SR, sound, { pitch: sound === BASS ? 38 : sound === KEYS ? 62 : 0, length: 0.4, source: 2 })]], { space: 0 }).layers, 2));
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
    if (u() < 0.3) e.send(hit(e.time + u() * 0.3, Math.floor(u() * SOUNDS.length), { pitch: u() * 60 + 20, vel: u(), length: u() * 3, x: u(), source: Math.floor(u() * SOURCES) }));
    if (u() < 0.01) e.send({ type: 'params', values: { tone: u(), space: u(), volume: 1, bend: u() * 4 - 2 } });
    if (u() < 0.005) e.send({ type: 'cancel', source: Math.floor(u() * SOURCES) });
    if (u() < 0.0005) e.send({ type: 'panic' });
    e.process(l, r);
    for (const x of [l, r]) for (const v of x) if (!((peak = Math.max(peak, Math.abs(v))) <= 0.9)) throw new Error(`${v} at ${i / SR} s`);
  }
  expect(peak).toBeGreaterThan(0.3);
}, 60000);

void [HAT, SHAKER];
