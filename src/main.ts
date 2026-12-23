import { fit, read, type Arrangement } from './arrangement';
import { STAGE_KEPT } from './asked';
import { path, played } from './buttons';
import { count, startCounting } from './count';
import { coarse, LATENCY, narrow, POLYPHONY } from './device';
import { connectMidi } from './midi';
import { buildPanel } from './panel';
import { Pieces } from './pieces';
import type { Program, Shell } from './program';
import { PROGRAMS } from './programs';
import { Recording, tell } from './recording';
import { COMMON, load, save, type Common } from './settings';
import { frame as framed, view } from './stage';
import { Synth } from './synth/synth';
import type { ProgramId } from './synth/worklet';
import { Recorder } from './take';
import { Tempo } from './tempo';
import { buildTuner } from './tuner';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/** Those that have been chosen so far. */
const made: Partial<Record<ProgramId, Program>> = {};
/** What was set up when the page was last left, by program, until that program is chosen. */
const left = new Map<ProgramId, Arrangement>();
let id: ProgramId;
let program: Program;

const synth = new Synth(POLYPHONY, LATENCY);
const clock = () => performance.now() / 1000;
let woken = -10;
const drawer = $('scope');
const recorderEl = $('recorder');
const panel = $('panel');
const piecesEl = $('pieces');
/** The panels under the stage, one open at a time, and their tabs. */
const DRAWERS = [[piecesEl, 'pieces-tab'], [panel, 'tune'], [drawer, 'sound'], [recorderEl, 'recording']] as const;
const shell: Shell = {
  synth, clock, tempo: new Tempo(), woken: () => woken, watching: () => !drawer.hidden,
  touched() {},
  renamed() {
    if (program) label();
  },
};

/** Which stage this is, in an arrangement. */
const STAGE_NAME: Arrangement['stage'] = narrow ? 'tall' : 'wide';
const HANDED = 'contact-open';
const LEFT = 'contact-left';
const recorder = new Recorder(synth, clock, (take) => recording.finish(take));

// ---- Programs ----

const [mouseHint, touchHint] = document.querySelectorAll('#hint span');
function label() {
  const { mouse, touch } = program.hint();
  mouseHint.textContent = mouse;
  touchHint.textContent = touch;
  $('place').textContent = `${program.settings.key} ${program.settings.scale}`;
}
/** The height of the panel that is open. */
let taken = 0;
function layout() {
  taken = DRAWERS.reduce((sum, [d]) => sum + d.offsetHeight, 0);
  const { above, ...place } = framed(innerWidth, innerHeight, taken, $('head').offsetHeight);
  document.body.classList.toggle('above', above);
  for (const [name, n] of [['drawer', taken], ['left', place.left], ['top', place.top], ['tall', place.height]] as const) document.body.style.setProperty(`--${name}`, `${n}px`);
  Object.assign(view, place, { under: innerWidth <= 700 && !taken });
  recorder.note({ do: 'view', with: { ...view } });
  program.layout(view.width, view.height);
}
/** Something was set by hand. Defaults are not saved, so that they can still change with the screen or a new version. */
const change = (which?: string) => {
  program.changed(which);
  save(program.store, program.settings);
  label();
};

/** Buttons that clear things away, and what to say then. */
const CLEARING: Partial<Record<ProgramId, [string, string][]>> = {
  grass: [['grass-clear', 'Every trail taken away.']], ice: [['tidy', 'Sheets put back in order.'], ['ice-clear', 'Everything kept taken away.']], silk: [['silk-clear', 'Every fold let go.']],
  beads: [['clear', 'Wall cleared.']], ink: [['wash', 'All the ink is washed out.']], gears: [['strip', 'Gears taken off.']], tape: [['erase', 'Every tape taken off.']], wire: [['unstring', 'Wires taken down.']],
};
// Where a program has no button of its own to clear with, opening nothing in it takes away all it keeps, and leaves its switches as they are.
for (const button of ['grass-clear', 'ice-clear', 'silk-clear']) $(button).onclick = () => program.open({});
/** Does something that takes away what was set up, and offers it back. Not while recording, as that would end it. */
function undoable(text: string, act: () => void) {
  const was = arrangement();
  act();
  if (!recorder.on && JSON.stringify(was) !== JSON.stringify(arrangement())) tell(text, 'Undo', () => void setUp(was)).className = 'back';
}

