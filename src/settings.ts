import { film } from './asked';

/** What every program has, and what carries over when you change program. */
export interface Common {
  key: string;
  scale: string;
  temperament: 'equal' | 'just';
  a4: number;
  volume: number;
  bpm: number;
}
export const COMMON: Common = { key: 'D', scale: 'minor pentatonic', temperament: 'equal', a4: 440, volume: 0.8, bpm: 72 };

export function load<S extends object>(store: string, defaults: S): S {
  const out: S = { ...defaults };
  try {
    const saved = JSON.parse(localStorage.getItem(store) ?? '{}');
    for (const k of Object.keys(out) as (keyof S)[]) if (typeof saved[k] === typeof out[k]) out[k] = saved[k];
  } catch {
    // Unreadable or blocked storage: the defaults are fine.
  }
  return out;
}

export function save(store: string, s: object) {
  // A film goes through what was done once more, which is not doing it again.
  if (film) return;
  try {
    localStorage.setItem(store, JSON.stringify(s));
  } catch {
    // Private windows may refuse storage; playing still works.
  }
}
