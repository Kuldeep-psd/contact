/**
 * The gears stand in one cluster, in the middle of the stage, on the cells of a honeycomb: every gear has up to six neighbours,
 * sixty degrees apart, and any three round a nook form a triangle. Silent grey links join neighbours. A link is a compound
 * wheel, as in a clock: one wheel meshes one gear, the other the other, sized so that both gears turn at the same speed, once
 * a bar, and set on their axle at any angle to each other, so that a ring of gears meshes as well as a row. Gears of one size
 * stand at exactly sixty degrees. Where sizes differ, the cells only say who neighbours whom: the gears are drawn in until
 * neighbours are just a link apart. Angles are in turns, clockwise from straight up. Everything is in units of the stage.
 *
 * Gears mesh by the fine teeth round their rims. A gear's tips are at its radius; its fine teeth mesh at PITCH inside that.
 */

export interface Rect { x: number; y: number; w: number; h: number }
/** A cell of the honeycomb: steps to the right along a row, and rows down, each half a step further right. */
export type Cell = readonly [col: number, row: number];
/** A gear to lay out: the radius to its tips, and its cell, if it is known. Files say so, so it may be anything. */
export interface Item { r: number; cell?: Cell }
/** A link between gears `a` and `b`: its axle is off the line from one to the other to its `side`, 1 or -1, if they stand nearer than it reaches. Its wheels are `lam` times as big as those gears' pitch circles, and have `n` teeth. */
export interface Link { a: number; b: number; lam: number; side: number; n: readonly [number, number]; x: number; y: number }
/** A free cell and where the next gear would stand in it, before scaling, and how many gears are beside it. */
export interface Place { cell: Cell; x: number; y: number; r: number; beside: number }
export interface Cluster {
  /** How much bigger or smaller than its size everything is drawn, to fit; where 0, 0 is; and units of the stage for each before scaling. */
  k: number;
  x: number;
  y: number;
  s: number;
  /** Before scaling: each gear's cell, and each gear and link. */
  cells: Cell[];
  gears: Circle[];
  links: Link[];
  /** Where each gear is on the stage. */
  at: { x: number; y: number }[];
  /** Round everything, names too. */
  bounds: Rect;
}
interface Circle { x: number; y: number; r: number }

/** From a gear's tips in to where its fine teeth mesh: a beat tooth's depth and half a fine tooth's, as in the shaders. */
export const PITCH = 34.5;
/** How many fine teeth a gear of this radius has, about one every ten units, in twelves so that any two can be linked evenly. */
export const fineOf = (r: number) => 12 * Math.round((2 * Math.PI * (r - 37)) / 124);
/** The most everything is drawn larger than its size, to fill the frame when there is little. */
export const LARGEST = 1.35;
/** The least room between two gears' tips, and between a link and anything it does not mesh with. */
const CLEAR = 14;
const PAD = 3;
/** The least room between the next gear's tips and the rest, which make more for it. */
const ROOM = 6;
/** How much nearer a free place counts for each gear beside it. */
const NOOK = 35;
/** Room for a name under its gear, below its tips. */
const NAME = 44;
/** The fewest teeth a link's smaller wheel has, and how far its bigger one keeps from the middle of the gear it passes under. */
const FEWEST = 10;
const MIDDLE = 8;
/** The biggest a link's wheel is. */
const WIDEST = 96;
/** How many sizes of link are tried between two gears. */
const MORE = 6;
/** How hard gears are drawn to where they would stand by themselves, and how many times all is moved a little before it is given up. */
const LEAN = 0.12;
const ROUNDS = 400;

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const same = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1];
const AROUND: readonly Cell[] = [[1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1], [1, -1]];
const beside = (a: Cell, b: Cell) => AROUND.some(([q, r]) => a[0] + q === b[0] && a[1] + r === b[1]);
/** Where a cell is, in steps. */
const spot = ([q, r]: Cell) => [q + r / 2, r * Math.sqrt(3 / 4)] as const;