let syncPanel = () => {};
/** One setting, set by hand in the Tune panel. */
function setting(k: string, v: unknown) {
  Object.assign(program.settings, { [k]: v });
  change(k);
  recorder.note({ do: 'set', with: [k, v] });
}
async function choose(next: ProgramId) {
  if (next === id) return;
  // A recording is of one program.
  recorder.stop(true);
  recording.quiet();
  const last = program as Program | undefined;
  last?.keys.release();
  // The wheel may have come back by the time this program does.
  last?.keys.bend(0);
  last?.letGo();
  // From here on nothing that is said reaches the engine of the one that was left.
  const ready = synth.use(next);
  id = next;
  document.body.dataset.program = next;
  for (const e of document.querySelectorAll<HTMLElement>('[data-for]')) e.hidden = e.dataset.for !== next;
  const known = made[next];
  program = made[next] = known ?? PROGRAMS[next].make(shell);
  const back = left.get(next);
  left.delete(next);
  if (back) Object.assign(program.settings, fit(back.settings, program.defaults, program.groups));
  if (!known) {
    watchKeys(program);
    for (const [button, said] of CLEARING[next] ?? []) {
      const act = $(button).onclick as () => void;
      $(button).onclick = () => undoable(said, act);
    }
  }
  // Its hint is there until it is first played, though there is sound already.
  document.body.classList.toggle('fresh', !!last && !known);
  // The key, the tempo and the rest of what they share come along.
  if (last) for (const k of Object.keys(COMMON) as (keyof typeof COMMON)[]) Object.assign(program.settings, { [k]: last.settings[k] });
  const controls = buildPanel($('controls'), program.groups, program.settings, setting);
  const tuned = buildTuner($('tuner'), program, setting, $('more'));
  syncPanel = () => {
    controls();
    tuned.sync();
  };
  pieces.follow(next);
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
  if (back) {
    program.open(back.kept);
    layout();
  }
  try {
    await ready;
  } catch {
    hint.textContent = 'Sound could not start. Reload the page, or try a current version of Chrome, Safari or Firefox.';
    document.body.classList.add('fresh');
  }
  if (id !== next) return;
  label();
  synth.onState(synth.running);
}

const programs = $('programs');
for (const [key, { name, about }] of Object.entries(PROGRAMS)) {
  const b = Object.assign(document.createElement('button'), { type: 'button', role: 'menuitemradio' });
  b.dataset.program = key;
  b.append(Object.assign(document.createElement('b'), { textContent: name }), Object.assign(document.createElement('span'), { textContent: about }));
  b.onclick = (e) => {
    showMenu(false);
    // After the mouse, the space bar sustains and does not open this again.
    if (e.detail) $('program').blur();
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
    // Elsewhere, Escape stops everything.
    e.stopPropagation();
    return showMenu(false);
  }
  const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  const all = [...programs.children] as HTMLElement[];
  all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length].focus();
};

// ---- Panels ----

/** Opens one of the panels at the bottom, or shuts it. There is room for one at a time. */
function openDrawer(which: HTMLElement) {
  const open = !!which.hidden;
  for (const [panel, tab] of DRAWERS) {
    panel.hidden = panel !== which || !open;
    $(tab).setAttribute('aria-expanded', String(!panel.hidden));
  }
  // Played back out of sight, it would keep the instrument quiet with nothing to show why.
  if (recorderEl.hidden) recording.quiet();
  document.body.classList.toggle('watching', !drawer.hidden);
  document.body.classList.toggle('drawn', open);
  synth.watch(!drawer.hidden);
  layout();
}
$('sound').onclick = () => openDrawer(drawer);
$('recording').onclick = () => {
  if (recorderEl.hidden) recorder.stop();
  openDrawer(recorderEl);
  recording.show();
};

$('tune').onclick = () => openDrawer(panel);
$('pieces-tab').onclick = () => openDrawer(piecesEl);
// The key and scale at the top open Tune at them.
$('place').onclick = () => {
  if (panel.hidden) openDrawer(panel);
  panel.querySelector<HTMLElement>('.ring [aria-checked=true]')?.focus();
};
/** Everything as it was when the program was first opened. */
const reset = (said: string) =>
  undoable(said, () => {
    recorder.note({ do: 'stop' });
    program.stop();
    recorder.note({ do: 'reset' });
    program.reset();
    syncPanel();
    change();
  });
$('reset').onclick = () => reset('Everything is as it first was.');

// ---- Recording ----

