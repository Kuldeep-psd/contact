/**
 * The names engraved round the gears' hubs, drawn in the page's own type and kept as how far each point is from a letter's
 * edge, so that the shaders can cut them into the metal and light them, sharp at any size.
 */
/** A name's strip, in pixels. It goes half way round a hub, so there are two to a gear and one is always near enough upright. */
export const STRIP = [384, 64];
/** Strips across and down, enough for a different name on every gear there can be. */
export const STRIPS = [2, 10];
/** How far from an edge is kept, in pixels: 0 to 255 is this far outside to this far inside. */
export const SPREAD = 8;

/** Squared distances to the nearest 0 of `f`, along one line. Felzenszwalb and Huttenlocher's lower envelope of parabolas. */
function along(f: Float64Array, n: number) {
  const [d, v, z] = [new Float64Array(n), new Int32Array(n), new Float64Array(n + 1)];
  let k = 0;
  [z[0], z[1]] = [-Infinity, Infinity];
  for (let q = 1; q < n; q++) {
    const cross = () => (f[q] + q * q - f[v[k]] - v[k] * v[k]) / (2 * (q - v[k]));
    let s = cross();
    while (s <= z[k]) k--, (s = cross());
    [v[++k], z[k], z[k + 1]] = [q, s, Infinity];
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    d[q] = (q - v[k]) ** 2 + f[v[k]];
  }
  return d;
}
/** How far each pixel, `w` to a row, is from the nearest where `is` is true. */
function far(is: (i: number) => boolean, w: number, h: number) {
  const grid = Float64Array.from({ length: w * h }, (_, i) => (is(i) ? 0 : 1e9));
  for (let x = 0; x < w; x++) along(Float64Array.from({ length: h }, (_, y) => grid[y * w + x]), h).forEach((d, y) => (grid[y * w + x] = d));
  for (let y = 0; y < h; y++) grid.set(along(grid.slice(y * w, y * w + w), w), y * w);
  return grid.map(Math.sqrt);
}
/** From how much of each pixel is inked, 0 to 255, to how far it is from the ink's edge, as SPREAD says. */
export function edges(ink: ArrayLike<number>, w: number, h: number) {
  const [out, inside] = [far((i) => ink[i] > 127, w, h), far((i) => ink[i] <= 127, w, h)];
  return Uint8Array.from({ length: w * h }, (_, i) => Math.max(0, Math.min(255, 127.5 + (127.5 * (inside[i] - out[i])) / SPREAD)));
}

let canvas: HTMLCanvasElement | undefined;
/** A name, small and widely spaced, as an engraver cuts it. */
export function engrave(name: string) {
  const [w, h] = STRIP;
  canvas ??= Object.assign(document.createElement('canvas'), { width: w, height: h });
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, w, h);
  g.textAlign = 'center';
  // A capital is 0.7 of its type's size.
  g.font = "600 54px 'Instrument Sans Variable', sans-serif";
  if ('letterSpacing' in g) g.letterSpacing = '5px';
  g.setTransform(Math.min(1, (w - 30) / g.measureText(name).width), 0, 0, 1, w / 2, h / 2 + 19);
  g.fillText(name, 0, 0);
  const { data } = g.getImageData(0, 0, w, h);
  return edges(Array.from({ length: w * h }, (_, i) => data[i * 4 + 3]), w, h);
}
