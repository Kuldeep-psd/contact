import { readFileSync } from 'node:fs';
import { Note } from 'tonal';
import { expect, test } from 'vitest';
import { fit, read } from '../src/arrangement';
import { Tuning } from '../src/tuning';
import { INSTRUMENTS, KINDS, PULSES, WIRES } from '../src/wire/events';
import { DEFAULTS, GROUPS, type Settings } from '../src/wire/settings';
import { MOST_BEATS } from '../src/wire/strums';
import { crossing, harmonicAt, lengthOf, snap } from '../src/wire/wires';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
/** ROOT and LEAST from src/wire/start.ts, and the stage, for each stage. */
const STAGES = { wide: { root: 1600, least: 84, width: 1920, height: 1012 }, tall: { root: 560, least: 52, width: 390, height: 720 } };
/** The notes each piece's wires sound, on both stages. */
const NOTES: Record<string, string[]> = {
  star: ['D2', 'D2', 'D2', 'D2', 'D2', 'A2', 'A2', 'A2', 'A2', 'A2', 'D3', 'D3'],
  fingerpicked: ['Bb2', 'D3', 'F3', 'A3', 'D4', 'F4', 'G4', 'A4', 'Bb4', 'C5', 'D5'],
  'twelve-spokes': ['A2', 'B2', 'C3', 'D3', 'E3', 'F3', 'G#3', 'A3', 'C4', 'D4', 'E4', 'F4'],
  'feedback-choir': ['E1', 'B1', 'E2', 'F2', 'G2', 'B2'],
  'raga-rising': ['D3', 'A3', 'B3', 'C#4', 'D4', 'E4', 'F#4', 'G#4', 'A4', 'B4', 'D5'],
  'glass-rain': ['E5', 'D6', 'E6', 'F6', 'A6', 'B6', 'D7', 'E7'],
  'dead-strings': ['A2', 'D3', 'E3', 'F3', 'A3', 'D4', 'G4', 'B4'],
};
/** Where in the beat each piece's strokes may begin: on a sixteenth, or a thirty-second for a tremolo, a third for swing, or a sixteenth swung a little. */
const GRID: Record<string, number> = { 'glass-rain': 8, 'dead-strings': 12, fingerpicked: 24 };
type Ends = { ax: number; ay: number; bx: number; by: number };
type KeptMagnet = { slot: number; wire: number; at: number; pulse: number; start: number };
type KeptStrum = Ends & { slot: number; kind: string; beats: number; start: number; moves: number[] };
type Kept = { instrument: string; strum: string; wires: Ends[]; magnets: (KeptMagnet & { mute: boolean })[]; strums: (KeptStrum & { mute: boolean })[] };
const open = (slug: string, stage: 'wide' | 'tall') => read(readFileSync(`public/pieces/wire/${slug}.${stage}.contact`, 'utf8'), PROGRAMS);

