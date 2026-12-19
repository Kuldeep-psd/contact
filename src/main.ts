import '@fontsource-variable/instrument-sans';
import './style.css';
import { beads } from './beads/program';
import { coarse, LATENCY, POLYPHONY } from './device';
import { grass } from './grass/program';
import { ice } from './ice/program';
import { ink } from './ink/program';
import { connectMidi } from './midi';
import { buildPanel } from './panel';
import type { Program, Shell } from './program';
import { silk } from './silk/program';
import { COMMON, load, save } from './settings';
import { view } from './stage';
import { Synth } from './synth/synth';
import type { ProgramId } from './synth/worklet';
import { Tempo } from './tempo';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Every program there is. Each is made the first time it is chosen. */
const PROGRAMS: Record<ProgramId, { name: string; about: string; sky: string; make: (shell: Shell) => Program }> = {
  grass: { name: 'Grass', about: 'Brush it. Soft and airy', sky: '#a3b0aa', make: grass },
  ice: { name: 'Ice', about: 'Rub it. Glass and low bows', sky: '#17323b', make: ice },
  silk: { name: 'Silk', about: 'Pull it. Long, sung chords', sky: '#3a1230', make: silk },
  beads: { name: 'Beads', about: 'Draw for it. Falling beats and bells', sky: '#4f5f7c', make: beads },
  ink: { name: 'Ink', about: 'Drop it and stir. Tones that blend', sky: '#dfe6ea', make: ink },
};
const made: Partial<Record<ProgramId, Program>> = {};
let id: ProgramId;
let program: Program;

const synth = new Synth(POLYPHONY, LATENCY);
const clock = () => performance.now() / 1000;
let woken = -10;
const drawer = $('scope');
const panel = $('panel');
const shell: Shell = {
  synth, clock, tempo: new Tempo(), woken: () => woken, watching: () => !drawer.hidden,
  touched() {
    if (innerWidth < 700 && !panel.inert) openPanel(false);
  },
  renamed() {
    if (program) label();
  },
};

// ---- Programs ----

const [mouseHint, touchHint] = document.querySelectorAll('#hint span');
function label() {
  const { mouse, touch } = program.hint();
  mouseHint.textContent = mouse;
  touchHint.textContent = touch;
  $('place').textContent = `${program.settings.key} ${program.settings.scale}`;
}
function layout() {
  const height = innerHeight - drawer.offsetHeight;
  document.body.style.setProperty('--drawer', `${drawer.offsetHeight}px`);
  Object.assign(view, { width: innerWidth, height });
  program.layout(innerWidth, height);
}
/** Something was set by hand. Defaults are not saved, so that they can still change with the screen or a new version. */
const change = (which?: string) => {
  program.changed(which);
  save(program.store, program.settings);
  label();
};

let syncPanel = () => {};
async function choose(next: ProgramId) {
  if (next === id) return;
  if (synth.recording) void stopTake();
  const last = program as Program | undefined;
  last?.keys.release();
  // The wheel may have come back by the time this program does.
  last?.keys.bend(0);
  last?.letGo();
  id = next;
  document.body.dataset.program = next;
  for (const e of document.querySelectorAll<HTMLElement>('[data-for]')) e.hidden = e.dataset.for !== next;
  const known = made[next];
  program = made[next] = known ?? PROGRAMS[next].make(shell);
  // The key, the tempo and the rest of what they share come along.
  if (last) for (const k of Object.keys(COMMON) as (keyof typeof COMMON)[]) Object.assign(program.settings, { [k]: last.settings[k] });
  syncPanel = buildPanel($('controls'), program.groups, program.settings, (k, v) => {
    Object.assign(program.settings, { [k]: v });
    change(k);
  });
  drawer.replaceChildren(...program.scope.parts);
  $('program').textContent = PROGRAMS[next].name;
  for (const b of $('programs').children) b.ariaChecked = String((b as HTMLElement).dataset.program === next);
  document.querySelector<HTMLMetaElement>('meta[name=theme-color]')!.content = PROGRAMS[next].sky;
  save('contact', { program: next });
  layout();
  if (last) change();
  else {
    program.changed();
    label();
  }
  try {
    await synth.use(next);
  } catch {
    hint.textContent = 'Sound could not start. Reload the page, or try a current version of Chrome, Safari or Firefox.';
  }
  if (id === next) synth.onState(synth.running);
}

