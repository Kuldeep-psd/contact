import { stage } from './asked';

/** Phones and tablets. */
export const coarse = matchMedia('(pointer: coarse)').matches;
/** Phones. By the device and not the window, as they have notes of their own. */
export const narrow = stage ? stage === 'tall' : coarse && Math.min(screen.width, screen.height) < 700;
export const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Phones get fewer voices so the sound never breaks up. */
export const POLYPHONY = coarse ? 10 : 16;

/** Phones also get a longer sound buffer: a few more milliseconds from touch to sound, but a slow moment is not heard as a crackle. */
export const LATENCY: AudioContextLatencyCategory = coarse ? 'balanced' : 'interactive';
