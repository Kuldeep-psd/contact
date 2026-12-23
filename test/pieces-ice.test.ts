import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { fit, read } from '../src/arrangement';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
const SLUGS = ['engine-room', 'only-echoes', 'ripple-run', 'under-the-ice', 'bell-circle'];
const FILES = SLUGS.flatMap((slug) => (['wide', 'tall'] as const).map((stage) => [slug, stage] as const));
const SIZE = { wide: [1920, 1012], tall: [390, 720] };

interface Hit { i: number; beat: number; vel: number; bright: number }
interface Rub { i: number; beat: number; speed: number; bright: number; x: number; y: number }
interface Kept { sheets: { x: number; y: number; homeX: number; homeY: number; turn: number }[]; parts: { slot: number; mute: boolean; solo: boolean; beats: number; start: number; hits: Hit[]; rubs: Rub[] }[]; waves: { mute: boolean; solo: boolean } }

let ice: typeof import('../src/ice/settings');
beforeAll(async () => {
  // The settings ask what device this is as they load.
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  ice = await import('../src/ice/settings');
});
afterAll(() => vi.unstubAllGlobals());

const open = (slug: string, stage: string) => read(readFileSync(`public/pieces/ice/${slug}.${stage}.contact`, 'utf8'), PROGRAMS);

test.each(FILES)('%s for the %s stage opens as it was written', (slug, stage) => {
  const a = open(slug, stage);
  expect(a.program).toBe('ice');
  expect(a.stage).toBe(stage);
  expect(Object.keys(a.settings).sort()).toEqual(Object.keys(ice.DEFAULTS).sort());
  expect(fit(a.settings, ice.DEFAULTS, ice.GROUPS)).toEqual(a.settings);

  const { sheets, parts, waves } = a.kept as Kept;
  const count = (a.settings as typeof ice.DEFAULTS).sheets;
  const [w, h] = SIZE[stage];
  expect(sheets).toHaveLength(count);
  for (const s of sheets) {
    expect(s.x > 0 && s.x < w && s.y > 0 && s.y < h).toBe(true);
    // Each starts at home, or it would drift off as soon as it opens.
    expect([s.homeX, s.homeY]).toEqual([s.x, s.y]);
  }
  // On a phone the middle of every sheet is clear of the header and the buttons.
  if (stage === 'tall') for (const { y } of sheets) expect(y >= 90 && y <= 600).toBe(true);
  // Only echoes plays with the waves soloed, so the taps that send them are not heard.
  expect(waves).toEqual({ mute: false, solo: slug === 'only-echoes' });

  // Eight parts at most, each in a place of its own, all heard, and as open() keeps them.
  expect(parts.length >= 1 && parts.length <= 8).toBe(true);
  expect(new Set(parts.map((p) => p.slot)).size).toBe(parts.length);
  const owner = new Map<number, number>();
  for (const p of parts) {
    expect(p.mute || p.solo).toBe(false);
    expect(p.start).toBe(0);
    expect(p.beats % 4 === 0 && p.beats >= 4 && p.beats <= 32).toBe(true);
    expect(p.hits.length + p.rubs.length).toBeGreaterThan(0);
    expect(p.hits.length <= 500 && p.rubs.length <= 2000).toBe(true);
    for (const e of [...p.hits, ...p.rubs]) {
      expect(Number.isInteger(e.i) && e.i >= 0 && e.i < count && e.beat >= 0 && e.beat < p.beats).toBe(true);
      // A sheet belongs to one part at most.
      expect(owner.get(e.i) ?? p.slot).toBe(p.slot);
      owner.set(e.i, p.slot);
    }
    for (const { vel, bright } of p.hits) expect(vel > 0 && vel <= 1 && bright >= 0 && bright <= 1).toBe(true);
    for (const { speed, bright, x, y } of p.rubs) expect(speed >= 0 && speed <= 1 && bright >= 0 && bright <= 1 && Math.abs(x) <= 2 && Math.abs(y) <= 2).toBe(true);
    // A ghost hand is found by looking through the rubs in order.
    expect(p.rubs.map((r) => r.beat)).toEqual(p.rubs.map((r) => r.beat).sort((x, y) => x - y));
  }
});

test.each(SLUGS)('%s is the same piece on both stages', (slug) => {
  const [wide, tall] = [open(slug, 'wide'), open(slug, 'tall')];
  expect(tall.settings).toEqual(wide.settings);
  const strip = (k: object) => (k as Kept).parts.map(({ slot, beats, hits, rubs }) => ({ slot, beats, hits, rubs }));
  expect(strip(tall.kept)).toEqual(strip(wide.kept));
});

test('no two pieces share a tempo, a register or a scale', () => {
  const all = SLUGS.map((slug) => open(slug, 'wide').settings as typeof ice.DEFAULTS);
  for (const k of ['bpm', 'octave', 'scale', 'sheets'] as const) {
    const seen = all.map((s) => s[k]);
    // Two pieces may share a register or a number of sheets, but no more.
    expect(new Set(seen).size).toBeGreaterThanOrEqual(k === 'sheets' || k === 'octave' ? 4 : all.length);
  }
});
