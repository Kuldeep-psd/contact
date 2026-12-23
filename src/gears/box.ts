/**
 * The gearbox lays its gears out itself, in their order, in one calm row, or in as many rows as fit them best, each on its
 * own shaft. Where a gear stands means nothing; only what is in the box does. Everything here is in units of the stage.
 */

/** Room between two gears, round the case's walls, above each gear for its striker, below it for its name, and between rows. */
export const GAP = 40;
export const PAD = 44;
export const TALL = 66;
export const FOOT = 40;
export const BRIDGE = 30;
/** The narrowest the case is, so that with little in it it is still a box and not a slot. */
export const NARROWEST = 520;
/** The most rows the box is laid out in. */
const ROWS = 4;

export interface Rect { x: number; y: number; w: number; h: number }
export interface Layout {
  /** How much smaller than its full size everything is drawn, to fit. */
  k: number;
  /** Where each item's axle is. */
  at: { x: number; y: number }[];
  /** The case, and each row's shaft line and its top and bottom inside the case. */
  box: Rect;
  rows: { y: number; top: number; bottom: number; from: number; to: number }[];
}

/** The rows `radii` fall into when split, in order, into `n` rows as even in width as they can be. Each is [first, last + 1]. */
function split(widths: number[], n: number) {
  const m = widths.length;
  const sum = (i: number, j: number) => widths.slice(i, j).reduce((a, w) => a + w, 0);
  // best[r][i]: the least widest row with the first i items in r rows.
  const best = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(Infinity));
  const cut = Array.from({ length: n + 1 }, () => Array<number>(m + 1).fill(0));
  best[0][0] = 0;
  for (let r = 1; r <= n; r++)
    for (let i = 1; i <= m; i++)
      for (let j = r - 1; j < i; j++) {
        const w = Math.max(best[r - 1][j], sum(j, i));
        if (w < best[r][i]) [best[r][i], cut[r][i]] = [w, j];
      }
  const out: [number, number][] = [];
  for (let r = n, i = m; r > 0; i = cut[r][i], r--) out.unshift([cut[r][i], i]);
  return out;
}

/**
 * Lays out items of these radii, to the tips of their teeth, in `area`. `unit` is the size things are drawn at. A gear being
 * sized is `pinned`, so that it stays under the hand while the rest make room round it.
 */
export function layout(radii: number[], area: Rect, unit: number, pinned?: { i: number; x: number; y: number }): Layout {
  const widths = radii.map((r) => (2 * r + GAP) * unit);
  let chosen: { k: number; rows: [number, number][]; w: number; h: number } | undefined;
  for (let n = 1; n <= Math.min(ROWS, Math.max(1, radii.length)); n++) {
    const rows = split(widths, n);
    const w = Math.max(NARROWEST * unit, Math.max(...rows.map(([i, j]) => widths.slice(i, j).reduce((a, b) => a + b, 0))) - GAP * unit + 2 * PAD * unit);
    const h = rows.reduce((a, [i, j]) => a + (2 * Math.max(...radii.slice(i, j)) + TALL + FOOT) * unit, 0) + ((n - 1) * BRIDGE + 2 * PAD) * unit;
    const k = Math.min(1, area.w / w, area.h / h);
    // Another row is worth it only if it lets the gears be clearly bigger.
    if (!chosen || k > chosen.k * 1.08) chosen = { k, rows, w, h };
  }
  const { k, rows, w, h } = chosen!;
  const box = { x: area.x + (area.w - w * k) / 2, y: area.y + (area.h - h * k) / 2, w: w * k, h: h * k };
  const at: { x: number; y: number }[] = [];
  const lines: Layout['rows'] = [];
  let top = box.y + PAD * unit * k;
  for (const [i, j] of rows) {
    const most = Math.max(...radii.slice(i, j));
    const across = (widths.slice(i, j).reduce((a, b) => a + b, 0) - GAP * unit) * k;
    const y = top + (TALL + most) * unit * k;
    let x = box.x + (box.w - across) / 2;
    for (let n = i; n < j; n++) {
      at.push({ x: x + radii[n] * unit * k, y });
      x += widths[n] * k;
    }
    const bottom = top + (2 * most + TALL + FOOT) * unit * k;
    lines.push({ y, top, bottom, from: at[i].x, to: at[j - 1].x });
    top = bottom + BRIDGE * unit * k;
  }
  if (pinned && at[pinned.i]) {
    const [dx, dy] = [pinned.x - at[pinned.i].x, pinned.y - at[pinned.i].y];
    for (const p of at) [p.x, p.y] = [p.x + dx, p.y + dy];
    for (const r of lines) Object.assign(r, { y: r.y + dy, top: r.top + dy, bottom: r.bottom + dy, from: r.from + dx, to: r.to + dx });
    Object.assign(box, { x: box.x + dx, y: box.y + dy });
  }
  return { k, at, box, rows: lines };
}
