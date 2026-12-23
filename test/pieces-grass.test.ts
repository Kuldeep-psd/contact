import { readFileSync } from 'node:fs';
import { expect, test, vi } from 'vitest';
vi.hoisted(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));
import { fit, read } from '../src/arrangement';
import { Field } from '../src/grass/field';
import { DEFAULTS, GROUPS, type Settings } from '../src/grass/settings';
import { Trails, type Point } from '../src/grass/trails';
import { aim } from '../src/grass/view';
import { Tempo } from '../src/tempo';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
const SLUGS = ['swarm', 'gamelan', 'waterfall', 'falling-canon', 'wind-song'];

interface Saved { slot: number; mute: boolean; solo: boolean; beats: number; start: number; held: number; points: Point[] }
const open = (slug: string, stage: 'wide' | 'tall') => read(readFileSync(`public/pieces/grass/${slug}.${stage}.contact`, 'utf8'), PROGRAMS);

for (const slug of SLUGS)
  for (const stage of ['wide', 'tall'] as const)
    test(`${slug} opens on the ${stage} stage with nothing out of range`, () => {
      const a = open(slug, stage);
      expect(a.program).toBe('grass');
      expect(a.stage).toBe(stage);
      expect(Object.keys(a.settings).sort()).toEqual(Object.keys(DEFAULTS).sort());
      const settings = a.settings as Settings;
      expect(fit(settings, DEFAULTS, GROUPS)).toEqual(settings);
      const kept = a.kept as { trails: Saved[]; wind: { mute: boolean; solo: boolean } };
      expect(kept.wind).toEqual({ mute: false, solo: false });
      const { trails } = kept;
      // As open() takes them: at most eight, each in a place of its own, looping over 2 to 32 whole beats.
      expect(trails.length).toBeGreaterThan(0);
      expect(trails.length).toBeLessThanOrEqual(8);
      expect(new Set(trails.map((t) => t.slot)).size).toBe(trails.length);
      const field = new Field({ ...settings, climb: Number(settings.climb) });
      const tempo = new Tempo(settings.bpm);
      const playing = new Trails(field, tempo, () => {});
      for (const t of trails) {
        expect(t.slot >= 0 && t.slot <= 7).toBe(true);
        expect(t.mute || t.solo).toBe(false);
        expect(Number.isInteger(t.beats) && t.beats >= 2 && t.beats <= 32).toBe(true);
        expect(t.start >= 0 && t.start < t.beats).toBe(true);
        expect(t.points.length).toBeGreaterThanOrEqual(2);
        expect(t.points[0].t).toBe(0);
        const last = t.points[t.points.length - 1].t;
        expect(last).toBeLessThanOrEqual(600);
        expect(t.held >= 0 && t.held <= last).toBe(true);
        t.points.forEach((p, i) => {
          expect(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1).toBe(true);
          if (i) expect(p.t).toBeGreaterThanOrEqual(t.points[i - 1].t);
          // On a phone the buttons cover the top 90 and the bottom 120 of the 720 stage units.
          if (stage === 'tall') expect(aim(p.y) > 120 / 720 && aim(p.y) < 1 - 90 / 720).toBe(true);
        });
        playing.put({ ...t, points: t.points.map((p) => ({ ...p })) }, 0);
      }
      // Every trail plays: more than one note, or one held.
      for (const t of playing.list) expect(t.notes.length > 1 || t.notes[0].long! > 0).toBe(true);
    });

test('each piece is the same idea on both stages', () => {
  for (const slug of SLUGS) {
    const [wide, tall] = (['wide', 'tall'] as const).map((s) => open(slug, s));
    const loops = (a: typeof wide) => (a.kept as { trails: Saved[] }).trails.map((t) => [t.beats, t.start]);
    // A phone has fewer voices, so its stage may leave a trail out, but never adds one.
    for (const l of loops(tall)) expect(loops(wide)).toContainEqual(l);
    expect(loops(tall).length).toBeGreaterThanOrEqual(loops(wide).length - 1);
    for (const k of ['key', 'scale', 'temperament', 'bpm', 'windOn'] as const) expect((tall.settings as Settings)[k]).toBe((wide.settings as Settings)[k]);
  }
});

test('no two pieces share a tempo or a scale', () => {
  const wide = SLUGS.map((s) => open(s, 'wide').settings as Settings);
  expect(new Set(wide.map((s) => s.bpm)).size).toBe(SLUGS.length);
  expect(new Set(wide.map((s) => s.scale)).size).toBe(SLUGS.length);
});
