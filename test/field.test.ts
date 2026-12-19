import { expect, test } from 'vitest';
import { Field, type FieldOptions } from '../src/grass/field';
import { GRID_X, GRID_Y, Sway } from '../src/grass/sway';
import { Trails } from '../src/grass/trails';
import { aim, pick } from '../src/grass/view';
import { Wind } from '../src/grass/wind';
import { SCALES } from '../src/panel';
import { Player } from '../src/grass/player';
import type { SynthEvent } from '../src/synth/engine';
import { Tempo } from '../src/tempo';

const BASE: FieldOptions = { key: 'D', scale: 'minor pentatonic', octave: 2, across: 12, rows: 6, climb: 2, snap: 0.5, temperament: 'equal' };
const field = new Field(BASE);
type On = Extract<SynthEvent, { type: 'on' }>;
const ons = (es: SynthEvent[]) => es.filter((e): e is On => e.type === 'on');

test('every scale on offer exists, in every key', () => {
  for (const scale of SCALES) for (const key of ['C', 'C#', 'Eb', 'F#', 'Ab', 'B']) expect(new Field({ ...BASE, scale, key }).tufts).toHaveLength(72);
});

test('pitch climbs both across and away', () => {
  expect(field.at(0, 0)!.pitch).toBe(38);
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 11; c++) {
      expect(field.at(c + 1, r)!.pitch).toBeGreaterThan(field.at(c, r)!.pitch);
      expect(field.at(c, r + 1)!.pitch).toBe(field.at(c + 2, r)?.pitch ?? field.at(c, r + 1)!.pitch);
    }
});

test.each([0, 0.5, 1])('at snap %s tufts are in tune and pitch slides smoothly unless fully snapped', (snap) => {
  const f = new Field({ ...BASE, snap });
  for (const t of f.tufts) expect(Math.abs(f.pitchAt(t.x, t.y) - t.pitch)).toBeLessThan(0.02);
  // Walk in four directions; a step of 1/400 of the field should be a small step in pitch.
  let worst = 0;
  for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]])
    for (let s = 0.05; s < 1; s += 0.15)
      for (let i = 0; i < 400; i++) {
        const at = (k: number) => [dx ? k / 400 : s, dy > 0 ? (dx ? (k / 400 + s) % 1 : k / 400) : dy < 0 ? 1 - k / 400 : s] as const;
        const [a, b] = [at(i), at(i + 1)];
        if (Math.abs(a[1] - b[1]) > 0.5) continue;
        worst = Math.max(worst, Math.abs(f.pitchAt(...a) - f.pitchAt(...b)));
      }
  if (snap < 1) expect(worst).toBeLessThan(0.75);
  else expect(worst).toBeGreaterThan(2);
});

test('aiming at a place on screen finds that place on the field', () => {
  for (let y = 0.02; y < 1; y += 0.07) expect(pick(0.4, aim(y)).y).toBeCloseTo(y, 2);
});

function hand(slide: 'glide' | 'strum' = 'glide') {
  const sent: SynthEvent[] = [];
  const p = new Player(field, { send: (e) => sent.push(e), onNote() {} });
  p.slide = slide;
  return { p, sent };
}

test('a strum in any direction plays each tuft it passes, in tune', () => {
  for (const line of [field.tufts.filter((t) => t.row === 2), field.tufts.filter((t) => t.col === 4), [0, 1, 2, 3, 4].map((i) => field.at(i + 3, i)!)]) {
    const { p, sent } = hand();
    const [a, b] = [line[0], line[line.length - 1]];
    p.brush({ x: a.x - 0.03, y: a.y - 0.01 }, 0);
    for (let i = 0; i <= 30; i++) p.brush({ x: a.x - 0.02 + ((b.x - a.x + 0.02) * i) / 30, y: a.y + ((b.y - a.y) * i) / 30 }, 0.01 + i * 0.012);
    const heard = ons(sent).map((e) => e.pitch);
    for (const t of line.slice(1)) expect(heard).toContain(t.pitch);
  }
});

