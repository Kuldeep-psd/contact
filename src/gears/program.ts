import { list, num, obj, short, slotted, whole as count } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, STAGE, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { KINDS, SOUNDS, type GearsEvent, type Kind } from './events';
import { chord, columns, sounds, title } from './notes';
import { Scene, type ChipLook, type GearLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { snapped, START } from './start';
import { BAR, count as counted, MOST, nearest, place, SIZE_NAMES, SIZES, teethOf, Train, weight, whole, type Gear } from './train';

const canvas = document.querySelector<HTMLCanvasElement>('#gears canvas')!;
const signsEl = document.getElementById('wheels')!;
const trayEl = document.getElementById('gear-tray')!;
const motor = document.getElementById('motor')!;

/** What a hand has hold of. `down` is where it came down in the window. */
type Hand = { down: { x: number; y: number }; moved: boolean } & (
  | { has: 'nothing' }
  | { has: 'gear'; gear: Gear; from: { x: number; y: number }; was: { x: number; y: number }; still: boolean; off: boolean }
  | { has: 'teeth'; there: boolean; last: string }
  | { has: 'edge'; gear: Gear; grab: number }
);
type Under = { gear: Gear } & ({ part: 'tooth'; k: number } | { part: 'edge' } | { part: 'body' });

/** The size things are drawn at: the wide stage's, or the phone's. */
const U = narrow ? 0.36 : 1;
/** A gear's radius to the tips of its teeth, by its place in SIZES. */
const RADII = [104, 116, 128, 146, 164, 186, 208].map((r) => r * U);
/** As in the shaders: how deep a tooth is, its half width at the root, the felt on the striker, and its block above the gear. */
const DEPTH = 30 * U;
const ROOT_W = 23 * U;
const FELT = 9 * U;
const BLOCK = 77 * U;
/** Where notes are taken from, left to right: low on the left. */
const SPAN = narrow ? { left: 30, right: 360 } : { left: 120, right: 1800 };
/** The pocket along the bottom that holds the gears still to be put on, and where they lie in it. */
const TRAY = narrow ? { y: 598, gap: 60, r: 16, top: 566, bottom: 642 } : { y: 920, gap: 128, r: 33, top: 874, bottom: 1000 };
const POCKET: [number, number, number, number] = [STAGE.width / 2 - 3 * TRAY.gap - 4, TRAY.top, STAGE.width / 2 + 3 * TRAY.gap + 4, TRAY.bottom];
/** Where gears may stand: clear of the edges, of the name and buttons at the top, and of the pocket below with their names. */
const EDGE = narrow ? { side: 6, top: 58, bottom: TRAY.top - 22 } : { side: 20, top: 30, bottom: TRAY.top - 44 };
/** How near counts as on an edge, in pixels. Fingers need more. */
const NEAR = { mouse: 10, touch: 22 };
/** Pixels a press may wander and still be a tap. */
const TAP = 6;
/** Seconds ahead in which what was sent is left alone when a gear changes. */
const SOON = 0.05;
/** Seconds by which what is seen lags what the hand did: a press is taken where the gear was then. */
const SEEN = 0.03;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => clamp(x) * clamp(x) * (3 - 2 * clamp(x));
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
/** What each of the engine's sounds is called, in the Sound panel. */
const SOUND_NAMES = ['Kick', 'Snare', 'Hat', 'Clap', 'Rim', 'Shaker', '808', 'Keys', ''];
/** What a kind is called. */
const KIND_NAMES: Record<Kind, string> = { kick: 'Kick', snare: 'Snare', hat: 'Hat', perc: 'Perc', bass: '808', keys: 'Keys' };
/** Teeth a new gear has, by what it is: four on the floor, a backbeat, eighths, the offbeats, a bass on the beat, a chord on one and three. */
const FRESH: Record<Kind, { size: number; teeth?: number[] }> = {
  kick: { size: 4 }, snare: { size: 4, teeth: [1, 3] }, hat: { size: 8 }, perc: { size: 8, teeth: [1, 3, 5, 7] }, bass: { size: 4 }, keys: { size: 2 },
};
/** The same drums the General MIDI map puts on these notes, for a pad or a keyboard while a drum is chosen. */
const PADS: Record<number, [Kind, number]> = {
  35: ['kick', 0.3], 36: ['kick', 0.5], 37: ['perc', 0.5], 38: ['snare', 0.5], 39: ['perc', 0.16], 40: ['snare', 0.65], 42: ['hat', 0.5], 44: ['hat', 0.4], 46: ['hat', 0.5], 70: ['perc', 0.84], 82: ['perc', 0.9],
};
/** A resize cursor for each way out from the axle. */
const RESIZE = ['ns', 'nesw', 'ew', 'nwse'];

/** How a gear moves on the screen, apart from what it plays. */
interface Motion {
  /** Turns it is behind the drive, while held or just let go; and how fast it still turns, as a share of the drive. */
  lag: number;
  speed: number;
  /** Catching up once let go: from how far behind, between two beats. */
  catching?: { from: number; to: number; begin: number; end: number };
  /** Its radius as drawn, which springs to its size, and how fast it is moving. */
  r: number;
  rv: number;
  /** A tooth growing back, and when it began to. */
  grow: number;
  grew: number;
  /** How far round it was last drawn. */
  turn: number;
}
/** A tooth that has snapped off and is falling. */
interface Chip { x: number; y: number; vx: number; vy: number; angle: number; spin: number; kind: number; born: number }

/** Gears that turn once a bar. Every tooth that passes the striker plays; snap teeth off to write a groove, and size a gear to change its beat. */
export function gears(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas, U, POCKET);
  const train = new Train();
  const hands = new Map<number, Hand>();
  const motions = new Map<Gear, Motion>();
  const motion = (g: Gear) => {
    let m = motions.get(g);
    if (!m) motions.set(g, (m = { lag: 0, speed: 1, r: RADII[g.size], rv: 0, grow: -1, grew: 0, turn: 0 }));
    return m;
  };
  const chips: Chip[] = [];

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
  const across = (x: number) => clamp((x - SPAN.left) / (SPAN.right - SPAN.left));
  const kindOf = (g: Gear) => KINDS[g.kind];
  const voice = (g: Gear) => sounds(kindOf(g), across(g.x), bass, keys);
  const named = (kind: Kind, x: number, notes: boolean) => title(kind, across(x), bass, keys, notes);
  const sized = (g: Gear) => `${teethOf(g)} teeth · ${SIZE_NAMES[teethOf(g)]}`;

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
  /** A tooth meets the striker. */
  function strike(g: Gear, k: number, beat: number) {
    const vel = weight(teethOf(g), k);
    for (const { sound, pitch } of voice(g)) send(sound, pitch, vel, seconds(train.gap(g, k)), across(g.x), g.slot + 2, beat);
  }
  /** The click of a tooth breaking off or going back, or of a gear finding its next size. */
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
        motions.delete(g);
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
      sign.firstChild!.textContent = name;
      sign.title = sign.ariaLabel = `Take off gear ${g.slot + 1}, the ${name.toLowerCase()}`;
    }
    scope.show(gears, null, gains);
  }
  function takeOff(g: Gear) {
    synth.send({ type: 'cancel', source: g.slot + 2 });
    for (const [id, h] of hands) if ((h.has === 'gear' || h.has === 'edge') && h.gear === g) hands.delete(id);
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

  /** What a gear takes up: its wheel, and the striker above it. */
  const shape = (x: number, y: number, r: number) => [
    { x, y, r: r + 26 * U },
    { x, y: y - r - BLOCK * 0.62, r: 34 * U },
  ];
  /** Moves a gear to the nearest place it fits, clear of the others and of the edges. */
  function fit(g: Gear, x: number, y: number) {
    const r = RADII[g.size];
    const inside = () => {
      x = Math.max(EDGE.side + r, Math.min(STAGE.width - EDGE.side - r, x));
      y = Math.max(EDGE.top + r + BLOCK + 12 * U, Math.min(EDGE.bottom - r, y));
    };
    inside();
    for (let n = 0; n < 24; n++) {
      let pushed = false;
      for (const o of train.gears) {
        if (o === g) continue;
        for (const a of shape(x, y, r))
          for (const b of shape(o.x, o.y, RADII[o.size])) {
            const least = a.r + b.r;
            const [dx, dy] = [a.x - b.x, a.y - b.y];
            const far = Math.hypot(dx, dy);
            if (far >= least) continue;
            const [ux, uy] = far > 0.01 ? [dx / far, dy / far] : [1, 0];
            x += ux * (least - far);
            y += uy * (least - far);
            pushed = true;
          }
      }
      inside();
      if (!pushed) break;
    }
    Object.assign(g, { x, y });
  }
  function add(x: number, y: number, kind: Kind) {
    const { size, teeth } = FRESH[kind];
    const { g, gone } = train.add(x, y, KINDS.indexOf(kind), size, teeth ? snapped(teeth, size) : 0, beatNow());
    if (gone) takeOff(gone);
    fit(g, x, y);
    motion(g).r = RADII[g.size] * (calm ? 1 : 0.6);
    show();
    return g;
  }

  // ---- Holding a gear still ----

  /** A hand holds a gear: it lets go of the drive, slows to a stop and is silent. */
  function hold(g: Gear) {
    train.clutch(g, true, beatNow());
    motion(g).catching = undefined;
    redo(g);
  }
  /** Let go, it takes the drive again: at once, or on the next beat with a moment to catch up, turning to where it should be. */
  function engage(g: Gear, now: boolean) {
    const m = motion(g);
    const heard = beatHeard();
    const back = now ? beatNow() : train.clutch(g, false, beatNow() + 0.35);
    if (now) Object.assign(g, { held: false, back });
    train.again(beatNow(), g);
    const from = m.lag;
    const to = Math.round(from);
    m.speed = 1;
    m.catching = Math.abs(from - to) < 1e-4 ? undefined : { from, to, begin: heard, end: now ? heard + 0.4 : Math.max(back, heard + 0.1) };
    if (!m.catching) m.lag = 0;
  }

  // ---- Hands ----

  let hover: Under | undefined;
  let hoverAt: { x: number; y: number } | undefined;
  /** Over the tray: which kind. */
  let trayHover: Kind | undefined;
  /** A kind chosen in the tray, to be put where the plate is next pressed. */
  let chosen: Kind | undefined;
  /** A kind being carried from the tray, and where it is. */
  let carrying: { kind: Kind; x: number; y: number; on: boolean } | undefined;
  /** The tooth last lit under the hand, and when: a press just after is taken to mean it, though it has moved on a little. */
  let lit: { gear: Gear; k: number; at: number } | undefined;
  let told = { text: '', till: 0 };
  const tell = (text: string) => (told = { text, till: clock() + 1.4 });

  /** How far round a gear is, as it was last seen. */
  const turnOf = (g: Gear) => motion(g).turn - (settings.turning && !g.held ? SEEN / seconds(BAR) : 0);
  /** Which tooth is at a point, by its angle as the gear stands, and how far along the rim from it the point is. */
  function toothAt(g: Gear, x: number, y: number) {
    const u = (((turnOf(g) - Math.atan2(x - g.x, -(y - g.y)) / (2 * Math.PI)) % 1) + 1) % 1;
    const n = teethOf(g);
    const k = nearest(n, u, train.swing);
    const off = Math.abs(((place(n, k, train.swing) - u + 1.5) % 1) - 0.5);
    return { k, off: off * 2 * Math.PI * Math.hypot(x - g.x, y - g.y) };
  }
  /** What is under a point on the stage. How near that is, is how near it looks. */
  function under(x: number, y: number, touch: boolean): Under | undefined {
    const near = NEAR[touch ? 'touch' : 'mouse'] / even.frame().scale;
    // The last drawn is on top.
    for (const g of [...train.gears].reverse()) {
      const R = motion(g).r;
      const r = Math.hypot(x - g.x, y - g.y);
      if (r > R + near + 8 * U) continue;
      if (r > R + 1.5 * U) return { gear: g, part: 'edge' };
      if (r > R - DEPTH - 13 * U) {
        const { k, off } = toothAt(g, x, y);
        // A tooth is easy to hit, as it is moving: anywhere half way to the next, or well clear of it on a gear with few.
        if (off < Math.max(ROOT_W * 2.4, near + ROOT_W)) return { gear: g, part: 'tooth', k };
      }
      return { gear: g, part: 'body' };
    }
    return undefined;
  }
  const onPocket = (x: number, y: number) => x > POCKET[0] - 20 && x < POCKET[2] + 20 && y > POCKET[1] - 10;
  /** Whether a point in the window is off the plate, where a gear let go of is taken off. */
  const offPlate = (e: { clientX: number; clientY: number }) => {
    const [x, y] = [e.clientX - view.left, e.clientY - view.top];
    const { x: sx, y: sy } = even.at(e);
    return x < 8 || y < 8 || x > view.width - 8 || y > view.height - 8 || onPocket(sx, sy);
  };
  function showCursor() {
    const h = [...hands.values()].at(-1);
    let cursor = 'plate';
    if (h) cursor = h.has === 'edge' ? resizeAt(h.gear) : h.has === 'teeth' ? 'tooth' : h.has === 'gear' ? (h.off ? 'off' : 'hold') : 'plate';
    else if (hover) cursor = hover.part === 'edge' ? resizeAt(hover.gear) : hover.part === 'tooth' ? 'tooth' : 'gear';
    else if (chosen) cursor = 'place';
    canvas.dataset.cursor = cursor;
  }
  /** The resize cursor that points out from a gear's axle to where the hand is. */
  function resizeAt(g: Gear) {
    if (!hoverAt) return 'ew';
    const a = Math.atan2(hoverAt.y - g.y, hoverAt.x - g.x);
    return RESIZE[(Math.round(((a / Math.PI) * 4 + 8) % 4) + 2) % 4];
  }

  /** A tooth snapped off or put back, heard and seen. */
  function toothChanged(g: Gear, k: number) {
    const there = whole(g, k);
    if (!g.held) redo(g);
    tick(g.x, there ? 3 : -3);
    const m = motion(g);
    if (there) [m.grow, m.grew] = [k, clock()];
    else {
      if (m.grow === k) m.grow = -1;
      const a = (turnOf(g) - place(teethOf(g), k, train.swing)) * 2 * Math.PI;
      const [ox, oy] = [Math.sin(a), -Math.cos(a)];
      const r = m.r - DEPTH * 0.35;
      chips.push({ x: g.x + ox * r, y: g.y + oy * r, vx: ox * 90 * U + (Math.random() - 0.5) * 40 * U, vy: oy * 90 * U - 60 * U, angle: -a, spin: (Math.random() - 0.5) * 12, kind: g.kind, born: clock() });
      if (chips.length > 16) chips.shift();
    }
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
  const prefer = (kind: Kind) => {
    if (settings.kind === kind) return;
    settings.kind = kind;
    save(STORE, settings);
  };

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = even.at(e);
    hoverAt = { x, y };
    const at = under(x, y, e.pointerType === 'touch');
    const base = { down: { x: e.clientX, y: e.clientY }, moved: false };
    if (!at) {
      if (chosen) {
        // A gear chosen in the tray goes where the plate is pressed, and can be taken on from there.
        const g = add(x, y, chosen);
        hands.set(e.pointerId, { ...base, has: 'gear', gear: g, from: { x, y }, was: { x: g.x, y: g.y }, still: false, off: false });
        tell(`${named(chosen, g.x, true)} · ${sized(g)}`);
        choose(undefined);
      } else hands.set(e.pointerId, { ...base, has: 'nothing' });
    } else {
      prefer(kindOf(at.gear));
      if (at.part === 'tooth') {
        if (lit?.gear === at.gear && clock() - lit.at < 0.15) at.k = lit.k;
        const there = !whole(at.gear, at.k);
        train.set(at.gear, at.k, there);
        toothChanged(at.gear, at.k);
        hands.set(e.pointerId, { ...base, has: 'teeth', there, last: `${at.gear.slot}:${at.k}` });
      } else if (at.part === 'edge') {
        const grab = Math.hypot(x - at.gear.x, y - at.gear.y) - RADII[at.gear.size];
        hands.set(e.pointerId, { ...base, has: 'edge', gear: at.gear, grab });
        tell(`${named(kindOf(at.gear), at.gear.x, true)} · ${sized(at.gear)}`);
      } else {
        // Held still, it lets go of the drive. Moved, it is carried, and plays on.
        if (settings.turning) hold(at.gear);
        hands.set(e.pointerId, { ...base, has: 'gear', gear: at.gear, from: { x, y }, was: { x: at.gear.x, y: at.gear.y }, still: settings.turning, off: false });
      }
    }
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const h = hands.get(e.pointerId);
    const { x, y } = even.at(e);
    hoverAt = { x, y };
    if (!h) {
      if (e.pointerType === 'touch') return;
      hover = under(x, y, false);
      return showCursor();
    }
    h.moved ||= Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP;
    if (h.has === 'teeth') {
      // One stroke snaps off, or puts back, every tooth it crosses, as the first.
      const at = under(x, y, e.pointerType === 'touch');
      if (at?.part === 'tooth' && `${at.gear.slot}:${at.k}` !== h.last) {
        h.last = `${at.gear.slot}:${at.k}`;
        if (train.set(at.gear, at.k, h.there)) toothChanged(at.gear, at.k);
      }
    } else if (h.has === 'edge') {
      const g = h.gear;
      const want = Math.hypot(x - g.x, y - g.y) - h.grab;
      let size = 0;
      RADII.forEach((r, i) => Math.abs(r - want) < Math.abs(RADII[size] - want) && (size = i));
      if (size !== g.size) {
        train.resize(g, size);
        redo(g);
        tick(g.x, size > g.size ? 2 : -2);
        tell(`${named(kindOf(g), g.x, true)} · ${sized(g)}`);
      }
    } else if (h.has === 'gear' && h.moved) {
      const g = h.gear;
      if (h.still) {
        h.still = false;
        engage(g, true);
      }
      told.till = 0;
      h.off = offPlate(e);
      if (h.off) Object.assign(g, { x: h.was.x + x - h.from.x, y: h.was.y + y - h.from.y });
      else {
        const was = voice(g).map((v) => v.sound + v.pitch).join();
        fit(g, h.was.x + x - h.from.x, h.was.y + y - h.from.y);
        // Moved to another note, it plays it, and goes on with it.
        if (voice(g).map((v) => v.sound + v.pitch).join() !== was) {
          redo(g);
          for (const { sound, pitch } of voice(g)) send(sound, pitch, 0.6, seconds(0.5), across(g.x));
          show();
        }
      }
    }
    showCursor();
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    if (h.has === 'gear') {
      const g = h.gear;
      if (h.still) engage(g, false);
      // The system took the touch away, so a gear goes back to where it was.
      if (e.type !== 'pointerup' && h.moved) fit(g, h.was.x, h.was.y);
      else if (h.off) {
        takeOff(g);
        tell(`${KIND_NAMES[kindOf(g)]} taken off`);
      } else if (h.moved) fit(g, g.x, g.y);
      if (h.moved) {
        redo(g);
        show();
      }
    } else if (h.has === 'edge') {
      fit(h.gear, h.gear.x, h.gear.y);
      show();
    }
    if (e.pointerType === 'touch') hover = hoverAt = undefined;
    else hover = hoverAt && under(hoverAt.x, hoverAt.y, false);
    showCursor();
  };
  canvas.onpointerup = lift;
  canvas.onpointercancel = lift;
  canvas.onpointerleave = () => {
    if (!hands.size) hover = hoverAt = undefined;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();

  // ---- The tray ----

  const trayButtons = new Map<Kind, HTMLButtonElement>();
  const trayAt = (i: number) => ({ x: STAGE.width / 2 + (i - 2.5) * TRAY.gap, y: TRAY.y });
  function choose(kind: Kind | undefined) {
    chosen = kind;
    for (const [k, b] of trayButtons) b.ariaPressed = String(k === kind);
    if (kind) prefer(kind);
    showCursor();
  }
  /** Somewhere free near the middle, for a gear put on from the keyboard. */
  const free = () => ({ x: STAGE.width / 2, y: (EDGE.top + EDGE.bottom) / 2 + BLOCK / 2 });
  for (const kind of KINDS) {
    const b = Object.assign(document.createElement('button'), { type: 'button', title: `Drag a ${KIND_NAMES[kind].toLowerCase()} gear onto the plate, or click it and then the plate` });
    b.ariaPressed = 'false';
    b.append(Object.assign(document.createElement('span'), { textContent: KIND_NAMES[kind] }));
    let drag: { x: number; y: number; moved: boolean } | undefined;
    let dragged = false;
    b.onpointerenter = () => (trayHover = kind);
    b.onpointerleave = () => trayHover === kind && (trayHover = undefined);
    b.onpointerdown = (e) => {
      if (e.button !== 0) return;
      b.setPointerCapture(e.pointerId);
      drag = { x: e.clientX, y: e.clientY, moved: false };
      dragged = false;
    };
    b.onpointermove = (e) => {
      if (!drag) return;
      drag.moved ||= Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > TAP;
      if (!drag.moved) return;
      const { x, y } = even.at(e);
      carrying = { kind, x, y, on: !offPlate(e) };
      b.classList.add('carried');
    };
    const end = (e: PointerEvent) => {
      const was = drag;
      drag = undefined;
      b.classList.remove('carried');
      const c = carrying;
      carrying = undefined;
      dragged = !!was?.moved;
      if (!was?.moved || e.type !== 'pointerup' || !c?.on) return;
      const g = add(c.x, c.y, kind);
      prefer(kind);
      tell(`${named(kind, g.x, true)} · ${sized(g)}`);
      shell.touched();
    };
    b.onpointerup = end;
    b.onpointercancel = end;
    b.onclick = (e) => {
      if (dragged) return void (dragged = false);
      // From the keyboard there is no plate to press, so it goes on at once.
      if (!e.detail) {
        const { x, y } = free();
        add(x, y, kind);
        prefer(kind);
        return shell.touched();
      }
      choose(chosen === kind ? undefined : kind);
      if (chosen) tell(`Click the plate to put the ${KIND_NAMES[kind].toLowerCase()} there`);
    };
    trayButtons.set(kind, b);
    trayEl.append(b);
  }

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
    shell.renamed();
  };
  motor.onclick = () => power(!settings.turning);
  const empty = () => {
    for (const g of train.gears) synth.send({ type: 'cancel', source: g.slot + 2 });
    train.gears.length = 0;
    hands.clear();
    chips.length = 0;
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
      const { g } = train.add(fx * STAGE.width, fy * STAGE.height, KINDS.indexOf(s.kind), s.size, snapped(s.teeth, s.size), beat);
      fit(g, g.x, g.y);
    }
    show();
  };
  tune();
  begin(0);

  // ---- Drawing ----

  let lastTurns = turnsNow();
  let lastClock = clock();
  /** The striker, pushed aside by the tooth coming and ringing after the one gone, and how brightly that one shines. */
  function struck(g: Gear, turn: number, r: number) {
    const n = teethOf(g);
    let [since, next, k] = [1, 1, -1];
    for (let i = 0; i < n; i++) {
      if (!whole(g, i)) continue;
      const p = place(n, i, train.swing);
      const s = (((turn - p) % 1) + 1) % 1;
      if (s < since) [since, k] = [s, i];
      next = Math.min(next, (((p - turn) % 1) + 1) % 1);
    }
    if (k < 0 || !settings.turning || g.held || motion(g).catching) return { bend: 0, flash: 0, k: -1 };
    // The felt rests between teeth: one coming shoves it along until it slips off the top, which is the hit.
    const contact = ROOT_W * 0.9 + FELT;
    const ahead = next * 2 * Math.PI * (r - DEPTH);
    const push = ahead < contact ? (contact - ahead) * 0.85 : 0;
    const t = seconds(since * BAR);
    const w = weight(n, k);
    const ring = contact * 0.85 * w * Math.exp(-t * 14) * Math.cos(t * 58);
    return { bend: calm ? 0 : push + ring, flash: Math.exp(-t * 6) * w, k };
  }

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
      const text = (press: string) => `Each tooth that passes the striker plays. ${press} a tooth to snap it off. Drag a gear's edge to change its rhythm.`;
      return { mouse: text('Click'), touch: text('Tap') };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shiftBy, { col: 0, row: 0 });
      hands.clear();
      choose(undefined);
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
      const now = clock();
      const step = Math.min(0.1, Math.max(0, now - lastClock));
      lastClock = now;
      const turns = turnsNow();
      const moved = Math.max(0, turns - lastTurns);
      lastTurns = turns;
      const heard = beatHeard();
      const looks: GearLook[] = [];
      const seen = (g: Gear) => (gains[g.slot + 2] ? 1 : 0.4) * (pointed && pointed !== g ? 0.55 : 1);
      const touching = (g: Gear) => [...hands.values()].find((h) => (h.has === 'gear' || h.has === 'edge') && h.gear === g);
      for (const g of train.gears) {
        const m = motion(g);
        // Held, it slows to a stop and falls behind the drive. Let go, it catches up by the beat it comes back on.
        if (g.held) {
          m.speed *= Math.exp(-step * (calm ? 60 : 9));
          m.lag += (1 - m.speed) * moved;
        } else if (m.catching) {
          const { from, to, begin, end } = m.catching;
          const f = smooth((heard - begin) / Math.max(1e-3, end - begin));
          m.lag = from + (to - from) * f;
          if (f >= 1) [m.lag, m.catching] = [0, undefined];
        }
        // Its size springs to the next one, just past it and back.
        const R = RADII[g.size];
        if (calm) m.r = R;
        else {
          m.rv += ((R - m.r) * 520 - m.rv * 26) * step;
          m.r += m.rv * step;
        }
        m.turn = turns - m.lag;
        const h = touching(g);
        const on = !hands.size && hover?.gear === g ? hover : undefined;
        const over = on?.part === 'tooth' && hoverAt ? under(hoverAt.x, hoverAt.y, false) : undefined;
        if (over?.part === 'tooth' && over.gear === g) lit = { gear: g, k: over.k, at: now };
        const hit = struck(g, m.turn, m.r);
        const age = now - m.grew;
        if (m.grow >= 0 && age > 0.4) m.grow = -1;
        let ring = 0;
        if (h?.has === 'edge' && hoverAt) ring = Math.max(RADII[0] * 0.6, Math.hypot(hoverAt.x - g.x, hoverAt.y - g.y) - h.grab);
        else if (on?.part === 'edge') ring = m.r + 7 * U;
        const off = h?.has === 'gear' && h.off;
        looks.push({
          x: g.x, y: g.y, r: m.r, kind: g.kind, turn: m.turn, teeth: teethOf(g), bend: hit.bend, there: seen(g) * (off ? 0.45 : 1),
          cut: g.snapped[g.size], over: over?.part === 'tooth' && over.gear === g ? over.k : -1, ring, hand: h ? 2 : on ? 1 : 0, colour: TINTS[g.slot],
          flash: calm ? 0 : hit.flash, struck: hit.k, grow: m.grow, age, unit: U, style: 0, lift: h?.has === 'gear' && h.moved ? 1 : g.held ? 0.35 : 0,
        });
      }
      // The pocket, with a gear of each kind lying in it.
      KINDS.forEach((kind, i) => {
        const { x, y } = trayAt(i);
        const { size, teeth } = FRESH[kind];
        const lit = trayHover === kind || chosen === kind || carrying?.kind === kind;
        looks.push({
          x, y, r: TRAY.r * (lit ? 1.06 : 1), kind: i, turn: 0, teeth: size, bend: 0, there: carrying?.kind === kind ? 0.5 : 1,
          cut: teeth ? snapped(teeth, size) : 0, over: -1, ring: 0, hand: lit ? 2 : 0, colour: [0, 0, 0], flash: 0, struck: -1, grow: -1, age: 0,
          unit: (narrow ? 0.15 : 0.3) * (lit ? 1.06 : 1), style: 1, lift: 0,
        });
      });
      // A gear being brought from the tray, or that the plate would take where the hand is.
      const ghost = carrying ?? (chosen && !hands.size && hoverAt && !hover && !onPocket(hoverAt.x, hoverAt.y) ? { kind: chosen, ...hoverAt, on: true } : undefined);
      if (ghost) {
        const { size, teeth } = FRESH[ghost.kind];
        looks.push({
          x: ghost.x, y: ghost.y, r: RADII[SIZES.indexOf(size)], kind: KINDS.indexOf(ghost.kind), turn: turns, teeth: size, bend: 0, there: ghost.on ? 1 : 0.4,
          cut: teeth ? snapped(teeth, size) : 0, over: -1, ring: 0, hand: 0, colour: TINTS[0], flash: 0, struck: -1, grow: -1, age: 0, unit: U, style: 2, lift: 1,
        });
      }
      // Teeth that snapped off fly a little way and fade.
      const fallen: ChipLook[] = [];
      for (let i = chips.length - 1; i >= 0; i--) {
        const c = chips[i];
        const age = now - c.born;
        if (age > 0.7) {
          chips.splice(i, 1);
          continue;
        }
        if (!calm) {
          c.vy += 900 * U * step;
          c.x += c.vx * step;
          c.y += c.vy * step;
          c.angle += c.spin * step;
        }
        fallen.push({ x: c.x, y: c.y, angle: c.angle, unit: U * (1 - 0.25 * age), kind: c.kind, there: 1 - smooth((age - 0.3) / 0.4) });
      }
      scene.draw(dt, train.swing, looks, fallen);

      for (const [g, sign] of signs) {
        const { x, y } = even.shown(g.x, g.y + motion(g).r + 14 * U);
        sign.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
        sign.classList.toggle('off', !gains[g.slot + 2]);
      }
      const { scale } = even.frame();
      KINDS.forEach((kind, i) => {
        const b = trayButtons.get(kind)!;
        const { x, y } = even.shown(trayAt(i).x, trayAt(i).y);
        b.style.translate = `${(x - (TRAY.gap / 2) * scale).toFixed(1)}px ${(y - (TRAY.r + 12) * scale).toFixed(1)}px`;
        b.style.width = `${(TRAY.gap * scale).toFixed(1)}px`;
        b.style.height = `${((TRAY.bottom - TRAY.y + TRAY.r + 12) * scale).toFixed(1)}px`;
      });
    },
    readout(now) {
      if (now < told.till) return told.text;
      const key = [...held.values()].at(-1);
      if (key) return key.sound === SOUNDS.indexOf('bass') || key.sound === SOUNDS.indexOf('keys') ? keys.spell(key.pitch) : SOUND_NAMES[key.sound];
      const h = [...hands.values()].at(-1);
      if (carrying) return carrying.on ? `Let go to put the ${KIND_NAMES[carrying.kind].toLowerCase()} here` : 'Bring it onto the plate';
      if (h?.has === 'edge') return `${named(kindOf(h.gear), h.gear.x, true)} · ${sized(h.gear)}`;
      if (h?.has === 'gear') {
        const g = h.gear;
        if (h.off) return 'Let go to take it off';
        if (h.still) return `${named(kindOf(g), g.x, true)} held · let go to bring it back in`;
        return named(kindOf(g), g.x, true);
      }
      if (h?.has === 'teeth') return h.there ? 'Putting teeth back' : 'Snapping teeth off';
      if (trayHover) return `${KIND_NAMES[trayHover]} · drag it onto the plate`;
      if (!hover || !hoverAt) return chosen ? `Click the plate to put the ${KIND_NAMES[chosen].toLowerCase()} there` : '';
      const g = hover.gear;
      const name = named(kindOf(g), g.x, true);
      if (hover.part === 'edge') return `${name} · ${sized(g)} · drag to resize`;
      if (hover.part === 'tooth') {
        const at = under(hoverAt.x, hoverAt.y, false);
        const k = at?.part === 'tooth' ? at.k : hover.k;
        return `${name} on ${counted(teethOf(g), k)} · click to ${whole(g, k) ? 'snap it off' : 'put it back'}`;
      }
      return `${name} · hold to stop it, drag to move it`;
    },
    letGo() {
      for (const h of hands.values()) if (h.has === 'gear' && h.still) engage(h.gear, false);
      hands.clear();
      hover = hoverAt = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      this.letGo();
      power(false);
      synth.send({ type: 'panic' });
      choose(undefined);
      showCursor();
    },
    keep: (film) => ({
      kind: settings.kind,
      turning: settings.turning,
      gears: train.gears.map(({ slot, mute, solo, x, y, kind, size, snapped }) => ({ slot, mute, solo, x: short(x, 2), y: short(y, 2), kind: KINDS[kind], teeth: SIZES[size], snapped: [...snapped] })),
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
      /** Gears were once kept with six rings, of these teeth, and the one their pick was on. */
      const RINGS = [16, 12, 8, 6, 4, 3];
      for (const { slot, mute, solo, ...s } of slotted(list(saved, MOST))) {
        const at = KINDS.indexOf(KINDS.find((k) => k === s.kind) ?? 'kick');
        const teeth = typeof s.teeth === 'number' ? s.teeth : RINGS[count(s.ring, 0, RINGS.length - 1)];
        const size = Math.max(0, SIZES.indexOf(teeth));
        const cuts = Array.isArray(s.snapped) ? s.snapped : [];
        const cut = SIZES.map((n, i) => {
          const v = typeof s.teeth === 'number' ? cuts[i] : cuts[RINGS.indexOf(n)];
          return typeof v === 'number' && v >= 0 ? count(v, 0, 2 ** n - 1) : i === size ? 0 : -1;
        });
        const g: Gear = { slot, mute, solo, x: 0, y: 0, kind: at, size, snapped: cut, until: beatNow(), held: false, back: -Infinity, start: train.origin, beats: BAR };
        train.gears.push(g);
        fit(g, num(s.x, 0, STAGE.width, STAGE.width / 2), num(s.y, 0, STAGE.height, STAGE.height / 2));
      }
      train.skip(beatNow());
      syncButtons();
      show();
    },
  };
}
