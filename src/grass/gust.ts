/**
 * Wind strength (0..1) at a place on the field (x across, y away, both 0..1) at a time in seconds.
 * The picture and the sound both read this, so a gust you see is the gust you hear.
 * The shader in shaders.ts carries the same formula.
 */
export function gust(x: number, y: number, t: number) {
  const front = 0.5 + 0.5 * Math.sin(6.2832 * (x * 0.75 + y * 0.45 - t * 0.085));
  const second = 0.5 + 0.5 * Math.sin(6.2832 * (x * 1.5 - y * 1.1 - t * 0.131) + 1.3);
  const weather = 0.62 + 0.38 * Math.sin(t * 0.071 + 0.6);
  return (front * front * front * 0.75 + second * second * 0.25) * weather;
}
