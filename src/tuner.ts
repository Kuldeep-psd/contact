import { Note, Scale } from 'tonal';
import { SCALES, type Control, type Group } from './panel';
import type { Program } from './program';

const KEYS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const named = (s: string) => s[0].toUpperCase() + s.slice(1);
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

/** Which of the twelve notes a scale on a key has, by their place from C. */
export function inScale(key: string, scale: string) {
  return new Set(Scale.get(`${key} ${scale}`).notes.map((n) => Note.chroma(n)!));
}

/** Arrow keys move through a group of choices and pick as they go, as radio buttons do. */
function roving(group: HTMLElement, step: (e: KeyboardEvent) => number, pick: (at: number) => void) {
  group.addEventListener('keydown', (e) => {
    const by = step(e);
    if (!by) return;
    e.preventDefault();
    e.stopPropagation();
    const all = [...group.querySelectorAll<HTMLButtonElement>('[role=radio]')];
    const next = (all.findIndex((b) => b.ariaChecked === 'true') + by + all.length) % all.length;
    pick(next);
    all[next].focus();
  });
}

/**
 * The start of the Tune panel, for what every program has: the key as a ring of the twelve notes with the scale's
 * lit, and in its middle the scale to flip through, each heard as it is chosen; and the tempo as a number to drag or tap.
 */
