import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fit, read } from '../src/arrangement';
import { KINDS, SOUNDS, type Kind } from '../src/gears/events';
import { sounds } from '../src/gears/notes';
import { DEFAULTS, GROUPS, type Settings } from '../src/gears/settings';
import { MOST, SIZES, Train } from '../src/gears/train';
import { Tuning } from '../src/tuning';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
type Saved = { kind: Kind; teeth: number; snapped: number[]; step?: number; stopped?: boolean };
const SLUGS = ['clockwork', 'footwork', 'fives-and-sevens', 'drunk-walk', 'one-tooth'];
const open = (slug: string, stage: 'wide' | 'tall') => read(readFileSync(`public/pieces/gears/${slug}.${stage}.contact`, 'utf8'), PROGRAMS);
const gearsOf = (slug: string) => (open(slug, 'wide').kept as { gears: Saved[] }).gears;

/**
 * One bar of a piece as the program plays it, with its own train, teeth and notes. Each gear is a line of 48 columns, a
 * sixteenth every three and a triplet every four. The 808's notes and the keys' chords, by their lowest note, are by beat.
 */
function bar(slug: string) {
  const settings = open(slug, 'wide').settings as Settings;
  const gears = gearsOf(slug);
  const [bass, keys] = [1, 3].map((octave) => new Tuning({ ...settings, octave }));
  const train = new Train();
  train.swing = settings.swing;
  for (const s of gears) {
    const g = train.add(KINDS.indexOf(s.kind), s.teeth, s.snapped[SIZES.indexOf(s.teeth)], -1e-9, s.step ?? 0)!;
    g.held = s.stopped === true;
  }
  const hits: { gear: number; beat: number; sound: string; pitch: number }[] = [];
  const rows = gears.map(() => Array<string>(48).fill('.'));
  train.due(4 - 1e-9, (g, k, beat) => {
    const i = train.gears.indexOf(g);
    rows[i][(k * 48) / SIZES[g.size]] = 'x';
    for (const { sound, pitch } of sounds(KINDS[g.kind], g.step, bass, keys)) hits.push({ gear: i, beat, sound: SOUNDS[sound], pitch });
  });
  const name = (p: number) => bass.describe(p).name;
  const at = (beat: number) => +beat.toFixed(2);
  const lowest = (gear: number, beat: number) => Math.min(...hits.filter((h) => h.gear === gear && h.beat === beat).map((h) => h.pitch));
  return {
    hits,
    grid: gears.map((s, i) => `${s.kind.padEnd(5)} ${String(s.teeth).padStart(2)} ${rows[i].join('')}`),
    line: hits.filter((h) => h.sound === 'bass').sort((a, b) => a.beat - b.beat).map((h) => `${at(h.beat)} ${name(h.pitch)}`),
    chords: [...new Set(hits.filter((h) => h.sound === 'keys').sort((a, b) => a.beat - b.beat).map((h) => `${at(h.beat)} ${name(lowest(h.gear, h.beat))}`))],
    inKey: (p: number) => Array.from({ length: keys.size }, (_, i) => Math.round(keys.note(i).pitch) % 12).includes(Math.round(p) % 12),
  };
}

for (const slug of SLUGS)
  for (const stage of ['wide', 'tall'] as const)
    test(`${slug} on the ${stage} stage opens as written`, () => {
      const a = open(slug, stage);
      expect(a.program).toBe('gears');
      expect(a.stage).toBe(stage);
      expect(Object.keys(a.settings).sort()).toEqual(Object.keys(DEFAULTS).sort());
      expect(fit(a.settings, DEFAULTS, GROUPS)).toEqual(a.settings);
      const { gears } = a.kept as { gears: Saved[] };
      expect(gears.length).toBeGreaterThan(0);
      expect(gears.length).toBeLessThanOrEqual(MOST);
      for (const g of gears) {
        expect(KINDS).toContain(g.kind);
        const size = SIZES.indexOf(g.teeth);
        expect(size).toBeGreaterThanOrEqual(0);
        expect(g.snapped).toHaveLength(SIZES.length);
        // Some teeth are left on, none beyond the gear's own, and no other size kept.
        expect(g.snapped[size]).toBeGreaterThanOrEqual(0);
        expect(g.snapped[size]).toBeLessThan(2 ** g.teeth - 1);
        expect(g.snapped.filter((_, i) => i !== size)).toEqual(Array(SIZES.length - 1).fill(-1));
      }
      // The box lays itself out for each stage, so both stages hold the same gears.
      expect(a.kept).toEqual(open(slug, 'wide').kept);
    });

for (const slug of SLUGS)
  test(`${slug}: every gear that turns is heard, its notes are in key, and no sound is doubled`, () => {
    const gears = gearsOf(slug);
    const { hits, inKey } = bar(slug);
    gears.forEach((g, i) => expect(hits.some((h) => h.gear === i), `gear ${i}`).toBe(g.stopped !== true));
    for (const h of hits) if (h.sound === 'bass' || h.sound === 'keys') expect(inKey(h.pitch), `${h.sound} ${h.pitch}`).toBe(true);
    const first = new Map<string, number>();
    for (const h of hits) {
      const same = `${h.beat.toFixed(4)} ${h.sound} ${h.pitch}`;
      expect(first.get(same) ?? h.gear, same).toBe(h.gear);
      first.set(same, h.gear);
    }
  });

