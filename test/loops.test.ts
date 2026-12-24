import { expect, test, vi } from 'vitest';
import { along, DECK, nearest, reach, run } from '../src/tape/deck';
import type { Sample } from '../src/tape/samples';
import { cut, insert, kept, lay, length, lift, opened, pieceAt, print, resized, sound, splices, tape, turn } from '../src/tape/tapes';

// The stage of a computer.
vi.hoisted(() => vi.stubGlobal('matchMedia', () => ({ matches: false })));

const SR = 48000;
/** A sample that is a sine, of whole turns over all of it so that it goes round without a seam. */
const tone = (name: string, beats: number, bpm: number, turns = 100): Sample => {
  const n = Math.round(beats * (60 / bpm) * SR);
  return { name, label: name, beats, bpm, round: true, data: Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * turns * beats * i) / n)) };
};
const biggestStep = (x: Float32Array) => {
  let most = 0;
  for (let i = 0; i < x.length; i++) most = Math.max(most, Math.abs(x[(i + 1) % x.length] - x[i]));
  return most;
};

test('a cut is on the nearest sixteenth, splits one piece in two, and is not made twice', () => {
  const t = tape(0, 8, 'keys', 0);
  expect(cut(t, 2.1)).toBe(true);
  expect(t.pieces).toEqual([{ beats: 2, sample: 'keys', from: 0 }, { beats: 6, sample: 'keys', from: 2 }]);
  expect(cut(t, 1.97)).toBe(false);
  expect(cut(t, 7.99)).toBe(false);
  expect(cut(t, -1.3)).toBe(true);
  expect(splices(t)).toEqual([0, 2, 6.75]);
  expect(length(t)).toBe(8);
  expect(pieceAt(t, 6.8)).toEqual({ index: 2, from: 6.75 });
  expect(pieceAt(t, 9)).toEqual({ index: 0, from: 0 });
});

test('a piece taken out makes the loop shorter, and goes back in at the splice nearest where it is put', () => {
  const t = tape(0, 8, 'drums', 0);
  expect(lift(t, 0)).toBeUndefined();
  cut(t, 2);
  cut(t, 3);
  const piece = lift(t, 1)!;
  expect(piece).toEqual({ beats: 1, sample: 'drums', from: 2 });
  expect(t.beats).toBe(7);
  expect(insert(t, piece, 6.4)).toBe(true);
  expect(t.pieces.map((p) => p.from)).toEqual([0, 3, 2]);
  expect(t.beats).toBe(8);
  // Never past four bars, and never shorter than a beat.
  const long = tape(1, 16, 'keys', 0);
  expect(insert(long, piece, 0)).toBe(false);
  const short = tape(2, 1.5, 'keys', 0);
  cut(short, 0.75);
  expect(lift(short, 0)).toBeUndefined();
});

test('a sample laid on a piece starts at its start, and a short one comes round again', () => {
  const t = tape(0, 8, 'keys', 0);
  cut(t, 4);
  lay(t, 1, 'drums');
  expect(t.pieces[1]).toEqual({ beats: 4, sample: 'drums', from: 0, lost: undefined });
  const samples = new Map([['a', tone('a', 2, 90, 50)]]);
  const looped = sound(tape(0, 6, 'a', 0), samples, 90, SR);
  const once = samples.get('a')!.data;
  for (const k of [0, 1, 2]) for (const i of [5, 999, 40000]) expect(looped[k * once.length + i]).toBeCloseTo(once[i], 5);
});

test('a whole sample on a loop is itself, and runs on round the splice where its ends meet', () => {
  const s = tone('a', 4, 72);
  const out = sound(tape(0, 4, 'a', 0), new Map([['a', s]]), 72, SR);
  expect(out.length).toBe(s.data.length);
  for (let i = 0; i < out.length; i += 997) expect(out[i]).toBeCloseTo(s.data[i], 6);
  // At another tempo it is played faster or slower, as tape is.
  expect(sound(tape(0, 4, 'a', 0), new Map([['a', s]]), 96, SR).length).toBe(Math.round(4 * (60 / 96) * SR));
});

test('where pieces that do not run on are spliced, one fades into the next and nothing clicks', () => {
  const a = tone('a', 4, 72, 37.25);
  const b = tone('b', 4, 72, 61.75);
  const t = tape(0, 4, 'a', 0);
  for (const u of [0.75, 1.5, 2.25, 3]) cut(t, u);
  lay(t, 1, 'b');
  insert(t, lift(t, 3)!, 0);
  const out = sound(t, new Map([['a', a], ['b', b]]), 72, SR);
  // A few times the steepest the higher sine ever is, where a click would be a hundred.
  expect(biggestStep(out)).toBeLessThan(4 * 0.5 * 2 * Math.PI * (61.75 / (60 / 72)) / SR);
  expect(biggestStep(sound(t, new Map([['a', a], ['b', tone('b', 4, 72, 61.5)]]), 72, SR))).toBeLessThan(0.02);
  // Blank tape is silent, and what was cut out of it is gone.
  const blank = tape(1, 2, '', 0);
  expect(sound(blank, new Map(), 72, SR).every((v) => v === 0)).toBe(true);
  expect(print(out, 4).every((v) => v > 0.5 && v <= 1)).toBe(true);
});

