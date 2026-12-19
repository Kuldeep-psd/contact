import { expect, test } from 'vitest';
import { fit, num, phase, read, slotted } from '../src/arrangement';
import { NOTES, SCALE, unit, type Group } from '../src/panel';
import { COMMON } from '../src/settings';

const defaults = { ...COMMON, tone: 0.5, on: true, count: 3 };
const groups: Group<typeof defaults>[] = [['Sound', [unit('tone', 'Tone'), ...NOTES, ...SCALE]]];

test('a file that is not ours, or is from a later version, is refused in words', () => {
  const programs = { beads: 1 };
  for (const text of ['', 'RIFF....', '[]', 'null', '{"a":1}']) expect(() => read(text, programs)).toThrow('not a Contact arrangement');
  for (const a of [{ contact: 2, program: 'beads' }, { contact: 1, program: 'rain' }, { contact: 1, program: 'toString' }]) expect(() => read(JSON.stringify(a), programs)).toThrow('newer Contact');
  expect(read('{"contact":1,"program":"beads"}', programs)).toEqual({ contact: 1, program: 'beads', stage: 'wide', settings: {}, kept: {} });
});

test('settings from a file are only taken if the panel could have set them', () => {
  expect(fit({ tone: 0.2, key: 'G', on: false }, defaults, groups)).toEqual({ ...defaults, tone: 0.2, key: 'G', on: false });
  expect(fit({ tone: 1e9, key: 'H', scale: 4, on: 'yes', volume: null, extra: 1, __proto__: { a4: 1 }, count: 99 }, defaults, groups)).toEqual({ ...defaults, tone: 1 });
  expect(fit(undefined, defaults, groups)).toEqual(defaults);
});

test('a file cannot put a slider between its steps, and leaves one that was on a step where it was', () => {
  expect(fit({ tone: 0.4234 }, defaults, groups).tone).toBe(0.42);
  for (let i = 0; i <= 100; i++) expect(fit({ tone: i / 100 }, defaults, groups).tone).toBe(i / 100);
});

test('what is kept has a place of its own, however the file has it', () => {
  const eight = slotted([{ slot: 3 }, { slot: 3, mute: true, solo: true }, { slot: 'x' }, null, ...Array(9).fill({ slot: 99 })]);
  expect(eight).toHaveLength(8);
  expect(new Set(eight.map((k) => k.slot)).size).toBe(8);
  expect(eight[1]).toMatchObject({ mute: false, solo: true });
  expect(num(NaN, 0, 1, 0.5)).toBe(0.5);
  expect([phase(13, 4), phase(-1, 4), phase(8, 4)]).toEqual([1, 3, 0]);
});