for (const slug of Object.keys(NOTES))
  for (const stage of ['wide', 'tall'] as const)
    test(`${slug} on the ${stage} stage opens as written`, () => {
      const a = open(slug, stage);
      expect(a.program).toBe('wire');
      expect(a.stage).toBe(stage);
      expect(Object.keys(a.settings).sort()).toEqual(Object.keys(DEFAULTS).sort());
      // What the wires are, and how new strums strike, have no control in GROUPS, so fit() leaves them out: checked by hand.
      const { instrument, strum, ...rest } = a.settings as Settings;
      expect(INSTRUMENTS).toContain(instrument);
      expect(KINDS).toContain(strum);
      expect(fit(a.settings, DEFAULTS, GROUPS)).toEqual({ ...rest, instrument: DEFAULTS.instrument, strum: DEFAULTS.strum });
      const k = a.kept as Kept;
      expect(k.instrument).toBe(instrument);
      expect(k.strum).toBe(strum);
      // Both stages are the same piece.
      if (stage === 'tall') expect(a.settings).toEqual(open(slug, 'wide').settings);

      const s = a.settings as Settings;
      const { root, least, width, height } = STAGES[stage];
      const ladder = new Tuning({ ...s, octave: s.octave - 1 });
      const { wires, magnets, strums } = k;
      expect(wires.length).toBeLessThanOrEqual(WIRES);
      // Each on its note already, so nothing moves as it opens.
      const notes = wires.map((w) => {
        const { pitch, length } = snap(lengthOf(w), root, ladder, least);
        expect(Math.abs(length - lengthOf(w))).toBeLessThan(0.5);
        return Math.round(pitch);
      });
      expect(notes.sort((x, y) => x - y)).toEqual(NOTES[slug].map((n) => Note.midi(n)));

      // Everything, the strums' hands too, clear of the edges and of the buttons at the top and bottom.
      const inside = (x: number, y: number) => x >= 30 && x <= width - 30 && y >= 90 && y <= height - 120;
      for (const w of wires) expect(inside(w.ax, w.ay) && inside(w.bx, w.by)).toBe(true);
      for (const t of strums) expect(inside(t.ax, t.ay) && inside(t.bx, t.by)).toBe(true);
      for (const t of strums) for (let i = 0; i < t.moves.length; i += 3) expect(inside(t.moves[i], t.moves[i + 1])).toBe(true);

      expect(magnets.length + strums.length).toBeLessThanOrEqual(8);
      expect(new Set([...magnets, ...strums].map((p) => p.slot)).size).toBe(magnets.length + strums.length);
      // One magnet a wire, on a node, so that it sings the harmonic it was meant to.
      expect(new Set(magnets.map((m) => m.wire)).size).toBe(magnets.length);
      for (const m of magnets) {
        expect(wires[m.wire]).toBeDefined();
        expect(m.pulse).toBeLessThan(PULSES.length);
        expect(harmonicAt(m.at).t).toBeCloseTo(m.at, 3);
        expect(m.start).toBeGreaterThanOrEqual(0);
        expect(m.start).toBeLessThanOrEqual(PULSES[m.pulse] || 4);
      }

      for (const t of strums) {
        expect(KINDS).toContain(t.kind);
        expect(Number.isInteger(t.beats) && t.beats >= 1 && t.beats <= MOST_BEATS).toBe(true);
        expect(t.start).toBeGreaterThanOrEqual(0);
        expect(t.start).toBeLessThanOrEqual(2 * t.beats);
        const at = (i: number) => ({ x: t.moves[3 * i], y: t.moves[3 * i + 1], b: t.moves[3 * i + 2] });
        const n = t.moves.length / 3;
        // A loop: the hand ends where it began, and its moves stay in the loop, in order.
        expect(at(n - 1).x).toBeCloseTo(at(0).x, 0);
        expect(at(n - 1).y).toBeCloseTo(at(0).y, 0);
        let struck = 0;
        for (let i = 1; i < n; i++) {
          const [p, q] = [at(i - 1), at(i)];
          expect(q.b).toBeGreaterThanOrEqual(p.b);
          expect(q.b).toBeLessThanOrEqual(t.beats);
          // Each stroke's first wire is struck on the piece's grid, every time round; it rakes on over the others from there.
          let first = Infinity;
          for (const w of wires)
            if (crossing(w, p.x, p.y, q.x, q.y) !== undefined) first = Math.min(first, crossing({ ax: p.x, ay: p.y, bx: q.x, by: q.y }, w.ax, w.ay, w.bx, w.by) ?? Infinity);
          if (first === Infinity) continue;
          struck++;
          const beat = t.start + p.b + (q.b - p.b) * first;
          const g = GRID[slug] ?? 4;
          expect(Math.abs(beat * g - Math.round(beat * g))).toBeLessThan(0.005 * g);
        }
        expect(struck).toBeGreaterThan(0);
      }
    });

test('the pieces between them go to every limit, and no two are alike', () => {
  const all = Object.keys(NOTES).map((slug) => ({ s: open(slug, 'wide').settings as Settings, k: open(slug, 'wide').kept as Kept }));
  // Fingerpicked keeps the tempo it was written at, for the video.
  const tempos = Object.keys(NOTES).filter((slug) => slug !== 'fingerpicked').map((slug) => (open(slug, 'wide').settings as Settings).bpm).sort((x, y) => x - y);
  expect(tempos[0]).toBe(40);
  expect(tempos.at(-1)).toBe(160);
  for (let i = 1; i < tempos.length; i++) expect(tempos[i] - tempos[i - 1]).toBeGreaterThanOrEqual(15);
  expect(new Set(all.map(({ s }) => s.scale)).size).toBe(all.length);
  expect(new Set(all.map(({ s }) => s.octave))).toEqual(new Set([1, 2, 4]));
  expect(new Set(all.map(({ s }) => s.instrument))).toEqual(new Set(INSTRUMENTS));
  expect(new Set(all.flatMap(({ k }) => k.strums.map((t) => t.kind)))).toEqual(new Set(KINDS));
  expect(new Set(all.flatMap(({ k }) => k.magnets.map((m) => m.pulse)))).toEqual(new Set(PULSES.map((_, i) => i)));
  expect(new Set(all.flatMap(({ k }) => k.magnets.map((m) => harmonicAt(m.at).n)))).toEqual(new Set([1, 2, 3, 4, 5]));
  expect(new Set(all.map(({ s }) => s.ghostOn))).toEqual(new Set([true, false]));
  expect(new Set(all.map(({ s }) => s.temperament))).toEqual(new Set(['equal', 'just']));
  // The most and the fewest at once, and loops that do not divide into a bar.
  expect(Math.max(...all.map(({ k }) => k.wires.length))).toBe(WIRES);
  expect(Math.max(...all.map(({ k }) => k.magnets.length + k.strums.length))).toBe(8);
  for (const odd of [3, 5, 7]) expect(all.some(({ k }) => k.strums.some((t) => t.beats === odd))).toBe(true);
  // A part left muted to be found, a tuning off 440, and wires laid across one another.
  expect(all.some(({ k }) => [...k.magnets, ...k.strums].some((p) => p.mute))).toBe(true);
  expect(all.some(({ s }) => s.a4 !== 440)).toBe(true);
  expect(all.some(({ k }) => k.wires.some((w, i) => k.wires.some((v, j) => j > i && crossing(w, v.ax, v.ay, v.bx, v.by) !== undefined)))).toBe(true);
});
