import type { Kept } from '../timeline';

/**
 * How many teeth a gear can have, from the smallest to the biggest. Every gear turns once a bar, so its teeth are what it
 * plays: halves, half triplets, quarters, quarter triplets, eighths, triplets and sixteenths.
 */
export const SIZES = [2, 3, 4, 6, 8, 12, 16];
/** Beats in a bar, which is one turn. */
export const BAR = 4;
export const MOST = 8;
/** What a gear's teeth play, by how many there are. */
export const SIZE_NAMES: Record<number, string> = { 2: 'halves', 3: 'half triplets', 4: 'quarters', 6: 'quarter triplets', 8: 'eighths', 12: 'triplets', 16: 'sixteenths' };

/** Where in the bar, 0 up to 1, tooth `k` of `teeth` meets the striker. Sixteenths swing: every second one comes late, and is cut that way. */
export const place = (teeth: number, k: number, swing: number) => (teeth === 16 && k % 2 ? (k - 1 + 2 * swing) / 16 : k / teeth);

/** How hard a tooth strikes, by where in the bar it falls: the beats hardest, what is between them softer. */
export function weight(teeth: number, k: number) {
  const at = (k / teeth) * BAR;
  if (Number.isInteger(at)) return at === 0 ? 1 : 0.9;
  return Number.isInteger(at * 2) ? 0.78 : teeth % 3 ? 0.62 : 0.72;
}

/** The tooth nearest to a place in the bar. */
export function nearest(teeth: number, at: number, swing: number) {
  let best = 0;
  let far = Infinity;
  for (let k = 0; k < teeth; k++) {
    const d = Math.abs(((place(teeth, k, swing) - at + 1.5) % 1) - 0.5);
    if (d < far) [best, far] = [k, d];
  }
  return best;
}

/** How a tooth is counted: "2", "2 and", "3 e", "4 a", "1 trip", "1 let". */
export function count(teeth: number, k: number) {
  const at = (k / teeth) * BAR;
  const beat = Math.floor(at + 1e-9);
  const part = Math.round((at - beat) * 12);
  return `${beat + 1}${{ 0: '', 3: ' e', 6: ' and', 9: ' a', 4: ' trip', 8: ' let' }[part] ?? ''}`;
}

/**
 * One gear, in its place among the eight. `size` is a place in SIZES. `snapped` has a bit for every tooth gone, for each
 * size the gear has had, so that it is as it was when it comes back to one; -1 for a size it has not had.
 */
export interface Gear extends Kept {
  x: number;
  y: number;
  /** A place in KINDS. */
  kind: number;
  size: number;
  snapped: number[];
  /** Up to which beat its teeth have been sent. */
  until: number;
  /** Whether a hand holds it still, and the beat from which it plays again once let go. */
  held: boolean;
  back: number;
}

/** Whether a tooth is there. */
export const whole = (g: Gear, k: number) => !((g.snapped[g.size] >> k) & 1);
export const teethOf = (g: Gear) => SIZES[g.size];

/**
 * The teeth a gear of another size starts with, from those of the one it was: where a tooth falls where one was, it is as
 * that one was, and one that falls between two is there only if both of them were. A groove stays itself, finer or coarser.
 */
export function grown(from: number, cut: number, to: number) {
  const there = (k: number) => !((cut >> (((k % from) + from) % from)) & 1);
  let out = 0;
  for (let k = 0; k < to; k++) {
    const at = (k * from) / to;
    const below = Math.floor(at + 1e-9);
    const on = Math.abs(at - below) < 1e-9;
    if (!(on ? there(below) : there(below) && there(below + 1))) out |= 1 << k;
  }
  return out;
}

/** The gears there are, all turned once a bar by one drive under the plate. */
export class Train {
  readonly gears: Gear[] = [];
  /** A beat on which a bar begins. It moves only when the drive is stopped and started again. */
  origin = 0;
  swing = 0.5;

  /** Where the drive is in its turn at a beat, as turns. */
  turns(beat: number) {
    return (beat - this.origin) / BAR;
  }