type Size = Pick<Link, 'lam' | 'n'>;
const known = new Map<string, Size[]>();
/** Every link there can be between gears of tip radii `ra` and `rb`, the smallest first: how big beside the gears, and each wheel's teeth. */
function sizes(ra: number, rb: number): Size[] {
  const key = `${ra} ${rb}`;
  const seen = known.get(key);
  if (seen) return seen;
  const [na, nb] = [fineOf(ra), fineOf(rb)];
  // Between two of a size, an even number of teeth, so that round an even triangle it meshes with both as it is.
  const g = gcd(na, nb) / (na === nb ? 2 : 1);
  const [low, high] = [Math.min(ra, rb) - PITCH, Math.max(ra, rb) - PITCH];
  const out: Size[] = [];
  for (let t = 1; out.length < MORE && t < 9 * g; t++) {
    const lam = t / g;
    // It keeps the gears' tips clear, has teeth enough, and its bigger wheel keeps off the middle of the smaller gear.
    if ((low + high) * (1 + lam) < ra + rb + CLEAR - 1e-6 || Math.min(na, nb) * lam < FEWEST) continue;
    if (out.length && (high * lam > WIDEST || high * lam > low * (1 + lam) - MIDDLE)) break;
    out.push({ lam, n: [(t * na) / g, (t * nb) / g] });
  }
  known.set(key, out);
  return out;
}
/** How far apart two neighbours stand: a link apart, and their tips clear of each other. */
export const apart = (ra: number, rb: number) => (ra + rb - 2 * PITCH) * (1 + sizes(ra, rb)[0].lam);

// ---- Cells ----
const away = (a: Cell, b: Cell) => Math.hypot(spot(a)[0] - spot(b)[0], spot(a)[1] - spot(b)[1]);

/** The free cells beside those taken, each once. */
function around(taken: Cell[]) {
  const out: Cell[] = [];
  for (const [q, r] of taken)
    for (const [a, b] of AROUND) {
      const c: Cell = [q + a, r + b];
      if (![...taken, ...out].some((t) => same(t, c))) out.push(c);
    }
  return out;
}
/** Those of `cells` joined to the first of them, by their places in it. */
function joined(cells: (Cell | undefined)[], from: number) {
  const found = [from];
  for (const i of found) cells.forEach((c, j) => c && !found.includes(j) && beside(cells[i]!, c) && found.push(j));
  return found;
}
/** The one of `all` that costs least. A hair better is no better, so that the same gears always fall the same way. */
const least = <T>(all: T[], cost: (t: T) => number) => all.reduce<{ t?: T; c: number }>((a, t) => (cost(t) < a.c - 1e-6 ? { t, c: cost(t) } : a), { c: Infinity }).t;
/** How much a cell adds to how far the cluster spreads, as suits the stage: near its middle and in a nook, little. */
function spread(taken: Cell[], area: Rect, many: number) {
  const all = taken.map(spot);
  const mean = [0, 1].map((k) => all.reduce((a, p) => a + p[k], 0) / all.length);
  // Round the gear most in the middle, so that it fills up in rings.
  const [x, y] = least(all, (p) => Math.hypot(p[0] - mean[0], p[1] - mean[1])) ?? [0, 0];
  const flat = (area.w / area.h) ** (0.2 + many / 27);
  return (c: Cell) => {
    const [cx, cy] = spot(c);
    const by = taken.filter((t) => beside(t, c)).length;
    return Math.hypot((cx - x) / flat, (cy - y) * (all.length > 1 ? 1 : 3)) - 0.35 * Math.min(3, by) + (by < 2 ? 2 : 0);
  };
}
/**
 * Every gear's cell: its own, where it knows one that is whole numbers, not taken by one before it, and joined to the most of the
 * others. One cut off from those takes the nearest free cell that joins them, and one that knows none, in order, that which
 * keeps the cluster most compact.
 */
