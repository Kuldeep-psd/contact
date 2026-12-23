import type { Made } from './samples';

/** A line drawing of each sound, on a 24 square, drawn in the colour of the text round it. */
const DRAWN: Record<Made, string> = {
  keys: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M9 13v6M15 13v6M7.5 5v8h3V5M13.5 5v8h3V5"/>',
  drums: '<ellipse cx="12" cy="11" rx="8" ry="3"/><path d="M4 11v5.5c0 1.7 3.6 3 8 3s8-1.3 8-3V11M8.5 3.5l3 6M17 3l-3.5 6.5"/>',
  bass: '<path d="M4.5 19C11 16.5 15 13 15 9a5 5 0 0 0-9.6-1.9"/><circle cx="6.6" cy="9.2" r="1.6"/><path d="M19.5 7.5v.01M19.5 12v.01"/>',
  ooh: '<ellipse cx="9" cy="12" rx="4.5" ry="5.5"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19.5 5.5a9 9 0 0 1 0 13"/>',
  guitar: '<path d="M13.5 10.5 19 5M17.5 3.5l3 3"/><path d="M11.8 9.4c-1.6-1.6-4.6-1.4-5.7 1-.5 1.1-1.6 1.3-2.5 2.2-1.9 1.9-.6 5.3 1.5 6.8 2 1.6 4.9 1.6 6.4-.4.7-1 1-2 2.1-2.6 2.6-1.2 3-4.1 1.4-5.6z"/><circle cx="9.3" cy="14.7" r="1.6"/>',
  bells: '<path d="M6.5 16v-4.5a5.5 5.5 0 0 1 11 0V16l1.5 2h-14z"/><path d="M10 20.5a2 2 0 0 0 4 0M12 4V6"/>',
  dust: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2"/><path d="M8 7.5v.01M16.5 9v.01M8.5 16v.01M15.5 16.5v.01"/>',
};

/** The drawing of a sound, as an inline SVG element. */
export const icon = (name: Made) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${DRAWN[name]}</svg>`;
