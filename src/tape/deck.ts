import { narrow } from '../device';

/**
 * Where the loops lie on the stage, in its units: one lane each, one under the other. A loop runs round two rollers, and
 * its head is at the far left of it, where the tape goes round the first one. `beat` is the length of tape a beat takes,
 * so a loop's length is what it is in beats, and the longest just fits.
 */
export const DECK = narrow
  ? { head: 48, top: 52, pitch: 66, r: 18, tape: 10, beat: 39 }
  : { head: 250, top: 118, pitch: 97, r: 30, tape: 16, beat: 200 };
export const LANES = 8;

/** The middle of a lane. */
export const laneY = (lane: number) => DECK.top + DECK.pitch * (lane + 0.5);
/** The lane nearest a height. */
export const laneAt = (y: number) => Math.max(0, Math.min(LANES - 1, Math.floor((y - DECK.top) / DECK.pitch)));
/** How long each straight run of a loop is: what is left once it has gone round both rollers, halved. */
export const run = (beats: number) => Math.max(0, (beats * DECK.beat - 2 * Math.PI * DECK.r) / 2);

/**
 * The point `s` along a loop's path, from the head and the way the tape goes: down round the first roller, right along
 * the bottom, up round the second, back along the top to the head. Also which way the tape goes there.
 */
export function along(beats: number, lane: number, s: number) {
  const { head, r } = DECK;
  const y = laneY(lane);
  const l = run(beats);
  const q = (Math.PI * r) / 2;
  const total = 2 * l + 4 * q;
  s = ((s % total) + total) % total;
  const arc = (cx: number, from: number, by: number) => {
    const a = from - by / r;
    return { x: cx + r * Math.cos(a), y: y + r * Math.sin(a), dx: Math.sin(a), dy: -Math.cos(a) };
  };
  if (s < q) return arc(head, Math.PI, s);
  if (s < q + l) return { x: head + s - q, y: y + r, dx: 1, dy: 0 };
  if (s < 3 * q + l) return arc(head + l, Math.PI / 2, s - q - l);
  if (s < 3 * q + 2 * l) return { x: head + l - (s - 3 * q - l), y: y - r, dx: -1, dy: 0 };
  return arc(head, -Math.PI / 2, s - 3 * q - 2 * l);
}

/** The point of a loop's path nearest a place: how far off it, outside the loop above 0, and how far along it, as in `along`. */
export function nearest(beats: number, lane: number, x: number, y: number) {
  const { head, r } = DECK;
  const yc = laneY(lane);
  const l = run(beats);
  const q = (Math.PI * r) / 2;
  if (x <= head || x >= head + l) {
    const right = x >= head + l && x > head;
    const a = Math.atan2(y - yc, x - (right ? head + l : head));
    const side = Math.hypot(x - (right ? head + l : head), y - yc) - r;
    const s = right ? q + l + (Math.PI / 2 - a) * r : a >= 0 ? (Math.PI - a) * r : 4 * q + 2 * l - (a + Math.PI) * r;
    return { side, s };
  }
  return y < yc ? { side: yc - r - y, s: 3 * q + l + (head + l - x) } : { side: y - yc - r, s: q + (x - head) };
}

/** How many beats long a new loop is, whose far end is at `x`. */
export const reach = (x: number) => Math.max(1, Math.min(16, Math.round((2 * (x - DECK.head) + 2 * Math.PI * DECK.r) / DECK.beat)));
