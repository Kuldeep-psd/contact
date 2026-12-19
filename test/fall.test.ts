import { describe, expect, test } from 'vitest';
import { Fall, type Bead, type Rod } from '../src/beads/fall';
import { PACES, Streams } from '../src/beads/streams';
import { Tempo } from '../src/tempo';

const [WOOD, GLASS, METAL] = [0, 1, 2];
function wall(...rods: [number, number, number, number][]) {
  const fall = new Fall(1000, 800);
  fall.rods = rods.map(([ax, ay, bx, by]) => ({ ax, ay, bx, by }));
  return fall;
}
/** Lets one bounce until it is done, and says when, where and how hard it landed. */
function follow(fall: Fall, bead: Bead) {
  const out: { beat: number; x: number; y: number; force: number; rod: Rod }[] = [];
  for (;;) {
    const f = bead.flights.at(-1)!;
    if (!f.rod) return out;
    const beat = f.from + f.given;
    out.push({ beat, ...fall.at(f, beat), force: f.force, rod: f.rod });
    if (!fall.bounce(bead)) return out;
  }
}
const off = (beat: number, grid: number) => Math.abs(beat / grid - Math.round(beat / grid));

describe('falling', () => {
  test('a bead lands on top of a rod, and one that misses falls past', () => {
    const fall = wall([400, 500, 600, 500]);
    const [first] = follow(fall, fall.drop(2, GLASS, 10, 500, 100, 0));
    expect(first.y).toBeCloseTo(490, 5);
    expect(first.x).toBeCloseTo(500, 5);
    expect(follow(fall, fall.drop(2, GLASS, 10, 300, 100, 0))).toEqual([]);
  });

  test.each([[0.25], [1 / 6]])('every landing is on the grid of %f beats, and later than the last', (grid) => {
    const fall = wall([300, 300, 500, 360], [520, 520, 760, 450], [250, 640, 560, 700]);
    fall.grid = grid;
    for (const x of [320, 370, 420, 470])
      for (const material of [WOOD, GLASS, METAL]) {
        const hits = follow(fall, fall.drop(2, material, 10, x, 90, 3));
        expect(hits.length).toBeGreaterThan(0);
        hits.forEach((h, i) => {
          expect(off(h.beat, grid)).toBeLessThan(1e-6);
          if (i) expect(h.beat - hits[i - 1].beat).toBeGreaterThan(grid * 0.9);
        });
      }
  });

  test('tilting a rod changes the beat', () => {
    const beats = (tilt: number) => {
      const fall = wall([300, 400 - tilt, 600, 400 + tilt], [500, 650, 900, 650]);
      return follow(fall, fall.drop(2, GLASS, 10, 400, 90, 0)).map((h) => h.beat).join();
    };
    expect(new Set([0, 40, 90].map(beats)).size).toBe(3);
  });

  test('metal bounces on for longer than wood, each softer than the last, and all come to rest on the level', () => {
    const on = (material: number) => {
      const fall = wall([100, 600, 900, 600]);
      const bead = fall.drop(2, material, 10, 500, 100, 0);
      const hits = follow(fall, bead);
      hits.forEach((h, i) => i && expect(h.force).toBeLessThan(hits[i - 1].force));
      expect(bead.rest).toBe(hits.at(-1)!.beat);
      return hits.length;
    };
    expect(on(METAL)).toBeGreaterThan(on(GLASS));
    expect(on(GLASS)).toBeGreaterThan(on(WOOD));
  });

  test('however the rods lie, a bead is gone in the end and never goes through one by itself', () => {
    let seed = 7;
    const u = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let k = 0; k < 400; k++) {
      const fall = wall(...Array.from({ length: 6 }, (): [number, number, number, number] => [u() * 1000, u() * 800, u() * 1000, u() * 800]));
      const hits = follow(fall, fall.drop(2, k % 3, 10, u() * 1000, 80, 0));
      expect(hits.length).toBeLessThanOrEqual(20);
      for (const h of hits) {
        const [dx, dy] = [h.rod.bx - h.rod.ax, h.rod.by - h.rod.ay];
        expect(Math.abs((dy * (h.x - h.rod.ax) - dx * (h.y - h.rod.ay)) / Math.hypot(dx, dy))).toBeCloseTo(10, 3);
      }
    }
  });

  test('move a rod under a falling bead and it carries on from where it is', () => {
    const fall = wall([400, 600, 600, 600]);
    const bead = fall.drop(2, GLASS, 10, 500, 100, 0);
    const before = fall.at(bead.flights[0], 0.8);
    Object.assign(fall.rods[0], { ay: 450, by: 450 });
    fall.again(bead, 0.8);
    const after = fall.at(bead.flights[0], 0.8);
    for (const k of ['x', 'y', 'vy'] as const) expect(after[k]).toBeCloseTo(before[k], 5);
    expect(follow(fall, bead)[0].y).toBeCloseTo(440, 5);
    const gone = fall.drop(2, GLASS, 10, 500, 100, 0);
    gone.loose = true;
    fall.again(gone, 0.5);
    expect(follow(fall, gone)).toEqual([]);
  });

  /** Lets a bead fall while something is done to the rods sixty times a second, and says when and where it landed. */
  const during = (fall: Fall, bead: Bead, until: number, move: (beat: number) => Rod | void) => {
    const out: [number, number][] = [];
    for (let beat = 0; beat < until; beat += 0.02) {
      for (;;) {
        const f = bead.flights.at(-1)!;
        if (!f.rod || bead.rest !== undefined || f.from + f.given > beat + 0.15) break;
        out.push([f.from + f.given, Math.round(fall.at(f, f.from + f.given).x)]);
        fall.bounce(bead);
      }
      fall.again(bead, beat, move(beat) ?? undefined);
    }
    return out;
  };
  test.each([WOOD, GLASS, METAL])('drawing a rod somewhere else changes nothing for a bead in the air (%i)', (material) => {
    const rods: [number, number, number, number][] = [[300, 400, 520, 440], [480, 560, 700, 600], [640, 700, 900, 690]];
    const calm = wall(...rods);
    const still = during(calm, calm.drop(2, material, 12, 400, 100, 0), 8, () => {});
    const plain = wall(...rods);
    expect(still).toEqual(follow(plain, plain.drop(2, material, 12, 400, 100, 0)).filter((l) => l.beat < 8.1).map((l) => [l.beat, Math.round(l.x)]));
    const busy = wall(...rods, [20, 100, 21, 100]);
    const drawn = busy.rods[3];
    expect(during(busy, busy.drop(2, material, 12, 400, 100, 0), 8, (beat) => Object.assign(drawn, { bx: 30 + beat * 20, by: 100 + beat * 15 }))).toEqual(still);
  });
  test('a rod drawn through a bead catches it, and it never slips through one it was hopping on', () => {
    const fall = wall([300, 500, 700, 520]);
    const bead = fall.drop(2, GLASS, 12, 500, 100, 0);
    // Right under it as it falls.
    let drawn = false;
    const hits = during(fall, bead, 6, (beat) => {
      if (drawn || beat < 0.6) return;
      drawn = true;
      const { x, y } = fall.at(bead.flights.at(-1)!, beat);
      const rod = { ax: x - 80, ay: y + 8, bx: x + 80, by: y + 10 };
      fall.rods.push(rod);
      return rod;
    });
    expect(hits[0][0]).toBeLessThan(1.1);
    expect(hits.length).toBeGreaterThan(3);
  });

  test('a bead is always somewhere to be seen while the rod in its way is dragged', () => {
    const fall = wall([300, 600, 700, 600]);
    const [rod] = fall.rods;
    const bead = fall.drop(2, GLASS, 12, 500, 100, 0);
    let last = fall.at(bead.flights[0], 0.28).y;
    // What is heard, and so shown, is a little behind what is worked out.
    for (let beat = 0.5; beat < 0.9; beat += 0.02) {
      rod.ay = rod.by -= 2;
      fall.again(bead, beat, rod);
      const seen = beat - 0.2;
      while (bead.flights.length > 1 && bead.flights[1].from <= seen) bead.flights.shift();
      expect(bead.flights[0].from).toBeLessThanOrEqual(seen);
      const { y } = fall.at(bead.flights[0], seen);
      // It falls on smoothly, with no jump from one way to the next.
      expect(y).toBeGreaterThan(last);
      expect(y - last).toBeLessThan(12);
      last = y;
    }
  });
  test('after a rod is moved from under a landing already planned, the next ones are where the rod is', () => {
    const fall = wall([300, 600, 700, 600]);
    const [rod] = fall.rods;
    const bead = fall.drop(2, GLASS, 12, 500, 100, 0);
    const { from, given } = bead.flights[0];
    fall.bounce(bead);
    for (let k = 1; k <= 5; k++) {
      rod.ay = rod.by = 600 + k * 16;
      fall.again(bead, from + given - 0.12 + k * 0.02, rod);
    }
    const after = follow(fall, bead);
    expect(after.length).toBeGreaterThan(2);
    for (const { y } of after) expect(y).toBeCloseTo(668, 3);
  });

  const opening: [number, number, number, number][] = [[480, 405, 749, 364], [211, 415, 595, 486], [614, 536, 941, 567], [1037, 587, 1325, 658], [864, 759, 1229, 719]];
  const stage = (...rods: [number, number, number, number][]) => Object.assign(new Fall(1920, 1012), { rods: wall(...rods).rods });
  test.each([WOOD, GLASS, METAL])('wherever beads fall from, a rod drawn in a far corner changes none of their landings (%i)', (material) => {
    const changed: number[] = [];
    for (let x = 300; x < 1200; x += 12) {
      const calm = stage(...opening);
      const still = follow(calm, calm.drop(2, material, 14, x, 152, 0)).filter((l) => l.beat < 8).map((l) => [l.beat, Math.round(l.x)]);
      const busy = stage(...opening, [1850, 20, 1860, 20]);
      const drawn = busy.rods[5];
      const now = during(busy, busy.drop(2, material, 14, x, 152, 0), 8, (beat) => Object.assign(drawn, { by: 20 + beat * 8 })).filter(([beat]) => beat < 8);
      if (JSON.stringify(now) !== JSON.stringify(still)) changed.push(x);
    }
    expect(changed).toEqual([]);
  });
  test('beads do not fall through the middle of a rod', () => {
    let through = 0;
    for (const material of [WOOD, GLASS, METAL])
      for (let x = 300; x < 1200; x += 12) {
        const fall = stage(...opening);
        const bead = fall.drop(2, material, 14, x, 152, 0);
        for (;;) {
          const f = bead.flights.at(-1)!;
          for (const rod of bead.loose ? [] : fall.rods) {
            const over = (beat: number) => {
              const p = fall.at(f, beat);
              const along = (p.x - rod.ax) / (rod.bx - rod.ax);
              return along > 0.12 && along < 0.88 ? Math.sign(p.y - rod.ay - along * (rod.by - rod.ay)) : 0;
            };
            for (let k = 1; k <= 60; k++) if (over(f.from + (f.given * (k - 1)) / 60) * over(f.from + (f.given * k) / 60) < 0) through++;
          }
          if (!f.rod || !fall.bounce(bead)) break;
        }
      }
    expect(through).toBe(0);
  });
  test.each([[0.8, false], [1.7, false], [0.8, true]])('a rod lifted at %f px a frame carries the beads that hop on it, even while another is moved (%s)', (speed, another) => {
    let lost = 0;
    for (let x = 400; x <= 600; x += 10)
      for (const material of [WOOD, GLASS, METAL]) {
        const fall = wall([300, 600, 700, 600], [900, 50, 950, 50]);
        const [rod, far] = fall.rods;
        const bead = fall.drop(2, material, 12, x, 100, 0);
        for (let frame = 0; frame < 260; frame++) {
          const beat = frame * 0.02;
          for (let f = bead.flights.at(-1)!; f.rod && bead.rest === undefined && f.from + f.given <= beat + 0.18; f = bead.flights.at(-1)!) if (!fall.bounce(bead)) break;
          if (frame < 100 || frame > 180 || bead.rest !== undefined || bead.loose) continue;
          rod.ay = rod.by -= speed;
          fall.again(bead, beat, rod);
          if (another) {
            far.bx += 0.1;
            fall.again(bead, beat, far);
          }
          const f = bead.flights.at(-1)!;
          if (fall.at(f, Math.max(beat, f.from)).y > rod.ay) {
            lost++;
            break;
          }
        }
      }
    expect(lost).toBe(0);
  });
});

