import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fit, read } from '../src/arrangement';
import { Fall, type Rod } from '../src/beads/fall';
import { DEFAULTS, GROUPS } from '../src/beads/settings';
import { PACES } from '../src/beads/streams';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
const STAGES = { wide: [1920, 1012], tall: [390, 720] } as const;
/** A bead's size by what it is made of, as in src/beads/start.ts, which needs a browser. */
const SIZE = [14, 15, 11.5];
/** How many times a bead may land, as in src/beads/fall.ts. */
const MOST = 20;
type Stream = { slot: number; mute: boolean; x: number; y: number; material: number; beats: number; start: number };
type Landing = { beat: number; x: number; rod: number };
/** What one bead does: where it lands and when, and the beat it comes to rest on, if it does. */
type Heard = Landing[] & { rest?: number };

const open = (slug: string, stage: 'wide' | 'tall') => read(readFileSync(`public/pieces/beads/${slug}.${stage}.contact`, 'utf8'), PROGRAMS);

/** Where one bead from a stream lands, and when, counting from when it lets go. */
function landings(rods: Rod[], s: Stream, stage: 'wide' | 'tall', grid: (typeof DEFAULTS)['grid']): Heard {
  const [w, h] = STAGES[stage];
  const fall = new Fall(w, h);
  fall.rods = rods;
  fall.grid = { sixteenths: 1 / 4, triplets: 1 / 6, free: 0 }[grid];
  const bead = fall.drop(s.slot + 2, s.material, SIZE[s.material] * (stage === 'tall' ? 0.75 : 1), s.x, s.y, 0);
  const out: Heard = [];
  for (;;) {
    const f = bead.flights.at(-1)!;
    if (!f.rod) return out;
    const beat = f.from + f.given;
    out.push({ beat, x: fall.at(f, beat).x, rod: rods.indexOf(f.rod) });
    if (!fall.bounce(bead)) return Object.assign(out, { rest: bead.rest });
  }
}

/** What each piece is there to show, beyond opening and playing. */
const SHOWS: Record<string, (a: { rods: Rod[]; streams: Stream[]; settings: typeof DEFAULTS; w: number; heard: Heard[] }) => void> = {
  // The program at its limits: every stream there can be at the quickest pace, every rod there can be, and beads that bounce
  // in their own time until they lie still, so that most of the beads there may be are in the air at once.
  downpour: ({ rods, streams, settings, w, heard }) => {
    expect(rods).toHaveLength(24);
    expect(streams).toHaveLength(8);
    for (const s of streams) expect(s.beats).toBe(0.5);
    expect(settings.grid).toBe('free');
    expect(settings.scale).toBe('major pentatonic');
    // Each lasts as long as it bounces, and one comes every half beat from each stream.
    const air = heard.reduce((n, h, i) => n + ((h.rest ?? h.at(-1)!.beat) + 0.7) / streams[i].beats, 0);
    expect(air).toBeGreaterThan(75);
    expect(heard.filter((h) => h.rest !== undefined).length).toBeGreaterThanOrEqual(2);
    // Long floors that ring, and short leaves that are dry: a rod's length is how long what lands on it rings.
    const lengths = rods.map((r) => Math.hypot(r.bx - r.ax, r.by - r.ay)).sort((a, b) => b - a);
    expect(lengths[2]).toBeGreaterThan(1.6 * lengths[3]);
    expect(lengths[2] / (w * 0.4)).toBeGreaterThan(0.5);
    // Two come in only when they are let in.
    expect(streams.filter((s) => s.mute).map((s) => s.slot)).toEqual([6, 7]);
  },
  // Two runs drawn as mirror images play each other upside down: in the chromatic scale that is exact.
  'marble-run': ({ rods, streams, settings, w, heard }) => {
    expect(settings.scale).toBe('chromatic');
    const [left, right, axis] = heard;
    expect(left.length).toBeGreaterThanOrEqual(8);
    // One bead to a side: each run is over before the next is let go.
    expect(left.at(-1)!.beat).toBeLessThanOrEqual(streams[0].beats);
    // The bead on the axis bounces to a stop on a level rod.
    expect(axis.rest).toBeDefined();
    expect(right.map((l) => l.beat)).toEqual(left.map((l) => l.beat));
    right.forEach((l, i) => expect(l.x + left[i].x).toBeCloseTo(w, 3));
    expect(streams[1].x).toBe(w - streams[0].x);
    expect(rods.some((r) => r.ax === w - rods[0].ax && r.ay === rods[0].ay)).toBe(true);
  },
  // As many streams as there can be, at every pace there is.
  clockwork: ({ streams, settings, heard }) => {
    expect(streams).toHaveLength(8);
    expect(new Set(streams.map((s) => s.beats))).toEqual(new Set(PACES));
    // Every stream is taken, so a tap drops one bead rather than pushing out the first.
    expect(settings.streamOn).toBe(false);
    // The quickest one is not a single tick but a bead bouncing down its rod, a sixteenth apart.
    const tick = heard[streams.findIndex((s) => s.beats === 0.5)];
    expect(tick.length).toBeGreaterThanOrEqual(3);
    expect(new Set(tick.map((l) => l.rod)).size).toBe(1);
    tick.slice(1).forEach((l, i) => expect(l.beat - tick[i].beat).toBeCloseTo(i ? 0.25 : 0.5, 6));
  },
  // A V too narrow to fall through keeps a bead until it has landed all it may, on one side and then the other.
  rattles: ({ heard }) => {
    const trapped = heard.filter((h) => h.length === MOST);
    expect(trapped.length).toBeGreaterThanOrEqual(3);
    for (const h of trapped) {
      // Both sides of it, over and over: two notes, one either side of where the columns meet.
      const sides = new Map<number, number>();
      for (const l of h) sides.set(l.rod, (sides.get(l.rod) ?? 0) + 1);
      expect([...sides.values()].filter((n) => n >= 5)).toHaveLength(2);
    }
  },
  // Each bead takes more than twice the stream's pace to fall, so the tune is always being sung by two at once.
  round: ({ streams, settings, heard: [tune] }) => {
    expect(streams).toHaveLength(1);
    expect(settings.temperament).toBe('just');
    expect(tune.at(-1)!.beat).toBeGreaterThan(2 * streams[0].beats);
  },
};