test('a note let go while moving throws a gust that plays on and then stops', () => {
  const { p, sent } = hand();
  p.press('a', { x: 0.1, y: 0.5 }, 0, 0);
  for (let i = 1; i <= 10; i++) p.drag('a', { x: 0.1 + i * 0.02, y: 0.5 }, 0, i * 0.016);
  const before = ons(sent).length;
  p.lift('a', 0.17);
  for (let i = 0; i < 600; i++) p.step(1 / 60, 0.17 + i / 60);
  expect(ons(sent).length - before).toBeGreaterThan(2);
  expect(p.touches(100)).toHaveLength(0);
  // Standing still first is an ordinary release.
  const still = hand();
  still.p.press('a', { x: 0.5, y: 0.5 }, 0, 0);
  still.p.lift('a', 1);
  still.p.step(1 / 60, 1);
  expect(ons(still.sent)).toHaveLength(1);
});

test.each(['glide', 'strum'] as const)('no note is ever left hanging (%s)', (slide) => {
  const { p, sent } = hand(slide);
  let seed = 1;
  const u = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 5000; i++) {
    const key = `h${Math.floor(u() * 4)}`;
    const at = { x: u(), y: u() };
    const act = u();
    if (act < 0.2) p.press(key, at, u(), i / 100);
    else if (act < 0.7) p.drag(key, at, u(), i / 100);
    else if (act < 0.9) p.lift(key, i / 100);
    else if (act < 0.95) p.setPedal(u() < 0.5);
    else p.step(0.016, i / 100);
  }
  p.release();
  const open = new Set<number>();
  for (const e of sent) {
    if (e.type === 'on' && e.kind === 'hold') open.add(e.id);
    if (e.type === 'off') open.delete(e.id);
  }
  expect(open.size).toBe(0);
  expect(p.notes).toHaveLength(0);
});

test('a trail repeats exactly, in time, and follows when moved', () => {
  const sent: SynthEvent[] = [];
  const trails = new Trails(field, new Tempo(120), (e) => sent.push(e));
  const points = Array.from({ length: 41 }, (_, i) => ({ x: 0.1 + i * 0.01, y: 0.2 + 0.004 * i, t: i * 0.05 }));
  const trail = trails.add(points, 10)!;
  expect(trail.beats).toBe(4);
  for (let now = 10; now < 20; now += 0.025) trails.tick(now, now + 0.15);
  const notes = ons(sent);
  const per = trail.notes.length;
  expect(notes.length).toBeGreaterThanOrEqual(per * 4);
  for (let i = 0; i + per < notes.length; i++) {
    expect(notes[i + per].pitch).toBe(notes[i].pitch);
    expect(notes[i + per].at! - notes[i].at!).toBeCloseTo(2, 5);
  }
  // Nothing is ever asked for in the past.
  const first = trail.notes.map((n) => n.tuft.pitch);
  trails.move(trail, 0, field.at(4, 2)!.y - field.at(4, 1)!.y);
  expect(trail.notes.map((n) => n.tuft.pitch)).not.toEqual(first);
  trails.move(trail, 5, 5);
  for (const q of trail.points) expect(q.x <= 1 && q.y <= 1).toBe(true);
  trails.remove(trail);
  sent.length = 0;
  trails.tick(21, 22);
  expect(sent).toHaveLength(0);
});

test('a trail rejoins the beat after a long pause without a burst', () => {
  const sent: SynthEvent[] = [];
  const trails = new Trails(field, new Tempo(), (e) => sent.push(e));
  trails.add(Array.from({ length: 20 }, (_, i) => ({ x: 0.1 + i * 0.03, y: 0.4, t: i * 0.1 })), 0);
  trails.tick(0.1, 0.25);
  sent.length = 0;
  trails.tick(500, 500.15);
  expect(sent.length).toBeLessThan(4);
  for (const e of ons(sent)) expect(e.at!).toBeGreaterThanOrEqual(500);
});

