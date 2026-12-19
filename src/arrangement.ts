import type { Control, Group } from './panel';
import type { Common } from './settings';
import type { ProgramId } from './synth/worklet';

/** What is set up in one program, as it is saved to a file. Only that program understands `kept`. */
export interface Arrangement {
  contact: 1;
  program: ProgramId;
  /** Which of the two stages it was made on, as that can be heard. */
  stage: 'wide' | 'tall';
  settings: Common;
  kept: object;
}

/** Files come from anywhere, so nothing in them is taken on trust. These read one value, or fall back. */
export const num = (v: unknown, low: number, high: number, or = low) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(low, Math.min(high, v)) : or);
export const whole = (v: unknown, low: number, high: number, or = low) => Math.round(num(v, low, high, or));
type Some = Record<string, unknown>;
export const obj = (v: unknown): Some => (v && typeof v === 'object' ? (v as Some) : {});
export const list = (v: unknown, most: number): Some[] => (Array.isArray(v) ? v.slice(0, most).map(obj) : []);
/** A track's buttons. At most one is on. */
export const mixed = (v: unknown) => ({ mute: obj(v).mute === true && obj(v).solo !== true, solo: obj(v).solo === true });

/** Things that were kept, each in a place of its own among the eight there are. */
export function slotted(v: unknown) {
  const taken = new Set<number>();
  return list(v, 8).map((k) => {
    let slot = whole(k.slot, 0, 7);
    while (taken.has(slot)) slot = (slot + 1) % 8;
    taken.add(slot);
    return { ...k, ...mixed(k), slot } as Some & { slot: number; mute: boolean; solo: boolean };
  });
}

/** Files stay small without the digits that nobody could hear or see. */
export const short = (v: number, places = 4) => Number(v.toFixed(places));
/** Where in its loop something begins, whichever pass it is on. */
export const phase = (start: number, beats: number) => short(((start % beats) + beats) % beats);

/** The settings in a file, as far as they are ones this program has. */
export function fit<S extends Common>(saved: unknown, defaults: S, groups: Group<S>[]): S {
  const out = { ...defaults } as Some;
  const controls = groups.flatMap(([, c]) => c) as Control<Some>[];
  for (const [k, v] of Object.entries(obj(saved))) {
    if (!Object.hasOwn(defaults, k) || typeof v !== typeof out[k]) continue;
    const c = controls.find(({ id }) => id === k);
    if (c?.kind === 'range') out[k] = Math.min(c.max, short(c.min + Math.round((num(v, c.min, c.max, out[k] as number) - c.min) / c.step) * c.step, 6));
    else if (c?.kind === 'choice' ? c.options.some(([o]) => o === v) : typeof v === 'boolean') out[k] = v;
  }
  return out as S;
}

/** Reads a file. Throws, in words for whoever opened it, if it is not one of ours. */
export function read(text: string, programs: object): Arrangement {
  let a: Partial<Arrangement>;
  try {
    a = obj(JSON.parse(text));
  } catch {
    a = {};
  }
  if (typeof a.contact !== 'number') throw new Error('That is not a Contact arrangement, so nothing was changed.');
  if (a.contact !== 1 || typeof a.program !== 'string' || !Object.hasOwn(programs, a.program)) throw new Error('That arrangement needs a newer Contact. Reload the page and try again.');
  return { contact: 1, program: a.program, stage: a.stage === 'tall' ? 'tall' : 'wide', settings: obj(a.settings) as unknown as Common, kept: obj(a.kept) };
}
