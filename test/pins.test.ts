import { expect, test } from 'vitest';
import { blown, Pins } from '../src/silk/pins';
import { Tempo } from '../src/tempo';

const at = (x: number) => ({ group: 0, id: 1, u: x, v: 0.5, from: { x, y: 0.5 }, to: { x, y: 0.4 }, pitches: [50], pull: 0.5, open: 0.5 });
const make = () => {
  const tempo = new Tempo();
  tempo.set(120, 0);
  return new Pins(tempo);
};

test('eight stay, each with its own number; a ninth takes the place of the oldest', () => {
  const pins = make();
  const all = Array.from({ length: 8 }, (_, i) => pins.add(at(i / 8), 4, 0).pin);
  expect(new Set(all.map((p) => p.slot)).size).toBe(8);
  const { pin, gone } = pins.add(at(0.5), 4, 0);
  expect(gone).toBe(all[0]);
  expect(pin.slot).toBe(all[0].slot);
  expect(pins.list).toHaveLength(8);
  pins.remove(all[3]);
  expect(pins.add(at(0.5), 4, 0)).toMatchObject({ gone: undefined, pin: { slot: all[3].slot } });
});

test('the breeze crosses once in its bars, and a pin is loudest as it passes', () => {
  const pins = make();
  const { pin } = pins.add(at(0.25), 4, 0);
  expect(pins.front(4, 4)).toBeCloseTo(0.5);
  expect(pins.front(8, 4)).toBeCloseTo(0);
  expect(pins.swell(pin, 0.25, 0.75)).toBeCloseTo(1);
  expect(pins.swell(pin, 0.75, 0.75)).toBeCloseTo(0.25);
  expect(pins.swell(pin, 0.75, 0)).toBe(1);
  // Going round has no jump in it.
  expect(pins.swell(pin, 0.9999, 1)).toBeCloseTo(pins.swell(pin, 0, 1), 2);
  expect(pin).toMatchObject({ beats: 16, start: 4 });
});

test('the breeze only draws notes of the chords it is given, high up, and not always the same ones', () => {
  const chord = [38, 45, 53, 62, 60];
  const notes = Array.from({ length: 40 }, (_, i) => blown(chord, i % 8, Math.floor(i / 8)));
  for (const n of notes) {
    expect(chord.map((p) => p % 12)).toContain(n % 12);
    expect(n).toBeGreaterThanOrEqual(65);
    expect(n).toBeLessThanOrEqual(84);
  }
  expect(new Set(notes).size).toBeGreaterThan(3);
});
