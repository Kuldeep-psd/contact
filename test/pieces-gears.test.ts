import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { fit, read } from '../src/arrangement';
import { KINDS, SOUNDS, type Kind, type Kit } from '../src/gears/events';
import { sounds } from '../src/gears/notes';
import { DEFAULTS, GROUPS, type Settings } from '../src/gears/settings';
import { MOST, SIZES, Train } from '../src/gears/train';
import { Tuning } from '../src/tuning';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
type Saved = { kind: Kind; teeth: number; snapped: number[]; step?: number; bars?: number; stopped?: boolean };
const SLUGS = ['rage', 'west-coast', 'cloud', 'after-hours', 'chill', 'trap', 'crates', 'memphis', 'drill'];
const KIT: Record<string, Kit> = { rage: 'heavy', 'west-coast': 'crunchy', cloud: 'heavy', 'after-hours': 'dark', chill: 'classic', trap: 'heavy', crates: 'crunchy', memphis: 'dark', drill: 'heavy' };
const open = (slug: string, stage: 'wide' | 'tall') => read(readFileSync(`public/pieces/gears/${slug}.${stage}.contact`, 'utf8'), PROGRAMS);
const gearsOf = (slug: string) => (open(slug, 'wide').kept as { gears: Saved[] }).gears;

/** Two bars of a piece as the program plays it: every sound each gear makes, and whether a pitch is in the piece's key. */
function bar(slug: string) {
  const settings = open(slug, 'wide').settings as Settings;
  const [bass, keys] = [1, 3].map((octave) => new Tuning({ ...settings, octave }));
  const train = new Train();
  train.swing = settings.swing;
  for (const s of gearsOf(slug)) {
    const g = train.add(KINDS.indexOf(s.kind), s.teeth, s.snapped[SIZES.indexOf(s.teeth)], -1e-9, s.step ?? 0)!;
    g.held = s.stopped === true;
    g.bars = s.bars ?? 0;
  }
  const hits: { gear: number; beat: number; sound: string; pitch: number }[] = [];
  train.due(8 - 1e-9, (g, _k, beat) => {
    for (const { sound, pitch } of sounds(KINDS[g.kind], g.step, bass, keys, (open(slug, 'wide').kept as { kit?: Kit }).kit)) hits.push({ gear: train.gears.indexOf(g), beat, sound: SOUNDS[sound], pitch });
  });
  const scale = Array.from({ length: keys.size }, (_, i) => Math.round(keys.note(i).pitch) % 12);
  return { hits, inKey: (p: number) => scale.includes(Math.round(p) % 12) };
}

for (const slug of SLUGS)
  for (const stage of ['wide', 'tall'] as const)
    test(`${slug} on the ${stage} stage opens as written`, () => {
      const a = open(slug, stage);
      expect(a.program).toBe('gears');
      expect(a.stage).toBe(stage);
      // The set of sounds is not set in the panel, so it comes along with the gears.
      expect(fit(a.settings, DEFAULTS, GROUPS)).toEqual({ ...a.settings, kit: DEFAULTS.kit });
      const { gears, kit } = a.kept as { gears: Saved[]; kit?: Kit };
      expect(kit).toBe(KIT[slug]);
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
    for (const h of hits) if (h.sound === 'bass' || h.sound === 'keys' || h.sound === 'bell') expect(inKey(h.pitch), `${h.sound} ${h.pitch}`).toBe(true);
    const first = new Map<string, number>();
    for (const h of hits) {
      const same = `${h.beat.toFixed(4)} ${h.sound} ${h.pitch}`;
      expect(first.get(same) ?? h.gear, same).toBe(h.gear);
      first.set(same, h.gear);
    }
  });
