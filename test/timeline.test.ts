import { expect, test } from 'vitest';
import type { Trail } from '../src/grass/trails';
import { SOURCES } from '../src/synth/engine';
import { Tempo } from '../src/tempo';
import { COLUMNS, FIRST_SOURCE, SPAN, Timeline } from '../src/timeline';

const trail = { slot: 0, mute: false, solo: false, points: [], beats: 4, start: 2, done: 0, seg: 1, held: 0, notes: [] } satisfies Trail;
const quiet = new Float32Array(FIRST_SOURCE + SOURCES);
const note = (id: number, source: number) => ({ id, source, pitch: 60, x: 0, y: 0, level: 0.1 });

test('the timeline marks each note once, each beat, and each time a trail comes round', () => {
  const line = new Timeline(new Tempo(60), String);
  for (let t = 0; t < 12; t += 0.032) line.record(t, quiet, t > 3 && t < 5 ? [note(7, 2)] : [], [trail]);
  expect(line.notes.map((n) => [n.source, n.name])).toEqual([[2, '60']]);
  expect(line.notes[0].time).toBeCloseTo(3, 1);
  expect(line.beats).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  expect(line.loops.map((l) => l.time)).toEqual([2, 6, 10]);
});

test('a change of tempo leaves the past where it was', () => {
  const tempo = new Tempo(60);
  const line = new Timeline(tempo, String);
  for (let t = 0; t < 3.5; t += 0.032) line.record(t, quiet, [], []);
  tempo.set(120, 3.5);
  for (let t = 3.5; t < 5; t += 0.032) line.record(t, quiet, [], []);
  expect(line.beats.slice(0, 5)).toEqual([1, 2, 3, 3.75, 4.25]);
});

test('it keeps a full span and no more, and a new trail starts with an empty past', () => {
  const line = new Timeline(new Tempo(60), String);
  const loud = new Float32Array(quiet.length).fill(0.5);
  const end = 60;
  for (let t = 0, id = 0; t < end; t += 0.032) line.record(t, loud, [note(id++, 2), note(id++, 3)], [trail]);
  expect(Math.min(...line.times)).toBeLessThan(end - SPAN);
  expect(line.notes.length).toBeLessThan(2 * COLUMNS);
  line.forget(2);
  expect(Math.max(...line.peaks[FIRST_SOURCE + 2])).toBe(0);
  expect(Math.max(...line.peaks[FIRST_SOURCE + 3])).toBe(0.5);
  expect(new Set(line.notes.map((n) => n.source))).toEqual(new Set([3]));
  expect(line.loops).toEqual([]);
});

test('what comes round is marked wherever in the beat it begins', () => {
  const line = new Timeline(new Tempo(60), String);
  for (let t = 0; t < 12; t += 0.032) line.record(t, quiet, [], [{ slot: 1, start: 1.49, beats: 4 }]);
  expect(line.loops.map((l) => l.time)).toEqual([1.49, 5.49, 9.49]);
});
