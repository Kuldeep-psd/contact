import { MATERIALS } from './events';

/** A rod that beads land on. Places are on the stage, and time is in beats throughout, so a change of tempo changes nothing here. */
export interface Rod { ax: number; ay: number; bx: number; by: number }

/** From one landing to the next: a thrown bead's curve, and how long it takes. */
export interface Flight {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** The beat it begins on, how long nature would take over it, and how long it is given so that it lands on time. */
  from: number;
  long: number;
  given: number;
  /** What it lands on, if anything: which rod and which side of it, how far along, and how hard, 0 to 1. */
  rod?: Rod;
  side: number;
  along: number;
  force: number;
}

export interface Bead {
  source: number;
  material: number;
  r: number;
  /** The flights still of interest: the one now in the air, and any worked out after it. */
  flights: Flight[];
  landings: number;
  /** The rod it has just left, and the side of it that it is on. */
  left?: Rod;
  side: number;
  /** The beat it came to rest on, if it has. */
  rest?: number;
  /** Nothing stops it any more: its stream is gone, or it has bounced enough. */
  loose: boolean;
}

/** How much of its speed a bead keeps when it bounces. */
const KEEPS = { wood: 0.52, glass: 0.7, metal: 0.8 };
const MOST = 20;
/** Pixels within which a bead and a rod touch. */
const TOUCHING = 1e-6;
/** Beats a bead lies still before it is gone. */
export const REST = 0.7;

/** How beads fall and bounce. */
export class Fall {
  rods: Rod[] = [];
  /** Beats between the moments a bead may land on, or 0 for any. */
  grid = 0.25;

  constructor(readonly width: number, readonly height: number) {}

  /** A fall from top to bottom takes two beats. */
  get pull() {
    return this.height / 2;
  }

  drop(source: number, material: number, r: number, x: number, y: number, beat: number): Bead {
    const bead: Bead = { source, material, r, flights: [], landings: 0, side: 1, loose: false };
    this.throw(bead, x, y, 0, 0, beat);
    return bead;
  }

  /** Where a flight is at this beat. */
  at(f: Flight, beat: number) {
    const t = ((beat - f.from) * f.long) / f.given;
    return { x: f.x + f.vx * t, y: f.y + f.vy * t + (this.pull * t * t) / 2, vx: f.vx, vy: f.vy + this.pull * t };
  }

  /** Sends a bead off. */
  private throw(bead: Bead, x: number, y: number, vx: number, vy: number, from: number) {
    bead.flights.push(this.timed(this.meet(bead, x, y, vx, vy, from)));
  }
  /** What a bead on its way meets, and when. */
  private meet(bead: Bead, x: number, y: number, vx: number, vy: number, from: number) {
    const g = this.pull;
    // Until it is out of sight.
    const down = this.height + bead.r * 4 - y;
    const f: Flight = { x, y, vx, vy, from, long: (-vy + Math.sqrt(Math.max(0, vy * vy + 2 * g * down))) / g, given: 0, side: 1, along: 0, force: 0 };
    f.long = Math.max(0.01, f.long);
    if (!bead.loose)
      for (const rod of this.rods) {
        const [dx, dy] = [rod.bx - rod.ax, rod.by - rod.ay];
        const length = Math.hypot(dx, dy);
        if (length < 1) continue;
        const [nx, ny] = [dy / length, -dx / length];
        const far = nx * (x - rod.ax) + ny * (y - rod.ay);
        // It can go round an end and land on the side it did not start from.
        for (const side of [1, -1]) {
          // How far it is from touching, over time: a t² + b t + c.
          const a = (side * ny * g) / 2;
          const b = side * (nx * vx + ny * vy);
          const c = side * far - bead.r;
          // One that it touches already it meets at once, or when it comes back to it.
          for (const t of Math.abs(c) < TOUCHING ? [b < 0 ? 2e-6 : Math.abs(a) < 1e-9 ? -1 : -b / a] : roots(a, b, c)) {
            if (t < 1e-6 || t >= f.long || 2 * a * t + b >= 0) continue;
            const along = ((x + vx * t - rod.ax) * dx + (y + vy * t + (g * t * t) / 2 - rod.ay) * dy) / (length * length);
            if (along < 0 || along > 1) continue;
            Object.assign(f, { long: t, rod, side, along, force: Math.min(1, -(2 * a * t + b) / (this.height * 0.8)) });
          }
        }
      }
    return f;
  }
  /** Gives a flight the time that lands it on the beat. */
  private timed(f: Flight) {
    f.given = f.long;
    if (f.rod && this.grid) {
      let to = Math.round((f.from + f.long) / this.grid) * this.grid;
      // It may hurry a little, but not be flung.
      while (to - f.from < Math.min(f.long * 0.6, this.grid * 0.5)) to += this.grid;
      f.given = to - f.from;
    }
    return f;
  }

