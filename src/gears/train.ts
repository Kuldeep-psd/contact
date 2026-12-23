import type { Kept } from '../timeline';

/**
 * Teeth on each ring of a gear, from the outside in. Every gear turns once a bar, so the teeth on a ring are what it plays:
 * sixteenths, triplets of eighths, eighths, triplets of quarters, quarters, and triplets of halves.
 */
export const RINGS = [16, 12, 8, 6, 4, 3];
/** Beats in a bar, which is one turn. */
export const BAR = 4;
export const MOST = 8;
/** What a ring is called, by its teeth. */
export const RING_NAMES: Record<number, string> = { 16: 'Sixteenths', 12: 'Triplets', 8: 'Eighths', 6: 'Quarter triplets', 4: 'Quarters', 3: 'Half triplets' };

/** Where in the bar, 0 up to 1, tooth `k` of a ring meets the pick. Sixteenths swing: every second one comes late, and is cut that way. */
export const place = (teeth: number, k: number, swing: number) => (teeth === 16 && k % 2 ? (k - 1 + 2 * swing) / 16 : k / teeth);

/** How hard a tooth strikes, by where in the bar it falls: the beats hardest, what is between them softer. */
export function weight(teeth: number, k: number) {
  const at = (k / teeth) * BAR;
  if (Number.isInteger(at)) return at === 0 ? 1 : 0.9;
  return Number.isInteger(at * 2) ? 0.78 : teeth % 3 ? 0.62 : 0.72;
}

/** The tooth of a ring nearest to a place in the bar. */
export function nearest(teeth: number, at: number, swing: number) {
  let best = 0;
  let far = Infinity;
  for (let k = 0; k < teeth; k++) {
    const d = Math.abs(((place(teeth, k, swing) - at + 1.5) % 1) - 0.5);
    if (d < far) [best, far] = [k, d];
  }
  return best;
}

/** One gear, in its place among the eight. `snapped` has a bit for every tooth gone, ring by ring. */
export interface Gear extends Kept {
  x: number;
  y: number;
  /** A place in KINDS. */
  kind: number;
  /** The ring the pick rests on, as a place in RINGS. */
  ring: number;
  snapped: number[];
  /** Up to which beat its teeth have been sent. */
  until: number;
}

/** Whether a tooth is there. */
export const whole = (g: Gear, ring: number, k: number) => !((g.snapped[ring] >> k) & 1);

/** The gears there are and the drive that turns them all, once a bar. */
export class Train {
  readonly gears: Gear[] = [];
  /** A beat on which a bar begins. It moves only when the drive is stopped and started again. */
  origin = 0;
  swing = 0.5;

  /** Where the drive is in its turn at a beat, as turns. */
  turns(beat: number) {
    return (beat - this.origin) / BAR;
  }

  /** Puts a gear in the first free place, and returns the oldest if there was no room for both. */
  add(x: number, y: number, kind: number, ring: number, snapped: number[], beat: number) {
    const gone = this.gears.length === MOST ? this.gears.shift() : undefined;
    let slot = 0;
    while (this.gears.some((g) => g.slot === slot)) slot++;
    const g: Gear = { slot, x, y, kind, ring, snapped: RINGS.map((_, i) => snapped[i] ?? 0), until: beat, start: this.origin, beats: BAR, mute: false, solo: false };
    this.gears.push(g);
    return { g, gone };
  }
  remove(g: Gear) {
    const at = this.gears.indexOf(g);
    if (at >= 0) this.gears.splice(at, 1);
  }

  /** Every tooth of the ring under its pick that meets it after `from` and up to `to`, in beats. */
  teeth(g: Gear, from: number, to: number) {
    const teeth = RINGS[g.ring];
    const out: { k: number; beat: number }[] = [];
    for (let bar = Math.floor(this.turns(from)) - 1; this.origin + bar * BAR <= to; bar++)
      for (let k = 0; k < teeth; k++) {
        const beat = this.origin + (bar + place(teeth, k, this.swing)) * BAR;
        if (beat > from && beat <= to && whole(g, g.ring, k)) out.push({ k, beat });
      }
    return out;
  }

  /** Beats from a tooth to the next one there is on its ring: a whole bar if it is the only one. */
  gap(g: Gear, k: number) {
    const teeth = RINGS[g.ring];
    const at = place(teeth, k, this.swing);
    for (let n = 1; n < teeth; n++) {
      const next = (k + n) % teeth;
      if (whole(g, g.ring, next)) return (((place(teeth, next, this.swing) - at + 1) % 1) || 1) * BAR;
    }
    return BAR;
  }

  /** Sends every tooth due up to a beat, with the gear it is on, and remembers that it has. */
  due(to: number, play: (g: Gear, k: number, beat: number) => void) {
    for (const g of this.gears) {
      if (to <= g.until) continue;
      for (const { k, beat } of this.teeth(g, g.until, to)) play(g, k, beat);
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
    for (const g of this.gears) g.start = this.origin;
    this.skip(beat);
  }

  /** Takes a tooth off a ring, or puts it back. Returns whether it is there now. */
  snap(g: Gear, ring: number, k: number) {
    g.snapped[ring] ^= 1 << k;
    return whole(g, ring, k);
  }
}
