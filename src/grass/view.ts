/** How the flat field is seen: from above and in front, with near grass large and far grass small. */
export const LOW = 0.05;
export const RISE = 0.61;
/** Length of a near blade as a share of the window's height, and how the tilt splits it into up and away. */
export const BLADE = 0.3;
export const UP = 0.84;
export const AWAY = 0.54;
const CURVE = 0.5;

/** Height on screen (0..1) of the soil at depth y. */
export const soil = (y: number) => LOW + (RISE * (1 + CURVE) * y) / (1 + CURVE * y);
export const scale = (y: number) => 1 / (1 + 0.85 * Math.max(0, y));
const unsoil = (h: number) => {
  const f = (h - LOW) / RISE;
  return f / (1 + CURVE - CURVE * Math.min(f, 2.5));
};

/** Place on the field under a point on screen. People aim at the grass, not at its roots, so this allows for its height. */
export function pick(sx: number, sy: number) {
  let y = unsoil(sy);
  for (let i = 0; i < 6; i++) y = unsoil(sy - 0.42 * BLADE * UP * scale(y));
  return { x: Math.min(1, Math.max(0, sx)), y: Math.min(1, Math.max(0, y)) };
}
/** The reverse: where on screen to aim for a place on the field. */
export const aim = (y: number) => soil(y) + 0.42 * BLADE * UP * scale(y);

export const GLSL = /* glsl */ `
const float BLADE = ${BLADE};
const float UP = ${UP};
const float AWAY = ${AWAY};
float soil(float y) { return ${LOW} + ${RISE} * ${1 + CURVE} * y / (1.0 + ${CURVE} * y); }
float scaleAt(float y) { return 1.0 / (1.0 + 0.85 * max(0.0, y)); }
`;