test('the wind plays in key at a musical pace, and arpeggiates held notes', () => {
  const run = (held: { pitch: number; x: number; y: number }[], amount = 0.6) => {
    const sent: SynthEvent[] = [];
    const w = new Wind(field, new Tempo(), (e) => sent.push(e));
    w.amount = amount;
    for (let t = 0; t < 240; t += 0.025) w.tick(t, t + 0.15, held, held.length ? 1 : 0, 0);
    return ons(sent);
  };
  const free = run([]);
  const key = new Set(field.tufts.map((t) => t.pitch));
  expect(free.every((e) => key.has(e.pitch))).toBe(true);
  const rate = free.filter((e) => e.kind === 'pluck').length / 240;
  expect(rate).toBeGreaterThan(0.5);
  expect(rate).toBeLessThan(6);
  // It uses the whole surface, not one line of it.
  expect(new Set(free.map((e) => Math.floor(e.x * 4) + 4 * Math.floor(e.y * 3))).size).toBeGreaterThan(9);
  const arp = run([{ pitch: 50, x: 0.4, y: 0.1 }, { pitch: 57, x: 0.6, y: 0.1 }]);
  expect(arp.length).toBeGreaterThan(50);
  expect(arp.every((e) => e.pitch % 12 === 50 % 12 || e.pitch % 12 === 57 % 12)).toBe(true);
  expect(run([], 0)).toHaveLength(0);
});

test('a press lands in tune, a drag leaves that behind, and snap 0 does neither', () => {
  const t = field.at(5, 2)!;
  const off = { x: t.x + 0.3 / 12, y: t.y };
  const { p } = hand();
  p.press('a', off, 0, 0);
  expect(p.notes[0].pitch).toBeCloseTo(t.pitch, 6);
  for (let i = 1; i <= 60; i++) p.drag('a', { x: off.x + i * 0.004, y: off.y }, 0, i * 0.016);
  expect(p.notes[0].pitch).toBeCloseTo(field.pitchAt(off.x + 0.24, off.y), 1);
  const free = new Field({ ...BASE, snap: 0 });
  const q = new Player(free, { send() {}, onNote() {} });
  q.press('a', off, 0, 0);
  expect(q.notes[0].pitch).toBeCloseTo(free.pitchAt(off.x, off.y), 6);
});

test('dragging leaves an unbroken path that springs back', () => {
  const s = new Sway();
  const trodden = (x: number) => s.state[(Math.floor(0.5 * GRID_Y) * GRID_X + Math.floor(x * GRID_X)) * 4 + 3];
  // A fast hand at only 30 frames a second.
  for (let i = 0; i <= 10; i++) s.update(1 / 30, [{ x: 0.2 + i * 0.06, y: 0.5, vx: 1.8, vy: 0, held: true, wake: 1 }]);
  for (let x = 0.25; x < 0.75; x += 0.02) expect(trodden(x)).toBeGreaterThan(0.35);
  for (let i = 0; i < 300; i++) s.update(1 / 30, []);
  expect(Math.max(...s.state.filter((_, i) => i % 4 === 3))).toBeLessThan(0.02);
});

test('changing tempo mid-loop never bunches notes up, and wind and trails stay on one beat', () => {
  const tempo = new Tempo(72);
  const sent: (On & { now: number })[] = [];
  let now = 0.013;
  const keep = (e: SynthEvent) => e.type === 'on' && sent.push({ ...e, now });
  const trails = new Trails(field, tempo, keep);
  const wind = new Wind(field, tempo, keep);
  const line = Array.from({ length: 80 }, (_, i) => ({ x: 0.1 + 0.01 * i, y: 0.5 + 0.3 * Math.sin(i / 6), t: i * 0.05 }));
  const trail = trails.add(line, now)!;
  const gap = (60 / 150) * Math.min(...trail.notes.slice(1).map((n, i) => n.beat - trail.notes[i].beat));
  for (; now < 40; now += 0.025) {
    if (now > 10) tempo.set(150, now);
    if (now > 20) tempo.set(50, now);
    if (now > 30) tempo.set(97, now);
    trails.tick(now, now + 0.15);
    wind.tick(now, now + 0.15, [], 0, 0);
    for (const e of sent) if (e.now === now && e.kind === 'swell') expect(Math.abs(tempo.beatAt(e.at!) - Math.round(tempo.beatAt(e.at!)))).toBeLessThan(0.08);
  }
  for (const e of sent) expect(e.at! - e.now).toBeGreaterThan(-0.031);
  const loop = sent.filter((e) => e.id >= 2e6).map((e) => e.at!);
  expect(loop.length).toBeGreaterThan(60);
  // The 150 ms already sent ahead may land a little early or late against the new tempo, but nothing piles up.
  const close = loop.slice(1).filter((t, i) => t - loop[i] < gap * 0.5).length;
  expect(close).toBeLessThanOrEqual(3);
});

