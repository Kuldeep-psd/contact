import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fit, read } from '../src/arrangement';
import { DEFAULTS, GROUPS, type Settings } from '../src/ink/settings';
import { INKS, SPECKS } from '../src/ink/water';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
/** The water's cells on each stage, which is what Ink keeps its specks in (src/ink/water.ts). */
const CELLS = { wide: [112, 59], tall: [43, 80] } as const;
const SLUGS = ['ghost-tune', 'whirlpool', 'one-note', 'glass', 'one-drop'];

interface Kept { inks: { slot: number; mute: boolean; solo: boolean; u: number; x: number[]; y: number[] }[]; drip: { mute: boolean; solo: boolean }; drops: number }
const open = (slug: string, stage: 'wide' | 'tall') => read(readFileSync(`public/pieces/ink/${slug}.${stage}.contact`, 'utf8'), PROGRAMS);

for (const slug of SLUGS)
  for (const stage of ['wide', 'tall'] as const)
    test(`${slug} on the ${stage} stage opens as it was made`, () => {
      const a = open(slug, stage);
      expect(a.program).toBe('ink');
      expect(a.stage).toBe(stage);
      expect(Object.keys(a.settings).sort()).toEqual(Object.keys(DEFAULTS).sort());
      expect(fit(a.settings, DEFAULTS, GROUPS)).toEqual(a.settings);
      const { inks, drip, drops } = a.kept as Kept;
      const [w, h] = CELLS[stage];
      const H = stage === 'wide' ? 1012 : 720;
      expect(inks.length).toBeGreaterThan(0);
      expect(inks.length).toBeLessThanOrEqual(INKS);
      expect(new Set(inks.map((i) => i.slot)).size).toBe(inks.length);
      // Something can always be heard.
      expect(inks.some((i) => !i.mute)).toBe(true);
      expect(typeof drip.mute === 'boolean' && typeof drip.solo === 'boolean').toBe(true);
      expect(Number.isInteger(drops) && drops >= 0).toBe(true);
      for (const i of inks) {
        expect(Number.isInteger(i.slot) && i.slot >= 0 && i.slot < INKS).toBe(true);
        expect(typeof i.mute === 'boolean' && typeof i.solo === 'boolean').toBe(true);
        expect(i.u).toBeGreaterThanOrEqual(0);
        expect(i.u).toBeLessThanOrEqual(1);
        expect(i.x.length).toBe(i.y.length);
        expect(i.x.length).toBeGreaterThan(0);
        expect(i.x.length).toBeLessThanOrEqual(SPECKS);
        // Clear of the buttons at the top and bottom of the stage.
        for (const x of i.x) expect(x > 0.5 && x < w - 0.5).toBe(true);
        for (const y of i.y) expect(y > (90 / H) * h && y < h - (120 / H) * h).toBe(true);
      }
    });

test('the two stages of a piece are the same piece', () => {
  for (const slug of SLUGS) {
    const [wide, tall] = [open(slug, 'wide'), open(slug, 'tall')];
    expect(tall.settings).toEqual(wide.settings);
    const [a, b] = [wide.kept as Kept, tall.kept as Kept];
    expect(b.inks.map(({ slot, mute, solo }) => [slot, mute, solo])).toEqual(a.inks.map(({ slot, mute, solo }) => [slot, mute, solo]));
    expect(b.drops).toBe(a.drops);
  }
});

test('no two pieces share a key, a scale, a tempo or a lowest octave', () => {
  const all = SLUGS.map((s) => open(s, 'wide').settings as Settings);
  for (const k of ['key', 'scale', 'bpm', 'octave'] as const) expect(new Set(all.map((s) => s[k])).size).toBe(SLUGS.length);
});
