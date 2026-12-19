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
import { Scope, TRAIL_COLOURS } from './scope';
import { coarse, DEFAULT_SETTINGS, LATENCY, loadSettings, POLYPHONY, saveSettings, type Settings } from './settings';
import { SOURCES, type SynthEvent } from './synth/engine';
import { Synth } from './synth/synth';
import { Timeline } from './timeline';
import { Tempo } from './tempo';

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

const synth = new Synth(POLYPHONY, LATENCY);
const sway = new Sway();
const scene = new Scene(canvas, sway, matchMedia('(prefers-reduced-motion: reduce)').matches);
const clock = () => performance.now() / 1000;
/** Page time minus audio time. The wind runs on page time, which never pauses or steps. */
let windClock = 0;

/** When a gesture last asked for sound. Until it starts, only the press that is starting it may play. */
let woken = -10;
const send = (e: SynthEvent) => {
  if (!synth.running && (e.type === 'rustle' || (e.type === 'on' && (e.kind === 'pluck' || clock() - woken > 1)))) return;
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
const tempo = new Tempo(settings.bpm);
const wind = new Wind(field, tempo, synth.send);
const trails = new Trails(field, tempo, synth.send);

// ---- Settings ----

let wheel = 0;
/** Where the computer keyboard's lower left key sits in the field. */
const shift = { col: 0, row: 0 };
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
  tempo.set(bpm, synth.time);
  player.slide = settings.drag;
};

const soundButton = $<HTMLButtonElement>('sound');
const drawer = $('scope');
const timeline = new Timeline(tempo, (pitch) => field.describe(pitch).name);
synth.onReport = (time, peaks) => {
  // Kept even while the panel is shut, so opening it shows what was just played.
  timeline.record(time, peaks, synth.voices, trails.list);
  playAhead();
};
const scope = new Scope(drawer, synth, timeline);
// Pointing at a trail's lane lights that trail in the grass.
scope.onPoint = (trail) => (hot = trail);
/** The wind's track, there while the wind is on. */
const windTrack = { mute: false, solo: false };
scope.onMix = (what, trail) => {
  const track = trail ?? windTrack;
  const on = !track[what];
  track.mute = track.solo = false;
  track[what] = on;
  showTrails();
};
/** How loud each source is let through. One that has gone keeps its last value, so if it was muted it stays silent as it goes. */
const gains = Array<number>(SOURCES).fill(1);
/** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
function mix() {
  const soloing = windTrack.solo || trails.list.some((t) => t.solo);
  if (settings.windOn) gains[1] = +(soloing ? windTrack.solo : !windTrack.mute);
  for (const t of trails.list) gains[t.slot + 2] = +(soloing ? t.solo : !t.mute);
  synth.send({ type: 'gains', values: [...gains] });
  scope.show(trails.list, settings.windOn ? windTrack : null, gains);
}
soundButton.onclick = () => {
  drawer.hidden = !drawer.hidden;
  document.body.classList.toggle('watching', !drawer.hidden);
  soundButton.setAttribute('aria-expanded', String(!drawer.hidden));
  synth.watch(!drawer.hidden);
  layout();
};

let marks: HTMLElement[] = [];
/** Height of the field: the page, less the Sound panel when it is open. */
let stage = innerHeight;
function layout() {
  stage = innerHeight - drawer.offsetHeight;
  document.body.style.setProperty('--drawer', `${drawer.offsetHeight}px`);
  scene.resize(innerWidth, stage);
  scene.plant(field, settings.blades);
  sway.aspect = innerWidth / (stage * RISE);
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
  trailsChanged = true;
  $('place').textContent = `${settings.key} ${settings.scale}`;
}

const SHAPES_FIELD: (keyof Settings)[] = ['key', 'scale', 'octave', 'across', 'rows', 'climb', 'blades', 'names'];
const SHAPES_PITCH: (keyof Settings)[] = ['snap', 'temperament'];
const syncPanel = buildPanel($('controls'), settings, (k, v) => {
  settings[k] = v;
  changed(SHAPES_FIELD.includes(k), SHAPES_PITCH.includes(k));
});

