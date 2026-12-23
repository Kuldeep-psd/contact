import { readFileSync } from 'node:fs';
import { Note } from 'tonal';
import { expect, test, vi } from 'vitest';
import { fit, read } from '../src/arrangement';
import { bands, chord, VOICINGS } from '../src/silk/chords';
import { Tuning } from '../src/tuning';

const PROGRAMS = { grass: 1, ice: 1, silk: 1, beads: 1, ink: 1, gears: 1, tape: 1, wire: 1 };
const STAGES = { wide: { width: 1920, height: 1012 }, tall: { width: 390, height: 720 } };
/** The chord each pin holds, and its lowest note, in the order they are kept: that is the piece. */
const CHORDS: Record<string, Record<'wide' | 'tall', string[]>> = {
  vertigo: {
    wide: ['Cdim C3', 'Ddim D3', 'Ebdim Gb3', 'Fdim Ab3', 'Gbdim C4', 'Abdim Ab4', 'Adim A4', 'Bdim D5'],
    tall: ['Cdim C3', 'Ddim D3', 'Ebdim Gb3', 'Fdim Ab3', 'Gbdim C4', 'Abdim Ab4', 'Adim A4', 'Bdim D5'],
  },
  'music-box': { wide: ['F C5', 'Bdim D5', 'Em B5'], tall: ['F C5', 'Bdim D5', 'Em B5'] },
  'three-against-four': { wide: ['Dm F2', 'Gm Bb2', 'C#dim E3'], tall: ['Dm F2', 'Gm Bb2', 'C#dim E3'] },
  'falling-glass': { wide: ['Daug Gb6', 'F#aug D6', 'A#aug Bb5', 'Daug D6'], tall: ['Caug E6', 'Eaug C6', 'F#aug Bb5', 'A#aug D6'] },
  undertow: { wide: ['Dsus2/E A1'], tall: ['Dsus2/E E2'] },
};
interface Pin { slot: number; mute: boolean; solo: boolean; u: number; v: number; from: { x: number; y: number }; to: { x: number; y: number }; pull: number; open: number }

for (const slug of Object.keys(CHORDS))
  for (const stage of ['wide', 'tall'] as const)
    test(`${slug} on the ${stage} stage opens as written`, async () => {
      // The settings reach for the device, which node does not have.
      vi.stubGlobal('matchMedia', () => ({ matches: false }));
      const { DEFAULTS, GROUPS } = await import('../src/silk/settings');
      const text = readFileSync(`public/pieces/silk/${slug}.${stage}.contact`, 'utf8');
      const a = read(text, PROGRAMS);
      expect(a.program).toBe('silk');
      expect(a.stage).toBe(stage);
      expect(Object.keys(a.settings).sort()).toEqual(Object.keys(DEFAULTS).sort());
      expect(fit(a.settings, DEFAULTS, GROUPS)).toEqual(a.settings);

      const { pins, breeze } = a.kept as { pins: Pin[]; breeze: { mute: boolean; solo: boolean } };
      expect(Object.keys(breeze).sort()).toEqual(['mute', 'solo']);
      // Up to eight, each in a place of its own, and something heard: soloed tracks if any are, otherwise those not muted.
      expect(pins.length).toBeGreaterThan(0);
      expect(pins.length).toBeLessThanOrEqual(8);
      expect(pins.map((p) => p.slot)).toEqual(pins.map((_, i) => i));
      const soloing = breeze.solo || pins.some((p) => p.solo);
      expect([breeze, ...pins].some((t) => (soloing ? t.solo : !t.mute))).toBe(true);
      // What programs share comes along to the next one, so A4 stays where everyone expects it, and pinning stays on.
      expect(a.settings).toMatchObject({ a4: 440, pinOn: true });

      const s = a.settings as typeof DEFAULTS;
      const tuning = new Tuning(s);
      const count = bands(tuning.size, stage === 'tall');
      expect(pins.map((p) => {
        const c = chord(tuning, Math.floor(p.u * count), Math.min(VOICINGS - 1, Math.floor((1 - p.v) * VOICINGS)));
        return `${c.name} ${Note.fromMidi(Math.round(Math.min(...c.pitches)))}`;
      })).toEqual(CHORDS[slug][stage]);

      const { width, height } = STAGES[stage];
      const slack = Math.max(96, Math.min(width, height) * 0.21);
      for (const p of pins) {
        for (const n of [p.u, p.v, p.from.x, p.from.y, p.to.x, p.to.y, p.pull, p.open]) expect(n).toBeGreaterThanOrEqual(0), expect(n).toBeLessThanOrEqual(1);
        expect(p.from).toEqual({ x: p.u, y: p.v });
        // Clear of the edges and of the buttons at the top and bottom, so nothing is moved as it opens.
        expect(p.to.x * width).toBeGreaterThanOrEqual(30);
        expect(p.to.x * width).toBeLessThanOrEqual(width - 30);
        expect(p.to.y * height).toBeGreaterThan(90);
        expect(p.to.y * height).toBeLessThan(height - 120);
        // Silk does not stretch, and a pin taken hold of again keeps its sound: the fold is as far and as high as its pull and open say.
        const dx = (p.to.x - p.u) * width, dy = (p.to.y - p.v) * height;
        expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(slack);
        expect(p.pull).toBeCloseTo(Math.min(1, Math.hypot(dx, dy) / (slack * 0.94)), 2);
        expect(p.open).toBeCloseTo(Math.max(0, Math.min(1, 0.4 - (0.6 * dy) / slack)), 2);
        // A tap on a pin pulled less than this (FOLD in program.ts) takes it out.
        expect(p.pull).toBeGreaterThanOrEqual(0.14);
      }
    });