test('vibrato on a note pressed off centre stays in tune', () => {
  const t = field.at(5, 2)!;
  const { p } = hand();
  const at = { x: t.x + 0.25 / 12, y: t.y };
  p.press('a', at, 0, 0);
  let sum = 0;
  for (let i = 1; i <= 240; i++) {
    p.drag('a', { x: at.x + (0.08 / 12) * Math.sin(i / 3), y: at.y }, 0, i * 0.016);
    sum += p.notes[0].pitch - t.pitch;
  }
  expect(Math.abs(sum / 240) * 100).toBeLessThan(12);
  p.drag('a', at, 0, 4);
  expect(p.notes[0].pitch).toBeCloseTo(t.pitch, 6);
});

test('a glide that stops before letting go throws nothing', () => {
  const { p, sent } = hand();
  p.press('a', { x: 0.2, y: 0.4 }, 0, 0);
  let now = 0;
  for (let i = 1; i <= 24; i++) p.drag('a', { x: 0.2 + 0.0104 * i, y: 0.4 }, 0, (now = i / 60));
  p.lift('a', now + 0.06);
  sent.length = 0;
  for (let i = 0; i < 120; i++) p.step(1 / 60, now + i / 60);
  expect(sent.filter((e) => e.type === 'on')).toHaveLength(0);
});

test.each([0.3, 0.6, 1.5])('slow hovering plays one note a clump, in tune (%f clumps a second)', (speed) => {
  const { p, sent } = hand();
  const seconds = 7.5 / speed;
  for (let t = 0; t <= seconds; t += 1 / 60) p.brush({ x: 0.1 + (t * speed) / 12, y: field.at(0, 2)!.y }, t);
  const ons = sent.filter((e): e is On => e.type === 'on');
  expect(ons.length).toBeGreaterThan(4);
  expect(ons.length).toBeLessThan(10);
  for (const e of ons) expect(field.tufts.some((t) => Math.abs(t.pitch - e.pitch) < 1e-6)).toBe(true);
});

test('letting go for the page leaves MIDI notes and its pedal alone', () => {
  const { p } = hand();
  p.setPedal(true);
  p.down('midi-1', 60, 0.6, { x: 0.5, y: 0.5 }, 0);
  p.down('hand-1', 64, 0.6, { x: 0.5, y: 0.5 }, 0);
  p.release((k) => k.startsWith('hand-'));
  expect(p.pedal).toBe(true);
  expect(p.notes).toHaveLength(2); // One held, one ringing on the pedal.
  p.release();
  expect(p.notes).toHaveLength(0);
});

test('turning the wind off never strands a chord, whenever it happens', () => {
  for (let stop = 0.05; stop < 14; stop += 0.093) {
    const live = new Map<number, number>();
    const queue: { at: number; e: SynthEvent }[] = [];
    let now = 0;
    const wind = new Wind(field, new Tempo(), (e) => queue.push({ at: ('at' in e && e.at) || now, e }));
    for (; now < stop; now += 0.025) wind.tick(now, now + 0.15, [], 0, 0);
    wind.stop();
    queue.sort((a, b) => a.at - b.at);
    for (const { at, e } of queue) {
      if (e.type === 'on' && e.kind === 'swell') live.set(e.id, at);
      if (e.type === 'off') live.delete(e.id);
    }
    expect(live.size).toBe(0);
  }
});

