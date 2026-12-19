import { narrow } from './device';

/**
 * What every program plays on: always this size, whatever the window's. Anything that can be heard is worked out in
 * these units, so that opening the Sound panel or resizing the window only changes how it is shown.
 */
export const STAGE = narrow ? { width: 390, height: 720 } : { width: 1920, height: 1012 };
/** The part of the window it is shown in. */
export const view = { width: STAGE.width, height: STAGE.height };

/** From the window to the stage. */
export const at = (e: { clientX: number; clientY: number }) => ({ x: (e.clientX * STAGE.width) / view.width, y: (e.clientY * STAGE.height) / view.height });
/** From the stage to the window. */
export const shown = (x: number, y: number) => ({ x: (x * view.width) / STAGE.width, y: (y * view.height) / STAGE.height });
/** Pixels at the bottom of the window that belong to buttons, which are there when it is as narrow as a phone. */
export const below = (wide: number, tight: number) => (view.width <= 700 ? tight : wide);
