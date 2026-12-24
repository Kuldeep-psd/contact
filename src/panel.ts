import type { Common } from './settings';

type Of<S, T> = { [K in keyof S]: S[K] extends T ? K : never }[keyof S] & string;
interface Range<S> { kind: 'range'; id: Of<S, number>; label: string; min: number; max: number; step: number; show: (v: number) => string; hint?: string }
interface Choice<S> { kind: 'choice'; id: Of<S, string>; label: string; options: [string, string][] }
export type Control<S> = Range<S> | Choice<S>;
export type Group<S> = [string, Control<S>[]];

const percent = (v: number) => `${Math.round(v * 100)}%`;
export const unit = <I extends string>(id: I, label: string, hint?: string) => ({ kind: 'range' as const, id, label, min: 0, max: 1, step: 0.01, show: percent, hint });
export const choices = <I extends string>(id: I, label: string, options: [string, string][]) => ({ kind: 'choice' as const, id, label, options });

export const SCALES = [
  'minor pentatonic', 'major pentatonic', 'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'harmonic minor', 'melodic minor',
  'minor blues', 'hirajoshi', 'in-sen', 'whole tone', 'chromatic',
];

/** What every program is tuned by. */
export const NOTES: Control<Common>[] = [
  choices('key', 'Key', ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'].map((k) => [k, k])),
  choices('scale', 'Scale', SCALES.map((s) => [s, s[0].toUpperCase() + s.slice(1)])),
];
export const SCALE: Control<Common>[] = [
  choices('temperament', 'Tuning', [['equal', 'Equal'], ['just', 'Pure intervals']]),
  { kind: 'range', id: 'a4', label: 'A4', min: 415, max: 466, step: 1, show: (v) => `${v} Hz` },
];

/** What the tuner shows itself. */
const TUNED = ['key', 'scale', 'bpm'];
/** Builds the rest of the controls and calls back with the one setting that changed. */
export function buildPanel<S extends object>(root: HTMLElement, groups: Group<S>[], s: S, change: (k: string, v: unknown) => void) {
  const refresh: (() => void)[] = [];
  root.replaceChildren();
  for (const [title, all] of groups) {
    const controls = all.filter((c) => !TUNED.includes(c.id));
    if (!controls.length) continue;
    const group = document.createElement('fieldset');
    group.append(Object.assign(document.createElement('legend'), { textContent: title }));
    for (const c of controls) {
      const row = document.createElement('label');
      row.className = `row ${c.kind}`;
      row.dataset.id = String(c.id);
      const name = Object.assign(document.createElement('span'), { className: 'name', textContent: c.label });
      if (c.kind === 'range') {
        const input = Object.assign(document.createElement('input'), { type: 'range', min: String(c.min), max: String(c.max), step: String(c.step) });
        const out = Object.assign(document.createElement('output'), { className: 'value' });
        const sync = () => {
          const v = s[c.id] as number;
          input.value = String(v);
          out.textContent = c.show(v);
          input.style.setProperty('--fill', percent((v - c.min) / (c.max - c.min)));
          input.setAttribute('aria-valuetext', c.show(v));
        };
        input.oninput = () => {
          change(c.id, Number(input.value));
          sync();
        };
        refresh.push(sync);
        row.append(name, out, input);
        if (c.hint) row.title = c.hint;
      } else {
        const select = document.createElement('select');
        select.append(...c.options.map(([value, text]) => Object.assign(document.createElement('option'), { value, textContent: text })));
        select.onchange = () => change(c.id, select.value);
        refresh.push(() => (select.value = s[c.id] as string));
        row.append(name, select);
      }
      group.append(row);
    }
    root.append(group);
  }
  const sync = () => refresh.forEach((f) => f());
  sync();
  return sync;
}