export function cellsFor(items: Item[], area: Rect): Cell[] {
  const known = items.map(({ cell }, i) =>
    Array.isArray(cell) && cell.length === 2 && cell.every((v) => Number.isInteger(v) && Math.abs(v) < 1000) && !items.slice(0, i).some((o) => Array.isArray(o.cell) && same(o.cell, cell)) ? (cell as Cell) : undefined);
  const groups = known.map((c, i) => (c ? joined(known, i) : []));
  const main = groups.reduce((a, g) => (g.length > a.length ? g : a), []);
  const out: (Cell | undefined)[] = known.map((c, i) => (main.includes(i) ? c : undefined));
  const taken = () => out.filter((c) => c !== undefined);
  for (let loose; (loose = known.flatMap((c, i) => (c && !out[i] ? [i] : []))).length; ) {
    const near = (i: number) => least(around(taken()), (c) => away(c, known[i]!))!;
    const i = least(loose, (i) => away(near(i), known[i]!))!;
    out[i] = near(i);
  }
  items.forEach((_, i) => (out[i] ??= least(around(taken()), spread(taken(), area, items.length)) ?? [0, 0]));
  return out as Cell[];
}

/**
 * The cells of those left once the gear in `hole` is off, the gap closed: a gear beside it that has no more neighbours where it is
 * moves in, one from further out into its place, and so on. Where that would not leave more side by side, none moves.
 */
export function closed(cells: Cell[], hole: Cell): Cell[] {
  const out = [...cells];
  const middle = [0, 1].map((k) => [...cells, hole].reduce((a, c) => a + spot(c)[k], 0) / (cells.length + 1));
  const off = (c: Cell) => Math.hypot(spot(c)[0] - middle[0], spot(c)[1] - middle[1]);
  const by = (c: Cell, i: number) => out.filter((o, j) => j !== i && beside(o, c)).length;
  for (let more = 0; ; ) {
    const near = out.flatMap((c, i) => (beside(c, hole) && off(c) > off(hole) + 1e-6 && by(hole, i) >= by(c, i) ? [i] : []));
    const i = least(near, (i) => by(out[i], i) - off(out[i]) / 100);
    if (i === undefined) return more > 0 && joined(out, 0).length === out.length ? out : cells;
    more += by(hole, i) - by(out[i], i);
    [out[i], hole] = [hole, out[i]];
  }
}

// ---- Where they stand ----

/** Gears where they stand, and the links between them. */
interface Stand { cells: Cell[]; gears: Circle[]; links: Link[] }
type Point = { x: number; y: number };
const far = (a: Point, b: Point) => Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
const reach = (g: Circle[], l: Link) => Math.max(g[l.a].r - PITCH, g[l.b].r - PITCH) * l.lam + 3;
/** How far a link's axle is from the middle of each of its gears. */
const arms = (g: Circle[], l: Link) => [(g[l.a].r - PITCH) * (1 + l.lam), (g[l.b].r - PITCH) * (1 + l.lam)] as const;
/** The point `da` from A and `db` from B, to one side of the line between them; or on it, if they are too far apart or too near for that. */
export function axle(A: { x: number; y: number }, B: { x: number; y: number }, da: number, db: number, side: number) {
  const [ex, ey] = [B.x - A.x, B.y - A.y];
  const d = Math.max(1e-6, Math.hypot(ex, ey));
  const meets = d < da + db && d > Math.abs(da - db);
  const along = meets ? (d * d + da * da - db * db) / (2 * d) : (d * da) / (da + db);
  const off = meets ? Math.sqrt(Math.max(0, da * da - along * along)) * side : 0;
  return { x: A.x + (ex * along - ey * off) / d, y: A.y + (ey * along + ex * off) / d };
}


/**
 * Where gears would stand with no links to make room for: neighbours drawn in from their cells until they are a link apart, all
 * clear of each other, keeping to the honeycomb's directions at first and to its shape after. The rest lean towards it.
 */
