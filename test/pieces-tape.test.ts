import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fit, read } from '../src/arrangement';
import { MADE } from '../src/tape/samples';
import { DEFAULTS, GROUPS } from '../src/tape/settings';
import { kept, LEAST, LONGEST, opened } from '../src/tape/tapes';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
const known = (name: string) => MADE.includes(name);
/** LANES in src/tape/deck.ts and SPLICES in src/tape/shaders.ts, which need a window to load. */
const LANES = 8;
const SPLICES = 16;
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** In sixteenths, every length is a whole number, so when loops come round together again is their least common multiple. */
const together = (beats: number[]) => beats.map((b) => b * 4).reduce((a, b) => (a * b) / gcd(a, b)) / 4;

/** What each piece is for, so an edit that loses it fails: its tempo, how many tapes, and how long until they all line up. */
const PIECES: Record<string, { bpm: number; tapes: number; together: number }> = {
  breakneck: { bpm: 160, tapes: 5, together: 16 },
  echo: { bpm: 96, tapes: 7, together: 48 },
  lapped: { bpm: 150, tapes: 3, together: 78 },
  flipped: { bpm: 66, tapes: 5, together: 16 },
  'long-way-round': { bpm: 40, tapes: 6, together: 14174160 },
};

const open = (slug: string, stage: string) => read(readFileSync(`public/pieces/tape/${slug}.${stage}.contact`, 'utf8'), PROGRAMS);

for (const [slug, want] of Object.entries(PIECES))
  for (const stage of ['wide', 'tall'] as const)
    test(`${slug} on the ${stage} stage opens as written`, () => {
      const a = open(slug, stage);
      expect(a.program).toBe('tape');
      expect(a.stage).toBe(stage);
      expect(Object.keys(a.settings).sort()).toEqual(Object.keys(DEFAULTS).sort());
      expect(fit(a.settings, DEFAULTS, GROUPS)).toEqual(a.settings);
      expect(a.settings.bpm).toBe(want.bpm);

      const saved = (a.kept as { tapes: unknown[] }).tapes;
      const tapes = opened(saved, known);
      // Nothing is dropped, trimmed or left blank on the way in, and it saves back the same.
      expect(tapes).toHaveLength(want.tapes);
      expect(tapes).toHaveLength(saved.length);
      expect(kept(tapes, known)).toEqual(saved);
      for (const t of tapes) {
        // Lane 0 sits under the buttons at the top of the tall stage, so the pieces begin a lane down.
        expect(t.slot).toBeGreaterThan(0);
        expect(t.slot).toBeLessThan(LANES);
        expect(t.beats).toBeGreaterThanOrEqual(LEAST);
        expect(t.beats).toBeLessThanOrEqual(LONGEST);
        // Every splice can be seen, and each is where a hand could cut: on a sixteenth, of tape and of the sound on it.
        expect(t.pieces.length).toBeLessThanOrEqual(SPLICES);
        for (const p of t.pieces) {
          expect(p.sample === '' || known(p.sample)).toBe(true);
          expect(p.lost).toBeUndefined();
          expect(Number.isInteger(p.beats * 4) && Number.isInteger(p.from * 4)).toBe(true);
        }
        expect(t.pieces.some((p) => p.sample)).toBe(true);
      }
      expect(together(tapes.map((t) => t.beats))).toBe(want.together);
    });

test('each piece is the same on both stages', () => {
  for (const slug of Object.keys(PIECES)) expect(open(slug, 'tall').kept).toEqual(open(slug, 'wide').kept);
});

test('no two pieces share a key, a scale or a tempo', () => {
  const all = Object.keys(PIECES).map((slug) => open(slug, 'wide').settings);
  for (const k of ['key', 'scale', 'bpm'] as const) expect(new Set(all.map((s) => s[k])).size).toBe(all.length);
});

const tapesOf = (slug: string) => opened((open(slug, 'wide').kept as { tapes: unknown[] }).tapes, known);

test('lapped is one tune on two tapes, one an eighth of blank tape longer', () => {
  const [a, b] = tapesOf('lapped');
  expect(b.pieces.slice(0, -1)).toEqual(a.pieces);
  expect(b.pieces.at(-1)).toEqual({ beats: 0.5, sample: '', from: 0 });
});

test('echo is one guitar on four tapes, each a dotted eighth behind, and voices left muted', () => {
  const tapes = tapesOf('echo');
  const guitars = tapes.filter((t) => t.pieces[0].sample === 'guitar');
  expect(guitars.map((t) => t.start)).toEqual([0, 0.75, 1.5, 2.25]);
  for (const t of guitars) expect(t.pieces).toEqual([{ beats: 8, sample: 'guitar', from: 0 }]);
  expect(tapes.filter((t) => t.mute).map((t) => t.pieces[0].sample)).toEqual(['ooh']);
});

test('flipped cuts its bass just as it cuts its chords, so the two stay together', () => {
  const tapes = tapesOf('flipped');
  const cuts = (sample: string) => tapes.find((t) => t.pieces[0].sample === sample)!.pieces.map(({ beats, from }) => [beats, from]);
  expect(cuts('bass')).toEqual(cuts('keys'));
});
