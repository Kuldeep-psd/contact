/**
 * A stopped gear is lifted off its axle towards you, to be worked on: a little bigger, a little higher, kept clear of the
 * others lifted with it and inside the frame. And the dial in the hub of the 808, the keys and Perc. Everything here is in
 * units of the stage; `u` is the size a gear's parts are drawn at, which grows with it.
 */
import type { Rect } from './cluster';

export interface Spot { x: number; y: number; r: number; u: number }
export type Part = 'tooth' | 'edge' | 'dial' | 'body';

/** How much bigger a lifted gear is, with few lifted and with many; how far up it goes, in its units. */
const GROW = [0.25, 0.15];
const RISE = 8;
/** The least room between two lifted gears. */
const APART = 8;

/** The boss in a gear's middle, to its edge: bigger where it holds a dial. The shaders draw by the same rule. */
export const boss = (r: number, u: number, dial: boolean) => (dial ? Math.max(30 * u, 0.34 * r) : Math.max(19 * u, 0.2 * r));

/**
 * Where gears are drawn, each lifted off its axle at `homes` as far as `floats` says, 0 down to 1 up. Lifted, it grows and
 * rises; those lifted together are pushed apart until none covers another, and each is kept inside `area`. Down, it is
 * where it was.
 */
export function lifted(homes: Spot[], floats: number[], area: Rect): Spot[] {
  const crowd = floats.reduce((a, f) => a + Math.max(0, f), 0);
  const grow = GROW[0] + (GROW[1] - GROW[0]) * Math.max(0, Math.min(1, crowd - 2));
  const out = homes.map((h, i) => {
    const f = Math.max(0, floats[i] ?? 0);
    const k = 1 + grow * f;
    // Half of what it grows goes upwards, so it clearly rises, and its foot (and the name under it) stays near the shaft.
    return { x: h.x, y: h.y - RISE * h.u * f - (h.r * (k - 1)) / 2, r: h.r * k, u: h.u * k };
  });
  const up = out.map((_, i) => i).filter((i) => (floats[i] ?? 0) > 0);
  const inside = (s: Spot) => {
    s.x = Math.max(area.x + s.r, Math.min(area.x + area.w - s.r, s.x));
    s.y = Math.max(area.y + s.r, Math.min(area.y + area.h - s.r, s.y));
  };
  for (let pass = 0; pass < 6; pass++) {
    for (const i of up)
      for (const j of up) {
        if (j <= i) continue;
        const [a, b] = [out[i], out[j]];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const d = Math.hypot(dx, dy);
        const over = a.r + b.r + APART * Math.min(a.u, b.u) - d;
        if (over <= 0) continue;
        const [nx, ny] = d > 1e-6 ? [dx / d, dy / d] : [1, 0];
        [a.x, a.y, b.x, b.y] = [a.x - (nx * over) / 2, a.y - (ny * over) / 2, b.x + (nx * over) / 2, b.y + (ny * over) / 2];
      }
    for (const i of up) inside(out[i]);
  }
  return out;
}

/**
 * Which part of a gear drawn at `at` a point is on, if any. Just outside its teeth is its edge, to size it by; a dial in its
 * hub is the dial; on a stopped gear, everything from the hub out to the tips is its teeth; the rest is the gear itself.
 */
export function partAt(at: Spot, x: number, y: number, near: number, held: boolean, dial: boolean): Part | undefined {
  const r = Math.hypot(x - at.x, y - at.y);
  if (r > at.r + near + 14 * at.u) return undefined;
  if (r > at.r + at.u) return 'edge';
  if (dial && r < boss(at.r, at.u, true) + 4 * at.u) return 'dial';
  if (held && r > boss(at.r, at.u, false) + 10 * at.u) return 'tooth';
  return 'body';
}

/** How far apart a dial's detents are, in turns: spread over three quarters of a turn, never more than an eighth apart. */
export const detentGap = (n: number) => (n > 1 ? Math.min(0.75 / (n - 1), 0.125) : 0);
/** Where detent `i` of `n` is, in turns clockwise from the top of the gear: the middle one at the top. */
export const detentAt = (i: number, n: number) => (i - (n - 1) / 2) * detentGap(n);
/** A dial turned `by` detents from `step`: it stops at its ends. */
export const turned = (step: number, by: number, low: number, high: number) => Math.max(low, Math.min(high, Math.round(step + by)));