const MAX_TAKE = 20 * 60;
const title = () => `${PROGRAMS[id].name}, ${program.settings.key} ${program.settings.scale}, ${program.settings.bpm} bpm`;
const recording: Recording = new Recording({
  recorder,
  ready: () => synth.running,
  start: () => {
    // Going back to how things were would end the recording.
    for (const note of document.querySelectorAll('#notices .back')) note.remove();
    recorder.start(id, title(), { set: { settings: { ...program.settings }, kept: program.keep(true), stage: STAGE_NAME }, shift: program.keys.shift(0, 0), tempo: new Tempo().like(shell.tempo), view: { ...view }, window: { width: innerWidth, height: innerHeight } });
  },
  hush: (on) => synth.hush(on),
  title,
});

/** The program on screen was played, by hand or by key. */
function begun() {
  document.body.classList.remove('fresh');
  count('Played');
  count(`Played ${PROGRAMS[id].name}`);
}
// What is done is noted before it is done.
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave'] as const)
  document.addEventListener(type, (e) => {
    if (e.target !== stageOf()) return;
    if (type === 'pointerdown') {
      recording.quiet();
      begun();
    }
    recorder.note({ do: 'pointer', with: { type, id: e.pointerId, kind: e.pointerType, button: e.button, buttons: e.buttons, shift: e.shiftKey, pressure: e.pressure, x: e.clientX, y: e.clientY } });
  }, true);
for (const type of ['click', 'pointerenter', 'pointerleave'] as const)
  document.addEventListener(type, ({ target }) => {
    const button = recorder.on && target instanceof Element && (type === 'click' || target.matches('button')) && played(target);
    if (button) recorder.note({ do: type, with: path(button) });
  }, true);
/** Keys reach a program from here and from MIDI, always through these. Those that call each other are noted once. */
function watchKeys({ keys }: Program) {
  let inside = false;
  const all = keys as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const [name, play] of Object.entries(all))
    all[name] = (...args) => {
      if (inside) return play.apply(keys, args);
      recorder.note({ do: 'key', with: [name, args] });
      if (name === 'note' || name === 'place') begun();
      inside = true;
      try {
        return play.apply(keys, args);
      } finally {
        inside = false;
      }
    };
}

// ---- Arrangements ----

