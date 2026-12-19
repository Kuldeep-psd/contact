import { narrow } from '../device';
import { STAGE } from '../stage';

const { width, height } = STAGE;
/** The rods there are to begin with. Chosen by trying many, so that the first stream already makes a tune: `test/start.test.ts` has its notes. */
export const START = (narrow
  ? [[0.12, 0.37, 0.43, 0.4], [0.65, 0.51, 0.98, 0.49], [0.38, 0.58, 0.65, 0.58], [0.12, 0.7, 0.4, 0.7]]
  : [[0.25, 0.4, 0.39, 0.36], [0.11, 0.41, 0.31, 0.48], [0.32, 0.53, 0.49, 0.56], [0.54, 0.58, 0.69, 0.65], [0.45, 0.75, 0.64, 0.71]]
).map(([ax, ay, bx, by]) => ({ ax: ax * width, ay: ay * height, bx: bx * width, by: by * height }));
export const MOUTH_AT = { x: 0.3 * width, y: (narrow ? 0.17 : 0.15) * height };
/** How big a bead is, by what it is made of. */
export const SIZE = [14, 15, 11.5].map((r) => r * (narrow ? 0.75 : 1));
