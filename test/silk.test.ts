import { describe, expect, test } from 'vitest';
import { chord, VOICINGS } from '../src/silk/chords';
import { Cloth } from '../src/silk/cloth';
import { SilkEngine } from '../src/silk/engine';
import { GROUPS, type SilkEvent, type SilkParams } from '../src/silk/events';
import { Noise } from '../src/synth/effects';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { Tuning } from '../src/tuning';
import { db, mag, REVERB, rms, SR } from './helpers';

type Timed = [number, SilkEvent];
const DRY = { space: 0 };
const open = (group: number, pitches: number[], more: object = {}): SilkEvent => ({ type: 'chord', group, id: group + 1, pitches, x: 0.5, pull: 0.6, open: 0.4, ...more });
const CHORD = [38, 45, 53, 62, 60];

function render(seconds: number, events: Timed[], params: Partial<SilkParams> = {}, each?: (e: SilkEngine, at: number) => void) {
  const e = new SilkEngine(SR, REVERB);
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
/** Energy above 9 kHz around a moment. Sung notes have none, so a click stands out. */
function hiss(x: Float32Array, at: number) {
  let p = 0;
  for (let hz = 9000; hz < 15000; hz += 190) p += mag(x, Math.round((at - 0.025) * SR), 2400, hz) ** 2;
  return 10 * Math.log10(p + 1e-20);
}

describe('sound', () => {
  test.each([38, 50, 62, 74])('a note at MIDI %i is sung in tune', (pitch) => {
    const { layers } = render(4, [[0, open(0, [pitch])]], DRY);
    const at = (c: number) => mag(layers[1], SR, SR * 2.5, 440 * 2 ** ((pitch - 69 + c / 100) / 12));
    // Two voices either side, so the middle of where the energy is.
    let [sum, all] = [0, 0];
    for (let c = -40; c <= 40; c += 2) [sum, all] = [sum + c * at(c) ** 2, all + at(c) ** 2];
    expect(Math.abs(sum / all)).toBeLessThan(6);
  });

  test('drawing the cloth opens the chord note by note, and louder', () => {
    const at = (pull: number) => {
      const { layers } = render(2, [[0, open(0, CHORD, { pull })]], DRY);
      return layers.slice(0, 3).map((x) => db(rms(x, SR, 2 * SR)));
    };
    const [touched, half, far] = [at(0), at(0.45), at(1)];
    expect(touched[0]).toBeGreaterThan(-60);
    expect(touched[1]).toBeLessThan(touched[0] - 20);
    expect(half[1]).toBeGreaterThan(half[0] - 14);
    expect(half[2]).toBeLessThan(-60);
    expect(far[2]).toBeGreaterThan(-50);
    expect(far[0]).toBeGreaterThan(touched[0] + 3);
  });

  test('"ah" is brighter than "oo", and neither has anything harsh in it', () => {
    const part = (open_: number, lo: number, hi: number) => {
      const { layers } = render(2, [[0, open(0, [50], { open: open_ })]], DRY);
      let p = 0;
      for (let f = lo; f < hi; f += 12) p += mag(layers[1], SR, SR / 2, f) ** 2;
      return p;
    };
    expect(part(1, 600, 1400) / part(1, 80, 400)).toBeGreaterThan(4 * (part(0, 600, 1400) / part(0, 80, 400)));
    expect(db(Math.sqrt(part(1, 5000, 12000) / part(1, 80, 2000)))).toBeLessThan(-30);
  });

  test('a tap still swells, then fades to nothing; a held chord stays', () => {
    const tap = render(8, [[0, open(0, CHORD)], [0.04, { type: 'let', group: 0 }]], DRY);
    expect(db(rms(tap.layers[0], 0.2 * SR, 0.4 * SR))).toBeGreaterThan(-50);
    expect(tap.e.voices[0].active).toBe(false);
    const held = render(8, [[0, open(0, CHORD)]], DRY);
    expect(db(rms(held.layers[0], 7 * SR, 8 * SR))).toBeGreaterThan(db(rms(held.layers[0], SR, 2 * SR)) - 2);
  });

  test.each<[string, SilkEvent]>([
    ['letting go', { type: 'let', group: 0 }], ['drawing it far at once', { type: 'pull', group: 0, pull: 1, open: 1, x: 0.9 }],
    ['muting', { type: 'level', group: 0, level: 0 }], ['another chord in its place', open(0, [43, 50, 58], { id: 9 })],
    ['the pitch wheel', { type: 'params', values: { bend: 2 } }], ['the same chord again', open(0, CHORD)], ['panic', { type: 'panic' }],
  ])('%s does not click', (_, e) => {
    const { L } = render(2.5, [[0, open(0, CHORD)], [1.5, e]]);
    expect(hiss(L, 1.5)).toBeLessThan(-68);
  });

  test('a chord changes hands without a break, and one that is said again is not begun again', () => {
    const { layers, e } = render(4, [[0, open(0, CHORD)], [2, open(0, CHORD, { source: 4 })], [3, open(0, CHORD, { source: 4 })]], DRY);
    const [you, part] = [layers[LAYERS], layers[LAYERS + 4]];
    expect(rms(you, 2.1 * SR, 4 * SR)).toBe(0);
    expect(rms(part, 2.1 * SR, 2.9 * SR)).toBeGreaterThan(0.5 * rms(you, SR, 1.9 * SR));
    expect(rms(part, 3 * SR, 3.1 * SR)).toBeGreaterThan(0.5 * rms(part, 2.5 * SR, 3 * SR));
    expect(e.voices[0].id).toBe(1);
  });

  test('what it is made of adds up to the whole', () => {
    const { layers, L, R } = render(2, [[0, open(0, CHORD, { pull: 0.2 })]], { volume: 0.25 });
    let [diff, all] = [0, 0];
    // The limiter looks ahead and the low cut turns the phase a little, so loudness is compared and not shape.
    const mix = L.map((l, i) => (l + R[i]) / 2);
    const sum = mix.map((_, i) => layers[0][i] + layers[1][i] + layers[2][i] + layers[3][i]);
    [diff, all] = [db(rms(sum, SR, 2 * SR)), db(rms(mix, SR, 2 * SR))];
    expect(Math.abs(diff - all)).toBeLessThan(3);
  });

  test('a full cloth stays clear of the ceiling, and anything at all leaves it sound', () => {
    const full = render(5, Array.from({ length: 10 }, (_, i) => [i * 0.1, open(i, CHORD.map((p) => p + i), { pull: 1, open: 1 })] as Timed));
    expect(full.L.reduce((a, x) => Math.max(a, Math.abs(x)), 0)).toBeLessThanOrEqual(0.9);
    const rnd = new Noise(8);
    const u = () => rnd.next() * 0.5 + 0.5;
    const events = Array.from({ length: 500 }, (_, i): Timed => {
      const group = Math.floor(u() * GROUPS);
      const pick = Math.floor(u() * 6);
      const e: SilkEvent[] = [
        open(group, Array.from({ length: 1 + Math.floor(u() * 5) }, () => 20 + u() * 90), { id: i + 100, source: Math.floor(u() * SOURCES), pull: u(), open: u(), x: u() }),
        { type: 'pull', group, pull: u() * 2 - 0.5, open: u() * 2 - 0.5, x: u() }, open(group, [50 + u() * 9], { id: 100 + Math.floor(u() * 500), source: Math.floor(u() * SOURCES) }),
        { type: 'level', group, level: u() }, { type: 'let', group }, { type: 'params', values: { tone: u(), swell: u(), space: u(), bend: u() * 24 - 12 } },
      ];
      return [u() * 5, e[pick]];
    });
    const wild = render(10, [...events, [5.5, { type: 'panic' }]], {});
    expect(wild.L.every((x) => Number.isFinite(x) && Math.abs(x) <= 0.9)).toBe(true);
    expect(wild.e.voices.some((v) => v.active)).toBe(false);
    expect(rms(wild.L, 9 * SR, 10 * SR)).toBeLessThan(1e-4);
  }, 60000);
});

test('a small bend across the border between two shapes does not tick', () => {
  const bent = render(2.5, [[0, open(0, [62])], [1.5, { type: 'params', values: { bend: -0.2 } }]], DRY);
  expect(hiss(bent.L, 1.5)).toBeLessThan(-130);
});

describe('chords', () => {
  test.each([['D', 'minor pentatonic'], ['C', 'major'], ['Eb', 'hirajoshi'], ['A', 'harmonic minor'], ['B', 'chromatic'], ['C', 'whole tone']])('in %s %s every chord is in the scale, has a name and climbs up the cloth', (key, scale) => {
    const tuning = new Tuning({ key, scale, octave: 2, temperament: 'equal' });
    const scaleNotes = new Set(Array.from({ length: tuning.size }, (_, i) => tuning.note(i).pitch % 12));
    for (let b = 0; b < tuning.size + 3; b++) {
      let last = 0;
      for (let v = 0; v < VOICINGS; v++) {
        const c = chord(tuning, b, v);
        for (const p of c.pitches) expect(scaleNotes.has(p % 12)).toBe(true);
        expect(c.pitches[0]).toBeGreaterThan(last);
        expect(c.name).toMatch(/^[A-G]/);
        last = c.pitches[0];
      }
    }
  });
  test('they are called what a musician would call them', () => {
    const names = (key: string, scale: string) => Array.from({ length: 5 }, (_, b) => chord(new Tuning({ key, scale, octave: 2, temperament: 'equal' }), b, 0).name);
    expect(names('C', 'major')).toEqual(['C', 'Dm', 'Em', 'F', 'G']);
  });
});

describe('cloth', () => {
  const sheet = () => {
    const c = new Cloth();
    c.resize(1440, 900, 72);
    return c;
  };
  const run = (c: Cloth, seconds: number, holds = [] as Parameters<Cloth['move']>[1], gust = 1) => {
    for (let i = 0; i < seconds * 60; i++) c.move(1 / 60, holds, (i / 600) % 1, gust);
  };

  test('it hangs in folds, calm and in place, for as long as you like', () => {
    const c = sheet();
    run(c, 30);
    let [off, deep] = [0, 0];
    for (let u = 0.05; u < 1; u += 0.1) for (let v = 0.05; v < 1; v += 0.1) {
      const { x, y } = c.where(u, v);
      off = Math.max(off, Math.hypot(x - u * 1440, y - v * 900));
    }
    for (let i = 2; i < c.at.length; i += 4) deep = Math.max(deep, Math.abs(c.at[i]));
    expect(c.at.every(Number.isFinite)).toBe(true);
    // Its own weight draws it down a little.
    expect(off).toBeLessThan(55);
    // The folds run down all the way to the bottom: it hangs, and does not crumple there as if it lay on something.
    let [across, down] = [0, 0];
    for (let j = Math.floor(c.rows * 0.65); j < c.rows * 0.92; j++) for (let k = 1; k < c.cols - 2; k++) {
      const p = (j * c.cols + k) * 4 + 2;
      across += Math.abs(c.at[p + 4] - c.at[p]);
      down += Math.abs(c.at[p + c.cols * 4] - c.at[p]);
    }
    expect(across / down).toBeGreaterThan(2);
    // Wide, soft folds: none so steep that it is a dark stripe.
    const steep: number[] = [];
    for (let i = 0; i < c.at.length - 4; i += 4) if ((i / 4 + 1) % c.cols) steep.push(Math.abs(c.at[i + 6] - c.at[i + 2]) / (c.at[i + 4] - c.at[i]));
    expect(steep.sort((a, b) => a - b)[Math.floor(steep.length * 0.95)]).toBeLessThan(1.3);
    expect(deep).toBeGreaterThan(8);
    expect(deep).toBeLessThan(120);
  }, 20000);

  test('what you take hold of stays under your finger, far from home too, and goes back', () => {
    const c = sheet();
    const { u, v } = c.under(700, 400);
    expect(u).toBeCloseTo(700 / 1440, 1);
    expect(v).toBeCloseTo(400 / 900, 1);
    run(c, 1, [{ u, v, x: 1000, y: 250, lift: 1 }]);
    const held = c.where(u, v);
    expect(Math.hypot(held.x - 1000, held.y - 250)).toBeLessThan(14);
    const there = c.under(1000, 250);
    expect(Math.hypot(there.u - u, there.v - v)).toBeLessThan(0.03);
    run(c, 4);
    const back = c.where(u, v);
    expect(Math.hypot(back.x - 700, back.y - 400)).toBeLessThan(45);
  });

  test('let go, it falls back without a snap, and a window of another size finds it at rest', () => {
    const c = sheet();
    run(c, 2, [{ u: 0.5, v: 0.5, x: 900, y: 450, lift: 1 }], 0);
    const tautest = () => {
      const all = Array.from(c.at).filter((_, i) => i % 4 === 3).sort((a, b) => a - b);
      return all[Math.floor(all.length * 0.99)];
    };
    const held = tautest();
    for (let i = 0; i < 60; i++) {
      run(c, 1 / 60, [], 0);
      expect(tautest()).toBeLessThan(held + 0.03);
    }
    run(c, 10, [], 0);
    c.resize(2160, 1350, 72);
    const z = c.at.slice();
    run(c, 1, [], 0);
    for (let i = 2; i < z.length; i += 4) expect(Math.abs(c.at[i] - z[i])).toBeLessThan(c.cell * 0.4);
  }, 20000);

  test('it goes with your hand, then is taut, however far you go on', () => {
    const c = sheet();
    const from = { x: 720, y: 450 };
    const at = (far: number) => from.y - c.reach({ u: 0.5, v: 0.5 }, from, { x: 720, y: 450 - far }, []).y;
    expect(at(60)).toBeCloseTo(60);
    let last = 0;
    for (let far = 10; far < 1500; far += 10) {
      expect(at(far)).toBeGreaterThanOrEqual(last);
      expect((last = at(far))).toBeLessThanOrEqual(c.slack);
    }
    expect(last).toBeGreaterThan(0.99 * c.slack);
    for (const come of [20, 80, 120, 170]) expect(c.give(c.given(come))).toBeCloseTo(come);
  });

  test('whatever you do with eight hands, no thread on screen gets much longer', () => {
    const c = sheet();
    const holds: Parameters<Cloth['move']>[1] = [];
    for (let i = 0; i < 8; i++) {
      const [u, v] = [(i + 0.5) / 8, 0.3 + 0.4 * (i % 2)];
      holds.push({ u, v, ...c.reach({ u, v }, { x: u * 1440, y: v * 900 }, { x: ((i * 5) % 8) * 180, y: i % 2 ? -400 : 1300 }, holds), lift: 0.8 });
      run(c, 1, holds);
    }
    run(c, 2, holds);
    const taut: number[] = [];
    for (let i = 0; i < c.at.length; i += 4) if (c.at[i] > 0 && c.at[i] < 1440 && c.at[i + 1] > 0 && c.at[i + 1] < 900) taut.push(c.at[i + 3]);
    expect(taut.sort((a, b) => a - b)[Math.floor(taut.length * 0.99)]).toBeLessThan(1.3);
    // Nor does it lie over itself: hardly a cell has turned away from you.
    let turned = 0;
    const row = c.cols * 4;
    for (let p = 0; p < c.at.length - row; p += 4) {
      if (p % row === row - 4) continue;
      const [x, y] = [c.at[p], c.at[p + 1]];
      if ((c.at[p + 4] - x) * (c.at[p + row + 1] - y) < (c.at[p + 5] - y) * (c.at[p + row] - x)) turned++;
    }
    expect(turned / (c.cols * c.rows)).toBeLessThan(0.005);
  });

  test('pulling it to pieces does not break it, and it follows the window', () => {
    const c = sheet();
    const holds = Array.from({ length: 10 }, (_, i) => ({ u: (i + 0.5) / 10, v: 0.5, x: i % 2 ? -300 : 1800, y: i * 90, lift: 1 }));
    run(c, 5, holds, 3);
    expect(c.at.every((x) => Number.isFinite(x) && Math.abs(x) < 5000)).toBe(true);
    // Its border never comes into view.
    for (let k = 0; k < c.cols; k++) expect(c.at[k * 4 + 1]).toBeLessThan(0);
    for (let k = 0; k < c.cols; k++) expect(c.at[((c.rows - 1) * c.cols + k) * 4 + 1]).toBeGreaterThan(900);
    for (let j = 0; j < c.rows; j++) expect(c.at[j * c.cols * 4]).toBeLessThan(0);
    c.resize(375, 812, 56);
    run(c, 3);
    expect(Math.abs(c.where(0.5, 0.5).x - 187)).toBeLessThan(25);
  });
});