const arrangement = (which = id): Arrangement => ({ contact: 1, program: which, stage: STAGE_NAME, settings: { ...made[which]!.settings }, kept: made[which]!.keep() });
function adopt(settings: Common) {
  Object.assign(program.settings, settings);
  change();
  save(program.store, program.settings);
  syncPanel();
}
/** Sets a program up as an arrangement says, whichever is up now. */
async function setUp({ program: which, settings, kept }: Arrangement) {
  recorder.stop(true);
  await choose(which);
  if (id !== which) return;
  adopt(fit(settings, program.defaults, program.groups));
  program.open(kept);
  layout();
}
/** Leaves something for the page to find when it opens again, or takes what was left. Blocked storage has nothing. */
function handOver(text?: string) {
  try {
    if (text) sessionStorage.setItem(HANDED, text);
    const left = sessionStorage.getItem(HANDED);
    if (!text) sessionStorage.removeItem(HANDED);
    return left;
  } catch {
    return null;
  }
}
async function open(a: Arrangement, name = `${PROGRAMS[a.program].name} arrangement`) {
  if (a.stage !== STAGE_NAME) {
    const made = `This was made on a ${a.stage === 'tall' ? 'phone' : 'computer or tablet'}.`;
    // The stage is settled when the page opens, so the file is handed to the next one.
    if (!handOver(JSON.stringify(a))) return tell(`${made} To open it here, let your browser store data for this page.`);
    return tell(`${made} Opening it reloads Contact, and what you have set up now will be lost.`, 'Open it', () => {
      sessionStorage.setItem(STAGE_KEPT, a.stage);
      location.reload();
    });
  }
  const from = id;
  const mine = { ...program.settings };
  await choose(a.program);
  if (id !== a.program) return;
  const was = arrangement();
  await setUp(a);
  tell(`${name} opened.`, 'Undo', () => {
    void (async () => {
      await setUp(was);
      await choose(from);
      // Its key, tempo and the rest of what programs share came along with the file.
      if (id === from) adopt(mine);
    })();
  }).className = 'back';
}
async function openFile(file: File) {
  try {
    // Far more than any real one.
    await open(read(file.size < 2e7 ? await file.text().catch(() => '') : '', PROGRAMS));
  } catch (e) {
    tell((e as Error).message);
  }
}
let snap: ((url: string) => void) | undefined;
const pieces = new Pieces({
  program: () => id,
  stage: STAGE_NAME,
  arrangement: () => arrangement(),
  // Taken just after the stage is drawn, while what was drawn is still there to read.
  picture: () => new Promise((done) => (snap = done)),
  open: async (a, name) => {
    await open(a, name);
  },
  fresh: async (p) => {
    await choose(p);
    if (id === p) reset(`${PROGRAMS[p].name} is as it first opens.`);
  },
  openFile: (file) => void openFile(file),
});
const carries = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
addEventListener('dragover', (e) => {
  if (!carries(e)) return;
  e.preventDefault();
  // A program that takes sounds is told that one can go on it.
  $('dropping').textContent = program?.audio ? 'Drop a sound to put it on tape, or an arrangement to open it' : 'Drop it to open the arrangement';
  $('dropping').hidden = false;
});
addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) $('dropping').hidden = true;
});
addEventListener('drop', (e) => {
  if (!carries(e)) return;
  e.preventDefault();
  $('dropping').hidden = true;
  const [file] = e.dataTransfer!.files;
  if (file && program?.audio && /^(audio|video)\//.test(file.type)) program.audio(file, e);
  else if (file) void openFile(file);
});

// ---- MIDI ----

const midiButton = $<HTMLButtonElement>('midi');
const startMidi = () =>
  connectMidi(() => program, (inputs) => {
    midiButton.hidden = inputs.length > 0;
    $('midi-status').textContent = inputs.length ? `Playing from ${inputs.join(', ')}` : 'No MIDI keyboard found. Plug one in and it will connect by itself.';
  }).catch(() => {
    $('midi-status').textContent = 'MIDI could not start. Allow it for this page in the site settings, or reload the page, then try again.';
  });
if ('requestMIDIAccess' in navigator) {
  midiButton.onclick = () => void startMidi();
  // Allowed on an earlier visit, it connects by itself. This never asks.
  navigator.permissions?.query({ name: 'midi' as PermissionName }).then(({ state }) => {
    if (state === 'granted') void startMidi();
  }).catch(() => {});
} else {
  midiButton.hidden = true;
  $('midi-status').textContent = 'This browser cannot use MIDI. On a computer, Chrome, Edge and Firefox can.';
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
    // Tune and Pieces close; the Sound panel only from inside it, as it is often left open to watch.
    const shut = [panel, piecesEl].find((d) => !d.hidden) ?? (!recorderEl.hidden && !recorder.on ? recorderEl : drawer.contains(e.target as Node) ? drawer : undefined);
    if (shut) {
      if (shut.contains(e.target as Node)) $(DRAWERS.find(([d]) => d === shut)![1]).focus();
      return openDrawer(shut);
    }
    return undoable('Everything stopped.', () => {
      recorder.note({ do: 'stop' });
      program.stop();
    });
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
  // While Command is down, a Mac does not say when other keys come up.
  if (e.key === 'Meta') return letGo();
  if (e.code === 'Space' && spaceDown) program.keys.setPedal((spaceDown = false));
  program.keys.up(`key-${e.code}`);
});
// Keys and fingers released while the page is out of sight are never reported. MIDI still is.
const letGo = () => {
  const held = spaceDown;
  spaceDown = false;
  recorder.note({ do: 'letGo' });
  program.letGo();
  program.keys.release((k) => (k === 'pedal' ? held : !k.startsWith('midi-')));
};
addEventListener('blur', letGo);
const stageOf = () => document.querySelector<HTMLElement>(`#${id} canvas`)!;
// A stroke from the very edge is played, and is not Safari's swipe back to the last page.
document.addEventListener('touchstart', (e) => {
  const { clientX: x } = e.changedTouches[0];
  if (e.target === stageOf() && (x < 24 || x > innerWidth - 24)) e.preventDefault();
}, { passive: false });
// After choosing from a menu with the mouse, the keys go back to playing.
let byPointer = false;
addEventListener('pointerdown', () => (byPointer = true), true);
addEventListener('keydown', (e) => e.key !== 'Escape' && (byPointer = false), true);
for (const p of [panel, recorderEl])
  p.addEventListener('change', (e) => {
    if (byPointer && (e.target as HTMLElement).matches('select, [type=radio]')) stageOf().focus({ preventScroll: true });
  });