test('a fast line keeps its notes apart and never doubles one up', () => {
  const trails = new Trails(field, new Tempo(), () => {});
  for (const seconds of [0.5, 0.8, 1.3, 2.4, 4]) {
    const line = Array.from({ length: 60 }, (_, i) => ({ x: 0.05 + 0.015 * i, y: field.at(0, 2)!.y, t: (i / 59) * seconds }));
    const { notes } = trails.add(line, 0)!;
    const even = (60 / 72) * ((notes[notes.length - 1].beat - notes[0].beat) / (notes.length - 1));
    for (let i = 1; i < notes.length; i++) expect((60 / 72) * (notes[i].beat - notes[i - 1].beat)).toBeGreaterThan(even * 0.4);
  }
});

test('a trail keeps its number while others come and go, and its notes carry it', () => {
  const sent: On[] = [];
  const trails = new Trails(field, new Tempo(), (e) => e.type === 'on' && sent.push(e));
  const draw = () => trails.add(Array.from({ length: 40 }, (_, i) => ({ x: 0.1 + 0.02 * i, y: 0.4, t: i * 0.05 })), 0)!;
  const [a, b, c] = [draw(), draw(), draw()];
  expect([a.slot, b.slot, c.slot]).toEqual([0, 1, 2]);
  trails.remove(b);
  for (let t = 0; t < 8; t += 0.1) trails.tick(t, t + 0.15);
  expect(new Set(sent.map((e) => e.source))).toEqual(new Set([2, 4]));
  expect(draw().slot).toBe(1); // The free number, and nobody else changes.
  expect(c.slot).toBe(2);
  for (let i = 0; i < 5; i++) draw();
  expect(draw().slot).toBe(0); // A ninth takes the place of the oldest.
  expect(new Set(trails.list.map((t) => t.slot)).size).toBe(8);
});

test('resting between two clumps while hovering does not swallow the next note or repeat the last', () => {
  for (const rest of [0.3, 0.5, 0.54, 0.6, 0.7]) {
    const { p, sent } = hand();
    const [a, b] = [field.at(4, 2)!, field.at(5, 2)!];
    let t = 0;
    p.brush({ x: a.x - 0.05, y: a.y }, t);
    for (let i = -10; i <= 110; i++) {
      t += i === Math.round(rest * 100) ? 0.4 : 1 / 60;
      p.brush({ x: a.x + ((b.x - a.x) * i) / 100, y: a.y + ((b.y - a.y) * i) / 100 }, t);
    }
    expect(ons(sent).map((e) => e.pitch)).toEqual([a.pitch, b.pitch]);
  }
});

test('dragging plays each clump it crosses, always in tune, and lets go in tune wherever it stops', () => {
  for (const stop of [0.2, 0.45, 0.7, 0.95]) {
    const { p, sent } = hand('strum');
    const [a, b] = [field.at(2, 2)!, field.at(6, 3)!];
    p.press('a', a, 0, 0);
    for (let i = 1; i <= 60 * stop; i++) p.drag('a', { x: a.x + ((b.x - a.x) * i) / 60, y: a.y + ((b.y - a.y) * i) / 60 }, 0, i / 60);
    const tuned = (pitch: number) => field.tufts.some((t) => t.pitch === pitch);
    expect(p.notes.every((n) => tuned(n.pitch))).toBe(true);
    expect(ons(sent).every((e) => tuned(e.pitch))).toBe(true);
    expect(sent.some((e) => e.type === 'set' && e.pitch !== undefined)).toBe(false);
  }
  // A pen still swells the note by pressing harder.
  const { p, sent } = hand('strum');
  p.press('a', field.at(2, 2)!, 0.3, 0);
  p.drag('a', field.at(2, 2)!, 0.8, 0.1);
  expect(sent).toContainEqual(expect.objectContaining({ type: 'set', press: 0.8 }));
});