function ideal(items: Item[], cells: Cell[]): Point[] {
  const mean = items.reduce((a, { r }) => a + apart(r, r), 0) / items.length;
  const g = cells.map((c) => ({ x: spot(c)[0] * mean, y: spot(c)[1] * mean }));
  const pairs = cells.flatMap((c, j) => cells.slice(0, j).map((o, i) => {
    const near = beside(o, c);
    return { a: g[i], b: g[j], near, d: near ? apart(items[i].r, items[j].r) : items[i].r + items[j].r + CLEAR, ux: spot(c)[0] - spot(o)[0], uy: spot(c)[1] - spot(o)[1] };
  }));
  for (let round = 0; round < 100; round++) {
    const cool = 1 - round / 100;
    for (const { a, b, near, d, ux, uy } of pairs) {
      const is = far(a, b);
      if (is >= d && !near) continue;
      const k = ((is - d) / is) * (is < d ? 0.45 : 2.4 / (12 + is - d));
      // Turned back towards its sixty degrees, ever less.
      const t = near && is >= d ? 0.125 * cool * cool : 0;
      const [mx, my] = [(b.x - a.x) * k, (b.y - a.y) * k];
      [a.x, a.y, b.x, b.y] = [a.x + mx, a.y + my, b.x - mx, b.y - my];
      const [ex, ey] = [(a.x + ux * d - b.x) * t, (a.y + uy * d - b.y) * t];
      [a.x, a.y, b.x, b.y] = [a.x - ex, a.y - ey, b.x + ex, b.y + ey];
    }
  }
  return g;
}

/**
 * Moves gears and links together, a little at a time, until every link reaches both its gears and nothing is in the way of
 * anything else; at first, also towards where the gears `lean`. Returns 0 if it got there. If not, all is as it was, and it
 * returns how far off it still was.
 */
function ease({ gears, links }: Stand, lean?: Point[]): number {
  const n = gears.length;
  const all = [...gears, ...links];
  const [xs, ys] = [Float64Array.from(all, (o) => o.x), Float64Array.from(all, (o) => o.y)];
  const size = [...gears.map((g) => g.r + CLEAR / 2), ...links.map((l) => reach(gears, l) + PAD - CLEAR / 2)];
  /** Two by two, those near each other, which are all that need be looked at for a while: which they are, how far apart, and whether they are to be just that. */
  const near = () => {
    const out: number[] = [];
    for (let j = 1; j < all.length; j++)
      for (let i = 0; i < j; i++) {
        const l = links[j - n];
        if (l && (l.a === i || l.b === i)) out.push(i, j, arms(gears, l)[+(l.b === i)], 1);
        else {
          const d = size[i] + size[j] + (i < n ? 0 : CLEAR - PAD);
          if (Math.abs(xs[i] - xs[j]) < d + 60 && Math.abs(ys[i] - ys[j]) < d + 60) out.push(i, j, d, 0);
        }
      }
    return Float64Array.from(out);
  };
  let [pairs, fresh, was, last] = [near(), true, Infinity, false];
  for (let round = 1; ; round++) {
    const pull = lean ? LEAN * (1 - round / 50) : 0;
    if (pull > 0) for (let i = 0; i < n; i++) [xs[i], ys[i]] = [xs[i] + (lean![i].x - xs[i]) * pull, ys[i] + (lean![i].y - ys[i]) * pull];
    let worst = 0;
    for (let p = 0; p < pairs.length; p += 4) {
      const i = pairs[p];
      const j = pairs[p + 1];
      const dx = xs[j] - xs[i];
      const dy = ys[j] - ys[i];
      const is = Math.sqrt(dx * dx + dy * dy) || 1e-6;
      const off = is - pairs[p + 2];
      if ((off >= 0 && !pairs[p + 3]) || Math.abs(off) < 0.02) continue;
      worst = Math.max(worst, Math.abs(off));
      const k = off / is / 2;
      xs[i] += dx * k;
      ys[i] += dy * k;
      xs[j] -= dx * k;
      ys[j] -= dy * k;
    }
    if (pull > 0) continue;
    // It gets there quickly or not at all.
    last ||= round >= ROUNDS || (round % 20 === 0 && worst > was * 0.7);
    if (worst < (last ? 0.09 : 0.04)) {
      if (fresh) {
        all.forEach((o, i) => ([o.x, o.y] = [xs[i], ys[i]]));
        for (const l of links) l.side = (gears[l.b].x - gears[l.a].x) * (l.y - gears[l.a].y) - (gears[l.b].y - gears[l.a].y) * (l.x - gears[l.a].x) < 0 ? -1 : 1;
        return 0;
      }
      [pairs, fresh] = [near(), true];
      continue;
    }
    if (last) return worst;
    fresh = round % 20 === 0;
    if (fresh) [pairs, was] = [near(), worst];
  }
}