function changed(replant: boolean, retune = false) {
  saveSettings(settings);
  if (replant || retune) {
    field = makeField();
    player.field = wind.field = field;
    trails.setField(field);
    shift.col = Math.min(shift.col, settings.across - 1);
    shift.row = Math.min(shift.row, settings.rows - 1);
    if (replant) layout();
  }
  pushSound();
}

$('reset').onclick = () => {
  Object.assign(settings, DEFAULT_SETTINGS);
  Object.assign(shift, { col: 0, row: 0 });
  syncPanel();
  syncButtons();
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
const trailButton = $<HTMLButtonElement>('trail');
const hoverButton = $<HTMLButtonElement>('hover');
const [mouseHint, touchHint] = document.querySelectorAll('#hint span');
const syncButtons = () => {
  mouseHint.textContent = `Click to start the sound. Then ${settings.hoverOn ? 'move' : 'press'} to play${settings.trailOn ? ', drag to leave a trail' : ''}.`;
  touchHint.textContent = `Touch to play.${settings.trailOn ? ' Drag to leave a trail that keeps playing.' : ''}`;
  windButton.setAttribute('aria-pressed', String(settings.windOn));
  trailButton.setAttribute('aria-pressed', String(settings.trailOn));
  hoverButton.setAttribute('aria-pressed', String(settings.hoverOn));
  showCursor();
};
const setWind = (on: boolean) => {
  settings.windOn = on;
  if (!on) {
    wind.stop();
    windTrack.mute = windTrack.solo = false;
    synth.send({ type: 'drop', source: 1 });
  }
  mix();
  syncButtons();
  changed(false);
};
windButton.onclick = () => setWind(!settings.windOn);
hoverButton.onclick = () => {
  settings.hoverOn = !settings.hoverOn;
  player.leave();
  syncButtons();
  changed(false);
};
trailButton.onclick = () => {
  settings.trailOn = !settings.trailOn;
  syncButtons();
  changed(false);
};

const record = $<HTMLButtonElement>('record');
const MAX_TAKE = 20 * 60;
let takeFrom = 0;
synth.onRecording = (on) => {
  record.setAttribute('aria-pressed', String(on));
  record.textContent = on ? 'Stop 0:00' : 'Record';
  takeFrom = synth.time;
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

const place = (e: PointerEvent) => pick(e.clientX / innerWidth, 1 - e.clientY / stage);
/** Real pressure only: a mouse reports a constant 0.5. */
const force = (e: PointerEvent) => (e.pointerType === 'pen' ? e.pressure : 0);
/**
 * What each pressing hand is doing: playing a note, drawing a trail, or moving one.
 * With Trail on, a press starts as a note; moving off at once turns it into a line, and staying put keeps it a note.
 */
type Hand = { kind: 'play'; line?: { points: Point[]; from: number } } | { kind: 'draw'; points: Point[]; from: number; last: Field['tufts'][number] | null } | { kind: 'move'; trail: Trail; x: number; y: number };
const hands = new Map<number, Hand>();

/** How long a press can wait before moving and still become a line, and how far it has to move (in tufts). */
const DRAW_WITHIN = 0.35;
const DRAW_AFTER = 0.15;
/** Shift does whichever Trail is not set to. */
const trailing = () => settings.trailOn !== shiftDown;

// Moving a trail changes it many times between frames; the grass and the buttons catch up once per frame.
let trailsChanged = true;
trails.onChange = () => (trailsChanged = true);
const SVG = 'http://www.w3.org/2000/svg';
/** Each trail's button, its line over the grass, and the dot that runs along it while the Sound panel is open. */
const signs = new Map<Trail, { button: HTMLButtonElement; line: SVGGElement; dot: HTMLElement }>();
function showTrails() {
  trailsChanged = false;
  const open = [...hands.values()].flatMap((h) => (h.kind === 'draw' ? [h.points] : []));
  sway.tread([...trails.list.map((t) => t.points), ...open]);
  for (const [t, { button, line, dot }] of signs)
    if (!trails.list.includes(t)) {
      for (const e of [button, line, dot]) e.remove();
      signs.delete(t);
    }
  mix();
  for (const t of trails.list) {
    let sign = signs.get(t);
    if (!sign) {
      const button = Object.assign(document.createElement('button'), { type: 'button', title: `Remove trail ${t.slot + 1}` });
      button.setAttribute('aria-label', `Remove trail ${t.slot + 1}, ${t.beats} beats`);
      button.append(String(t.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
      button.onclick = () => trails.remove(t);
      const line = document.createElementNS(SVG, 'g');
      // Twice: a pale edge first, so the colour shows on any grass.
      line.append(document.createElementNS(SVG, 'polyline'), document.createElementNS(SVG, 'polyline'));
      const dot = document.createElement('i');
      for (const e of [button, line, dot]) e.style.setProperty('--trail', TRAIL_COLOURS[t.slot]);
      signs.set(t, (sign = { button, line, dot }));
      $('trails').append(dot, button);
      document.getElementById('lines')!.append(line);
    }
    for (const e of [sign.button, sign.line, sign.dot]) e.classList.toggle('off', !gains[t.slot + 2]);
    sign.button.style.left = `${t.points[0].x * 100}%`;
    sign.button.style.bottom = `${aim(t.points[0].y) * 100}%`;
    const path = t.points.map((p) => `${(p.x * 100).toFixed(2)},${((1 - aim(p.y)) * 100).toFixed(2)}`).join(' ');
    for (const l of sign.line.children) l.setAttribute('points', path);
  }
}

/** The trail under the pointer, or in hand. It lights up to show it can be moved. */
let hot: Trail | undefined;
let shiftDown = false;
/** The cursor always says what a press would do, and what it is doing. */
function showCursor() {
  const busy = [...hands.values()][0];
  canvas.dataset.cursor = busy ? (busy.kind === 'draw' ? 'drawing' : 'holding') : trailing() && !hot ? 'draw' : 'grab';
}
const touchedTrail = (p: { x: number; y: number }) => (trailing() ? trails.at(p) : undefined);

canvas.onpointerdown = (e) => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  const p = place(e);
  const now = clock();
  shiftDown = e.shiftKey;
  hot = touchedTrail(p);
  if (hot) hands.set(e.pointerId, { kind: 'move', trail: hot, ...p });
  else {
    hands.set(e.pointerId, { kind: 'play', line: trailing() ? { points: [{ ...p, t: 0 }], from: now } : undefined });
    player.press(`hand-${e.pointerId}`, p, force(e), now);
  }
  showCursor();
  if (panel.classList.contains('open') && innerWidth < 700) openPanel(false);
};
canvas.onpointermove = (e) => {
  const now = clock();
  const p = place(e);
  const hand = hands.get(e.pointerId);
  if (!hand) {
    if (e.pointerType === 'touch') return;
    shiftDown = e.shiftKey;
    hot = touchedTrail(p);
    if (settings.hoverOn) player.brush(p, now);
    showCursor();
  } else if (hand.kind === 'play') {
    const { line } = hand;
    if (line && now - line.from > DRAW_WITHIN) hand.line = undefined;
    else if (line) {
      line.points.push({ ...p, t: now - line.from });
      const [start] = line.points;
      if (field.distance(start, p) > DRAW_AFTER) {
        player.up(`hand-${e.pointerId}`);
        const tuft = field.tuftAt(start.x, start.y);
        hands.set(e.pointerId, { kind: 'draw', ...line, last: field.distance(tuft, start) < 0.44 ? tuft : null });
        sway.press(start, p);
        showCursor();
      }
      // Until it is clear which this is, the note stays in tune.
      player.shape(`hand-${e.pointerId}`, { press: force(e) });
      return;
    }
    player.drag(`hand-${e.pointerId}`, p, force(e), now);
  }
  else if (hand.kind === 'move') {
    trails.move(hand.trail, p.x - hand.x, p.y - hand.y);
    Object.assign(hand, p);
  } else {
    const last = hand.points[hand.points.length - 1];
    if (field.distance(last, p) < 0.08) return;
    for (const { tuft } of crossed(field, last, p, hand.last)) player.pluck((hand.last = tuft), tuft.pitch, 0.45, 0, now);
    hand.points.push({ ...p, t: now - hand.from });
    sway.press(last, p);
  }
};
const lift = (e: PointerEvent) => {
  const hand = hands.get(e.pointerId);
  hands.delete(e.pointerId);
  if (hand?.kind === 'play') player.lift(`hand-${e.pointerId}`, clock());
  if (hand?.kind === 'draw') {
    // Too short to be a trail: let the grass up again.
    if (!synth.running || !trails.add(hand.points, synth.time)) trailsChanged = true;
  }
  if (e.pointerType === 'touch') hot = undefined;
  showCursor();
};
canvas.onpointerup = lift;
canvas.onpointercancel = lift;
canvas.onpointerleave = () => {
  player.leave();
  if (!hands.size) hot = undefined;
};
canvas.oncontextmenu = (e) => e.preventDefault();
// Browsers start sound only from a gesture. Any will do, on any part of the page.
for (const type of ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'])
  document.addEventListener(type, () => {
    woken = clock();
    synth.wake();
  }, { capture: true, passive: true });

// ---- Computer keyboard: its rows are the field's rows ----

const ROWS = ['KeyZ KeyX KeyC KeyV KeyB KeyN KeyM Comma Period Slash', 'KeyA KeyS KeyD KeyF KeyG KeyH KeyJ KeyK KeyL Semicolon Quote', 'KeyQ KeyW KeyE KeyR KeyT KeyY KeyU KeyI KeyO KeyP BracketLeft BracketRight', 'Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Minus Equal'].map((r) => r.split(' '));
let spaceDown = false;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
addEventListener('keydown', (e) => {
  if (e.key === 'Shift') {
    shiftDown = true;
    showCursor();
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const on = (what: string) => (e.target as HTMLElement).matches(what);
  if (e.code === 'Escape') {
    if (!panel.inert) return openPanel(false);
    // Hands still down have nothing left to play, draw or move.
    for (const id of hands.keys()) hands.set(id, { kind: 'play' });
    trails.clear();
    trailsChanged = true;
    setWind(false);
    player.silence();
    showCursor();
    return;
  }
  if (e.code === 'Space' && !on('select, button')) {
    e.preventDefault();
    spaceDown = true;
    player.setPedal(true);
    return;
  }
  if (on('select')) return;
  if (ARROWS[e.code] && !on('input, button')) {
    const [dc, dr] = ARROWS[e.code];
    shift.col = Math.max(0, Math.min(settings.across - 1, shift.col + dc));
    shift.row = Math.max(0, Math.min(settings.rows - 1, shift.row + dr));
    return;
  }
  const row = ROWS.findIndex((r) => r.includes(e.code));
  if (row < 0) return;
  // Firefox opens its search box on / and '.
  e.preventDefault();
  if (e.repeat) return;
  const tuft = field.at(ROWS[row].indexOf(e.code) + shift.col, row + shift.row);
  if (tuft) player.down(`key-${e.code}`, tuft.pitch, e.shiftKey ? 0.9 : 0.6, tuft, clock());
});
addEventListener('keyup', (e) => {
  if (e.key === 'Shift') {
    shiftDown = false;
    showCursor();
  }
  if (e.code === 'Space' && spaceDown) player.setPedal((spaceDown = false));
  player.up(`key-${e.code}`);
});
// Keys and fingers released while the page is out of sight are never reported. MIDI still is.
const letGo = () => {
  hands.clear();
  shiftDown = false;
  player.release((k) => (k === 'pedal' ? spaceDown : !k.startsWith('midi-')));
  spaceDown = false;
  trailsChanged = true;
  showCursor();
};
addEventListener('blur', letGo);
// After choosing from a menu with the mouse, the keys go back to playing.
let byPointer = false;
addEventListener('pointerdown', () => (byPointer = true), true);
addEventListener('keydown', () => (byPointer = false), true);
panel.addEventListener('change', (e) => {
  if (byPointer && (e.target as HTMLElement).matches('select')) canvas.focus({ preventScroll: true });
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
  if (!running) return;
  windClock = clock() - synth.time;
  pushSound();
};
synth.ready.then(
  () => synth.onState(synth.running),
  () => (hint.textContent = 'Sound could not start. Reload the page, or try a current version of Chrome, Safari or Firefox.'),
);

/** Run by the sound engine's reports, every 32 ms: browsers slow timers and frames down in hidden pages, but not these. */
function playAhead() {
  if (!synth.running) return;
  if (synth.recording && synth.time - takeFrom >= MAX_TAKE) record.click();
  const until = synth.time + 0.15;
  trails.tick(synth.time, until);
  if (settings.windOn) wind.tick(synth.time, until, player.notes, player.activity(clock()), windClock);
}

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
      pushSound();
    }
  });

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
  if (hot && !trails.list.includes(hot)) hot = undefined;
  const reach = hot ? hot.points.filter((_, i) => i % 3 === 0).map(({ x, y }) => ({ x, y, level: 0.05 })) : [];
  sway.light([...synth.voices, ...own, ...reach]);
  if (trailsChanged) showTrails();
  player.step(dt, now);
  const heads = synth.running ? trails.heads(synth.time - synth.latency).map((h) => ({ ...h, held: false, wake: 0 })) : [];
  if (!drawer.hidden)
    for (const [t, { dot, line }] of signs) {
      const head = heads.find((h) => h.slot === t.slot);
      dot.hidden = !head;
      line.classList.toggle('hot', t === hot);
      if (head) Object.assign(dot.style, { left: `${head.x * 100}%`, bottom: `${aim(head.y) * 100}%` });
    }
  // A hand drawing a trail lights its line as it goes, just as a drag does.
  const pens = [...hands.values()].flatMap((h) => {
    if (h.kind !== 'draw') return [];
    const [b, a = b] = h.points.slice(-2).reverse();
    const moving = b !== a && now - h.from - b.t < 0.08 ? 1 / Math.max(0.008, b.t - a.t) : 0;
    return [{ x: b.x, y: b.y, vx: (b.x - a.x) * moving, vy: (b.y - a.y) * moving, held: true, wake: 1 }];
  });
  sway.update(dt, [...player.touches(now), ...heads, ...pens]);
  scene.draw(dt, now, settings.windOn ? 0.35 + 0.65 * settings.wind : 0.12);

  if (settings.names !== 'none')
    marks.forEach((m, i) => {
      const lit = sway.glowAt(field.tufts[i].x, field.tufts[i].y).toFixed(1);
      if (m.dataset.lit !== lit) m.style.setProperty('--lit', (m.dataset.lit = lit));
    });
  if (!drawer.hidden) scope.draw(now);
  let text = '';
  if (player.pitch !== null && player.activity(now)) {
    const { name, cents } = field.describe(player.pitch);
    text = `${name}${Math.abs(cents) > 1 ? ` ${cents > 0 ? '+' : '−'}${Math.abs(cents)}` : ''}`;
  }
  if (text !== shown) readout.textContent = shown = text;
  if (synth.recording) {
    const t = Math.floor(synth.time - takeFrom);
    const label = `Stop ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
    if (record.textContent !== label) record.textContent = label;
  }
  requestAnimationFrame(frame);
}

let resizing = 0;
addEventListener('resize', () => {
  clearTimeout(resizing);
  resizing = window.setTimeout(layout, 80);
});
layout();
syncButtons();
pushSound();
frame();
