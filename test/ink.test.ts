import { describe, expect, test, vi } from 'vitest';
import { InkEngine } from '../src/ink/engine';
import { TONES, type InkEvent, type InkParams } from '../src/ink/events';
import { Noise } from '../src/synth/effects';
import { LAYERS, SOURCES } from '../src/synth/instrument';
import { db, mag, REVERB, rms, SR } from './helpers';

// Long renders, on a machine that may be busy with others.
vi.setConfig({ testTimeout: 60000 });

type Timed = [number, InkEvent];
const DRY = { space: 0 };
const [BODY, BLEND, STIR, ROOM] = [0, 1, 2, 3];
const LIE = { amount: 0.65, x: 0.5, high: 0.5, spread: 0.4, flow: 0 };
const TIGHT = { spread: 0, flow: 0 };
const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const drop = (tone: number, pitch: number, more: object = {}): InkEvent => ({ type: 'tone', tone, id: tone + 1, pitch, ...LIE, ...more });
const lie = (tone: number, more: object = {}): InkEvent => ({ type: 'lie', tone, ...LIE, ...more });
const mix = (...pairs: [number, number, number][]): InkEvent => {
  const values = new Float32Array(TONES * TONES);
  for (const [a, b, m] of pairs) values[a * TONES + b] = values[b * TONES + a] = m;
  return { type: 'mix', values };
};