const programs = $('programs');
for (const [key, { name, about }] of Object.entries(PROGRAMS)) {
  const b = Object.assign(document.createElement('button'), { type: 'button', role: 'menuitemradio' });
  b.dataset.program = key;
  b.append(Object.assign(document.createElement('b'), { textContent: name }), Object.assign(document.createElement('span'), { textContent: about }));
  b.onclick = () => {
    showMenu(false);
    void choose(key as ProgramId);
  };
  programs.append(b);
}
function showMenu(open: boolean) {
  programs.hidden = !open;
  $('program').setAttribute('aria-expanded', String(open));
  (open ? programs.querySelector<HTMLElement>('[aria-checked=true]')! : $('program')).focus();
}
$('program').onclick = () => showMenu(!!programs.hidden);
// A press anywhere else only closes it.
document.addEventListener('pointerdown', (e) => {
  if (programs.hidden || (e.target as HTMLElement).closest('#programs, #program')) return;
  e.stopPropagation();
  showMenu(false);
}, true);
programs.onkeydown = (e) => {
  if (e.key === 'Escape' || e.key === 'Tab') {
    e.preventDefault();
    return showMenu(false);
  }
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const all = [...programs.children] as HTMLElement[];
  all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length].focus();
};

// ---- Panels ----

$('sound').onclick = () => {
  drawer.hidden = !drawer.hidden;
  document.body.classList.toggle('watching', !drawer.hidden);
  $('sound').setAttribute('aria-expanded', String(!drawer.hidden));
  synth.watch(!drawer.hidden);
  layout();
};

const tune = $<HTMLButtonElement>('tune');
const openPanel = (open: boolean) => {
  panel.inert = !open;
  panel.classList.toggle('open', open);
  tune.setAttribute('aria-expanded', String(open));
};
openPanel(false);
tune.onclick = $('place').onclick = () => openPanel(panel.inert);
$('reset').onclick = () => {
  program.reset();
  syncPanel();
  change();
};

// ---- Recording ----

