/**
 * The gearbox lays its gears out itself, in their order, in one calm row, or in as many rows as fit them best. Each row has
 * one steel shaft along its bottom, and every gear in it sits on that shaft, which turns it. Where a gear stands means
 * nothing; only what is in the box does. Everything here is in units of the stage.
 */

/** Room between two gears, round the case's walls, above each gear for its striker, below the shaft for the names, and between rows. */
export const GAP = 40;
export const PAD = 44;
export const TALL = 78;
export const FOOT = 58;
export const BRIDGE = 30;
/** How far a gear's teeth reach below the shaft it sits on: from its axle down to the shaft is its radius less this. */
export const SEAT = 22;
/** The narrowest the case is, so that with little in it it is still a box and not a slot. */
export const NARROWEST = 520;
/** The most rows the box is laid out in, and the most everything is drawn larger than its size, to fill the case when it holds little. */
const ROWS = 4;
export const LARGEST = 1.6;
/** The case is at least this much of the height it may have, so that it fills the frame, and at least this much wider than tall. */
const FILL = 0.92;
const WIDE = 1.25;

export interface Rect { x: number; y: number; w: number; h: number }
export interface Layout {
  /** How much bigger or smaller than its size everything is drawn, to fit. */
  k: number;
  /** Where each item's axle is. */
  at: { x: number; y: number }[];
  /** The case, and each row's shaft line, its top and bottom inside the case, and its first and last arbor. */
  box: Rect;
  rows: { y: number; top: number; bottom: number; from: number; to: number }[];
}

/** The rows `widths` fall into when split, in order, into `n` rows as even in width as they can be. Each is [first, last + 1]. */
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
 * Lays out items of these radii, to the tips of their teeth, in `area`. `unit` is the size things are drawn at. While a gear
 * is being sized, `hold` keeps the scale and the number of rows as they were, and that gear's place on its shaft, `x` and `y`,
 * under the hand, so that nothing else shrinks or jumps while the rest make room round it.
 */
export function layout(radii: number[], area: Rect, unit: number, hold?: { k: number; rows: number; i: number; x: number; y: number }): Layout {
  const widths = radii.map((r) => (2 * r + GAP) * unit);
  /** How far a row reaches above its shaft: its biggest gear, less what reaches below, and its striker. */
  const above = (i: number, j: number) => Math.max(...radii.slice(i, j).map((r) => 2 * r - SEAT + TALL)) * unit;
  const measure = (n: number) => {
    const rows = split(widths, n);
    const w = Math.max(NARROWEST * unit, Math.max(...rows.map(([i, j]) => widths.slice(i, j).reduce((a, b) => a + b, 0))) - GAP * unit + 2 * PAD * unit);
    const h = rows.reduce((a, [i, j]) => a + above(i, j) + FOOT * unit, 0) + ((n - 1) * BRIDGE + 2 * PAD) * unit;
    return { rows, w, h, k: Math.min(LARGEST, area.w / w, area.h / h) };
  };
  const most = Math.min(ROWS, Math.max(1, radii.length));
  let chosen = measure(Math.min(most, hold?.rows ?? 1));
  if (!hold)
    for (let n = 2; n <= most; n++) {
      const next = measure(n);
      // Another row if it lets the gears be bigger, or if one row would leave much of the frame empty and it costs little.
      const empty = 1 - (chosen.h * chosen.k) / area.h;
      if (next.k > chosen.k * 1.02 || (empty > 0.3 && next.k > chosen.k * 0.85)) chosen = next;
    }
  const k = hold ? hold.k : chosen.k;
  const { rows, w, h } = chosen;
  const tall = Math.min(area.h, Math.max(h * k, area.h * FILL));
  const wide = Math.min(area.w, Math.max(w * k, WIDE * tall));
  const box = { x: area.x + (area.w - wide) / 2, y: area.y + (area.h - tall) / 2, w: wide, h: tall };
  const at: { x: number; y: number }[] = [];
  const lines: Layout['rows'] = [];
  let top = box.y + (tall - h * k) / 2 + PAD * unit * k;
  for (const [i, j] of rows) {
    // In a case wider than its gears, they spread out a little, and are otherwise centred.
    const spread = Math.min(GAP * unit * k, Math.max(0, box.w - 2 * PAD * unit * k - (widths.slice(i, j).reduce((a, b) => a + b, 0) - GAP * unit) * k) / (j - i + 1));
    const across = (widths.slice(i, j).reduce((a, b) => a + b, 0) - GAP * unit) * k + spread * (j - i - 1);
    const y = top + above(i, j) * k;
    let x = box.x + (box.w - across) / 2;
    for (let n = i; n < j; n++) {
      // It sits on the shaft: its axle is its radius, less what reaches below, above it.
      at.push({ x: x + radii[n] * unit * k, y: y - (radii[n] - SEAT) * unit * k });
      x += widths[n] * k + spread;
    }
    const bottom = y + FOOT * unit * k;
    lines.push({ y, top, bottom, from: at[i].x, to: at[j - 1].x });
    top = bottom + BRIDGE * unit * k;
  }
  const row = hold && lines.find((_, r) => rows[r][0] <= hold.i && hold.i < rows[r][1]);
  if (hold && row) {
    const [dx, dy] = [hold.x - at[hold.i].x, hold.y - row.y];
    for (const p of at) [p.x, p.y] = [p.x + dx, p.y + dy];
    for (const r of lines) Object.assign(r, { y: r.y + dy, top: r.top + dy, bottom: r.bottom + dy, from: r.from + dx, to: r.to + dx });
    Object.assign(box, { x: box.x + dx, y: box.y + dy });
  }
  return { k, at, box, rows: lines };
}