test('a trail begins with the note that was pressed, and holds it for as long as you did', () => {
  const sent: SynthEvent[] = [];
  const trails = new Trails(field, new Tempo(60), (e) => sent.push(e));
  const [a, b] = [field.at(1, 2)!, field.at(5, 2)!];
  // Pressed between two clumps, held for three seconds, then drawn for three more.
  const x = a.x + (field.at(2, 2)!.x - a.x) * 0.48;
  const line = [{ x, y: a.y, t: 0 }, ...Array.from({ length: 31 }, (_, i) => ({ x: x + ((b.x - x) * i) / 30, y: a.y, t: 3 + i / 10 }))];
  const trail = trails.add(line, 0, 3)!;
  expect(trail.beats).toBe(6);
  for (let now = 0; now < 13; now += 0.025) trails.tick(now, now + 0.15);
  const held = ons(sent).filter((e) => e.kind === 'hold');
  expect(held.length).toBeGreaterThanOrEqual(2);
  for (const e of held) {
    expect(e.pitch).toBe(a.pitch);
    const off = sent.find((o) => o.type === 'off' && o.id === e.id) as { at: number };
    expect(off.at - e.at!).toBeCloseTo(3, 5);
  }
  expect(trail.notes.slice(1).every((n) => !n.long && n.beat > 2.9)).toBe(true);
  // A quick press is in it too, as a pluck.
  expect(trails.add(line.slice(1).map((p) => ({ ...p, t: p.t - 3 })), 0, 0.05)!.notes[0]).toMatchObject({ beat: 0, tuft: a });
});

test('a note held in one place stays as a trail, as long as it was held, and a tap leaves none', () => {
  const sent: SynthEvent[] = [];
  const trails = new Trails(field, new Tempo(60), (e) => sent.push(e));
  const p = field.at(3, 2)!;
  expect(trails.hold(p, 0, 0.3)).toBe(null);
  const trail = trails.hold(p, 0, 9.5)!;
  expect(trail.beats).toBe(10);
  for (let now = 0; now < 22; now += 0.025) trails.tick(now, now + 0.15);
  const notes = ons(sent);
  expect(notes.map((e) => [e.kind, e.pitch])).toEqual(notes.map(() => ['hold', p.pitch]));
  expect(notes[1].at! - notes[0].at!).toBeCloseTo(10, 5);
  expect((sent.find((o) => o.type === 'off' && o.id === notes[0].id) as { at: number }).at - notes[0].at!).toBeCloseTo(9.5, 5);
  // It can be found, moved and drawn like any other.
  expect(trails.at(p)).toBe(trail);
  expect(trails.heads(5).every((h) => [h.x, h.y, h.vx, h.vy].every(Number.isFinite))).toBe(true);
  const sway = new Sway();
  sway.tread([trail.points]);
  for (let i = 0; i < 30; i++) sway.update(1 / 60, []);
  expect(sway.state.every(Number.isFinite)).toBe(true);
  // Held for minutes, it is cut to the longest a trail can be.
  expect(trails.hold(p, 0, 200)!.notes[0].long).toBeCloseTo(32, 5);
});

test('a line along any edge of the field, or beyond it, is kept and plays the clumps beside it', () => {
  const field = new Field({ key: 'D', scale: 'minor pentatonic', octave: 2, across: 12, rows: 6, climb: 2, snap: 0.5, temperament: 'equal' });
  const line = (a: [number, number], b: [number, number]) => {
    const trails = new Trails(field, new Tempo(), () => {});
    return trails.add(Array.from({ length: 30 }, (_, i) => ({ x: a[0] + ((b[0] - a[0]) * i) / 29, y: a[1] + ((b[1] - a[1]) * i) / 29, t: i / 15 })), 0);
  };
  const rows = (t: ReturnType<typeof line>) => new Set(t?.notes.map((n) => n.tuft.row));
  const cols = (t: ReturnType<typeof line>) => new Set(t?.notes.map((n) => n.tuft.col));
  expect([line([0.1, 1], [0.9, 1])?.notes.length, line([0.1, 0], [0.9, 0])?.notes.length]).toEqual([10, 10]);
  expect([rows(line([0.1, 1], [0.9, 1])), rows(line([0.1, 0], [0.9, 0]))]).toEqual([new Set([5]), new Set([0])]);
  expect([cols(line([0, 0.1], [0, 0.9])), cols(line([1, 0.1], [1, 0.9]))]).toEqual([new Set([0]), new Set([11])]);
});
