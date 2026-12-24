/**
 * How far to the right each gear sounds, 0 to 1 across the stage. Gears once stood in rows, in their order, and each sounded
 * from where it stood; they still do, so that every arrangement keeps the left and right it was made with, and moving the
 * cluster about never moves its sound. `area` and `unit` are the stage's then, and with room for one more, one of the
 * smallest stood last.
 */
export function pans(radii: number[], most: number, narrow: boolean): number[] {
  const [area, unit, wide] = narrow ? [{ w: 378, h: 600 }, 0.36, 390] : [{ w: 1808, h: 900 }, 1, 1920];
  const all = radii.length < most ? [...radii, 96] : radii;
  const widths = all.map((r) => (2 * r + 40) * unit);
  const sum = (i: number, j: number) => widths.slice(i, j).reduce((a, w) => a + w, 0);
  /** The gears in `n` rows as even in width as they can be, and how much room those take. */
  const measure = (n: number) => {
    const best = Array.from({ length: n + 1 }, (_, r) => all.map(() => Infinity).concat(Infinity).map((v, i) => (r || i ? v : 0)));
    const cut = best.map((row) => row.map(() => 0));
    for (let r = 1; r <= n; r++)
      for (let i = 1; i <= all.length; i++)
        for (let j = r - 1; j < i; j++) {
          const w = Math.max(best[r - 1][j], sum(j, i));
          if (w < best[r][i]) [best[r][i], cut[r][i]] = [w, j];
        }
    const rows: [number, number][] = [];
    for (let r = n, i = all.length; r > 0; i = cut[r][i], r--) rows.unshift([cut[r][i], i]);
    const w = Math.max(520 * unit, best[n][all.length] + 48 * unit);
    const h = rows.reduce((a, [i, j]) => a + (Math.max(...all.slice(i, j).map((r) => 2 * r + 56)) + 58) * unit, 0) + (n * 30 + 58) * unit;
    return { rows, w, h, k: Math.min(1.6, area.w / w, area.h / h) };
  };
  let as = measure(1);
  for (let n = 2; n <= Math.min(4, all.length); n++) {
    const next = measure(n);
    if (next.k > as.k * 1.02 || (1 - (as.h * as.k) / area.h > 0.3 && next.k > as.k * 0.85)) as = next;
  }
  const box = Math.min(area.w, Math.max(as.w * as.k, 1.25 * Math.min(area.h, Math.max(as.h * as.k, area.h * 0.92))));
  return as.rows.flatMap(([i, j]) => {
    const gears = (sum(i, j) - 40 * unit) * as.k;
    const spread = Math.min(40 * unit * as.k, Math.max(0, box - 88 * unit * as.k - gears) / (j - i + 1));
    let x = (wide - gears - spread * (j - i - 1)) / 2;
    return all.slice(i, j).map((r, n) => {
      const at = x + r * unit * as.k;
      x += widths[i + n] * as.k + spread;
      return at / wide;
    });
  });
}