export function buildTuner(root: HTMLElement, program: Program, set: (k: string, v: unknown) => void) {
  const s = program.settings;
  const tempo = program.groups.flatMap(([, cs]: Group<object>) => cs).find((c) => c.id === 'bpm') as Extract<Control<object>, { kind: 'range' }> | undefined;
  let hearing = 0;
  /** The scale, up and back to the key. Only while there is sound, and never over itself. */
  const hear = () => {
    clearTimeout(hearing);
    // The last one may have been cut short on a note.
    program.keys.release((k) => k.startsWith('scale-'));
    const steps = [...inScale(s.key, s.scale)].sort((a, b) => a - b);
    const tonic = KEYS.indexOf(s.key);
    // From the key note between A3 and G#4.
    const base = 57 + ((tonic - 9 + 12) % 12);
    const up = steps.map((c) => base + ((c - tonic + 12) % 12)).sort((a, b) => a - b);
    const run = [...up, up[0] + 12];
    let i = 0;
    const next = () => {
      if (i) program.keys.up(`scale-${i - 1}`);
      if (i === run.length) return;
      program.keys.note(`scale-${i}`, run[i], i === run.length - 1 ? 0.5 : 0.4);
      i++;
      hearing = window.setTimeout(next, i === run.length ? 420 : 115);
    };
    next();
  };

  // The key: twelve notes round a ring, C at the top.
  const ring = el('div', { className: 'ring', role: 'radiogroup', ariaLabel: 'Key' });
  const middle = el('p', { className: 'middle' });
  const notes = KEYS.map((k, i) => {
    const b = el('button', { type: 'button', role: 'radio', textContent: k, title: `${k} as the key` });
    const turn = (i / 12) * 2 * Math.PI;
    b.style.left = `${50 + 41 * Math.sin(turn)}%`;
    b.style.top = `${50 - 41 * Math.cos(turn)}%`;
    b.onclick = () => {
      if (s.key === k) return;
      set('key', k);
      sync();
      hear();
    };
    return b;
  });
  ring.append(...notes);
  roving(ring, (e) => ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 })[e.key] ?? 0, (i) => notes[i].click());

  // The scale: flipped through in the middle of the ring, or chosen from all of them, shown in its place.
  const pickScale = (name: string) => {
    if (s.scale !== name) set('scale', name);
    sync();
    hear();
  };
  const flip = (by: number) => pickScale(SCALES[(SCALES.indexOf(s.scale) + by + SCALES.length) % SCALES.length]);
  const scaleName = el('button', { type: 'button', className: 'name', title: 'All the scales' });
  const back = el('button', { type: 'button', className: 'flip', textContent: '‹', ariaLabel: 'Scale before' });
  const on = el('button', { type: 'button', className: 'flip', textContent: '›', ariaLabel: 'Scale after' });
  back.onclick = () => flip(-1);
  on.onclick = () => flip(1);
  const keyName = el('b');
  middle.append(keyName, el('span', { className: 'scale' }, back, scaleName, on));
  const scales = el('div', { className: 'scales', role: 'radiogroup', ariaLabel: 'Scale' });
  const section = el('section', { className: 'key' });
  const listing = (open: boolean, byMouse = false) => {
    section.classList.toggle('listing', open);
    // Chosen with the mouse, no button has the keys, so that Space sustains.
    if (open || !byMouse) (open ? scales.querySelector<HTMLElement>('[aria-checked=true]') : scaleName)?.focus();
  };
  scaleName.onclick = () => listing(true);
  const chips = SCALES.map((name) => {
    const b = el('button', { type: 'button', role: 'radio', textContent: named(name) });
    b.onclick = (e) => {
      pickScale(name);
      listing(false, !!e.detail);
    };
    return b;
  });
  scales.append(...chips);
  // The list stays open, to go on through.
  roving(scales, (e) => ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 })[e.key] ?? 0, (i) => pickScale(SCALES[i]));
  scales.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    // Back to the ring, and the panel stays open.
    e.stopPropagation();
    listing(false);
  });

  // The tempo: its number, and a slider.
  const number = el('b');
  const slide = document.createElement('input');
  Object.assign(slide, { type: 'range', className: 'speed', ariaLabel: 'Tempo' });
  if (tempo) Object.assign(slide, { min: String(tempo.min), max: String(tempo.max), step: '1' });
  const setBpm = (bpm: number) => {
    if (bpm !== s.bpm) set('bpm', bpm);
    sync();
  };
  slide.oninput = () => setBpm(Number(slide.value));
  // The usual ones, a press away.
  const usual = el('div', { className: 'usual' });
  // With the one each program starts at, marked, to come back to.
  const first = program.defaults.bpm;
  const presets = [...new Set([60, first, 90, 120, 140])].sort((a, b) => a - b).filter((b) => tempo && b >= tempo.min && b <= tempo.max).map((b) => {
    const button = el('button', { type: 'button', textContent: String(b), ariaLabel: b === first ? `${b} bpm, as it starts` : `${b} bpm` });
    if (b === first) {
      button.classList.add('first');
      button.title = 'Default';
    }
    button.onclick = () => setBpm(b);
    return button;
  });
  usual.append(...presets);

  section.append(el('h2', { textContent: 'Key and scale' }), el('div', { className: 'turn' }, ring, middle, scales));
  root.replaceChildren(
    section,
    el('section', { className: 'tempo' }, ...(tempo ? [el('h2', { textContent: 'Tempo' }), el('p', { className: 'bpm' }, number, el('span', { textContent: 'bpm' })), slide, usual] : [])),
  );

  function sync() {
    const lit = inScale(s.key, s.scale);
    notes.forEach((b, i) => {
      b.ariaChecked = String(KEYS[i] === s.key);
      b.tabIndex = KEYS[i] === s.key ? 0 : -1;
      b.classList.toggle('in', lit.has(i));
    });
    keyName.textContent = s.key;
    scaleName.textContent = named(s.scale);
    chips.forEach((b, i) => {
      b.ariaChecked = String(SCALES[i] === s.scale);
      b.tabIndex = SCALES[i] === s.scale ? 0 : -1;
    });
    number.textContent = String(s.bpm);
    for (const b of presets) b.ariaPressed = String(b.textContent === String(s.bpm));
    slide.value = String(s.bpm);
    if (tempo) slide.style.setProperty('--fill', `${((s.bpm - tempo.min) / (tempo.max - tempo.min)) * 100}%`);
  }
  sync();
  return {
    sync,
  };
}