const record = $<HTMLButtonElement>('record');
const MAX_TAKE = 20 * 60;
let takeFrom = 0;
synth.onRecording = (on) => {
  record.setAttribute('aria-pressed', String(on));
  record.textContent = on ? 'Stop 0:00' : 'Record';
  takeFrom = synth.time;
};
record.onclick = () => {
  if (synth.recording) void stopTake();
  else if (synth.running) synth.startRecording();
};
async function stopTake() {
  const { name } = PROGRAMS[id];
  const blob = await synth.stopRecording();
  const stamp = new Date().toLocaleString('sv').replace(' ', ' at ').replaceAll(':', '.');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `${name} ${stamp}.wav` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

// ---- MIDI ----

const midiButton = $<HTMLButtonElement>('midi');
const startMidi = () =>
  connectMidi(() => program, (inputs) => {
    midiButton.hidden = inputs.length > 0;
    $('midi-status').textContent = inputs.length ? `Playing from ${inputs.join(', ')}` : 'No MIDI keyboard found. Plug one in and it will connect by itself.';
  }).catch(() => {
    $('midi-status').textContent = 'The browser blocked MIDI. Allow it for this page in the site settings, then try again.';
  });
if ('requestMIDIAccess' in navigator) midiButton.onclick = () => void startMidi();
else {
  midiButton.hidden = true;
  $('midi-status').textContent = 'This browser has no MIDI support. Chrome, Edge and Firefox do.';
}

// Browsers start sound only from a gesture. Any will do, on any part of the page.
for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'])
  document.addEventListener(type, () => {
    woken = clock();
    synth.wake();
  }, { capture: true, passive: true });

// ---- Computer keyboard ----

const ROWS = ['KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash', 'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote', 'KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight', 'Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal'].map((r) => r.split(' '));
let spaceDown = false;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || !programs.hidden) return;
  const on = (what: string) => (e.target as HTMLElement).matches(what);
  if (e.code === 'Escape') {
    if (!panel.inert) return openPanel(false);
    return program.stop();
  }
  if (e.code === 'Space' && !on('select, button')) {
    e.preventDefault();
    spaceDown = true;
    program.keys.setPedal(true);
    return;
  }
  if (on('select')) return;
  if (ARROWS[e.code] && !on('input, button')) return program.keys.shift(...ARROWS[e.code]);
  const row = ROWS.findIndex((r) => r.includes(e.code));
  if (row < 0) return;
  // Firefox opens its search box on / and '.
  e.preventDefault();
  if (!e.repeat) program.keys.place(`key-${e.code}`, ROWS[row].indexOf(e.code), row, e.shiftKey ? 0.9 : 0.6);
});
addEventListener('keyup', (e) => {
  if (e.code === 'Space' && spaceDown) program.keys.setPedal((spaceDown = false));
  program.keys.up(`key-${e.code}`);
});
// Keys and fingers released while the page is out of sight are never reported. MIDI still is.
const letGo = () => {
  program.letGo();
  program.keys.release((k) => (k === 'pedal' ? spaceDown : !k.startsWith('midi-')));
  spaceDown = false;
};
addEventListener('blur', letGo);
const stageOf = () => document.querySelector<HTMLElement>(`#${id} canvas`)!;
// After choosing from a menu with the mouse, the keys go back to playing.
let byPointer = false;
addEventListener('pointerdown', () => (byPointer = true), true);
addEventListener('keydown', () => (byPointer = false), true);
panel.addEventListener('change', (e) => {
  if (byPointer && (e.target as HTMLElement).matches('select')) stageOf().focus({ preventScroll: true });
});
// After a click, the space bar should sustain, not press the same button again.
document.addEventListener('click', (e) => {
  if (e.detail && !panel.contains(e.target as Node)) (e.target as HTMLElement).closest('button')?.blur();
});

// ---- Running ----

const hint = $('hint');
synth.onState = (running) => {
  document.body.classList.toggle('awake', running);
  record.disabled = !running;
  if (running) program.wake();
};

/** Run by the sound engine's reports, every 32 ms: browsers slow timers and frames down in hidden pages, but not these. */
synth.onReport = (time, peaks) => {
  // Kept even while the panel is shut, so opening it shows what was just played.
  program.scope.record(time, peaks);
  if (!synth.running) return;
  if (synth.recording && synth.time - takeFrom >= MAX_TAKE) void stopTake();
  program.play(synth.time + 0.15);
};

// Phones slow or freeze a page that is out of sight while its sound runs on, so there the music rests until you are back.
let resting = false;
if (coarse)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && synth.running) {
      resting = true;
      letGo();
      synth.send({ type: 'params', values: { volume: 0 } });
      setTimeout(() => document.hidden && synth.rest(), 250);
    } else if (!document.hidden && resting) {
      resting = false;
      synth.wake();
      program.wake();
    }
  });

let last = clock();
let shown = '';
const readout = $('readout');
function frame() {
  const now = clock();
  const dt = Math.min(0.25, now - last);
  last = now;
  program.draw(dt, now);
  if (!drawer.hidden) program.scope.draw(now);
  const text = program.readout(now);
  if (text !== shown) readout.textContent = shown = text;
  if (synth.recording) {
    const t = Math.floor(synth.time - takeFrom);
    const time = `Stop ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    if (record.textContent !== time) record.textContent = time;
  }
  requestAnimationFrame(frame);
}

let resizing = 0;
addEventListener('resize', () => {
  clearTimeout(resizing);
  resizing = window.setTimeout(layout, 80);
});
const { program: saved } = load('contact', { program: 'grass' });
void choose(saved in PROGRAMS ? (saved as ProgramId) : 'grass');
frame();
