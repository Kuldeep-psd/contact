import type { Settings } from './settings';

type Num = { [K in keyof Settings]: Settings[K] extends number ? K : never }[keyof Settings];
type Str = { [K in keyof Settings]: Settings[K] extends string ? K : never }[keyof Settings];

const percent = (v: number) => `${Math.round(v * 100)}%`;
interface Range { kind: 'range'; id: Num; label: string; min: number; max: number; step: number; show: (v: number) => string; hint?: string }
interface Choice { kind: 'choice'; id: Str; label: string; options: [string, string][] }

const unit = (id: Num, label: string, hint?: string): Range => ({ kind: 'range', id, label, min: 0, max: 1, step: 0.01, show: percent, hint });
const same = (xs: string[]): [string, string][] => xs.map((x) => [x, x]);

export const SCALES = [
  'minor pentatonic', 'major pentatonic', 'major', 'minor', 'dorian', 'phrygian', 'lydian', 'mixolydian', 'harmonic minor', 'melodic minor',
  'minor blues', 'hirajoshi', 'in-sen', 'whole tone', 'chromatic',
];

const GROUPS: [string, (Range | Choice)[]][] = [
  ['Sound', [
    unit('tone', 'Tone', 'Dark to bright'),
    unit('motion', 'Motion', 'How much held notes keep changing'),
    unit('length', 'Tail', 'How long notes last after you let go'),
    unit('space', 'Space', 'Echo and reverb'),
    unit('volume', 'Volume'),
  ]],
  ['Field', [
    { kind: 'choice', id: 'key', label: 'Key', options: same(['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']) },
    { kind: 'choice', id: 'scale', label: 'Scale', options: SCALES.map((s) => [s, s[0].toUpperCase() + s.slice(1)]) },
    { kind: 'range', id: 'octave', label: 'Lowest octave', min: 1, max: 5, step: 1, show: String },
    { kind: 'range', id: 'across', label: 'Notes across', min: 4, max: 20, step: 1, show: String },
    { kind: 'range', id: 'rows', label: 'Rows going away', min: 2, max: 10, step: 1, show: String },
    { kind: 'choice', id: 'climb', label: 'Each row climbs', options: [['1', '1 note'], ['2', '2 notes'], ['3', '3 notes'], ['4', '4 notes'], ['0', 'An octave']] },
    unit('snap', 'Snap to notes', 'Low: pitch slides freely between clumps. High: it jumps from note to note'),
    { kind: 'choice', id: 'drag', label: 'Dragging a held note', options: [['strum', 'Plays each clump'], ['glide', 'Bends it']] },
    { kind: 'choice', id: 'temperament', label: 'Tuning', options: [['equal', 'Equal'], ['just', 'Pure intervals']] },
    { kind: 'choice', id: 'names', label: 'Note names', options: [['key', 'Key note only'], ['all', 'All'], ['none', 'None']] },
    { kind: 'range', id: 'blades', label: 'Blades', min: 2000, max: 20000, step: 500, show: (v) => v.toLocaleString() },
    { kind: 'range', id: 'a4', label: 'A4', min: 415, max: 466, step: 1, show: (v) => `${v} Hz` },
  ]],
  ['Wind', [
    unit('wind', 'Strength', 'How often gusts play the field'),
    { kind: 'range', id: 'bpm', label: 'Tempo', min: 40, max: 160, step: 1, show: (v) => `${v} bpm` },
  ]],
];

/** Builds the controls and calls back with the one setting that changed. */
export function buildPanel(root: HTMLElement, s: Settings, change: <K extends keyof Settings>(k: K, v: Settings[K]) => void) {
  const refresh: (() => void)[] = [];
  for (const [title, controls] of GROUPS) {
    const group = document.createElement('fieldset');
    group.append(Object.assign(document.createElement('legend'), { textContent: title }));
    for (const c of controls) {
      const row = document.createElement('label');
      row.className = `row ${c.kind}`;
      const name = Object.assign(document.createElement('span'), { className: 'name', textContent: c.label });
      if (c.kind === 'range') {
        const input = Object.assign(document.createElement('input'), { type: 'range', min: String(c.min), max: String(c.max), step: String(c.step) });
        const out = Object.assign(document.createElement('output'), { className: 'value' });
        const sync = () => {
          input.value = String(s[c.id]);
          out.textContent = c.show(s[c.id]);
          input.style.setProperty('--fill', percent((s[c.id] - c.min) / (c.max - c.min)));
          input.setAttribute('aria-valuetext', c.show(s[c.id]));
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
        select.onchange = () => change(c.id, select.value as never);
        refresh.push(() => (select.value = s[c.id]));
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
