import '@fontsource-variable/instrument-sans';
import './style.css';
import { Field } from './grass/field';
import { Scene } from './grass/scene';
import { Sway } from './grass/sway';
import { crossed, Trails, type Point, type Trail } from './grass/trails';
import { aim, pick, RISE, scale } from './grass/view';
import { Wind } from './grass/wind';
import { connectMidi } from './midi';
import { buildPanel } from './panel';
import { Player } from './player';
import { DEFAULT_SETTINGS, loadSettings, POLYPHONY, saveSettings, type Settings } from './settings';
import type { SynthEvent } from './synth/engine';
import { Synth } from './synth/synth';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('field');
const labels = $('labels');
const readout = $('readout');

const settings = loadSettings();
const makeField = () => new Field({ ...settings, climb: Number(settings.climb) });
let field: Field;
try {
  field = makeField();
} catch {
  Object.assign(settings, { key: DEFAULT_SETTINGS.key, scale: DEFAULT_SETTINGS.scale });
  field = makeField();
}

const synth = new Synth(POLYPHONY);
const sway = new Sway();
const scene = new Scene(canvas, sway, matchMedia('(prefers-reduced-motion: reduce)').matches);
const clock = () => performance.now() / 1000;
/** Page time minus audio time. The wind runs on page time, which never pauses or steps. */
let windClock = 0;

const send = (e: SynthEvent) => {
  // Player times are on the page clock; the engine wants audio time.
  if (e.type === 'on' && e.at !== undefined) e.at += synth.time - clock();
  synth.send(e);
};
const player = new Player(field, {
  send,
  onNote(p, strength) {
    if (synth.running && strength > 0.2) scene.shed(p, 1 + Math.round(strength * 3), 2 + 5 * settings.length);
  },
});
const wind = new Wind(field, synth.send);
const trails = new Trails(field, synth.send);

// ---- Settings ----

let wheel = 0;
const pushSound = () => {
  const { tone, motion, space, length, volume, bpm, a4 } = settings;
  synth.send({
    type: 'params',
    values: {
      tone, motion, space, length, volume, bpm, windClock,
      wind: settings.windOn ? settings.wind : 0, bend: wheel + 12 * Math.log2(a4 / 440),
    },
  });
  wind.amount = settings.wind;
  wind.bpm = trails.bpm = bpm;
  player.slide = settings.slide;
};

let marks: HTMLElement[] = [];
function layout() {
  scene.resize(innerWidth, innerHeight);
  scene.plant(field, settings.blades);
  sway.aspect = innerWidth / (innerHeight * RISE);
  marks = field.tufts.map((t) => {
    const m = document.createElement('span');
    m.textContent = t.name;
    m.style.left = `${t.x * 100}%`;
    m.style.bottom = `${aim(t.y) * 100}%`;
    m.style.fontSize = `${Math.max(10, 15 * scale(t.y))}px`;
    m.hidden = settings.names === 'none' || (settings.names === 'key' && !t.tonic);
    if (t.tonic) m.className = 'tonic';
    return m;
  });
  labels.replaceChildren(...marks);
  showTrails();
  $('place').textContent = `${settings.key} ${settings.scale}`;
}

const SHAPES_FIELD: (keyof Settings)[] = ['key', 'scale', 'octave', 'across', 'rows', 'climb', 'blades', 'snap', 'temperament', 'names'];
const syncPanel = buildPanel($('controls'), settings, (k, v) => {
  settings[k] = v;
  changed(SHAPES_FIELD.includes(k));
});

function changed(replant: boolean) {
  saveSettings(settings);
  if (replant) {
    field = makeField();
    player.field = wind.field = field;
    trails.setField(field);
    layout();
  }
  pushSound();
}

$('reset').onclick = () => {
  Object.assign(settings, DEFAULT_SETTINGS);
  syncPanel();
  syncWind();
  changed(true);
};

// ---- Buttons ----

const tune = $<HTMLButtonElement>('tune');
const panel = $('panel');
const openPanel = (open: boolean) => {
  panel.inert = !open;
  panel.classList.toggle('open', open);
  tune.setAttribute('aria-expanded', String(open));
};
openPanel(false);
tune.onclick = () => openPanel(panel.inert);
$('place').onclick = () => openPanel(panel.inert);

const windButton = $<HTMLButtonElement>('wind');
const syncWind = () => windButton.setAttribute('aria-pressed', String(settings.windOn));
syncWind();
windButton.onclick = () => {
  settings.windOn = !settings.windOn;
  if (!settings.windOn) wind.stop();
  syncWind();
  changed(false);
};

const record = $<HTMLButtonElement>('record');
const MAX_TAKE = 20 * 60;
let takeFrom = 0;
synth.onRecording = (on) => {
  record.setAttribute('aria-pressed', String(on));
  record.textContent = on ? 'Stop 0:00' : 'Record';
  takeFrom = clock();
};
record.onclick = async () => {
  if (!synth.recording) {
    if (synth.running) synth.startRecording();
    return;
  }
  const blob = await synth.stopRecording();
  const stamp = new Date().toLocaleString('sv').replace(' ', ' at ').replaceAll(':', '.');
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `Grass ${stamp}.wav` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
};

