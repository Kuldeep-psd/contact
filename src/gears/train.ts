import type { Cell } from './cluster';

/**
 * How many teeth a gear can have, from the smallest to the biggest. Every gear turns once a bar, so its teeth are what it
 * plays: halves, half triplets, quarters, quarter triplets, eighths, triplets and sixteenths.
 */
export const SIZES = [2, 3, 4, 6, 8, 12, 16];
/** Beats in a bar, which is one turn. */
export const BAR = 4;
/** The most gears there can be. */
export const MOST = 16;
/** Where in the bar, 0 up to 1, tooth `k` of `teeth` passes the top and plays. Sixteenths swing: every second one comes late, and is cut that way. */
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

/**
 * Where tooth `k` is drawn on a gear turned `turn` turns, as turns clockwise from the top, 0 up to 1; and the tooth drawn
 * nearest a direction from the axle. The gear turns clockwise, so a tooth is at the top when the gear has
 * turned as far as its place in the bar. The shaders draw by the same rule.
 */
export const angleOf = (teeth: number, k: number, turn: number, swing: number) => (((turn - place(teeth, k, swing)) % 1) + 1) % 1;
export const slotAt = (teeth: number, turn: number, angle: number, swing: number) => nearest(teeth, (((turn - angle) % 1) + 1) % 1, swing);

/**
 * One gear. `size` is a place in SIZES. `snapped` has a bit for every tooth gone, for each size the gear has
 * had, so that it is as it was when it comes back to one; -1 for a size it has not had.
 */
export interface Gear {
  /** A place in KINDS. */
  kind: number;
  size: number;
  snapped: number[];
  /** The step of the scale an 808 or keys plays, or which perc it is. */
  step: number;
  /** Which bars it plays in: 0 every bar, 1 the first of every two, 2 the second. It turns in all of them. */
  bars: number;
  /** Up to which beat its teeth have been sent. */
  until: number;
  /** Whether it is stopped, and the beat from which it plays again once started. */
  held: boolean;
  back: number;
  /** Its cell in the honeycomb the gears stand on; nothing until it is laid out. */
  cell?: Cell;
}

/** Whether a gear plays in a bar, counted from where the first began. */
export const plays = (g: Gear, bar: number) => !g.bars || (((bar % 2) + 2) % 2) === g.bars - 1;

/**
 * How far out of a gear's way its ticker is at a turn of the drive, 0..1, as it sits out the bars the gear does. It goes and comes
 * back between a bar's last tooth and the next bar's first, in no more than `most` of a turn, so that it only meets teeth that sound.
 */
export function aside(g: Gear, turn: number, swing: number, most: number) {
  const bar = Math.floor(turn);
  const [here, then] = [plays(g, bar), plays(g, bar + 1)];
  if (here === then) return +!here;
  const teeth = teethOf(g);
  const lead = Math.min(most, 0.6 * (1 - place(teeth, teeth - 1, swing)));
  const x = Math.max(0, (turn - bar - 1 + lead) / lead);
  const gone = x * x * (3 - 2 * x);
  return here ? gone : 1 - gone;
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

/** The gears there are, in the order they were put on, all turned once a bar by one drive. */
export class Train {
  readonly gears: Gear[] = [];
  /** A beat on which a bar begins. It moves only when a piece is opened or begun. */
  origin = 0;
  swing = 0.5;

  /** Where the drive is in its turn at a beat, as turns. */
  turns(beat: number) {
    return (beat - this.origin) / BAR;
  }

  /** Puts a gear on at the end, playing from `back` on, if there is room. `cut` is its snapped teeth. */
  add(kind: number, teeth: number, cut: number, beat: number, step = 0, back = -Infinity) {
    if (this.gears.length >= MOST) return undefined;
    const size = Math.max(0, SIZES.indexOf(teeth));
    const snapped = SIZES.map((_, i) => (i === size ? cut : -1));
    const g: Gear = { kind, size, snapped, step, bars: 0, until: beat, held: false, back };
    this.gears.push(g);
    return g;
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

  /** Every tooth that passes the top after `from` and up to `to`, in beats. */
  teeth(g: Gear, from: number, to: number) {
    const teeth = teethOf(g);
    const out: { k: number; beat: number }[] = [];
    for (let bar = Math.floor(this.turns(from)) - 1; this.origin + bar * BAR <= to; bar++) {
      if (!plays(g, bar)) continue;
      for (let k = 0; k < teeth; k++) {
        const beat = this.origin + (bar + place(teeth, k, this.swing)) * BAR;
        if (beat > from && beat <= to && beat >= g.back && whole(g, k)) out.push({ k, beat });
      }
    }
    return out;
  }

  /** Beats from a tooth to the next one there is that plays: a whole bar if it is the only one, or two if it plays in every other. */
  gap(g: Gear, k: number) {
    const teeth = teethOf(g);
    const at = place(teeth, k, this.swing);
    for (let n = 1; n < teeth; n++) {
      const next = (k + n) % teeth;
      if (whole(g, next)) return ((((place(teeth, next, this.swing) - at + 1) % 1) || 1) + +(!!g.bars && next < k)) * BAR;
    }
    return g.bars ? 2 * BAR : BAR;
  }

  /** Beats a chord struck on `beat` rings: until the next one on any turning gear of its kind, as one player's hands move from one to the other. */
  rings(g: Gear, k: number, beat = this.origin) {
    const bar = Math.floor(this.turns(beat) + 1e-6);
    const at = place(teethOf(g), k, this.swing);
    let least = BAR;
    for (const o of this.gears)
      if (o.kind === g.kind && !o.held)
        for (let n = 0; n < teethOf(o); n++) {
          const on = ((place(teethOf(o), n, this.swing) - at + 1) % 1) * BAR;
          if (whole(o, n) && on > 1e-6 && plays(o, bar + +(place(teethOf(o), n, this.swing) < at))) least = Math.min(least, on);
        }
    return least;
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

  /** The first bar line at or after a beat: where a gear started again comes in, its first tooth at the top. */
  downbeat(from: number) {
    return this.origin + Math.ceil((from - this.origin) / BAR - 1e-9) * BAR;
  }
  /** Stops a gear, which is silent until started. */
  stop(g: Gear) {
    g.held = true;
  }
  /** Starts a stopped gear: it plays again from `from`, in time, with whatever tooth comes next. Returns that beat. */
  start(g: Gear, from: number) {
    g.held = false;
    g.back = from;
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
  /** Whether a tooth just changed is to be heard at once, so that what is written is heard: one put back on a stopped gear. */
  preview(g: Gear, k: number) {
    return g.held && whole(g, k);
  }
}