/** Every link there could be between two gears as they stand: small ones first, and to the outside of the line between the two before the inside. */
function between(g: Circle[], a: number, b: number): Link[] {
  const [A, B] = [g[a], g[b]];
  const middle = { x: g.reduce((a, c) => a + c.x, 0) / g.length, y: g.reduce((a, c) => a + c.y, 0) / g.length };
  const out = (B.x - A.x) * ((A.y + B.y) / 2 - middle.y) - (B.y - A.y) * ((A.x + B.x) / 2 - middle.x) < 0 ? -1 : 1;
  return sizes(A.r, B.r).flatMap((size) => [out, -out].map((side) => ({ a, b, ...size, side, ...axle(A, B, (A.r - PITCH) * (1 + size.lam), (B.r - PITCH) * (1 + size.lam), side) })));
}
/** One more gear on those that stand, with a link to every neighbour that there is a way to make room for. Those there were stay. */
function put(s: Stand, cell: Cell, r: number, lean?: Point[]): Stand {
  const { x, y } = placeIn(s, cell, r);
  const to: Stand = { cells: [...s.cells, cell], gears: [...s.gears.map((g) => ({ ...g })), { x, y, r }], links: s.links.map((l) => ({ ...l })) };
  const { gears, links } = to;
  const b = s.gears.length;
  if (!lean || ease(to, lean)) ease(to);
  const gap = (a: number) => Math.round(far(gears[a], gears[b]) - apart(gears[a].r, r));
  const near = s.cells.flatMap((c, a) => (beside(c, cell) ? [a] : [])).sort((p, q) => gap(p) - gap(q) || p - q);
  for (const a of near) {
    const ways = between(gears, a, b);
    const fits = (l: Link) => {
      links.push(l);
      const off = ease(to);
      if (off) links.pop();
      return !off;
    };
    if (ways.some(fits)) continue;
    // With a link beside it a size bigger or smaller, there may be room.
    links.filter((o) => [o.a, o.b].some((i) => i === a || i === b)).some((o) => {
      const all = sizes(gears[o.a].r, gears[o.b].r);
      const at = all.findIndex(({ lam }) => lam === o.lam);
      return [all[at + 1], all[at - 1]].some((size) => size && (Object.assign(o, size), ways.slice(0, 2).some(fits))) || !Object.assign(o, all[at]);
    });
  }
  return to;
}

/** What has stood, by the gears and their cells in the order they were put on: one more or one less, or another size, is most of it again. */
const stood = new Map<string, Stand>();
/**
 * Where every gear stands, and every link: put on one by one, in order, each beside one before it. One that no link could join
 * there, as when a small gear has as many as go round it, takes the nearest cell where one can, unless `strict`, when there is nothing.
 */