test('the five are each their own, and between them use every kind, size and setting there is', () => {
  const settings = SLUGS.map((slug) => open(slug, 'wide').settings as Settings);
  const gears = SLUGS.map(gearsOf);
  expect(gears.map((g) => g.length)).toEqual([MOST, 10, 8, 11, 2]);
  expect(settings.map((s) => s.bpm)).toEqual([96, 160, 118, 68, 50]);
  expect(settings.map((s) => s.swing)).toEqual([0.5, 0.5, 0.5, 0.66, 0.5]);
  expect(settings.map((s) => `${s.key} ${s.scale}`)).toEqual(['Eb minor pentatonic', 'F# harmonic minor', 'C whole tone', 'E dorian', 'Ab lydian']);
  expect(settings.map((s) => s.temperament)).toContain('just');
  expect(settings.map((s) => s.names)).toContain('all');
  const all = gears.flat();
  for (const kind of KINDS) expect(all.some((g) => g.kind === kind), kind).toBe(true);
  for (const perc of [0, 1, 2]) expect(all.some((g) => g.kind === 'perc' && (g.step ?? 0) === perc), `perc ${perc}`).toBe(true);
  for (const teeth of SIZES) expect(all.some((g) => g.teeth === teeth), `${teeth} teeth`).toBe(true);
});

test('Clockwork: the box full, straight sixteenths against triplets, an 808 that moves and four chords a bar', () => {
  const { grid, line, chords } = bar('clockwork');
  expect(grid).toEqual([
    'kick  16 x........x........x...........x.................',
    'snare  4 ............x.......................x...........',
    'hat   16 x.....x..x..x.....x...........x..x..x.....x.....',
    'perc  12 ....x.......................x...........x.......',
    'perc   3 ................x...............................',
    'bass  16 x........x......................................',
    'keys   2 x...............................................',
    'snare 12 ........x.......................x...............',
    'bass   8 ..................x.............................',
    'keys   8 ..................x.............................',
    'hat    2 ........................x.......................',
    'perc  16 .....................x.......................x..',
    'bass  16 ..............................x.................',
    'keys  12 ............................x...................',
    'bass  12 ........................................x.......',
    'keys   6 ........................................x.......',
  ]);
  expect(line).toEqual(['0 Eb2', '0.75 Eb2', '1.5 Db2', '2.5 Gb2', '3.33 Ab2']);
  expect(chords).toEqual(['0 Eb3', '1.5 Db4', '2.33 Gb3', '3.33 Ab3']);
});

test('Footwork: 3+3+2 kicks under a stream of triplet hats, an 808 jumping octaves, chopped chords', () => {
  const { grid, line, chords } = bar('footwork');
  expect(grid).toEqual([
    'kick  16 x........x........x.....x........x..............',
    'perc   4 ............x.......................x...........',
    'hat   12 x...x...x...x...x...x...x...x...x...x...x...x...',
    'bass  16 x.................x..............x..............',
    'keys  16 x........x........x........x....................',
    'kick  12 ........................................x...x...',
    'perc  16 ......x........x.......................x........',
    'bass  16 .........x..............x.......................',
    'keys  16 ....................................x.....x.....',
    'bass   8 ....................................x.....x.....',
  ]);
  expect(line).toEqual(['0 F#2', '0.75 F#3', '1.5 F#2', '2 F#3', '2.75 F#2', '3 A2', '3.5 A2']);
  expect(chords).toEqual(['0 F#3', '0.75 F#3', '1.5 F#3', '2.25 F#3', '3 A3', '3.5 A3']);
});

test('Fives and sevens: kicks in fives and rims in sevens across a bar of four, two gears stopped to start', () => {
  const { grid, line, chords } = bar('fives-and-sevens');
  expect(grid).toEqual([
    'kick  16 x..............x..............x.................',
    'perc  16 .....................x....................x.....',
    'hat   12 ....x...x.......x...x.......x...x.......x...x...',
    'bass  16 x..............x..............x.................',
    'bass  16 .....................x....................x.....',
    'keys   3 x...............x...............x...............',
    'snare  4 ................................................',
    'keys   2 ................................................',
  ]);
  expect(line).toEqual(['0 C2', '1.25 C2', '1.75 E2', '2.5 C2', '3.5 E2']);
  expect(chords).toEqual(['0 C3', '1.33 C3', '2.67 C3']);
  expect(gearsOf('fives-and-sevens').filter((g) => g.stopped).map((g) => g.kind)).toEqual(['snare', 'keys']);
});

test('Drunk walk: swung as far as it goes, the 808 walks and the chords move with it', () => {
  const { grid, line, chords } = bar('drunk-walk');
  expect(grid).toEqual([
    'perc  16 x..x..x..x..x..x..x..x..x..x..x..x..x..x..x..x..',
    'bass   2 x...............................................',
    'keys   2 x...............................................',
    'perc   4 ............x.......................x...........',
    'bass   8 ..................x.............................',
    'keys   8 ..................x.............................',
    'bass  16 ...........................x....................',
    'keys  16 ...........................x....................',
    'bass   4 ....................................x...........',
    'keys   8 ..........................................x.....',
    'bass  16 .............................................x..',
  ]);
  expect(line).toEqual(['0 E2', '1.5 G2', '2.33 A2', '3 D2', '3.83 E3']);
  expect(chords).toEqual(['0 E3', '1.5 G3', '2.33 A3', '3.5 D4']);
});

test('One tooth: two gears with a tooth each, an 808 and a chord far apart', () => {
  const { grid, line, chords } = bar('one-tooth');
  expect(grid).toEqual(['bass   2 x...............................................', 'keys  12 ............................x...................']);
  expect(line).toEqual(['0 Ab2']);
  expect(chords).toEqual(['2.33 Bb3']);
});