  /** What comes after the last landing. Returns false if the bead stays where it is. */
  bounce(bead: Bead) {
    const f = bead.flights.at(-1)!;
    const { rod, side } = f;
    if (!rod) return false;
    const beat = f.from + f.given;
    const { x, y, vx, vy } = this.at(f, beat);
    const [dx, dy] = [rod.bx - rod.ax, rod.by - rod.ay];
    const length = Math.hypot(dx, dy);
    let [nx, ny] = [dy / length, -dx / length];
    [nx, ny] = [nx * side, ny * side];
    const into = nx * vx + ny * vy;
    const [sx, sy] = [(vx - into * nx) * 0.985, (vy - into * ny) * 0.985];
    let out = -into * KEEPS[MATERIALS[bead.material]];
    // Too weak to leave it, it runs down a slope in small hops, and lies still on the level.
    const least = this.pull * Math.abs(ny) * 0.11;
    if (out < least) {
      if (ny < 0 && Math.abs(dy) < length * 0.05 && Math.hypot(sx, sy) < this.width * 0.05) {
        bead.rest = beat;
        return false;
      }
      out = least;
    }
    Object.assign(bead, { left: rod, side });
    if (++bead.landings >= MOST) bead.loose = true;
    this.throw(bead, x, y, sx + nx * out, sy + ny * out, beat);
    return true;
  }

  /** The rods have moved, or some are gone. A bead in the air goes on as it was, unless what it will meet is now another thing. `moved` is the one in a hand. */
  again(bead: Bead, now: number, moved?: Rod) {
    if (bead.rest !== undefined) return;
    const f = bead.flights.at(-1)!;
    const ahead = f.from >= now;
    const from = ahead ? f.from : now;
    const p = ahead ? f : this.at(f, now);
    const { x, y } = moved && !bead.loose ? this.carried(bead, f, p, moved) : p;
    const next = this.meet(bead, x, y, p.vx, p.vy, from);
    const gone = ((from - f.from) * f.long) / f.given;
    if (x === p.x && y === p.y && next.rod === f.rod && Math.abs(next.long - (f.long - gone)) < 1e-4) return;
    if (ahead) bead.flights.pop();
    // The flight it was on stays, to be seen until this one is heard.
    bead.flights.push(this.timed(next));
  }
  /** Where a bead is once a rod has been moved to here. A rod takes along what is on it, and what it runs into. */
  private carried(bead: Bead, f: Flight, { x, y }: { x: number; y: number }, rod: Rod) {
    const [dx, dy] = [rod.bx - rod.ax, rod.by - rod.ay];
    const length = Math.hypot(dx, dy);
    const along = ((x - rod.ax) * dx + (y - rod.ay) * dy) / (length * length);
    if (length < 1 || along < 0 || along > 1) return { x, y };
    const [nx, ny] = [dy / length, -dx / length];
    const far = nx * (x - rod.ax) + ny * (y - rod.ay);
    const side = rod === f.rod ? f.side : rod === bead.left ? bead.side : Math.sign(far) || 1;
    const push = Math.max(0, bead.r - side * far) * side;
    return { x: x + nx * push, y: y + ny * push };
  }
}

function roots(a: number, b: number, c: number) {
  if (Math.abs(a) < 1e-9) return b ? [-c / b] : [];
  const under = b * b - 4 * a * c;
  if (under < 0) return [];
  const root = Math.sqrt(under);
  return [(-b - root) / (2 * a), (-b + root) / (2 * a)];
}
