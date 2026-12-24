/**
 * A stopped gear is lifted off its axle towards you, to be worked on: a little bigger, a little higher, kept clear of the
 * others lifted with it and inside the frame. Everything here is in units of the stage; `u` is the size a gear's parts are drawn at, which grows with it.
 */
import type { Rect } from './cluster';

export interface Spot { x: number; y: number; r: number; u: number }
export type Part = 'tooth' | 'edge' | 'body';

/** How much bigger a lifted gear is, with few lifted and with many; how far up it goes, in its units. */
const GROW = [0.25, 0.15];
const RISE = 8;
/** The least room between two lifted gears. */
const APART = 8;

/** The boss in a gear's middle, to its edge, with its name cut round it. The shaders draw by the same rule. */
export const boss = (r: number, u: number) => Math.max(30 * u, 0.34 * r);

/** How much shorter the teeth are, in units, on a gear with few. Its links are small too, and full teeth would sweep over their axles and tickers. */
export const shorter = (teeth: number) => (teeth <= 4 ? 14 : 0);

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
    // Half of what it grows goes upwards, so it clearly rises, and its foot stays near the shaft.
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
 * Which part of a gear drawn at `at` a point is on, if any. Just outside its teeth is its edge, to size it by; on a stopped
 * gear, everything from the hub out to the tips is its teeth; the rest is the gear itself.
 */
export function partAt(at: Spot, x: number, y: number, near: number, held: boolean): Part | undefined {
  const r = Math.hypot(x - at.x, y - at.y);
  if (r > at.r + near + 14 * at.u) return undefined;
  if (r > at.r + at.u) return 'edge';
  return held && r > boss(at.r, at.u) ? 'tooth' : 'body';
}

/** How far a ticker leans the way the teeth go, at rest, in radians; and half a tooth near its tip, in units. */
export const LEAN = 0.35;
export const HALF = 13;
/**
 * How far a ticker `long` is pushed aside, in radians from pointing straight at the gear, with the tooth that last came to it
 * `past` its middle by so far along the rim, moving at `speed` a second, and the teeth's tips `clear` of its pin. It leans
 * the way they go by about half a tooth, so that a tooth's front touches it as it sounds; it rides the tooth until its tip slips off, and springs back.
 */
export function ticker(long: number, clear: number, past: number, speed: number, u: number) {
  const half = HALF * u;
  const off = Math.min(1.2, Math.acos(Math.max(-1, Math.min(1, clear / long))));
  const pushed = Math.asin(Math.max(-1, Math.min(1, (past + half) / long)));
  const slips = long * Math.sin(off) - half;
  if (past <= slips) return Math.max(LEAN, pushed);
  if (speed <= 0) return LEAN;
  const t = (past - slips) / speed;
  return LEAN + (off - LEAN) * Math.exp(-20 * t) * Math.cos(2 * Math.PI * 10 * t);
}
/** A step moved `by`, kept between its ends. */
export const turned = (step: number, by: number, low: number, high: number) => Math.max(low, Math.min(high, Math.round(step + by)));