function stand(items: Item[], cells: Cell[]): Stand;
function stand(items: Item[], cells: Cell[], strict: true): Stand | undefined;
function stand(items: Item[], cells: Cell[], strict = false): Stand | undefined {
  let s: Stand = { cells: [], gears: [], links: [] };
  const order: number[] = [];
  let key = '';
  const on = (i: number, cell: Cell, anyway = false) => {
    const next = `${key}${items[i].r} ${cell}|`;
    let to = stood.get(next);
    if (!to) {
      const all = [...s.cells, cell];
      const lean = ideal([...s.gears, items[i]], all);
      // Set down over where they stand now.
      const [dx, dy] = (['x', 'y'] as const).map((k) => s.gears.reduce((a, g, j) => a + (g[k] - lean[j][k]) / s.gears.length, 0));
      to = put(s, cell, items[i].r, lean.map((p) => ({ x: p.x + dx, y: p.y + dy })));
      if (stood.size > 600) stood.clear();
      stood.set(next, to);
    }
    if (order.length && !anyway && to.links.length === s.links.length) return false;
    [s, key] = [to, next];
    order.push(i);
    return true;
  };
  while (order.length < items.length) {
    const left = items.map((_, i) => i).filter((i) => !order.includes(i));
    const i = left.find((i) => !order.length || s.cells.some((c) => beside(c, cells[i]))) ?? left[0];
    if (on(i, cells[i])) continue;
    if (strict) return undefined;
    const others = left.filter((j) => j !== i).map((j) => cells[j]);
    const free = around(s.cells).filter((c) => !others.some((o) => same(o, c))).sort((p, q) => away(p, cells[i]) - away(q, cells[i]));
    if (!free.some((c) => on(i, c))) on(i, free[0], true);
  }
  const at = items.map((_, i) => order.indexOf(i));
  // Those links that go from a later gear to an earlier are turned round.
  const links = s.links.map((l) => ({ ...l, a: order[l.a], b: order[l.b] })).map((l): Link => (l.a < l.b ? l : { ...l, a: l.b, b: l.a, side: -l.side, n: [l.n[1], l.n[0]] }));
  // Turned all together, so that they lean from the honeycomb's directions as little to one side as to the other.
  let [c, t] = [1e-9, 0];
  s.cells.forEach((q, j) => s.cells.slice(0, j).forEach((p, i) => {
    if (!beside(p, q)) return;
    const [dx, dy, ux, uy] = [s.gears[j].x - s.gears[i].x, s.gears[j].y - s.gears[i].y, spot(q)[0] - spot(p)[0], spot(q)[1] - spot(p)[1]];
    [c, t] = [c + dx * ux + dy * uy, t + dx * uy - dy * ux];
  }));
  const h = Math.hypot(c, t);
  const level = <T extends Point>(o: T): T => ({ ...o, x: (o.x * c - o.y * t) / h, y: (o.x * t + o.y * c) / h });
  return { cells: at.map((k) => s.cells[k]), gears: at.map((k) => level(s.gears[k])), links: links.map(level) };
}

/** Room left round the cluster, before scaling, while another gear can still be put on; and how far past its area it may run while a gear is sized. */
const SPARE = 60;
const RUN = 40;
/** The layouts last asked for, as they are asked for every frame. */
const laid = new Map<string, Cluster>();

/**
 * Lays out a cluster in the middle of `area`; `unit` is the size things are drawn at, and `most` how many gears there can be.
 * While a gear is being sized, `hold` keeps the scale, and that gear, `i`, where it is, `x` and `y`, so that nothing shrinks
 * or jumps while the rest make room round it; only if they would run off is everything drawn in towards it. While a gear is
 * being chosen, `also` is where it may stand, and all moves over only as far as shows that whole.
 */
export function layout(items: Item[], area: Rect, unit: number, most = Infinity, hold?: { k: number; i: number; x: number; y: number }, also: Circle[] = []): Cluster {
  const key = JSON.stringify([items, area, unit, most, hold, also]);
  const seen = laid.get(key);
  if (seen) return seen;
  const { cells, gears, links } = stand(items, cellsFor(items, area));
  let [x0, y0, x1, y1] = items.length ? [Infinity, Infinity, -Infinity, -Infinity] : [0, 0, 0, 0];
  const round = (x: number, y: number, r: number, below = 0) => ([x0, y0, x1, y1] = [Math.min(x0, x - r), Math.min(y0, y - r), Math.max(x1, x + r), Math.max(y1, y + r + below)]);
  for (const g of gears) round(g.x, g.y, g.r, NAME);
  for (const l of links) round(l.x, l.y, reach(gears, l));
  const spare = items.length < most ? 2 * SPARE : 0;
  let k = Math.min(LARGEST, area.w / ((x1 - x0 + spare) * unit), area.h / ((y1 - y0 + spare) * unit));
  let [x, y] = [area.x + area.w / 2 - ((x0 + x1) / 2) * unit * k, area.y + area.h / 2 - ((y0 + y1) / 2) * unit * k];
  const held = hold && gears[hold.i];
  if (held) {
    const [w, h] = [hold.x - area.x + RUN, hold.y - area.y + RUN];
    k = Math.min(hold.k, w / ((held.x - x0) * unit), h / ((held.y - y0) * unit), (area.w + 2 * RUN - w) / ((x1 - held.x) * unit), (area.h + 2 * RUN - h) / ((y1 - held.y) * unit));
    [x, y] = [hold.x - held.x * unit * k, hold.y - held.y * unit * k];
  } else if (also.length) {
    const [l, t] = [Math.min(x0, ...also.map((o) => o.x - o.r)), Math.min(y0, ...also.map((o) => o.y - o.r))];
    const [r, b] = [Math.max(x1, ...also.map((o) => o.x + o.r)), Math.max(y1, ...also.map((o) => o.y + o.r))];
    k = Math.min(k, area.w / ((r - l) * unit), area.h / ((b - t) * unit));
    const into = (low: number, high: number, from: number, size: number, mid: number) => Math.max(from - low * unit * k, Math.min(from + size - high * unit * k, from + size / 2 - mid * unit * k));
    [x, y] = [into(l, r, area.x, area.w, (x0 + x1) / 2), into(t, b, area.y, area.h, (y0 + y1) / 2)];
  }
  const s = unit * k;
  const out: Cluster = { k, x, y, s, cells, gears, links, at: gears.map((g) => ({ x: x + g.x * s, y: y + g.y * s })), bounds: { x: x + x0 * s, y: y + y0 * s, w: (x1 - x0) * s, h: (y1 - y0) * s } };
  if (laid.size > 64) laid.clear();
  laid.set(key, out);
  return out;
}