function render(seconds: number, events: Timed[], params: Partial<InkParams> = {}, each?: (e: InkEngine, at: number) => void) {
  const e = new InkEngine(SR, REVERB);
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
/** Energy above 9 kHz around a moment, in dB. Smooth ink has none, so a click stands out. */
function hiss(x: Float32Array, at: number) {
  let p = 0;
  for (let f = 9000; f < 15000; f += 190) p += mag(x, Math.max(0, Math.round((at - 0.025) * SR)), 2400, f) ** 2;
  return 10 * Math.log10(p + 1e-20);
}
/** The middle of where the energy around a pitch is, in cents off it: how fast it turns against a sine at that pitch. */
function cents(x: Float32Array, f: number) {
  const hop = Math.round((4 * SR) / f);
  let [re, im, lastA, lastB] = [0, 0, 0, 0];
  for (let at = SR; at + hop * 2 < x.length; at += hop) {
    let [a, b] = [0, 0];
    for (let i = 0; i < hop * 2; i++) {
      const w = x[at + i] * (1 - Math.cos((Math.PI * i) / hop));
      const p = (2 * Math.PI * f * (at + i)) / SR;
      a += w * Math.cos(p);
      b -= w * Math.sin(p);
    }
    re += lastA * a + lastB * b;
    im += lastA * b - lastB * a;
    [lastA, lastB] = [a, b];
  }
  return Math.abs(1200 * Math.log2(1 + (Math.atan2(im, re) * SR) / (2 * Math.PI * hop * f)));
}
/** Energy that lies on no harmonic of these notes, in dB under all of it. */
function astray(x: Float32Array, notes: number[], top: number, length: number, near: number) {
  let [off, all] = [0, 0];
  for (let f = 25; f < top; f += SR / length) {
    const p = mag(x, SR, length, f) ** 2;
    all += p;
    if (notes.every((n) => f < n - near || Math.abs(f - n * Math.round(f / n)) > near)) off += p;
  }
  return 10 * Math.log10(off / all + 1e-20);
}
/** How strong the first harmonics are beside all of them together, in dB. */
function colour(x: Float32Array, f: number) {
  const h = Array.from({ length: 8 }, (_, k) => mag(x, SR, 2 * SR, f * (k + 1)));
  return h.map((m) => Math.max(-50, db(m / Math.hypot(...h))));
}
const unlike = (a: number[], b: number[]) => Math.max(...a.map((x, i) => Math.abs(x - b[i])));
const sum = (layers: Float32Array[]) => layers[0].map((_, i) => layers.reduce((a, x) => a + x[i], 0));

describe('one ink', () => {
  test.each([33, 45, 57, 69, 84])('at MIDI %i is in tune, tight or all over the water, stirred or bent', (pitch) => {
    expect(cents(render(4, [[0, drop(0, pitch, TIGHT)]], DRY).layers[BODY], hz(pitch))).toBeLessThan(2);
    const wide = render(14, [[0, drop(5, pitch - 2, { spread: 1, flow: 1 })]], { ...DRY, bend: 2 }).layers;
    expect(cents(wide[BODY], hz(pitch))).toBeLessThan(3);
    // Noise wanders, so it is only asked to stay around the note.
    expect(cents(wide[STIR], hz(pitch))).toBeLessThan(25);
  });

  test('two inks on one note stay in tune with each other, and never cancel for long', () => {
    for (let a = 0; a < TONES; a++) expect(cents(render(2.5, [[0, drop(a, 57, TIGHT)]], DRY).layers[BODY], hz(57)), `${a}`).toBeLessThan(2);
    const one = rms(render(3, [[0, drop(0, 57, TIGHT)]], DRY).layers[BODY], SR);
    const { layers } = render(13, [[0, drop(0, 57, TIGHT)], [0, drop(7, 57, TIGHT)]], DRY);
    for (let t = 1; t < 10; t += 3) expect(rms(layers[BODY], t * SR, (t + 3) * SR)).toBeGreaterThan(0.6 * one);
  });

  test('at the highest notes, as bright as can be, there is nothing that does not belong to the note', () => {
    for (let ink = 0; ink < 8; ink++) {
      const { layers } = render(1.3, [[0, drop(ink, 84, { ...TIGHT, high: 1, amount: 1 })]], { ...DRY, tone: 1 });
      expect(astray(layers[BODY], [hz(84)], 22000, 4800, 130)).toBeLessThan(-70);
    }
  });

  test('high notes stay round, however bright', () => {
    for (let ink = 0; ink < 8; ink++) {
      const { layers } = render(3, [[0, drop(ink, 84, { ...TIGHT, high: 1 })]], DRY);
      const [low, high] = [[1, 2, 3], [4, 5, 6, 7, 8]].map((ks) => Math.hypot(...ks.map((k) => mag(layers[BODY], SR, SR, hz(84) * k))));
      expect(db(high / low), `${ink}`).toBeLessThan(-16);
    }
  });

  test('none of it is none at all, and more is louder', () => {
    const at = (amount: number) => db(rms(render(1.5, [[0, drop(0, 57, { amount, flow: 0.5 })]], DRY).L, SR));
    expect(render(1, [[0, drop(0, 57, { amount: 0, flow: 1 })]], DRY).layers.slice(0, 3).every((x) => x.every((v) => v === 0))).toBe(true);
    const all = [0.1, 0.3, 0.6, 1].map(at);
    all.slice(1).forEach((x, i) => expect(x - all[i]).toBeGreaterThan(3));
    expect(all[0]).toBeGreaterThan(-60);
  });

  test('higher is brighter, gently, and the sound knob does the same', () => {
    const bright = (high: number, tone: number) => {
      const { layers } = render(3, [[0, drop(1, 45, { ...TIGHT, high })]], { ...DRY, tone });
      return db(Math.hypot(...[4, 5, 6, 7, 8].map((k) => mag(layers[BODY], SR, 2 * SR, hz(45) * k))) / rms(layers[BODY], SR));
    };
    expect(bright(1, 0.4) - bright(0, 0.4)).toBeGreaterThan(4);
    expect(bright(1, 0.4) - bright(0, 0.4)).toBeLessThan(20);
    expect(bright(0.5, 1) - bright(0.5, 0)).toBeGreaterThan(6);
    const level = (high: number) => db(rms(render(3, [[0, drop(1, 45, { ...TIGHT, high })]], DRY).layers[BODY], SR));
    expect(Math.abs(level(1) - level(0))).toBeLessThan(2);
  });

  test('a tight drop is narrow and steady, and one that has spread is wide and many-voiced', () => {
    const hear = (spread: number) => {
      const { L, R, layers } = render(6, [[0, drop(0, 57, { spread })]], DRY);
      const loud = Array.from({ length: 40 }, (_, i) => db(rms(layers[BODY], (1 + i / 8) * SR, (1.125 + i / 8) * SR)));
      return { side: db(rms(L.map((l, i) => l - R[i]), SR) / rms(L.map((l, i) => l + R[i]), SR)), sway: Math.max(...loud) - Math.min(...loud), level: rms(layers[BODY], SR) };
    };
    const [tight, wide] = [hear(0), hear(1)];
    expect(tight.sway).toBeLessThan(1.5);
    expect(wide.sway).toBeGreaterThan(2);
    expect(wide.side).toBeGreaterThan(tight.side + 4);
    expect(Math.abs(db(wide.level / tight.level))).toBeLessThan(3);
  });

  test('it stands where it lies', () => {
    const side = (x: number) => {
      const { L, R } = render(2, [[0, drop(0, 57, { ...TIGHT, x })]], DRY);
      return db(rms(L, SR) / rms(R, SR));
    };
    expect(side(0.05)).toBeGreaterThan(5);
    expect(side(0.95)).toBeLessThan(-5);
    expect(Math.abs(side(0.5))).toBeLessThan(2);
  });

  test('still water has no breath in it; stirred it is rough, but the note leads and nothing hisses', () => {
    const at = (flow: number) => render(4, [[0, drop(3, 57, { flow })]], DRY);
    expect(at(0).layers[STIR].every((x) => x === 0)).toBe(true);
    const [half, full] = [at(0.5), at(1)];
    const breath = ({ layers }: typeof full) => db(rms(layers[STIR], SR) / rms(layers[BODY], SR));
    expect(breath(half)).toBeGreaterThan(-20);
    expect(breath(full)).toBeGreaterThan(breath(half) + 3);
    expect(breath(full)).toBeLessThan(-1);
    const part = (from: number, to: number) => {
      let p = 0;
      for (let f = from; f < to; f += 10) p += mag(full.layers[STIR], SR, 9600, f) ** 2;
      return p;
    };
    expect(10 * Math.log10(part(5000, 15000) / part(50, 2000))).toBeLessThan(-30);
  });

  test('each of the eight has a colour of its own, as loud as the others', () => {
    for (const pitch of [45, 62]) {
      const all = Array.from({ length: 8 }, (_, ink) => render(3, [[0, drop(ink, pitch, TIGHT)]], DRY).layers[BODY]);
      const colours = all.map((x) => colour(x, hz(pitch)));
      const loud = all.map((x) => db(rms(x, SR)));
      expect(Math.max(...loud) - Math.min(...loud)).toBeLessThan(2.5);
      for (let a = 0; a < 8; a++) for (let b = 0; b < a; b++) expect(unlike(colours[a], colours[b]), `${a} and ${b}`).toBeGreaterThan(5);
    }
  });

  test('its colour keeps moving slowly', () => {
    const { layers } = render(12, [[0, drop(1, 50, { spread: 0 })]], DRY);
    const second = Array.from({ length: 10 }, (_, t) => db(mag(layers[BODY], (t + 1) * SR, SR, hz(50) * 2) / mag(layers[BODY], (t + 1) * SR, SR, hz(50))));
    expect(Math.max(...second) - Math.min(...second)).toBeGreaterThan(1);
    second.slice(1).forEach((x, i) => expect(Math.abs(x - second[i])).toBeLessThan(3));
  });
});

describe('two inks', () => {
  const pair = (m: number, params: object = {}, pitches = [50, 57]) => render(3, [[0, drop(0, pitches[0], TIGHT)], [0, drop(1, pitches[1], { ...TIGHT, source: 4 })], [0, mix([0, 1, m])]], { ...DRY, ...params });

  test('apart they leave each other alone; mixed, both notes take on a new colour', () => {
    const apart = pair(0);
    expect(rms(apart.layers[BLEND])).toBe(0);
    const [half, full, strong] = [pair(0.5), pair(1), pair(1, { blend: 1 })];
    expect(rms(pair(1, { blend: 0 }).layers[BLEND], SR)).toBeLessThan(1e-7);
    const heard = ({ layers }: typeof apart) => db(rms(layers[BLEND], SR) / rms(layers[BODY], SR));
    expect(heard(half)).toBeGreaterThan(-12);
    expect(heard(full)).toBeGreaterThan(heard(half) + 1);
    expect(heard(strong)).toBeGreaterThan(heard(full) + 2);
    expect(heard(strong)).toBeLessThan(8);
    for (const [source, pitch] of [[0, 50], [4, 57]]) {
      const [was, is] = [apart, full].map(({ layers }) => colour(layers[LAYERS + source], hz(pitch)));
      expect(unlike(was, is)).toBeGreaterThan(6);
      // Nor is it the other one's own.
      expect(unlike(is, colour(render(3, [[0, drop(source ? 0 : 1, pitch, TIGHT)]], DRY).layers[BODY], hz(pitch)))).toBeGreaterThan(6);
    }
    const level = ({ L }: typeof apart) => db(rms(L, SR));
    expect(Math.abs(level(full) - level(apart))).toBeLessThan(2.5);
  });

  test.each([0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 13])('%i semitones apart, what they make belongs to their two notes', (apart) => {
    const { layers } = pair(1, { blend: 1 }, [50, 50 + apart]);
    expect(astray(layers[BLEND], [hz(50), hz(50 + apart)], 3000, 19200, 25)).toBeLessThan(-60);
  });

  test('it goes as soon as one of them does, muted or let go', () => {
    for (const e of [{ type: 'let', tone: 1 }, { type: 'level', tone: 1, level: 0 }, lie(1, { amount: 0 })] as InkEvent[]) {
      const { layers } = render(6, [[0, drop(0, 50)], [0, drop(1, 57)], [0, mix([0, 1, 1])], [2, e]], DRY);
      expect(rms(layers[BLEND], SR, 2 * SR)).toBeGreaterThan(1e-3);
      expect(rms(layers[BLEND], 5.5 * SR, 6 * SR)).toBeLessThan(1e-6);
      expect(rms(layers[BODY], 5.5 * SR, 6 * SR)).toBeGreaterThan(1e-3);
    }
  });
});

describe('what happens to them', () => {
  const playing: Timed[] = [[0, drop(0, 50)], [0, drop(1, 57)], [0, drop(8, 62)], [0, mix([0, 1, 0.8])]];
  test.each<[string, InkEvent[]]>([
    ['nothing', []], ['a new tone', [drop(2, 45, { amount: 1 })]], ['another tone in its place', [drop(0, 58, { id: 99 })]], ['two in a row', [drop(0, 58, { id: 99 }), drop(0, 41, { id: 98 })]],
    ['the same tone again', [drop(0, 50, { source: 3 })]], ['letting go', [{ type: 'let', tone: 0 }]], ['muting', [{ type: 'level', tone: 0, level: 0 }]],
    ['stirring it all at once', [lie(0, { amount: 1, x: 0, high: 1, spread: 1 })]], ['taking it all away', [lie(0, { amount: 0, x: 1, high: 0, spread: 0 })]],
    ['mixing all at once', [mix([0, 1, 1], [0, 8, 1], [1, 8, 1])]], ['parting all at once', [mix()]],
    ['the pitch wheel', [{ type: 'params', values: { bend: 2 } }]], ['the knobs', [{ type: 'params', values: { tone: 1, blend: 1, volume: 0.3 } }]], ['panic', [{ type: 'panic' }]],
  ])('%s does not click', (_, events) => {
    const { L, layers } = render(2, [...playing, ...events.map((e): Timed => [1.5, e])], DRY);
    for (const at of [1.5, 1.55, 1.65]) expect(hiss(L, at)).toBeLessThan(-110);
    expect(hiss(layers[BODY], 1.5)).toBeLessThan(-110);
  });

  test('a tone starts and ends without a click, and is heard soon', () => {
    const { L } = render(5, [[0.5, drop(0, 50, { amount: 1 })], [2, { type: 'let', tone: 0 }]]);
    for (const at of [0.5, 2, 4.2]) expect(hiss(L, at)).toBeLessThan(-110);
    expect(db(rms(L, 0.53 * SR, 0.56 * SR))).toBeGreaterThan(-45);
  });

  test('the lie and the mix, told 30 times a second, slide without a rustle', () => {
    const events: Timed[] = [[0, drop(0, 50)], [0, drop(1, 57)]];
    for (let i = 1; i < 90; i++) {
      const u = i % 2;
      events.push([i / 30, lie(0, { amount: 0.4 + 0.4 * u, x: u, high: u, spread: u })], [i / 30, mix([0, 1, u])]);
    }
    const { L } = render(3, events, DRY);
    for (const at of [1, 1.5, 2, 2.5]) expect(hiss(L, at)).toBeLessThan(-110);
  });

  test.each([0, 0.003, 0.02])('a touch of %d s is heard, and goes again', (long) => {
    const { L, e } = render(5, [[0.5, drop(0, 60)], [0.5 + long, { type: 'let', tone: 0 }]]);
    expect(db(rms(L, Math.round(0.55 * SR), 0.75 * SR))).toBeGreaterThan(-40);
    expect(hiss(L, 0.5)).toBeLessThan(-110);
    expect(e.voices.some((v) => v.active)).toBe(false);
  });

  test('one tone goes over into another without a hole, and is gone after', () => {
    const { L, layers, e } = render(4, [[0, drop(0, 50, TIGHT)], [2, drop(0, 57, { ...TIGHT, id: 7 })]], DRY);
    const before = rms(L, 1.5 * SR, 2 * SR);
    for (let t = 2; t < 3; t += 0.03) expect(db(rms(L, Math.round(t * SR), Math.round((t + 0.03) * SR)) / before)).toBeGreaterThan(-7);
    expect(db(mag(layers[BODY], 2.5 * SR, SR, hz(50)) / mag(layers[BODY], 2.5 * SR, SR, hz(57)))).toBeLessThan(-60);
    expect(e.voices.filter((v) => v.active).map((v) => v.id)).toEqual([7]);
  });

  test('a bend reaches every note that sounds, and stays in tune', () => {
    const { layers } = render(5, [[0, drop(0, 50, TIGHT)], [0, drop(1, 57, { ...TIGHT, source: 1 })], [0.5, { type: 'params', values: { bend: 2 } }]], DRY);
    expect(cents(layers[LAYERS], hz(52))).toBeLessThan(3);
    expect(cents(layers[LAYERS + 1], hz(59))).toBeLessThan(3);
  });

  test('however fast tones follow each other in one place, the last one is left', () => {
    const { L, e } = render(3, Array.from({ length: 40 }, (_, i): Timed => [1 + i * 0.01, drop(0, 45 + (i * 7) % 24, { id: 100 + i })]), DRY);
    expect(e.voices.filter((v) => v.active).map((v) => v.id)).toEqual([139]);
    for (let t = 1; t < 1.5; t += 0.05) expect(hiss(L, t)).toBeLessThan(-110);
  });

  test('let go it fades over a second or two, and what was never begun never comes', () => {
    const ids = new Set<number>();
    const { layers, e } = render(8, [[0, drop(0, 50, TIGHT)], [0, drop(1, 57, { source: 4 })], [2, { type: 'let', tone: 0 }], [2, drop(1, 60, { id: 9 })], [2.01, drop(1, 64, { id: 10 })], [2.02, { type: 'let', tone: 1 }]], DRY, (e) => e.voices.forEach((v) => v.active && ids.add(v.id)));
    const at = (t: number) => db(rms(layers[LAYERS], Math.round(t * SR), Math.round((t + 0.1) * SR)) / rms(layers[LAYERS], SR, 2 * SR));
    expect([...ids].sort((a, b) => a - b)).toEqual([1, 2, 9]);
    expect(at(2.4)).toBeGreaterThan(-20);
    expect(at(3)).toBeLessThan(-20);
    expect(at(4)).toBeLessThan(-40);
    expect(e.voices.some((v) => v.active)).toBe(false);
    expect(layers.slice(0, 3).every((x) => x.slice(7 * SR).every((v) => v === 0))).toBe(true);
  });

  test('muting is smooth, within a fifth of a second, and comes back', () => {
    const { layers } = render(4, [[0, drop(0, 50, TIGHT)], [1.5, { type: 'level', tone: 0, level: 0 }], [3, { type: 'level', tone: 0, level: 1 }]], DRY);
    const at = (t: number) => db(rms(layers[BODY], Math.round(t * SR), Math.round((t + 0.02) * SR)) / rms(layers[BODY], SR, 1.5 * SR));
    expect(at(1.5)).toBeGreaterThan(-3);
    expect(at(1.7)).toBeLessThan(-20);
    expect(rms(layers[BODY], 2.5 * SR, 3 * SR)).toBeLessThan(1e-7);
    expect(at(3.4)).toBeGreaterThan(-3);
  });

  test('a panic silences everything within 0.1 s, and a tone straight after it is heard', () => {
    const all: Timed[] = [...Array.from({ length: TONES }, (_, i): Timed => [0, drop(i, 40 + i * 3, { spread: 1, flow: 1 })]), [0, mix([0, 1, 1], [2, 3, 1])], [1, drop(0, 70, { id: 50 })], [1, { type: 'panic' }]];
    const { L, e } = render(2.5, all, { space: 1 });
    expect(L.slice(1.1 * SR).reduce((a, x) => Math.max(a, Math.abs(x)), 0)).toBeLessThan(1e-6);
    expect(e.voices.some((v) => v.active)).toBe(false);
    expect(e.inside.tones).toBe(0);
    expect(rms(render(2.5, [...all, [1.001, drop(0, 50)]], { space: 1 }).L, 1.3 * SR, 1.6 * SR)).toBeGreaterThan(0.01);
  });
});

describe('the whole', () => {
  test('a tone begun while a panic empties the room comes into it gently', () => {
    for (const pitch of [38, 48]) {
      const { L } = render(2, [[0, drop(0, pitch)], [1, { type: 'panic' }], [1.001, drop(0, pitch, { id: 9, amount: 1 })], [1.001, drop(1, pitch + 7, { amount: 1 })]], { space: 1 });
      for (let t = 1; t < 1.2; t += 0.02) expect(hiss(L, t)).toBeLessThan(-110);
    }
  });

  test('what has gone is nothing, and not a number too small to compute fast', () => {
    const { e } = render(6, [[0, drop(0, 50, { spread: 1, flow: 1 })], [0, drop(1, 57, { spread: 1, flow: 1 })], [0, mix([0, 1, 1])], [1, mix()], [1, lie(0, { amount: 0, ...TIGHT })], [1, lie(1, TIGHT)]]);
    const { mix: mixes } = e as unknown as { mix: Float64Array };
    const left = [...mixes, ...(e.voices.filter((v) => v.active) as unknown as Record<string, number>[]).flatMap((v) => [v.spread, v.flow, v.amount])];
    expect(left.filter((x) => x && Math.abs(x) < 1e-30)).toEqual([]);
  });

  test('the layers add up to what you hear, and each player has one with nobody else in it', () => {
    const { L, R, layers } = render(3, [[0, drop(0, 50, { amount: 0.2, flow: 0.5 })], [0, drop(1, 57, { amount: 0.2, source: 4, flow: 0.3 })], [0, mix([0, 1, 1])]], { volume: 0.5 });
    for (const x of layers.slice(0, 4)) expect(rms(x, SR)).toBeGreaterThan(1e-5);
    expect(rms(layers[4])).toBe(0);
    layers.slice(LAYERS).forEach((x, s) => ([0, 4].includes(s) ? expect(rms(x)).toBeGreaterThan(1e-4) : expect(rms(x)).toBe(0)));
    const [dry, played, parts] = [sum(layers.slice(0, 3)), sum(layers.slice(LAYERS)), sum(layers.slice(0, 4))];
    expect(rms(dry.map((x, i) => x - played[i]))).toBeLessThan(1e-7);
    // To quiet notes the master adds only gain, its look-ahead delay and a 24 Hz low cut. Apply the cut here too.
    let low = 0;
    for (let i = 0; i < parts.length; i++) {
      low += ((2 * Math.PI * 24) / SR) * (parts[i] - low);
      parts[i] -= low;
    }
    const alike = (late: number) => {
      let [ab, aa, bb] = [0, 0, 0];
      for (let i = SR; i < parts.length - 100; i++) {
        const out = (L[i + late] + R[i + late]) / 2;
        [ab, aa, bb] = [ab + parts[i] * out, aa + parts[i] ** 2, bb + out ** 2];
      }
      return ab / Math.sqrt(aa * bb);
    };
    expect(Math.max(...Array.from({ length: 6 }, (_, i) => alike(Math.round(SR * 0.0018) - 3 + i)))).toBeGreaterThan(0.999);
    // Mixed as they are, neither player's note is in the other's layer.
    const [a, b] = [layers[LAYERS], layers[LAYERS + 4]];
    expect(db(mag(a, SR, 2 * SR, hz(57)) / mag(b, SR, 2 * SR, hz(57)))).toBeLessThan(-35);
    expect(db(mag(b, SR, 2 * SR, hz(50)) / mag(a, SR, 2 * SR, hz(50)))).toBeLessThan(-35);
  });

  test('it tells what it is doing', () => {
    const { e } = render(1.5, [[0, drop(0, 50, { amount: 1, x: 0.2, high: 0.7, source: 2, flow: 0.4 })], [0, drop(3, 57, { flow: 0.1 })], [0, drop(5, 60, { amount: 0 })], [0, mix([0, 3, 0.6], [3, 5, 1])]]);
    expect(e.inside.tones).toBe(2);
    expect(e.inside.mixed).toBeCloseTo(0.6, 2);
    expect(e.inside.stirred).toBeCloseTo(0.4, 2);
    expect(e.inside.reverb).toBeGreaterThan(1);
    expect(e.detail).toHaveLength(TONES);
    expect(e.detail[0]).toBeGreaterThan(0.95);
    expect(e.detail[0]).toBeLessThanOrEqual(1);
    expect(e.detail[1]).toBe(0);
    expect(e.detail[5]).toBe(0);
    const v = e.voices.find((x) => x.active && x.id === 1)!;
    expect([v.source, v.pitch]).toEqual([2, 50]);
    expect(v.x).toBeCloseTo(0.2, 3);
    expect(v.y).toBeCloseTo(0.7, 3);
    expect(v.level).toBeGreaterThan(0.1);
  });

  test('a tone changes hands without a break', () => {
    const { layers, L, e } = render(3, [[0, drop(0, 50, TIGHT)], [1.5, drop(0, 50, { ...TIGHT, source: 4 })]], DRY);
    expect(rms(layers[LAYERS], 1.51 * SR, 3 * SR)).toBe(0);
    expect(rms(layers[LAYERS + 4], 1.51 * SR, 3 * SR)).toBeGreaterThan(0.7 * rms(layers[LAYERS], SR, 1.5 * SR));
    expect(hiss(L, 1.5)).toBeLessThan(-110);
    expect(e.voices.filter((v) => v.active)).toHaveLength(1);
  });

  test.each([0.35, 1])('at space %d the room rings as long as it says', (space) => {
    // Many voices, as the tail of one steady sine comes and goes.
    const played = [72, 76, 79, 81, 84].flatMap((pitch, i): Timed[] => [[0, drop(i, pitch, { spread: 1, flow: 1 })], [1, { type: 'level', tone: i, level: 0 }]]);
    const { layers, e } = render(5.5, played, { space });
    const fell = (db(rms(layers[ROOM], 2 * SR, 3 * SR)) - db(rms(layers[ROOM], 4 * SR, 5 * SR))) / 2;
    expect(60 / fell / e.inside.reverb).toBeGreaterThan(0.7);
    expect(60 / fell / e.inside.reverb).toBeLessThan(1.3);
  });

  test('all twelve at their loudest stay under the ceiling, and a busy moment is as loud as it should be', () => {
    const loud = (n: number, more: object, m: number) => {
      const pairs = Array.from({ length: n }, (_, a) => Array.from({ length: a }, (_, b): [number, number, number] => [a, b, m])).flat();
      const { L, R } = render(4, [...Array.from({ length: n }, (_, i): Timed => [0, drop(i, 38 + [0, 7, 12, 15, 19, 22, 27, 31, 34, 36, 41, 46][i], { x: i / n, ...more })]), [0, mix(...pairs)]]);
      return { peak: L.reduce((a, x, i) => Math.max(a, Math.abs(x), Math.abs(R[i])), 0), level: db(Math.hypot(rms(L, SR), rms(R, SR)) / Math.SQRT2) };
    };
    const full = loud(TONES, { amount: 1, spread: 1, flow: 1, high: 1 }, 1);
    expect(full.peak).toBeLessThanOrEqual(0.9);
    expect(full.level).toBeLessThan(-9);
    const busy = loud(6, { flow: 0.2 }, 0.3);
    expect(busy.level).toBeGreaterThan(-19);
    expect(busy.level).toBeLessThan(-14);
    expect(busy.peak).toBeLessThan(0.7);
  });

  test('anything at all leaves it sound, then it falls silent', () => {
    const rnd = new Noise(8);
    const u = () => rnd.next() * 0.5 + 0.5;
    const any = () => ({ amount: u() * 2 - 0.5, x: u() * 2 - 0.5, high: u() * 2 - 0.5, spread: u() * 2 - 0.5, flow: u() * 2 - 0.5 });
    const events = Array.from({ length: 1500 }, (_, i): Timed => {
      const tone = Math.floor(u() * TONES);
      const e: InkEvent[] = [
        { type: 'tone', tone, id: i + 100, pitch: 24 + u() * 80, source: Math.floor(u() * SOURCES), level: u(), ...any() }, { type: 'lie', tone, ...any() },
        { type: 'mix', values: Float32Array.from({ length: TONES * TONES }, u) }, { type: 'level', tone, level: u() }, { type: 'let', tone },
        { type: 'params', values: { tone: u(), blend: u(), space: u(), volume: 1, bend: u() * 24 - 12 } },
      ];
      return [u() * 8, e[Math.floor(u() * 6)]];
    });
    const { L, R, e } = render(16, [...events, ...Array.from({ length: TONES }, (_, tone): Timed => [8.1, { type: 'let', tone }]), [8.1, { type: 'params', values: { space: 0 } }]]);
    for (const x of [L, R]) expect(x.every((v) => Number.isFinite(v) && Math.abs(v) <= 0.9)).toBe(true);
    expect(rms(L, 0, 8 * SR)).toBeGreaterThan(0.05);
    expect(e.voices.some((v) => v.active)).toBe(false);
    expect(L.slice(15 * SR).reduce((a, x) => Math.max(a, Math.abs(x)), 0)).toBeLessThan(1e-5);
  });
});