// After a click, the space bar should sustain, not press the same button again.
document.addEventListener('click', (e) => {
  if (e.detail) (e.target as HTMLElement).closest('button')?.blur();
});

// ---- Running ----

// Out of sight, phones slow or freeze the page while its sound runs on. Firefox slows the sound itself, and allows it no
// longer buffer, so up to a fifth of it goes missing. There the music rests, and goes on from the same beat when you are back.
const RESTS = coarse || navigator.userAgent.includes('Firefox');
let resting = false;

const hint = $('hint');
synth.onState = (running) => {
  document.body.classList.toggle('awake', running);
  recording.show();
  if (!running) return;
  if (RESTS && document.hidden) {
    // It was still starting when the page was left.
    resting = true;
    return synth.rest();
  }
  program.wake();
  // Much here plays with nobody touching it, and a phone that locks would end it. It asks again whenever the sound comes back.
  if (coarse) navigator.wakeLock?.request('screen').catch(() => {});
};

synth.onFail = () => tell('The sound has stopped working. Reload the page to bring it back.');

/** Run by the sound engine's reports, every 32 ms: browsers slow timers and frames down in hidden pages, but not these. */
synth.onReport = (report) => {
  recorder.note({ do: 'report', with: report });
  // Kept even while the panel is shut, so opening it shows what was just played.
  program.scope.record(report.time, report.peaks);
  if (!synth.running) return;
  if (recorder.seconds >= MAX_TAKE) recorder.stop();
  program.play(synth.time + 0.15);
};

if (RESTS)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && synth.running) {
      resting = true;
      letGo();
      // Otherwise there would be a hole in it.
      recorder.stop(true);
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
let grown = false;
function frame() {
  if (grown) {
    grown = false;
    layout();
  }
  const now = clock();
  const dt = Math.min(0.25, now - last);
  last = now;
  program.draw(dt, now);
  if (snap) {
    const stage = stageOf() as HTMLCanvasElement;
    const small = Object.assign(document.createElement('canvas'), { width: 400, height: Math.round((400 * stage.height) / stage.width) });
    small.getContext('2d')!.drawImage(stage, 0, 0, small.width, small.height);
    snap(small.toDataURL('image/webp', 0.8));
    snap = undefined;
  }
  if (!drawer.hidden) program.scope.draw(now);
  const text = program.readout(now);
  if (text !== shown) readout.textContent = shown = text;
  recording.tab(!recorderEl.hidden);
  if (!recorderEl.hidden) recording.draw();
  requestAnimationFrame(frame);
}

let resizing = 0;
// The panels grow and shrink with what is in them. The stage follows at the start of a frame, as it is blank until it is drawn again.
const measured = new ResizeObserver(() => (grown = DRAWERS.reduce((sum, [d]) => sum + d.offsetHeight, 0) !== taken));
for (const [d] of DRAWERS) measured.observe(d);
// What is only drawn when the size changes is lost with the graphics card, as when a laptop sleeps.
document.addEventListener('webglcontextrestored', () => (grown = true), true);
addEventListener('resize', () => {
  clearTimeout(resizing);
  resizing = window.setTimeout(layout, 80);
});
// Phones drop pages that are out of sight, and anyone can reload by accident. What was set up is there again, in this tab only.
const leave = () => {
  try {
    const others = (Object.keys(made) as ProgramId[]).filter((p) => p !== id).map(arrangement);
    sessionStorage.setItem(LEFT, JSON.stringify([arrangement(), ...others, ...left.values()]));
  } catch { /* Storage is blocked or full, or nothing is up yet. */ }
};
addEventListener('pagehide', leave);
document.addEventListener('visibilitychange', () => document.hidden && leave());
try {
  const handed = handOver();
  for (const a of handed ? [JSON.parse(handed)] : JSON.parse(sessionStorage.getItem(LEFT) ?? '[]')) {
    const was = read(JSON.stringify(a), PROGRAMS);
    // What was made for the other stage would sound different on this one.
    if (was.stage === STAGE_NAME) left.set(was.program, was);
  }
} catch { /* Nothing was left. */ }
const { program: saved } = load('contact', { program: 'grass' });
// Another tab may have chosen something else since.
void choose([...left.keys()][0] ?? (saved in PROGRAMS ? (saved as ProgramId) : 'grass'));
frame();
startCounting();