// ---- The next gear ----

/** Where a gear of radius `r` would stand in a free cell, the rest staying where they are. */
export function placeIn(c: Stand, cell: Cell, r: number): Place {
  const near = c.gears.filter((_, i) => beside(c.cells[i], cell));
  const at = { x: 0, y: 0 };
  c.gears.forEach((g, i) => {
    if (!beside(c.cells[i], cell)) return;
    const [d, [ax, ay], [bx, by]] = [apart(g.r, r), spot(c.cells[i]), spot(cell)];
    [at.x, at.y] = [at.x + (g.x + (bx - ax) * d) / near.length, at.y + (g.y + (by - ay) * d) / near.length];
  });
  const move = (from: Point, d: number, by: number) => {
    const is = far(from, at) || 1e-6;
    if (Math.abs(is - d) > 1e-3) [at.x, at.y] = [at.x + ((at.x - from.x) / is) * (d - is) * by, at.y + ((at.y - from.y) / is) * (d - is) * by];
  };
  const solid = [...c.gears.map((g) => ({ x: g.x, y: g.y, d: g.r + r + CLEAR })), ...c.links.map((l) => ({ x: l.x, y: l.y, d: reach(c.gears, l) + r + PAD }))];
  // A link away from its neighbours, and then only clear of everything.
  for (let round = 0; round < 80; round++) {
    if (round < 40) for (const g of near) move(g, apart(g.r, r), 0.5);
    for (const o of solid) if (far(o, at) < o.d) move(o, o.d, 1);
  }
  return { cell, ...at, r, beside: near.length };
}
/** Every free cell where there is room for a gear of radius `r`, its middle inside `frame`. */
export const places = (c: Cluster, r: number, frame: Rect) =>
  around(c.cells).map((cell) => placeIn(c, cell, r)).filter((p) => {
    const [x, y] = [c.x + p.x * c.s, c.y + p.y * c.s];
    return x > frame.x && x < frame.x + frame.w && y > frame.y && y < frame.y + frame.h && c.gears.every((g) => Math.hypot(g.x - p.x, g.y - p.y) > g.r + r + ROOM);
  });
/**
 * The links a gear put there would have, to every gear it would mesh with; none if none can join it there. They are as they
 * would be with the rest standing where they are, if there is room, or else as they will be once the rest have made some.
 */
