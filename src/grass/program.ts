import { list, mixed, num, obj, phase, short, slotted, whole } from '../arrangement';
import { calm } from '../device';
import type { Program, Shell } from '../program';
import { load, save } from '../settings';
import { Scope, TRAIL_COLOURS } from '../scope';
import type { SynthEvent } from '../synth/engine';
import { inView, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Field } from './field';
import { Player } from './player';
import { Scene } from './scene';
import { DEFAULTS, GROUPS, STORE, type Settings } from './settings';
import { Sway } from './sway';
import { crossed, Trails, type Point, type Trail } from './trails';
import { aim, pick, RISE, scale } from './view';
import { Wind } from './wind';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const canvas = $<HTMLCanvasElement>('field');
const labels = $('labels');

const SHAPES: (keyof Settings)[] = ['key', 'scale', 'octave', 'across', 'rows', 'climb', 'blades', 'noteNames'];
const RETUNES: (keyof Settings)[] = ['snap', 'temperament'];

/** A field of grass: clumps stand on the notes, hands brush them, trails and wind play on by themselves. */
export function grass(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const makeField = () => new Field({ ...settings, climb: Number(settings.climb) });
  let field: Field;
  try {
    field = makeField();
  } catch {
    Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
    field = makeField();
  }

  const sway = new Sway();
  const scene = new Scene(canvas, sway, calm);
  /** Page time minus audio time. The wind runs on page time, which never pauses or steps. */
  let windClock = 0;

  const send = (e: SynthEvent) => {
    if (!synth.running && (e.type === 'rustle' || (e.type === 'on' && (e.kind === 'pluck' || clock() - shell.woken() > 1)))) return;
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

  const timeline = new Timeline(tempo, (pitch) => field.describe(pitch).name);
  const scope = new Scope<Trail>(synth, timeline, {
    layers: ['Waves', 'Strings', 'Halo', 'Echo', 'Reverb'],
    values: (s) => [
      s.cutoff < 1000 ? `${Math.round(s.cutoff / 10) * 10} Hz` : `${(s.cutoff / 1000).toFixed(1)} kHz`,
      `${s.ring.toFixed(1)} s`,
      `${s.grains} ${s.grains === 1 ? 'grain' : 'grains'}`,
      `${Math.round(s.echo * 1000)} ms`,
      `${s.reverb.toFixed(1)} s`,
    ],
    other: 'Wind', kept: 'Trail',
    wave: '#b9bd8a', whole: '#f0cd74', panel: '#171c10', grid: '#2b3120', bars: '#4a5135', faint: '#9aa07c', text: '#e9e7c9',
  });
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

  let marks: HTMLElement[] = [];
  let width = 1;
  let height = 1;
  function layout() {
    scene.resize(width, height);
    scene.plant(field, settings.blades);
    sway.aspect = width / (height * RISE);
    marks = field.tufts.map((t) => {
      const m = document.createElement('span');
      m.textContent = t.name;
      m.style.left = `${t.x * 100}%`;
      m.style.bottom = `${aim(t.y) * 100}%`;
      m.style.fontSize = `${Math.max(10, 15 * scale(t.y))}px`;
      m.hidden = settings.noteNames === 'none' || (settings.noteNames === 'key' && !t.tonic);
      if (t.tonic) m.className = 'tonic';
      return m;
    });
    labels.replaceChildren(...marks);
    trailsChanged = true;
  }

  function changed(which?: string) {
    const shapes = !which || (SHAPES as string[]).includes(which);
    if (shapes || (RETUNES as string[]).includes(which)) {
      field = makeField();
      player.field = wind.field = field;
      trails.setField(field);
      shift.col = Math.min(shift.col, settings.across - 1);
      shift.row = Math.min(shift.row, settings.rows - 1);
      if (shapes) layout();
    }
    if (!which) syncButtons();
    pushSound();
  }

  // ---- Buttons ----

  const windButton = $<HTMLButtonElement>('wind');
  const trailButton = $<HTMLButtonElement>('trail');
  const hoverButton = $<HTMLButtonElement>('hover');
  const syncButtons = () => {
    windButton.setAttribute('aria-pressed', String(settings.windOn));
    trailButton.setAttribute('aria-pressed', String(settings.trailOn));
    hoverButton.setAttribute('aria-pressed', String(settings.hoverOn));
    shell.renamed();
    showCursor();
  };
  const switched = () => {
    save(STORE, settings);
    syncButtons();
    pushSound();
  };
  const setWind = (on: boolean) => {
    settings.windOn = on;
    if (!on) {
      wind.stop();
      windTrack.mute = windTrack.solo = false;
      synth.send({ type: 'drop', source: 1 });
    }
    mix();
    switched();
  };
  windButton.onclick = () => setWind(!settings.windOn);
  hoverButton.onclick = () => {
    settings.hoverOn = !settings.hoverOn;
    player.leave();
    switched();
  };
  trailButton.onclick = () => {
    settings.trailOn = !settings.trailOn;
    switched();
  };

  // ---- Hands ----

  const place = (e: PointerEvent) => {
    const { x, y } = inView(e);
    return pick(x / view.width, 1 - y / view.height);
  };
  /** Real pressure only: a mouse reports a constant 0.5. */
  const force = (e: PointerEvent) => (e.pointerType === 'pen' ? e.pressure : 0);
  /**
   * What each pressing hand is doing: playing a note, drawing a trail, or moving one.
   * With Trail on, a press starts as a note and holds for as long as it stays put; moving off turns it into a line.
   * A note that was held stays as a trail too, all in one place.
   */
  type Hand = { kind: 'play'; line?: { points: Point[]; from: number } } | { kind: 'draw'; points: Point[]; from: number; held: number; last: Field['tufts'][number] } | { kind: 'move'; trail: Trail; x: number; y: number };
  const hands = new Map<number, Hand>();

  /** How far a press has to move to become a line, in tufts. One that has been held needs more, as fingers are never quite still. */
  const DRAW_AFTER = 0.15;
  const HELD_AFTER = 0.3;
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
    shell.touched();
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
      if (line) {
        line.points.push({ ...p, t: now - line.from });
        const [start] = line.points;
        const into = now - line.from;
        if (field.distance(start, p) > (into > 0.35 ? HELD_AFTER : DRAW_AFTER)) {
          player.up(`hand-${e.pointerId}`);
          hands.set(e.pointerId, { kind: 'draw', ...line, held: into, last: field.tuftAt(start.x, start.y) });
          sway.press(start, p);
          showCursor();
        }
        // Until it sets off, the note stays in tune.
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
    if (hand?.kind === 'play') {
      player.lift(`hand-${e.pointerId}`, clock());
      if (hand.line && synth.running && e.type === 'pointerup') trails.hold(hand.line.points[0], synth.time, clock() - hand.line.from);
    }
    if (hand?.kind === 'draw') {
      // Too short to be a trail, or the system took the touch away: let the grass up again.
      if (!synth.running || e.type !== 'pointerup' || !trails.add(hand.points, synth.time, hand.held)) trailsChanged = true;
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
  addEventListener('keydown', (e) => {
    if (e.key !== 'Shift') return;
    shiftDown = true;
    showCursor();
  });
  addEventListener('keyup', (e) => {
    if (e.key !== 'Shift') return;
    shiftDown = false;
    showCursor();
  });

  let seen = new Set<number>();
  showCursor();

  const program: Program = {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, changed, settles: 3,
    keys: {
      note(key, midi, vel) {
        const pitch = field.tune(midi);
        player.down(key, pitch, vel, field.nearest(pitch), clock());
      },
      place(key, col, row, vel) {
        const tuft = field.at(col + shift.col, row + shift.row);
        if (tuft) player.down(key, tuft.pitch, vel, tuft, clock());
      },
      shift(cols, rows) {
        shift.col = Math.max(0, Math.min(settings.across - 1, shift.col + cols));
        shift.row = Math.max(0, Math.min(settings.rows - 1, shift.row + rows));
        return { ...shift };
      },
      up: (key) => player.up(key),
      shape: (key, change) => player.shape(key, change),
      bend(semitones) {
        wheel = semitones;
        pushSound();
      },
      setPedal: (on) => player.setPedal(on),
      silence: () => player.silence(),
      release: (which) => player.release(which),
    },
    hint: () => ({
      mouse: `${synth.running ? (settings.hoverOn ? 'Move' : 'Press') : `Click to start the sound. Then ${settings.hoverOn ? 'move' : 'press'}`} to play${settings.trailOn ? ', drag to leave a trail' : ''}.`,
      touch: `Touch to play.${settings.trailOn ? ' Drag to leave a trail that keeps playing.' : ''}`,
    }),
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shift, { col: 0, row: 0 });
    },
    wake() {
      windClock = clock() - synth.time;
      pushSound();
      mix();
    },
    layout(w, h) {
      width = w;
      height = h;
      layout();
    },
    play(until) {
      trails.tick(synth.time, until);
      if (settings.windOn) wind.tick(synth.time, until, player.notes, player.activity(clock()), windClock);
    },
    draw(dt, now) {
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
      if (shell.watching())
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

      if (settings.noteNames !== 'none')
        marks.forEach((m, i) => {
          const lit = sway.glowAt(field.tufts[i].x, field.tufts[i].y).toFixed(1);
          if (m.dataset.lit !== lit) m.style.setProperty('--lit', (m.dataset.lit = lit));
        });
    },
    readout(now) {
      if (player.pitch === null || !player.activity(now)) return '';
      return field.spell(player.pitch);
    },
    letGo() {
      for (const pointer of hands.keys()) player.up(`hand-${pointer}`);
      hands.clear();
      shiftDown = false;
      trailsChanged = true;
      showCursor();
    },
    stop() {
      // Hands still down have nothing left to play, draw or move.
      for (const id of hands.keys()) hands.set(id, { kind: 'play' });
      trails.clear();
      trailsChanged = true;
      setWind(false);
      player.silence();
      showCursor();
    },
    keep: () => ({
      trails: trails.list.map(({ slot, mute, solo, points, beats, start, held }) => ({
        slot, mute, solo, beats, start: phase(start, beats), held: short(held, 3), points: points.map(({ x, y, t }) => ({ x: short(x), y: short(y), t: short(t, 3) })),
      })),
      wind: { ...windTrack },
    }),
    open(kept) {
      this.letGo();
      for (const { slot } of trails.list) synth.send({ type: 'drop', source: slot + 2 });
      trails.clear();
      for (const { slot, mute, solo, beats, start, held, points } of slotted(obj(kept).trails)) {
        let last = 0;
        const line = list(points, 20000).map(({ x, y, t }) => ({ x: num(x, 0, 1), y: num(y, 0, 1), t: (last = num(t, last, 600, last)) }));
        if (line.length < 2) continue;
        const loop = whole(beats, 2, 32);
        trails.put({ slot, mute, solo, beats: loop, start: num(start, 0, loop), held: num(held, 0, last), points: line }, synth.time);
      }
      Object.assign(windTrack, mixed(settings.windOn && obj(kept).wind));
      if (!settings.windOn) {
        wind.stop();
        synth.send({ type: 'drop', source: 1 });
      }
      showTrails();
    },
  };
  // Opening nothing takes away all that is kept, and leaves the switches as they are.
  document.getElementById('grass-clear')!.onclick = () => program.open({});
  return program;
}