describe('streams', () => {
  const beats = (s: Streams, until: number) => {
    const out: number[] = [];
    s.due(until, (_, beat) => out.push(beat));
    return out;
  };
  test('one drops at its pace from the next sixteenth on, and each bead once', () => {
    const s = new Streams(new Tempo(60));
    s.add(0, 0, GLASS, 1.1);
    expect(beats(s, 6)).toEqual([1.25, 3.25, 5.25]);
    expect(beats(s, 6)).toEqual([]);
    s.turn(s.list[0], 6);
    expect(beats(s, 8.3)).toEqual([6.25, 7.25, 8.25]);
  });
  test('a quicker pace lets nothing go that was due before the change', () => {
    const s = new Streams(new Tempo(60));
    s.add(0, 0, GLASS, 0);
    expect(beats(s, 2.5)).toEqual([0, 2]);
    s.turn(s.list[0], 3.5);
    expect(beats(s, 5.1)).toEqual([4, 5]);
  });
  test('a tap on it goes round every pace and back', () => {
    const s = new Streams(new Tempo(60));
    s.add(0, 0, GLASS, 0);
    const seen = PACES.map(() => (s.turn(s.list[0], 0), s.list[0].beats));
    expect(new Set(seen)).toEqual(new Set(PACES));
    expect(s.list[0].beats).toBe(PACES[0]);
  });
  test('what was due while away is skipped, forwards or back, and it stays in step', () => {
    for (const now of [100.3, 0.2]) {
      const s = new Streams(new Tempo(60));
      s.add(0, 0, GLASS, 8.5);
      beats(s, 20);
      s.skip(now);
      const [next] = beats(s, now + 2);
      expect(next).toBeGreaterThanOrEqual(now);
      expect(off(next - 8.5, 2)).toBeLessThan(1e-9);
    }
  });
  test('a ninth takes the place of the oldest', () => {
    const s = new Streams(new Tempo(60));
    const gone = Array.from({ length: 9 }, (_, i) => s.add(i, 0, GLASS, 0));
    expect(gone.filter(Boolean).map((g) => g!.x)).toEqual([0]);
    expect(new Set(s.list.map((k) => k.slot)).size).toBe(8);
  });
});
