import { list, num, obj, short, slotted, whole as count } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, STAGE } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { KINDS, SOUNDS, type GearsEvent, type Kind } from './events';
import { chord, columns, sounds, title } from './notes';
import { Scene, type ChainLook, type GearLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { snapped, START } from './start';
import { BAR, MOST, nearest, place, RING_NAMES, RINGS, Train, weight, whole, type Gear } from './train';

const canvas = document.querySelector<HTMLCanvasElement>('#gears canvas')!;
const signsEl = document.getElementById('wheels')!;
const motor = document.getElementById('motor')!;
const kindButton = document.getElementById('kind')!;

/** What a hand has hold of. `down` is where it came down in the window. */
type Hand = { down: { x: number; y: number }; moved: boolean } & (
  | { has: 'nothing' }
  | { has: 'gear'; gear: Gear; from: { x: number; y: number }; was: { x: number; y: number }; snapped?: { ring: number; k: number } }
  | { has: 'pick'; gear: Gear }
  | { has: 'drive' }
);

/** How big a gear is, in units of the stage, and the drive that turns them, which stays where it is. */
const R = narrow ? 54 : 126;
const DRIVE = narrow ? { x: 195, y: 610, r: 40 } : { x: 960, y: 892, r: 86 };
/** Where gears may stand: clear of the edges, of the name and buttons at the top with room for the pick, and of the buttons below. */
const BOUNDS = { left: R + 8, right: STAGE.width - R - 8, top: 1.3 * R + (narrow ? 54 : 46), bottom: STAGE.height - R - (narrow ? 110 : 36) };
/** The sprocket under every gear that the chain goes round. They are all the same size, so every gear turns as the drive does. */
const SPROCKET = 0.42 * R;
const LINK = narrow ? 7 : 14;
/** Rings step in by this much, and their teeth stand this tall, as a share of the gear. As in the shaders. */
const STEP = 0.135;
const DEPTH = 0.085;
const HUB = 0.24;
const tipOf = (ring: number) => 1 - STEP * ring;
/** How near counts as on the pick, in pixels. Fingers need more. */
const NEAR = { mouse: 12, touch: 24 };
/** Pixels a press may wander and still be a tap. */
const TAP = 9;
/** Seconds ahead in which what was sent is left alone when a gear changes. */
const SOON = 0.05;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
/** What each of the engine's sounds is called, in the Sound panel. */
const SOUND_NAMES = ['Kick', 'Snare', 'Hat', 'Clap', 'Rim', 'Shaker', '808', 'Keys', ''];
/** Teeth a new gear has, by what it is: all of them, but a snare has its backbeat and keys one chord a bar. */
const FRESH: Record<Kind, { ring: number; teeth?: number[] }> = {
  kick: { ring: 4 }, snare: { ring: 4, teeth: [1, 3] }, hat: { ring: 2 }, perc: { ring: 0, teeth: [2, 6, 10, 14] }, bass: { ring: 4 }, keys: { ring: 4, teeth: [0] },
};
/** The same drums the General MIDI map puts on these notes, for a pad or a keyboard while a drum is chosen. */
const PADS: Record<number, [Kind, number]> = {
  35: ['kick', 0.3], 36: ['kick', 0.5], 37: ['perc', 0.5], 38: ['snare', 0.5], 39: ['perc', 0.16], 40: ['snare', 0.65], 42: ['hat', 0.5], 44: ['hat', 0.4], 46: ['hat', 0.5], 70: ['perc', 0.84], 82: ['perc', 0.9],
};

/** Gears that turn once a bar. Their teeth are the beat; break some off to write a groove, and move a pick to switch it. */
export function gears(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas);
  const train = new Train();
  const hands = new Map<number, Hand>();

  let bass: Tuning;
  let keys: Tuning;
  const tune = () => {
    const make = (octave: number) => new Tuning({ ...settings, octave });
    try {
      [bass, keys] = [make(1), make(3)];
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      [bass, keys] = [make(1), make(3)];
    }
  };
  /** From the left of where gears can stand to the right, 0..1. Low notes on the left, as everywhere. */
  const across = (x: number) => clamp((x - BOUNDS.left) / (BOUNDS.right - BOUNDS.left));
  const kindOf = (g: Gear) => KINDS[g.kind];
  const voice = (g: Gear) => sounds(kindOf(g), across(g.x), bass, keys);
  const named = (kind: Kind, x: number, notes: boolean) => title(kind, across(x), bass, keys, notes);

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  let ids = 0;
  /** What lately struck hits were, by their number. */
  const made = new Uint8Array(1024);
  let wheel = 0;
  const pushSound = () => {
    const { tone, space, volume, a4, bpm, swing } = settings;
    synth.send({ type: 'params', values: { tone, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
    train.swing = swing;
  };
  const seconds = (beats: number) => (beats * 60) / tempo.bpm;
  /** Sends one sound. With no beat it is now. */
  function send(sound: number, pitch: number, vel: number, length: number, x: number, source = 0, beat?: number) {
    const time = beat === undefined || !synth.running ? 0 : tempo.timeAt(beat);
    made[++ids % made.length] = sound;
    const e: GearsEvent = { type: 'hit', id: ids, time, sound, pitch, vel, length, x, source };
    if (!early()) synth.send(e);
    return ids;
  }
  /** A tooth meets the pick. */
  function strike(g: Gear, k: number, beat: number) {
    const vel = weight(RINGS[g.ring], k);
    for (const { sound, pitch } of voice(g)) send(sound, pitch, vel, seconds(train.gap(g, k)), across(g.x), g.slot + 2, beat);
  }
  /** The click of a tooth breaking off or going back, or of a pick moving to another ring. */
  const tick = (x: number, up = 0) => send(SOUNDS.indexOf('tick'), up, 0.8, 0.1, across(x));
  /**
   * A gear has changed: what it was to play next is taken back, and sent again as it now is. What is due within SOON may
   * already be on its way to the speakers, where it cannot be taken back, so it is left as it was rather than heard twice.
   */
  const redo = (g: Gear) => {
    const after = synth.running ? synth.time + SOON : undefined;
    synth.send({ type: 'cancel', source: g.slot + 2, after });
    train.again(after === undefined ? beatNow() : tempo.beatAt(after), g);
  };

  const timeline = new Timeline(tempo, (pitch, id) => {
    const sound = made[id % made.length];
    return sound === SOUNDS.indexOf('bass') || sound === SOUNDS.indexOf('keys') ? keys.describe(pitch).name : SOUND_NAMES[sound];
  });
  const scope = new Scope<Gear>(synth, timeline, {
    layers: ['Kick', 'Snare and perc', 'Hats', 'Bass and keys', 'Room'],
    values: (s) => [...[s.kick, s.snare, s.hats, s.tonal].map((n) => (n ? `${n} sounding` : 'silent')), `${s.reverb.toFixed(1)} s`],
    other: '', kept: 'Gear',
    wave: '#c9a36a', whole: '#f0d6a2', panel: '#121212', grid: '#262624', bars: '#4a4335', faint: '#a49c8c', text: '#f2eee6',
  });

  // ---- Time ----

  const opened = clock();
  /** The beat that is being heard. Before there is sound, gears turn all the same, silently. */
  const beatNow = () => tempo.beatAt(synth.running ? synth.time : clock() - opened);
  /** The same a little later, when it comes out of the speakers, which is when it is to be seen. */
  const beatHeard = () => (synth.running ? tempo.beatAt(synth.time - synth.latency) : beatNow());
  /** Where the drive stood when it was stopped. */
  let stopped = 0;
  const turnsNow = () => train.turns(settings.turning ? beatHeard() : stopped);
  function run(until: number) {
    if (settings.turning) train.due(tempo.beatAt(until), strike);
  }

  // ---- What is kept ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Gear, HTMLButtonElement>();
  let pointed: Gear | undefined;
  function show() {
    const { gears } = train;
    const soloing = gears.some((g) => g.solo);
    for (const g of gears) {
      const gain = +(soloing ? g.solo : !g.mute);
      gains[g.slot + 2] = gain;
      synth.send({ type: 'level', source: g.slot + 2, level: gain });
    }
    for (const [g, sign] of signs)
      if (!gears.includes(g)) {
        sign.remove();
        signs.delete(g);
        if (pointed === g) pointed = undefined;
      }
    for (const g of gears) {
      let sign = signs.get(g);
      if (!sign) {
        sign = Object.assign(document.createElement('button'), { type: 'button' });
        sign.append(document.createTextNode(''), Object.assign(document.createElement('span'), { textContent: '×' }));
        sign.style.setProperty('--trail', TRAIL_COLOURS[g.slot]);
        sign.onclick = () => takeOff(g);
        sign.onpointerenter = () => (pointed = g);
        sign.onpointerleave = () => (pointed = undefined);
        signs.set(g, sign);
        signsEl.append(sign);
      }
      const name = named(kindOf(g), g.x, settings.names === 'all');
      sign.firstChild!.textContent = `${g.slot + 1} ${name}`;
      sign.title = sign.ariaLabel = `Take off gear ${g.slot + 1}, the ${name.toLowerCase()}`;
    }
    scope.show(gears, null, gains);
  }
  function takeOff(g: Gear) {
    synth.send({ type: 'cancel', source: g.slot + 2 });
    for (const [id, h] of hands) if ((h.has === 'gear' || h.has === 'pick') && h.gear === g) hands.delete(id);
    train.remove(g);
    show();
  }
  scope.onMix = (what, g) => {
    if (!g) return;
    const on = !g[what];
    g.mute = g.solo = false;
    g[what] = on;
    show();
  };
  scope.onPoint = (g) => (pointed = g);

  /** Moves a gear to the nearest place it fits, clear of the others and of the drive, and inside where gears stand. */
  function fit(g: Gear, x: number, y: number) {
    const inside = () => {
      x = Math.max(BOUNDS.left, Math.min(BOUNDS.right, x));
      y = Math.max(BOUNDS.top, Math.min(BOUNDS.bottom, y));
    };
    inside();
    for (let n = 0; n < 16; n++) {
      let pushed = false;
      for (const o of [...train.gears.filter((o) => o !== g), { ...DRIVE, drive: true }]) {
        const least = 'drive' in o ? R + DRIVE.r + 6 : 2 * R + 6;
        const [dx, dy] = [x - o.x, y - o.y];
        const far = Math.hypot(dx, dy);
        if (far >= least) continue;
        const [ux, uy] = far > 0.01 ? [dx / far, dy / far] : [1, 0];
        x += ux * (least - far);
        y += uy * (least - far);
        pushed = true;
      }
      inside();
      if (!pushed) break;
    }
    Object.assign(g, { x, y });
  }
  function add(x: number, y: number, kind: Kind) {
    const { ring, teeth } = FRESH[kind];
    const { g, gone } = train.add(x, y, KINDS.indexOf(kind), ring, RINGS.map((n, i) => (i === ring && teeth ? snapped(teeth, n) : 0)), beatNow());
    if (gone) takeOff(gone);
    fit(g, x, y);
    show();
    return g;
  }

  // ---- Hands ----

  let hover: ReturnType<typeof under>;
  let hoverAt: { x: number; y: number } | undefined;
  let told = { text: '', till: 0 };
  const tell = (text: string) => (told = { text, till: clock() + 1.6 });
  /** The ring under a point on a gear: by how far it is from the axle, and for a finger, the one that plays if it is near. */
  function ringAt(g: Gear, r: number, touch: boolean) {
    const c = (1 - r / R) / STEP;
    if (touch && Math.abs(c - (g.ring + 0.5)) < 0.85) return g.ring;
    return Math.max(0, Math.min(RINGS.length - 1, Math.floor(c)));
  }
  /** The tooth of a ring nearest to a point, as the gear stands now. */
  function toothAt(g: Gear, ring: number, x: number, y: number) {
    const u = (((turnsNow() - Math.atan2(x - g.x, -(y - g.y)) / (2 * Math.PI)) % 1) + 1) % 1;
    return nearest(RINGS[ring], u, train.swing);
  }
  /** What is under a point in the window. How near that is, is how near it looks. */
  function under(e: { clientX: number; clientY: number; pointerType: string }) {
    const { x, y } = even.at(e);
    const { scale } = even.frame();
    const near = NEAR[e.pointerType === 'touch' ? 'touch' : 'mouse'] / scale;
    // The last drawn is on top.
    for (const g of [...train.gears].reverse()) {
      const tip = g.y - (tipOf(g.ring) - DEPTH * 0.4) * R;
      const post = g.y - 1.22 * R;
      const along = Math.max(post, Math.min(tip, y));
      if (Math.hypot(x - g.x, y - along) < near || Math.hypot(x - g.x, y - post) < 0.12 * R + near * 0.5) return { gear: g, part: 'pick' as const };
      const r = Math.hypot(x - g.x, y - g.y);
      if (r > R) continue;
      if (r < HUB * R) return { gear: g, part: 'body' as const };
      const ring = ringAt(g, r, e.pointerType === 'touch');
      return { gear: g, part: 'tooth' as const, ring, k: toothAt(g, ring, x, y) };
    }
    if (Math.hypot(x - DRIVE.x, y - DRIVE.y) < DRIVE.r) return { drive: true as const };
    return undefined;
  }
  const showCursor = () => {
    const h = [...hands.values()].at(-1);
    canvas.dataset.cursor = h ? (h.has === 'pick' ? 'shift' : h.has === 'gear' && h.moved ? 'hold' : h.has === 'nothing' ? 'hold' : 'press') : !hover ? 'place' : 'drive' in hover ? 'drive' : hover.part === 'pick' ? 'pick' : hover.part === 'body' ? 'gear' : 'tooth';
  };
  /** Moves the pick to the ring nearest a point. */
  function shift(g: Gear, x: number, y: number) {
    const r = Math.hypot(x - g.x, y - g.y) / R;
    let ring = 0;
    RINGS.forEach((_, i) => Math.abs(tipOf(i) - DEPTH * 0.4 - r) < Math.abs(tipOf(ring) - DEPTH * 0.4 - r) && (ring = i));
    if (ring === g.ring) return;
    g.ring = ring;
    redo(g);
    tick(g.x, 2);
    tell(RING_NAMES[RINGS[ring]]);
  }
  function snap(g: Gear, ring: number, k: number) {
    const back = train.snap(g, ring, k);
    if (ring === g.ring) redo(g);
    tick(g.x, back ? 3 : -3);
    tell(back ? 'Tooth back' : 'Tooth off');
  }
  function power(on: boolean) {
    if (on === settings.turning) return;
    settings.turning = on;
    if (on) train.restart(stopped, beatNow());
    else {
      stopped = beatNow();
      for (const g of train.gears) synth.send({ type: 'cancel', source: g.slot + 2 });
    }
    save(STORE, settings);
    syncButtons();
  }

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const at = under(e);
    const base = { down: { x: e.clientX, y: e.clientY }, moved: false };
    const { x, y } = even.at(e);
    if (!at) {
      // A new gear is there at once, under the hand, which can still take it somewhere else.
      const g = add(x, y, settings.kind);
      hands.set(e.pointerId, { ...base, has: 'gear', gear: g, from: { x, y }, was: { x: g.x, y: g.y } });
      for (const { sound, pitch } of voice(g)) send(sound, pitch, 0.8, seconds(1), across(g.x));
    } else if ('drive' in at) {
      hands.set(e.pointerId, { ...base, has: 'drive' });
      power(!settings.turning);
      tick(DRIVE.x, settings.turning ? 4 : -4);
      tell(settings.turning ? 'Turning' : 'Stopped');
    } else if (at.part === 'pick') {
      hands.set(e.pointerId, { ...base, has: 'pick', gear: at.gear });
      tick(at.gear.x, 1);
      tell(RING_NAMES[RINGS[at.gear.ring]]);
    } else {
      const h: Hand = { ...base, has: 'gear', gear: at.gear, from: { x, y }, was: { x: at.gear.x, y: at.gear.y } };
      // A press on a ring breaks off the tooth there, or puts it back. If the hand goes on to move the gear, it is as it was.
      if (at.part === 'tooth') {
        snap(at.gear, at.ring, at.k);
        h.snapped = { ring: at.ring, k: at.k };
      } else for (const { sound, pitch } of voice(at.gear)) send(sound, pitch, 0.7, seconds(1), across(at.gear.x));
      hands.set(e.pointerId, h);
    }
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const h = hands.get(e.pointerId);
    const { x, y } = even.at(e);
    if (!h) {
      if (e.pointerType === 'touch') return;
      hover = under(e);
      hoverAt = { x, y };
      return showCursor();
    }
    hoverAt = { x, y };
    h.moved ||= Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP;
    if (!h.moved) return;
    if (h.has === 'pick') shift(h.gear, x, y);
    else if (h.has === 'gear') {
      const g = h.gear;
      if (h.snapped) {
        train.snap(g, h.snapped.ring, h.snapped.k);
        if (h.snapped.ring === g.ring) redo(g);
        h.snapped = undefined;
        told.till = 0;
      }
      const was = voice(g).map((v) => v.sound + v.pitch).join();
      fit(g, h.was.x + x - h.from.x, h.was.y + y - h.from.y);
      // Moved to another note, it plays it, and goes on with it.
      if (voice(g).map((v) => v.sound + v.pitch).join() !== was) {
        redo(g);
        for (const { sound, pitch } of voice(g)) send(sound, pitch, 0.6, seconds(0.5), across(g.x));
        show();
      }
    }
    showCursor();
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    // The system took the touch away, so a gear goes back to where it was.
    if (e.type !== 'pointerup' && h.has === 'gear' && h.moved) {
      fit(h.gear, h.was.x, h.was.y);
      redo(h.gear);
      show();
    }
    if (e.pointerType === 'touch') hover = hoverAt = undefined;
    showCursor();
  };
  canvas.onpointerup = lift;
  canvas.onpointercancel = lift;
  canvas.onpointerleave = () => {
    hover = hoverAt = undefined;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();

  // ---- Keys ----

  /** Notes that keys are holding, and those the pedal is. */
  const held = new Map<string, { ids: number[]; pitch: number; sound: number }>();
  const sustained = new Set<number>();
  let pedal = false;
  const shiftBy = { col: 0, row: 0 };
  const damp = (id: number) => synth.send({ type: 'damp', id });
  const drum = (kind: Kind) => kind !== 'bass' && kind !== 'keys';
  /** Plays sounds at once, held until the key comes up: an 808 or a chord fades then, and a hat closes. */
  function play(key: string, all: { sound: number; pitch: number }[], vel: number, at: number) {
    const ids = all.map(({ sound, pitch }) => send(sound, pitch, vel, 30, at));
    held.set(key, { ids, pitch: all[0].pitch, sound: all[0].sound });
  }
  const note = (kind: 'bass' | 'keys', pitch: number) => [{ sound: SOUNDS.indexOf(kind), pitch }];

  const syncButtons = () => {
    motor.setAttribute('aria-pressed', String(settings.turning));
    kindButton.firstChild!.textContent = settings.kind === 'bass' ? '808' : settings.kind[0].toUpperCase() + settings.kind.slice(1);
    kindButton.dataset.kind = settings.kind;
    shell.renamed();
  };
  motor.onclick = () => power(!settings.turning);
  kindButton.onclick = () => {
    settings.kind = KINDS[(KINDS.indexOf(settings.kind) + 1) % KINDS.length];
    save(STORE, settings);
    syncButtons();
  };
  const empty = () => {
    for (const g of train.gears) synth.send({ type: 'cancel', source: g.slot + 2 });
    train.gears.length = 0;
    hands.clear();
    show();
  };
  document.getElementById('strip')!.onclick = empty;
  /** What there is when it is first opened. */
  const begin = (beat: number) => {
    empty();
    train.origin = Math.floor(beat / BAR) * BAR;
    stopped = beat;
    for (const s of START) {
      const [fx, fy] = narrow ? s.tall : s.wide;
      const { g } = train.add(fx * STAGE.width, fy * STAGE.height, KINDS.indexOf(s.kind), s.ring, RINGS.map((n, i) => (i === s.ring ? snapped(s.teeth, n) : 0)), beat);
      fit(g, g.x, g.y);
    }
    show();
  };
  tune();
  begin(0);

  return {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 1,
    changed(which) {
      if (!which || ['key', 'scale', 'temperament'].includes(which)) tune();
      pushSound();
      // Every tooth still to come may now fall elsewhere, or sound otherwise.
      if (!which || ['key', 'scale', 'temperament', 'swing', 'bpm', 'a4'].includes(which)) train.gears.forEach(redo);
      show();
      syncButtons();
    },
    hint() {
      const text = (press: string) => `${press} a tooth to snap it off. Drag a pick in or out to switch the beat. ${press} the plate for another gear.`;
      return { mouse: text('Click'), touch: text('Tap') };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shiftBy, { col: 0, row: 0 });
      hands.clear();
      begin(beatNow());
    },
    wake() {
      train.skip(beatNow());
      pushSound();
      show();
    },
    layout() {
      scene.resize();
    },
    play: run,
    keys: {
      // While a drum is chosen, pads play the drums General MIDI puts there, and the rest that drum, tuned. Otherwise they play the 808, two octaves down, or the piano.
      note(key, midi, vel) {
        const { kind } = settings;
        const [as, at] = drum(kind) ? (PADS[midi] ?? [kind, clamp((midi - 36) / 60)]) : [kind, 0.5];
        if (drum(as)) return play(key, sounds(as, at, bass, keys), vel, at);
        play(key, kind === 'bass' ? note('bass', bass.tune(midi - 24)) : note('keys', keys.tune(midi)), vel, clamp((midi - 36) / 60));
      },
      // While a drum is chosen, the rows are kick, snare, hat and perc, tuned from left to right. Otherwise the 808's notes, or a chord on each step of the scale.
      place(key, col, row, vel) {
        const { kind } = settings;
        if (drum(kind)) {
          const at = clamp((col + shiftBy.col + 0.5) / 12);
          return play(key, sounds(KINDS[Math.min(3, row + shiftBy.row)], at, bass, keys), vel, at);
        }
        const tuning = kind === 'bass' ? bass : keys;
        const i = Math.max(0, col + shiftBy.col + (row + shiftBy.row) * tuning.size);
        const at = clamp(((i % columns(tuning)) + 0.5) / columns(tuning));
        play(key, kind === 'bass' ? note('bass', tuning.note(i).pitch) : chord(keys, i).flatMap((p) => note('keys', p)), vel, at);
      },
      shift(cols, rows) {
        shiftBy.col = Math.max(0, Math.min(keys.size - 1, shiftBy.col + cols));
        shiftBy.row = Math.max(0, Math.min(3, shiftBy.row + rows));
        return { ...shiftBy };
      },
      up(key) {
        const note = held.get(key);
        if (!note) return;
        held.delete(key);
        for (const id of note.ids) {
          if (pedal) sustained.add(id);
          else damp(id);
        }
      },
      shape() {},
      bend(semitones) {
        wheel = semitones;
        pushSound();
      },
      setPedal(on) {
        pedal = on;
        if (on) return;
        sustained.forEach(damp);
        sustained.clear();
      },
      silence() {
        for (const { ids } of held.values()) ids.forEach(damp);
        sustained.forEach(damp);
        held.clear();
        sustained.clear();
      },
      release(which = () => true) {
        for (const key of [...held.keys()]) if (which(key)) this.up(key);
        if (which('pedal')) this.setPedal(false);
      },
    },
    draw(dt) {
      const turns = turnsNow();
      const swing = train.swing;
      const seen = (g: Gear) => (gains[g.slot + 2] ? 1 : 0.35) * (pointed && pointed !== g ? 0.5 : 1);
      const looks: GearLook[] = [{ x: DRIVE.x, y: DRIVE.y, r: DRIVE.r, kind: 6, turn: turns, ring: 0, flick: 0, there: 1, cut: [0, 0, 0, 0, 0, 0], over: [-1, -1], colour: [0, 0, 0], hand: hover && 'drive' in hover ? 0.5 : 0 }];
      for (const g of train.gears) {
        // The pick springs back from the last tooth that flicked it.
        let flick = 0;
        if (settings.turning && !calm) {
          const teeth = RINGS[g.ring];
          let since = 1;
          let k = 0;
          for (let n = 0; n < teeth; n++) {
            if (!whole(g, g.ring, n)) continue;
            const s = (((turns - place(teeth, n, swing)) % 1) + 1) % 1;
            if (s < since) [since, k] = [s, n];
          }
          const t = seconds(since * BAR);
          flick = Math.exp(-t * 11) * Math.cos(t * 60) * weight(teeth, k);
        }
        const hand = [...hands.values()].find((h) => (h.has === 'gear' || h.has === 'pick') && h.gear === g);
        const on = hover && 'gear' in hover && hover.gear === g ? hover : undefined;
        const over: [number, number] = !hands.size && on?.part === 'tooth' && hoverAt ? [on.ring, toothAt(g, on.ring, hoverAt.x, hoverAt.y)] : [-1, -1];
        looks.push({
          x: g.x, y: g.y, r: R, kind: g.kind, turn: turns, ring: g.ring, flick, there: seen(g), cut: g.snapped, over, colour: TINTS[g.slot],
          hand: hand ? (hand.has === 'pick' ? 3 : 1) : on ? (on.part === 'pick' ? 2 : 0.5) : 0,
        });
      }
      // Each gear is chained to the nearest that is already turning, beginning with the drive.
      const chains: ChainLook[] = [];
      const joined: { x: number; y: number; g?: Gear }[] = [DRIVE];
      const left = [...train.gears];
      const run = turns * 2 * Math.PI * SPROCKET;
      while (left.length) {
        let best = { far: Infinity, i: 0, from: DRIVE as { x: number; y: number; g?: Gear } };
        left.forEach((g, i) => joined.forEach((j) => {
          const far = Math.hypot(g.x - j.x, g.y - j.y);
          if (far < best.far) best = { far, i, from: j };
        }));
        const [g] = left.splice(best.i, 1);
        joined.push({ x: g.x, y: g.y, g });
        chains.push({ ax: best.from.x, ay: best.from.y, bx: g.x, by: g.y, r: SPROCKET, run, there: seen(g), link: LINK });
      }
      scene.draw(dt, swing, looks, chains);

      for (const [g, sign] of signs) {
        const { x, y } = even.shown(g.x, g.y + R + (narrow ? 20 : 26));
        sign.style.translate = `${x.toFixed(1)}px ${(y - 14).toFixed(1)}px`;
        sign.classList.toggle('off', !gains[g.slot + 2]);
      }
    },
    readout(now) {
      if (now < told.till) return told.text;
      const key = [...held.values()].at(-1);
      if (key) return key.sound === SOUNDS.indexOf('bass') || key.sound === SOUNDS.indexOf('keys') ? keys.spell(key.pitch) : SOUND_NAMES[key.sound];
      const h = [...hands.values()].at(-1);
      if (h?.has === 'pick') return RING_NAMES[RINGS[h.gear.ring]];
      if (h?.has === 'gear') return named(kindOf(h.gear), h.gear.x, true);
      if (!hover || !hoverAt) return '';
      if ('drive' in hover) return settings.turning ? 'Stop' : 'Start';
      const g = hover.gear;
      if (hover.part === 'pick') return RING_NAMES[RINGS[g.ring]];
      return `${named(kindOf(g), g.x, true)} · ${RING_NAMES[RINGS[g.ring]].toLowerCase()}`;
    },
    letGo() {
      hands.clear();
      hover = hoverAt = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      power(false);
      synth.send({ type: 'panic' });
      hands.clear();
      showCursor();
    },
    keep: (film) => ({
      kind: settings.kind,
      turning: settings.turning,
      gears: train.gears.map(({ slot, mute, solo, x, y, kind, ring, snapped }) => ({ slot, mute, solo, x: short(x, 2), y: short(y, 2), kind: KINDS[kind], ring, snapped: [...snapped] })),
      // Where in the bar it was, which only matters for going on from this very moment.
      ...(film && { origin: train.origin, stopped }),
    }),
    open(kept) {
      const { kind, turning, gears: saved, origin, stopped: was } = obj(kept);
      this.letGo();
      empty();
      settings.kind = KINDS.find((k) => k === kind) ?? DEFAULTS.kind;
      settings.turning = turning !== false;
      if (typeof origin === 'number') train.origin = num(origin, -1e9, 1e9);
      stopped = num(was, -1e9, 1e9, beatNow());
      for (const { slot, mute, solo, ...s } of slotted(list(saved, MOST))) {
        const at = KINDS.indexOf(KINDS.find((k) => k === s.kind) ?? 'kick');
        const cut = RINGS.map((n, i) => count(Array.isArray(s.snapped) ? s.snapped[i] : 0, 0, 2 ** n - 1));
        const g: Gear = { slot, mute, solo, x: 0, y: 0, kind: at, ring: count(s.ring, 0, RINGS.length - 1), snapped: cut, until: beatNow(), start: train.origin, beats: BAR };
        train.gears.push(g);
        fit(g, num(s.x, 0, STAGE.width, STAGE.width / 2), num(s.y, 0, STAGE.height, STAGE.height / 2));
      }
      train.skip(beatNow());
      syncButtons();
      show();
    },
  };
}
