/** A point the camera saw on a hand, each a part of its picture: 0 to 1 across from its left, and down from its top. */
export interface Mark { x: number; y: number }

/** The wrist and the knuckles of the four fingers, whose middle is the middle of the palm. */
const PALM = [0, 5, 9, 13, 17];
const THUMB = 4;
const FINGER = 8;
/** How near the tips of thumb and finger come, for the size of the hand, to close on the cloth, and to open again. Two, so that it does not flicker. */
export const CLOSE = 0.28;
export const OPEN = 0.45;
/** The part of the picture at each side that a hand cannot comfortably reach. The rest is the whole stage. */
const EDGE = 0.12;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const far = (a: Mark, b: Mark) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Smooths a value that moves (the One Euro filter): a lot while it is nearly still, so that it does not shake, and little
 * while it moves fast, so that it keeps up. `still` is how far it is smoothed at rest, in Hz, and `quick` how much less it is at speed.
 */
export class Steady {
  private value?: number;
  private speed = 0;
  private time = 0;
  constructor(private still = 1.2, private quick = 14) {}
  next(x: number, time: number) {
    const dt = time - this.time;
    this.time = time;
    if (this.value === undefined || dt <= 0 || dt > 0.5) {
      this.speed = 0;
      return (this.value = x);
    }
    const part = (hz: number) => 1 / (1 + 1 / (2 * Math.PI * hz * dt));
    this.speed += part(1) * ((x - this.value) / dt - this.speed);
    return (this.value += part(this.still + this.quick * Math.abs(this.speed)) * (x - this.value));
  }
}

/** The middle of a palm, turned as in a mirror so that a hand moving right goes right. */
export const palm = (marks: Mark[]) => ({
  x: 1 - PALM.reduce((a, i) => a + marks[i].x, 0) / PALM.length,
  y: PALM.reduce((a, i) => a + marks[i].y, 0) / PALM.length,
});

/** One hand the camera follows: where it is on the stage, and whether thumb and finger are closed. */
export class Gesture {
  pinched = false;
  private x = new Steady();
  private y = new Steady();
  /** `wide` is the picture's width for its height: the marks are parts of each, so a hand turned would otherwise seem to pinch more or less. */
  read(marks: Mark[], time: number, stage: { width: number; height: number }, wide = 1) {
    const flat = (a: Mark, b: Mark) => Math.hypot((a.x - b.x) * wide, a.y - b.y);
    const gap = flat(marks[THUMB], marks[FINGER]) / (flat(marks[0], marks[9]) || 1e-6);
    this.pinched = gap < (this.pinched ? OPEN : CLOSE);
    const { x, y } = palm(marks);
    const reach = (a: number) => clamp((a - EDGE) / (1 - 2 * EDGE));
    return { x: this.x.next(reach(x), time) * stage.width, y: this.y.next(reach(y), time) * stage.height, pinched: this.pinched };
  }
}

/** Which of the hands seen before each new one is, nearest first: its place among `before`, or -1 for a hand not seen before. */
export function pair(before: Mark[], now: Mark[]) {
  const which = now.map(() => -1);
  const taken = new Set<number>();
  const pairs = now.flatMap((n, i) => before.map((b, j) => ({ i, j, d: far(n, b) }))).sort((a, b) => a.d - b.d);
  for (const { i, j } of pairs)
    if (which[i] < 0 && !taken.has(j)) {
      which[i] = j;
      taken.add(j);
    }
  return which;
}