for (const slug of Object.keys(SHOWS))
  for (const stage of ['wide', 'tall'] as const)
    test(`${slug} on the ${stage} stage opens as it was made, and plays`, () => {
      const a = open(slug, stage);
      expect(a.program).toBe('beads');
      expect(a.stage).toBe(stage);
      expect(Object.keys(a.settings).sort()).toEqual(Object.keys(DEFAULTS).sort());
      expect(fit(a.settings, DEFAULTS, GROUPS)).toEqual(a.settings);
      const settings = a.settings as typeof DEFAULTS;

      const { material, rods, streams } = a.kept as { material: string; rods: Rod[]; streams: Stream[] };
      // Kept here, as fit() puts the setting back to glass: it has no control in the panel.
      expect(['wood', 'glass', 'metal']).toContain(material);
      const [w, h] = STAGES[stage];
      // What open() would drop or move: too many, too short, off the stage, or under the buttons.
      expect(rods.length).toBeLessThanOrEqual(24);
      expect(streams.length).toBeGreaterThan(0);
      expect(streams.length).toBeLessThanOrEqual(8);
      expect(new Set(streams.map((s) => s.slot)).size).toBe(streams.length);
      for (const r of rods) {
        expect(Math.hypot(r.bx - r.ax, r.by - r.ay)).toBeGreaterThanOrEqual(34);
        for (const x of [r.ax, r.bx]) expect(x > 0 && x < w).toBe(true);
        for (const y of [r.ay, r.by]) expect(y > 90 && y < h - 120).toBe(true);
      }
      const heard = streams.map((s) => {
        expect(PACES).toContain(s.beats);
        expect(s.start >= 0 && s.start < s.beats).toBe(true);
        expect([0, 1, 2]).toContain(s.material);
        expect(s.x >= 26 && s.x <= w - 26 && s.y > 90 && s.y < h - 120).toBe(true);
        // Its beads land on something, so it is heard as soon as it opens.
        const l = landings(rods, s, stage, settings.grid);
        expect(l.length).toBeGreaterThan(0);
        return l;
      });
      SHOWS[slug]({ rods, streams, settings, w, heard });
    });

test('the pieces are not alike', () => {
  const all = Object.keys(SHOWS).map((slug) => open(slug, 'wide').settings as typeof DEFAULTS);
  for (const k of ['bpm', 'scale'] as const) expect(new Set(all.map((s) => s[k])).size).toBe(all.length);
  // From as dark as it goes to nearly as bright.
  expect(Math.min(...all.map((s) => s.tone))).toBeLessThanOrEqual(0.1);
  expect(Math.max(...all.map((s) => s.tone))).toBeGreaterThanOrEqual(0.9);
});
