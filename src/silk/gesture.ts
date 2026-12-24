/** A point the camera saw on a hand, each a part of its picture: 0 to 1 across from its left, and down from its top. `z` is how far behind the wrist it is, in the same measure as `x`. */
export interface Mark { x: number; y: number; z?: number }

/** The wrist and the knuckles of the four fingers, whose middle is the middle of the palm. */
const PALM = [0, 5, 9, 13, 17];
const THUMB = 4;
const FINGER = 8;
/** How near the tips of thumb and finger come, for the size of the hand, to close on the cloth, and to open again. Two, so that it does not flicker. */
export const CLOSE = 0.28;
export const OPEN = 0.5;
/** How much wider they may seem at full speed and still hold on: a hand that swings tilts and blurs, and one that lets go is nearly still. */
const SWING = 0.3;
/** Seconds that fingers which hold something are placed ahead of where they were seen, as looking takes about that long. */
const AHEAD = 0.03;
/** What counts as full speed, in pictures a second. */
const FAST = 0.6;
/** The same with depth, which is only roughly known: farther apart than this, one is just in front of the other. */
const DEEP = 0.55;
/** Seconds they must stay together to count, as a hand that only passes through that shape does not. */
export const SURE = 0.06;
/** Seconds, and pictures, they must stay open to let go: a single blurred one of a moving hand does not drop what it holds, however slowly they come. */
export const LOOSE = 0.1;
const LOOSE_PICTURES = 2;
/** The parts of the picture that fingers cannot comfortably reach: at each side, above, and below, where the hand under them needs room. The rest is the whole stage. */
const SIDE = 0.12;
const TOP = 0.1;
const FOOT = 0.24;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const far = (a: Mark, b: Mark) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Smooths a value that moves (the One Euro filter): a lot while it is nearly still, so that it does not shake, and little
 * while it moves fast, so that it keeps up. `still` is how far it is smoothed at rest, in Hz, and `quick` how much less it is at speed.
 */
export class Steady {
  private value?: number;
  speed = 0;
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

/** One hand the camera follows: where its thumb and finger are on the stage, and whether they are closed. */
export class Gesture {
  pinched = false;
  private x = new Steady();
  private y = new Steady();
  private at = { x: 0, y: 0 };
  /** Since when they have been open though they held something, and closed though they do not yet. */
  private loose?: number;
  private opened = 0;
  private closing?: number;
  /** Whether they were seen open since they last held something: only a hand that closes in front of the camera pinches. */
  private ready = false;
  /** `wide` is the picture's width for its height: the marks are parts of each, so a hand turned would otherwise seem to pinch more or less. */
  read(marks: Mark[], time: number, stage: { width: number; height: number }, wide = 1) {
    const far = (a: number, b: number, deep = 0) => Math.hypot((marks[a].x - marks[b].x) * wide, marks[a].y - marks[b].y, ((marks[a].z ?? 0) - (marks[b].z ?? 0)) * wide * deep);
    // Its length or its breadth, whichever is less foreshortened: a hand tipped towards the camera looks short.
    const size = Math.max(far(0, 9), 1.3 * far(5, 17)) || 1e-6;
    const gap = far(THUMB, FINGER) / size;
    const swing = this.pinched ? SWING * Math.min(1, Math.hypot(this.x.speed, this.y.speed) / FAST) : 0;
    if (gap < OPEN + swing) {
      this.loose = undefined;
      this.opened = 0;
    } else {
      this.loose ??= time;
      this.opened++;
    }
    // In a fist the fingertip is folded back past its knuckle.
    const fist = far(0, FINGER) < far(0, 5);
    if (gap < CLOSE && far(THUMB, FINGER, 1) / size < DEEP && !fist) this.closing ??= time;
    // Once closed they only have to stay near, as they look wider apart as soon as the hand moves off.
    else if (gap >= OPEN) this.closing = undefined;
    if (this.pinched) this.pinched = this.loose === undefined || time - this.loose < LOOSE || this.opened < LOOSE_PICTURES;
    else if (gap >= OPEN) this.ready = true;
    else if (this.ready && this.closing !== undefined && time - this.closing >= SURE) {
      this.pinched = true;
      this.ready = false;
    }
    // Fingers that are opening stay where they were, so that what they let go of is left there.
    if (!this.pinched || this.loose === undefined) {
      const x = 1 - (marks[THUMB].x + marks[FINGER].x) / 2;
      const y = (marks[THUMB].y + marks[FINGER].y) / 2;
      // Fingers that hold something can pull on past the stage, as a pointer can past the window.
      const within = (a: number, speed: number) => (this.pinched ? a + speed * AHEAD : clamp(a));
      this.at = {
        x: within(this.x.next((x - SIDE) / (1 - 2 * SIDE), time), this.x.speed) * stage.width,
        y: within(this.y.next((y - TOP) / (1 - TOP - FOOT), time), this.y.speed) * stage.height,
      };
    }
    return { ...this.at, pinched: this.pinched };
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
