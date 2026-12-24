/** Whether this is the version for trying things out, which has what is still being made: Tape, and Hands in Silk. The public one has neither, and nor does `npm run dev`; `npm run lab` has both. */
export const LAB = import.meta.env.VITE_LAB === '1';