test('what is kept comes back the same, and recordings, which are not kept, come back as blank tape marked lost', () => {
  const t = tape(3, 8, 'keys', 13);
  cut(t, 2);
  cut(t, 5);
  t.pieces[1] = { beats: 3, sample: 'mic 1', from: 0.37 };
  t.mute = true;
  const known = (name: string) => ['keys', 'mic 1'].includes(name);
  const saved = JSON.parse(JSON.stringify(kept([t], known)));
  expect(opened(saved, known)).toEqual([{ ...t, start: 5 }]);
  const elsewhere = opened(saved, (name) => name === 'keys');
  expect(elsewhere[0].pieces[1]).toEqual({ beats: 3, sample: '', from: 0, lost: 'mic 1' });
  expect(opened(JSON.parse(JSON.stringify(kept(elsewhere, () => false))), () => false)[0].pieces.map((p) => p.lost)).toEqual(['keys', 'mic 1', 'keys']);
  // A file cannot make a loop too long, too short, or out of nothing.
  expect(opened([{ pieces: [{ beats: 12, sample: 'keys' }, { beats: 9, sample: 'keys' }] }, { pieces: [{ beats: 0.5 }] }, null], known)).toHaveLength(1);
  expect(opened([{ pieces: [{ beats: 12, sample: 'keys' }, { beats: 9, sample: 'keys' }] }], known)[0].beats).toBe(12);
});

test('a loop is as long as its beats, all the way round, and a place on it is found again where it is', () => {
  for (const beats of [1, 3, 8, 16])
    for (let s = 0; s < beats * DECK.beat; s += 37) {
      const p = along(beats, 2, s);
      const back = nearest(beats, 2, p.x, p.y);
      expect(Math.abs(back.side)).toBeLessThan(1e-6);
      expect(Math.abs(((back.s - s + beats * DECK.beat * 1.5) % (beats * DECK.beat)) - beats * DECK.beat * 0.5)).toBeLessThan(1e-6);
      // Outside is above 0, inside below.
      expect(nearest(beats, 2, p.x - p.dy * 3, p.y + p.dx * 3).side).toBeCloseTo(3, 5);
    }
  expect(run(16) * 2 + 2 * Math.PI * DECK.r).toBeCloseTo(16 * DECK.beat, 6);
  expect(reach(DECK.head + run(6))).toBe(6);
  expect(reach(-100)).toBe(1);
});

test('a loop made longer carries its last sound on; made shorter, its end is trimmed off; what it was is left as it was', () => {
  const t = tape(0, 8, 'keys', 0);
  cut(t, 2);
  cut(t, 5);
  const was = structuredClone(t.pieces);
  expect(resized(t.pieces, 10)).toEqual([{ beats: 2, sample: 'keys', from: 0 }, { beats: 3, sample: 'keys', from: 2 }, { beats: 5, sample: 'keys', from: 5 }]);
  expect(resized(t.pieces, 4)).toEqual([{ beats: 2, sample: 'keys', from: 0 }, { beats: 2, sample: 'keys', from: 2 }]);
  expect(resized(t.pieces, 5)).toEqual([{ beats: 2, sample: 'keys', from: 0 }, { beats: 3, sample: 'keys', from: 2 }]);
  // Never shorter than a beat or longer than the longest a loop can be, and never with nothing on it.
  expect(length({ ...t, pieces: resized(t.pieces, 0) })).toBe(1);
  expect(length({ ...t, pieces: resized(t.pieces, 40) })).toBe(16);
  expect(t.pieces).toEqual(was);
});

test('a piece turned round plays backwards in its place, and turned again is as it was; cut, resized and kept, it still does', () => {
  const s = tone('a', 4, 72, 37.25);
  // Louder as it goes, so that no part of it is like another.
  s.data.forEach((v, i, d) => (d[i] = (v * i) / d.length));
  const samples = new Map([['a', s]]);
  const t = tape(0, 4, 'a', 0);
  cut(t, 1);
  cut(t, 3);
  const was = structuredClone(t.pieces);
  const before = sound(t, samples, 72, SR);
  turn(t, 1);
  const out = sound(t, samples, 72, SR);
  const beat = SR * (60 / 72);
  // Away from the fades at its ends, it is the same sound the other way, and the rest is as it was.
  for (let i = 1000; i < 2 * beat - 1000; i += 777) expect(out[beat + i]).toBeCloseTo(before[3 * beat - i], 5);
  for (let i = 1000; i < beat - 1000; i += 777) expect(out[i]).toBeCloseTo(before[i], 6);
  let most = 0;
  for (let i = 1; i < out.length; i++) most = Math.max(most, Math.abs(out[i] - out[i - 1]));
  expect(most).toBeLessThan(0.02);
  // A cut in it changes nothing that is heard, nor does keeping it; made longer, it goes on the way it was going.
  const more = { ...t, pieces: structuredClone(t.pieces) };
  expect(cut(more, 1.75)).toBe(true);
  const again = sound(more, samples, 72, SR);
  for (let i = 0; i < out.length; i += 101) expect(again[i]).toBeCloseTo(out[i], 5);
  expect(opened(JSON.parse(JSON.stringify(kept([more], () => true))), () => true)[0].pieces).toEqual(more.pieces);
  const long = { ...t, beats: 4, pieces: resized(t.pieces.slice(0, 2), 4) };
  expect(opened(JSON.parse(JSON.stringify(kept([long], () => true))), () => true)[0].pieces).toEqual(long.pieces);
  const on = sound(long, samples, 72, SR);
  for (let i = 1000; i < beat - 1000; i += 777) expect(on[3 * beat + i]).toBeCloseTo(before[beat - i], 5);
  turn(t, 1);
  expect(t.pieces).toEqual(was);
});
