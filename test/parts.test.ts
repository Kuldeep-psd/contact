import { expect, test } from 'vitest';
import { Parts, type Gesture, type Hit, type Rub } from '../src/ice/parts';
import { SOURCES } from '../src/synth/instrument';
import { Tempo } from '../src/tempo';

const tap = (i: number, from: number, vel = 0.6): Gesture => ({ from, hits: [{ i, beat: 0, vel, bright: 0.3 }], rubs: [] });
const rub = (from: number, beats: number, on: (beat: number) => number): Gesture => ({
  from, hits: [{ i: on(0), beat: 0, vel: 0.6, bright: 0.3 }],
  rubs: Array.from({ length: beats * 40 }, (_, k) => ({ i: on(k / 40), beat: k / 40, speed: 0.5, bright: 0.4, x: k / (beats * 40), y: 0 })),
});
/** One beat a second, so that beats and seconds are the same. */
function play(parts: Parts, from: number, to: number) {
  const out = { hits: [] as (Hit & { at: number })[], rubs: [] as (Rub & { at: number })[], calls: [] as { i: number; at: number }[] };
  for (let now = from; now < to; now += 0.032)
    parts.tick(now, now + 0.15, { hit: (_, h, at) => out.hits.push({ ...h, at }), rub: (_, r, at) => out.rubs.push({ ...r, at }), call: (_, c, at) => out.calls.push({ ...c, at }) });
  return out;
}

test('a tap comes round once a bar at the moment it was played, with its wave, and not at once', () => {
  const parts = new Parts(new Tempo(60));
  // A little before the sixteenth, so that keeping time moves it later than the hand that has just lifted.
  parts.keep(tap(3, 1.4), 1.45);
  const { hits, calls } = play(parts, 1.45, 14);
  expect(hits).toHaveLength(3);
  hits.forEach((h, k) => expect(h.at).toBeCloseTo(5.485 + 4 * k, 6));
  expect(calls.map((c) => c.at)).toEqual(hits.map((h) => h.at));
});

test('taps on one sheet build a pattern, and the same moment again is not a second note', () => {
  const parts = new Parts(new Tempo(60));
  for (const at of [0, 1, 2.5, 5.02, 9]) parts.keep(tap(2, at), at + 0.06);
  expect(parts.list).toHaveLength(1);
  const { hits, calls } = play(parts, 9.06, 15.8);
  expect(hits.map((h) => +h.at.toFixed(1)).sort((a, b) => a - b)).toEqual([10.5, 12, 13, 14.5]);
  // A wave needs a beat to itself.
  expect(calls.length).toBe(4);
  parts.keep(tap(2, 16.25), 16.3);
  expect(parts.list[0].calls).toHaveLength(3);
});

test('rubbing comes round in whole bars, over every sheet it crossed, and takes their place in other parts', () => {
  const parts = new Parts(new Tempo(60));
  parts.keep(tap(1, 0), 0.1);
  parts.keep(tap(5, 0), 0.1);
  const song = parts.keep(rub(4, 5, (b) => (b < 3 ? 1 : 2)), 9)!;
  expect(song.beats).toBe(8);
  expect(parts.list.map((p) => [...parts.sheets(p)])).toEqual([[5], [1, 2]]);
  const { rubs, calls } = play(parts, 9, 20.5);
  expect(rubs[0].at).toBeCloseTo(12, 1);
  expect(rubs.filter((r) => r.i === 2)[0].at).toBeCloseTo(15, 1);
  // Never further apart than the sound allows, even at the slowest tempo.
  for (let k = 1; k < rubs.length; k++) if (rubs[k].at < 17) expect((rubs[k].at - rubs[k - 1].at) * (60 / 40)).toBeLessThan(0.12);
  expect(calls.filter((c) => c.i !== 5).map((c) => Math.round(c.at))).toEqual([12, 16, 20]);
  // And it is seen where it was rubbed.
  expect(parts.hand(song, 14.5)!.x).toBeCloseTo(0.5, 1);
  expect(parts.hand(song, 14.5)!.i).toBe(1);
  expect(parts.hand(song, 18.5)).toBe(undefined);
});

test('a slip of the finger is still a tap, and a song of minutes is cut to eight bars', () => {
  const parts = new Parts(new Tempo(60));
  const slip = tap(0, 0);
  slip.rubs = [{ i: 0, beat: 0.1, speed: 0.1, bright: 0, x: 0, y: 0 }, { i: 0, beat: 0.12, speed: 0.1, bright: 0, x: 0, y: 0 }];
  expect(parts.keep(slip, 0.2)).toMatchObject({ beats: 4, rubs: [] });
  const long = parts.keep(rub(0, 100, () => 4), 100)!;
  expect(long.beats).toBe(32);
  expect(long.rubs.at(-1)!.beat).toBeLessThan(32);
  expect(play(parts, 100, 140).rubs.length).toBeGreaterThan(400);
});

test('a sheet can be taken out of its part, and a ninth part takes the place of the oldest', () => {
  const parts = new Parts(new Tempo(60));
  parts.keep(rub(0, 4, (b) => (b < 2 ? 1 : 2)), 4);
  parts.clear(1);
  expect([...parts.sheets(parts.list[0])]).toEqual([2]);
  parts.clear(2);
  expect(parts.list).toHaveLength(0);
  for (let i = 0; i < SOURCES - 1; i++) parts.keep(tap(i, i), i + 0.1);
  expect(parts.list).toHaveLength(SOURCES - 2);
  expect(parts.on(0)).toBe(undefined);
  expect(new Set(parts.list.map((p) => p.slot)).size).toBe(SOURCES - 2);
  parts.limit(5);
  expect(parts.list.flatMap((p) => [...parts.sheets(p)])).toEqual([1, 2, 3, 4]);
});

test('after a long pause parts rejoin their place without a burst', () => {
  const parts = new Parts(new Tempo(60));
  for (let i = 0; i < 4; i++) parts.keep(tap(i, i * 0.5), 2);
  play(parts, 2, 6);
  const { hits } = play(parts, 500, 503.8);
  expect(hits).toHaveLength(4);
  for (const h of hits) expect(h.at).toBeGreaterThanOrEqual(500);
});

test('a tap that slips is a tap at any tempo, and the pattern under it stays', () => {
  for (const bpm of [40, 120, 200]) {
    const parts = new Parts(new Tempo(bpm));
    for (const at of [0, 1, 2]) parts.keep(tap(2, at), 0);
    const slip = tap(2, 7);
    for (let s = 0.01; s < 0.12; s += 0.016) slip.rubs.push({ i: 2, beat: (s * bpm) / 60, speed: 0.1, bright: 0, x: 0, y: 0 });
    expect(parts.keep(slip, 0)!.hits).toHaveLength(4);
    expect(parts.list[0].rubs).toHaveLength(0);
  }
});