const midiButton = $<HTMLButtonElement>('midi');
const startMidi = () =>
  connectMidi(
    { player, field: () => field, now: clock, bend: (b) => { wheel = b; pushSound(); } },
    (inputs) => {
      midiButton.hidden = inputs.length > 0;
      $('midi-status').textContent = inputs.length ? `Playing from ${inputs.join(', ')}` : 'No MIDI keyboard found. Plug one in and it will connect by itself.';
    },
  ).catch(() => {
    $('midi-status').textContent = 'The browser blocked MIDI. Allow it for this page in the site settings, then try again.';
  });
if ('requestMIDIAccess' in navigator) midiButton.onclick = () => void startMidi();
else {
  midiButton.hidden = true;
  $('midi-status').textContent = 'This browser has no MIDI support. Chrome, Edge and Firefox do.';
}

// ---- Hands ----

const place = (e: PointerEvent) => pick(e.clientX / innerWidth, 1 - e.clientY / innerHeight);
/** Real pressure only: a mouse reports a constant 0.5. */
const force = (e: PointerEvent) => (e.pointerType === 'pen' ? e.pressure : 0);
/** What each pressing hand is doing: playing a note, drawing a trail, or moving one. */
type Hand = { kind: 'play' } | { kind: 'draw'; points: Point[]; from: number; last: Field['tufts'][number] | null } | { kind: 'move'; trail: Trail; x: number; y: number };
const hands = new Map<number, Hand>();

const trailButton = $<HTMLButtonElement>('trail');
let drawing = false;
const setDrawing = (on: boolean) => {
  drawing = on;
  trailButton.setAttribute('aria-pressed', String(on));
  document.body.classList.toggle('drawing', on);
};
trailButton.onclick = () => setDrawing(!drawing);

const crosses = $('trails');
function showTrails() {
  const open = [...hands.values()].flatMap((h) => (h.kind === 'draw' ? [h.points] : []));
  sway.tread([...trails.list.map((t) => t.points), ...open]);
  crosses.replaceChildren(
    ...trails.list.map((t, i) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: '×', title: 'Remove this trail' });
      b.setAttribute('aria-label', `Remove trail ${i + 1}, ${t.beats} beats`);
      b.style.left = `${t.points[0].x * 100}%`;
      b.style.bottom = `${aim(t.points[0].y) * 100}%`;
      b.onclick = () => trails.remove(t);
      return b;
    }),
  );
}
trails.onChange = showTrails;
const pluck = (tuft: Field['tufts'][number], vel: number) =>
  synth.send({ type: 'on', id: 3e6 + plucks++, kind: 'pluck', pitch: tuft.pitch, vel, timbre: 0.4, x: tuft.x, y: tuft.y });
let plucks = 0;

canvas.onpointerdown = (e) => {
  if (e.button !== 0) return;
  synth.wake();
  canvas.setPointerCapture(e.pointerId);
  const p = place(e);
  const now = clock();
  if (drawing || e.shiftKey) {
    const trail = trails.at(p);
    if (trail) hands.set(e.pointerId, { kind: 'move', trail, ...p });
    else {
      const tuft = field.tuftAt(p.x, p.y);
      hands.set(e.pointerId, { kind: 'draw', points: [{ ...p, t: 0 }], from: now, last: null });
      if (field.distance(tuft, p) < 0.44) pluck(tuft, 0.5);
    }
  } else {
    hands.set(e.pointerId, { kind: 'play' });
    player.press(`hand-${e.pointerId}`, p, force(e), now);
  }
  if (panel.classList.contains('open') && innerWidth < 700) openPanel(false);
};
canvas.onpointermove = (e) => {
  const now = clock();
  const p = place(e);
  const hand = hands.get(e.pointerId);
  if (!hand) {
    if (e.pointerType !== 'touch') player.brush(p, now);
  } else if (hand.kind === 'play') player.drag(`hand-${e.pointerId}`, p, force(e), now);
  else if (hand.kind === 'move') {
    trails.move(hand.trail, p.x - hand.x, p.y - hand.y);
    Object.assign(hand, p);
  } else {
    const last = hand.points[hand.points.length - 1];
    if (field.distance(last, p) < 0.08) return;
    for (const { tuft } of crossed(field, last, p, hand.last)) pluck((hand.last = tuft), 0.45);
    hand.points.push({ ...p, t: now - hand.from });
    showTrails();
  }
};
const lift = (e: PointerEvent) => {
  synth.wake();
  const hand = hands.get(e.pointerId);
  hands.delete(e.pointerId);
  if (hand?.kind === 'play') player.lift(`hand-${e.pointerId}`, clock());
  if (hand?.kind === 'draw') {
    if (!synth.running || !trails.add(hand.points, synth.time)) showTrails();
  }
};
canvas.onpointerup = lift;
canvas.onpointercancel = lift;
canvas.onpointerleave = () => player.leave();
canvas.oncontextmenu = (e) => e.preventDefault();
document.addEventListener('touchend', () => synth.wake(), { passive: true });