  /** Puts a gear in the first free place, and returns the oldest if there was no room for both. `cut` is its snapped teeth. */
  add(x: number, y: number, kind: number, teeth: number, cut: number, beat: number) {
    const gone = this.gears.length === MOST ? this.gears.shift() : undefined;
    let slot = 0;
    while (this.gears.some((g) => g.slot === slot)) slot++;
    const size = Math.max(0, SIZES.indexOf(teeth));
    const snapped = SIZES.map((_, i) => (i === size ? cut : -1));
    const g: Gear = { slot, x, y, kind, size, snapped, until: beat, held: false, back: -Infinity, start: this.origin, beats: BAR, mute: false, solo: false };
    this.gears.push(g);
    return { g, gone };
  }
  remove(g: Gear) {
    const at = this.gears.indexOf(g);
    if (at >= 0) this.gears.splice(at, 1);
  }

  /** Gives a gear another size. One it has had before is as it was; a new one keeps its groove. */
  resize(g: Gear, size: number) {
    if (size === g.size) return;
    if (g.snapped[size] < 0) g.snapped[size] = grown(teethOf(g), g.snapped[g.size], SIZES[size]);
    g.size = size;
  }

  /** Every tooth that meets the striker after `from` and up to `to`, in beats. */
  teeth(g: Gear, from: number, to: number) {
    const teeth = teethOf(g);
    const out: { k: number; beat: number }[] = [];
    for (let bar = Math.floor(this.turns(from)) - 1; this.origin + bar * BAR <= to; bar++)
      for (let k = 0; k < teeth; k++) {
        const beat = this.origin + (bar + place(teeth, k, this.swing)) * BAR;
        if (beat > from && beat <= to && beat >= g.back && whole(g, k)) out.push({ k, beat });
      }
    return out;
  }

  /** Beats from a tooth to the next one there is: a whole bar if it is the only one. */
  gap(g: Gear, k: number) {
    const teeth = teethOf(g);
    const at = place(teeth, k, this.swing);
    for (let n = 1; n < teeth; n++) {
      const next = (k + n) % teeth;
      if (whole(g, next)) return (((place(teeth, next, this.swing) - at + 1) % 1) || 1) * BAR;
    }
    return BAR;
  }

  /** Sends every tooth due up to a beat, with the gear it is on, and remembers that it has. A gear held still sends nothing. */
  due(to: number, play: (g: Gear, k: number, beat: number) => void) {
    for (const g of this.gears) {
      if (to <= g.until) continue;
      if (!g.held) for (const { k, beat } of this.teeth(g, g.until, to)) play(g, k, beat);
      g.until = to;
    }
  }

  /** Forgets what was sent after this beat, as everything there may have changed. */
  again(beat: number, g?: Gear) {
    for (const each of g ? [g] : this.gears) each.until = Math.min(each.until, beat);
  }
  /** Leaves out whatever should have sounded before this beat, while nobody was here to hear it. */
  skip(beat: number) {
    for (const g of this.gears) g.until = beat;
  }

  /** The drive has been stopped at one beat and started at another: it goes on from where it stood. */
  restart(stopped: number, beat: number) {
    this.origin += beat - stopped;
    for (const g of this.gears) {
      g.start = this.origin;
      g.back = -Infinity;
    }
    this.skip(beat);
  }

  /**
   * A hand holds a gear still, or lets it go. Let go, it plays again from the first beat after `from`, and not before.
   * Returns that beat.
   */
  clutch(g: Gear, hold: boolean, from: number) {
    g.held = hold;
    if (!hold) g.back = Math.ceil(from - 1e-9);
    return g.back;
  }

  /** Takes a tooth off, or puts it back. Returns whether it is there now. */
  snap(g: Gear, k: number) {
    g.snapped[g.size] ^= 1 << k;
    return whole(g, k);
  }
  /** Takes a tooth off or puts it back, as told. Returns whether that changed anything. */
  set(g: Gear, k: number, there: boolean) {
    if (whole(g, k) === there) return false;
    this.snap(g, k);
    return true;
  }
}