export function linksAt(c: Cluster, p: Place) {
  const gears = [...c.gears, p];
  const s = stand(gears, [...c.cells, p.cell], true);
  const links = s ? s.links.filter((l) => l.b === c.gears.length) : [];
  const stood = [...c.links];
  return links.map((l) => {
    const d = far(c.gears[l.a], p);
    const now = between(gears, l.a, l.b).find((w) => arms(gears, w)[0] + arms(gears, w)[1] > d - 0.1
      && stood.every((o) => far(o, w) > reach(gears, o) + reach(gears, w) - PAD) && gears.every((o, i) => i === w.a || i === w.b || far(o, w) > o.r + reach(gears, w) - PAD)) ?? l;
    stood.push(now);
    return now;
  });
}
/** The place a hand at a point of the stage means: the nearest within `reach`, and of two about as near, the one beside more gears. */
export const nearest = (c: Cluster, all: Place[], x: number, y: number, reach: number) => {
  const far = (p: Place) => Math.hypot(c.x + p.x * c.s - x, c.y + p.y * c.s - y) / c.s;
  return least(all.filter((p) => far(p) < reach), (p) => far(p) - NOOK * Math.min(3, p.beside));
};
/** The place next to one in a direction: for the arrow keys. */
export const onward = (all: Place[], from: Place, dx: number, dy: number) =>
  least(all.filter((p) => (p.x - from.x) * dx + (p.y - from.y) * dy > 20), (p) => Math.hypot(p.x - from.x, p.y - from.y) + 1.5 * Math.abs((p.x - from.x) * dy - (p.y - from.y) * dx));
/** The place that keeps the cluster most compact. */
export const compact = (c: Cluster, all: Place[], area: Rect) => least(all, (p) => spread(c.cells, area, c.cells.length + 1)(p.cell));

// ---- Names ----

/**
 * Where each gear's name hangs: its middle, from the gear's, before scaling. It hangs under its gear, or as little to one side
 * of that as keeps it off the other gears, the links, the other names and, above all, `marks`, such as where gears are struck.
 * `size` is each name's width and height, before scaling.
 */
export function names(c: Cluster, size: (readonly [w: number, h: number])[], marks: Point[]): Point[] {
  const { gears, links } = c;
  const [left, top] = [(c.bounds.x - c.x) / c.s, (c.bounds.y - c.y) / c.s];
  const [right, bottom] = [left + c.bounds.w / c.s, top + c.bounds.h / c.s];
  const out: Point[] = [];
  // Twice, as the first to be hung did not know of the rest.
  for (let n = 0; n < 2 * gears.length; n++) {
    const i = n % gears.length;
    const g = gears[i];
    const [w, h] = [size[i][0] / 2, size[i][1] / 2];
    /** How far something round reaches in under a name in the middle of `p`. */
    const under = (p: Point, o: Point, r: number) => Math.max(0, r - Math.hypot(Math.max(0, Math.abs(o.x - p.x) - w), Math.max(0, Math.abs(o.y - p.y) - h)));
    const all = Array.from({ length: 23 }, (_, n) => {
      const a = (((n + 1) >> 1) * (n % 2 ? 1 : -1) * Math.PI) / 12;
      const by = g.r + 12 + w * Math.abs(Math.sin(a)) + h * Math.abs(Math.cos(a));
      return { a, x: Math.sin(a) * by, y: Math.cos(a) * by };
    });
    const { x, y } = least(all, (o) => {
      const p = { x: g.x + o.x, y: g.y + o.y };
      const off = Math.max(0, left - SPARE - p.x + w) + Math.max(0, p.x + w - right - SPARE) + Math.max(0, top - p.y + h) + Math.max(0, p.y + h - bottom);
      return 45 * Math.abs(o.a) + 3 * off
        + marks.reduce((a, m) => a + 10 * under(p, m, 14), 0)
        + gears.reduce((a, q, j) => a + (j === i ? 0 : 1.5 * under(p, q, q.r + 4)), 0)
        + links.reduce((a, l) => a + under(p, l, reach(gears, l)), 0)
        + out.reduce((a, q, j) => a + (j === i ? 0 : 6) * Math.max(0, Math.min(w + size[j][0] / 2 + 6 - Math.abs(gears[j].x + q.x - p.x), h + size[j][1] / 2 + 6 - Math.abs(gears[j].y + q.y - p.y))), 0);
    })!;
    out[i] = { x, y };
  }
  return out;
}