// ---- Computer keyboard: its rows are the field's rows ----

const ROWS = ['KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash', 'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote', 'KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight', 'Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal'].map((r) => r.split(' '));
const shift = { col: 0, row: 0 };
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const onControl = (e.target as HTMLElement).matches('input, select, button');
  if (e.code === 'Escape') {
    if (!panel.inert) openPanel(false);
    trails.clear();
    player.silence();
    return;
  }
  if (e.code === 'Space' && !onControl) {
    e.preventDefault();
    synth.wake();
    player.setPedal(true);
    return;
  }
  if ((e.target as HTMLElement).matches('select')) return;
  if (ARROWS[e.code] && !onControl) {
    const [dc, dr] = ARROWS[e.code];
    shift.col = Math.max(0, Math.min(settings.across - 1, shift.col + dc));
    shift.row = Math.max(0, Math.min(settings.rows - 1, shift.row + dr));
    return;
  }
  const row = ROWS.findIndex((r) => r.includes(e.code));
  if (row < 0 || e.repeat) return;
  synth.wake();
  const tuft = field.at(ROWS[row].indexOf(e.code) + shift.col, row + shift.row);
  if (tuft) player.down(`key-${e.code}`, tuft.pitch, e.shiftKey ? 0.9 : 0.6, tuft, clock());
});
addEventListener('keyup', (e) => {
  if (e.code === 'Space') player.setPedal(false);
  player.up(`key-${e.code}`);
});
// Keys and fingers released while the page is out of sight are never reported.
const letGo = () => {
  hands.clear();
  player.release();
  showTrails();
};
addEventListener('blur', letGo);
// After a click, the space bar should sustain, not press the same button again.
document.addEventListener('click', (e) => {
  if (e.detail && !panel.contains(e.target as Node)) (e.target as HTMLElement).closest('button')?.blur();
});

// ---- Running ----

const hint = $('hint');
synth.onState = (running) => {
  document.body.classList.toggle('awake', running);
  record.disabled = !running;
  if (!running) return;
  windClock = clock() - synth.time;
  pushSound();
};
synth.ready.then(
  () => synth.onState(synth.running),
  () => (hint.textContent = 'Sound could not start. Reload the page, or try a current version of Chrome, Safari or Firefox.'),
);

// A timer, not the frame loop, so loops keep time when frames drop. Hidden pages run timers once a second.
setInterval(() => {
  if (!synth.running) return;
  const until = synth.time + (document.hidden ? 1.5 : 0.15);
  trails.tick(synth.time, until);
  if (settings.windOn) wind.tick(synth.time, until, player.notes, player.activity(clock()), windClock);
}, 25);

let seen = new Set<number>();
let last = clock();
let shown = '';
function frame() {
  const now = clock();
  const dt = Math.min(0.25, now - last);
  last = now;

  const fresh = new Set<number>();
  for (const v of synth.voices) {
    fresh.add(v.id);
    // Notes the wind and the trails play have ids above a million; stir the grass as each one arrives.
    if (v.id >= 1e6 && !seen.has(v.id)) {
      sway.flick(v.x, v.y, 3.4);
      scene.shed(v, 1, 3 + 4 * settings.length);
    }
  }
  seen = fresh;
  // Grass under a hand is always lit; the rest is as bright as it is loud.
  const own = synth.running ? player.notes.map((n) => ({ ...n, level: 0.16 })) : [];
  sway.light([...synth.voices, ...own]);
  player.step(dt, now);
  const heads = synth.running ? trails.heads(synth.time - synth.latency).map((h) => ({ ...h, held: false, wake: 0 })) : [];
  sway.update(dt, [...player.touches(now), ...heads]);
  scene.draw(dt, now, settings.windOn ? 0.35 + 0.65 * settings.wind : 0.12);

  if (settings.names !== 'none')
    marks.forEach((m, i) => {
      const lit = sway.glowAt(field.tufts[i].x, field.tufts[i].y).toFixed(1);
      if (m.dataset.lit !== lit) m.style.setProperty('--lit', (m.dataset.lit = lit));
    });
  let text = '';
  if (player.pitch !== null && player.activity(now)) {
    const { name, cents } = field.describe(player.pitch);
    text = `${name}${Math.abs(cents) > 1 ? ` ${cents > 0 ? '+' : '−'}${Math.abs(cents)}` : ''}`;
  }
  if (text !== shown) readout.textContent = shown = text;
  if (synth.recording) {
    const t = Math.floor(now - takeFrom);
    const label = `Stop ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    if (record.textContent !== label) record.textContent = label;
    if (t >= MAX_TAKE) record.click();
  }
  requestAnimationFrame(frame);
}

let resizing = 0;
addEventListener('resize', () => {
  clearTimeout(resizing);
  resizing = window.setTimeout(layout, 80);
});
layout();
pushSound();
frame();
