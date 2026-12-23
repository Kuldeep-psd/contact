import { list, num, obj, whole as count } from '../arrangement';
import { film } from '../asked';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load, save } from '../settings';
import { even, STAGE } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline, type Kept } from '../timeline';
import { Tuning } from '../tuning';
import { layout, type Layout } from './box';
import { KINDS, SOUNDS, type GearsEvent, type Kind } from './events';
import { chord, columns, sounds, stepName, steps, title } from './notes';
import { Scene, type ChipLook, type GearLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { snapped, START } from './start';
import { BAR, count as counted, MOST, nearest, place, SIZE_NAMES, SIZES, teethOf, Train, weight, whole, type Gear } from './train';

const canvas = document.querySelector<HTMLCanvasElement>('#gears canvas')!;
const signsEl = document.getElementById('wheels')!;
const chooserEl = document.getElementById('gear-chooser')!;
const motor = document.getElementById('motor')!;

/** What a hand has hold of. `down` is where it came down in the window. */
type Hand = { down: { x: number; y: number }; moved: boolean } & (
  | { has: 'nothing' }
  | { has: 'teeth'; there: boolean; last: string }
  | { has: 'edge'; gear: Gear; from: number; size: number; pin: { x: number; y: number } }
);
type Under = { gear: Gear } & ({ part: 'tooth'; k: number } | { part: 'edge' } | { part: 'body' });

/** The size things are drawn at: the wide stage's, or the phone's. The box may draw them smaller still, to fit. */
const U = narrow ? 0.36 : 1;
/** A gear's radius to the tips of its teeth, by its place in SIZES, before U. */
const RADII = [96, 108, 120, 136, 152, 172, 192];
/** As in the shaders, before U: how deep a tooth is, its half width at the root, half the striker's hammer, and its block above the gear. */
const DEPTH = 32;
const ROOT_W = 18;
const HEAD = 10;
const BLOCK = { x: -44, y: -46 };
const TALL = 60;
/** The empty arbor's ghost gear. */
const ARBOR = 64;
/** How far a hand pulls a gear's edge for each size, the same for every step. */
const STEP = 34;
/** Seconds a tooth stays picked out under a hand that keeps still, though it turns on. */
const AIM = 0.9;
/** Where the gearbox may stand: clear of the name and buttons at the top. */
const AREA = narrow ? { x: 6, y: 66, w: 378, h: 600 } : { x: 70, y: 118, w: 1780, h: 870 };
/** How near counts as on an edge, in pixels. Fingers need more. */
const NEAR = { mouse: 16, touch: 22 };
/** Things learned, so that the readout stops teaching them. */
const LEARN = { stop: 1, snap: 2, size: 4, add: 8 };
/** Seconds ahead in which what was sent is left alone when a gear changes. */
const SOON = 0.05;
/** Seconds by which what is seen lags what the hand did: a press is taken where the gear was then. */
const SEEN = 0.03;
/** Seconds a stopped gear takes to coast round to its first tooth. */
const PARK = 0.3;
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => clamp(x) * clamp(x) * (3 - 2 * clamp(x));
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const TINTS = TRAIL_COLOURS.map(colour);
/** What each of the engine's sounds is called, in the Sound panel. */
const SOUND_NAMES = ['Kick', 'Snare', 'Hat', 'Clap', 'Rim', 'Shaker', '808', 'Keys', ''];
/** What a kind is called. */
const KIND_NAMES: Record<Kind, string> = { kick: 'Kick', snare: 'Snare', hat: 'Hat', perc: 'Perc', bass: '808', keys: 'Keys' };
/** Teeth a new gear has, by what it is: four on the floor, a backbeat, eighths, a triplet shuffle, a bass on the beat, a chord on one and three. */
const FRESH: Record<Kind, { size: number; teeth?: number[] }> = {
  kick: { size: 4 }, snare: { size: 4, teeth: [1, 3] }, hat: { size: 8 }, perc: { size: 6 }, bass: { size: 4 }, keys: { size: 2 },
};
/** The same drums the General MIDI map puts on these notes, for a pad or a keyboard while a drum is chosen. */
const PADS: Record<number, [Kind, number]> = {
  35: ['kick', 0.3], 36: ['kick', 0.5], 37: ['perc', 0.5], 38: ['snare', 0.5], 39: ['perc', 0.16], 40: ['snare', 0.65], 42: ['hat', 0.5], 44: ['hat', 0.4], 46: ['hat', 0.5], 70: ['perc', 0.84], 82: ['perc', 0.9],
};
/** A resize cursor for each way out from the axle. */
const RESIZE = ['ns', 'nesw', 'ew', 'nwse'];

/** One part in the Sound panel: every gear of a kind plays through it. `slot` is the kind's place in KINDS. */
type Part = Kept;

/** How a gear moves on the screen, apart from what it plays. */
interface Motion {
  /** Where it stands as drawn, which glides to where the box puts it; its radius as drawn, which springs to its size, and how fast it is moving. */
  x: number;
  y: number;
  r: number;
  rv: number;
  /** How far round it was last drawn. */
  turn: number;
  /** Coasting to a stop, from one turn to another, between two moments. */
  park?: { from: number; to: number; begin: number; end: number };
  /** How far its striker is lifted off, and how far it looks stopped. */
  lift: number;
  /** A tooth growing back, and when it began to. */
  grow: number;
  grew: number;
  /** The tooth a hand last snapped off or put back, and when, which shines a moment. */
  changed: number;
  changedAt: number;
  /** When it was put on, for a little fall into place. */
  born: number;
}
/** A tooth that has snapped off and is falling. */
interface Chip { x: number; y: number; vx: number; vy: number; angle: number; spin: number; kind: number; born: number }

/** A gearbox of gears that turn once a bar. Every tooth that passes the striker plays; snap teeth off to write a groove, and size a gear to change its beat. */
export function gears(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  /** What has been done once, so the readout need not teach it again. Kept apart from the settings, which files and resets replace. */
  const learned = load(`${STORE}-taught`, { bits: 0 });
  const learn = (bit: number) => {
    if (learned.bits & bit) return;
    learned.bits |= bit;
    save(`${STORE}-taught`, learned);
  };
  const scene = new Scene(canvas, U);
  const train = new Train();
  const hands = new Map<number, Hand>();
  const motions = new Map<Gear, Motion>();
  const motion = (g: Gear) => {
    let m = motions.get(g);
    if (!m) motions.set(g, (m = { x: arbor.x, y: arbor.y, r: RADII[g.size] * S * 0.6, rv: 0, turn: 0, lift: 0, grow: -1, grew: 0, changed: -1, changedAt: 0, born: clock() }));
    return m;
  };
  const chips: Chip[] = [];
  const parts: Part[] = KINDS.map((_, slot) => ({ slot, start: 0, beats: BAR, mute: false, solo: false }));

  /** The box as drawn, which glides to where it is laid out: how much smaller everything is, the case, its rows and the empty arbor. */
  let S = U;
  let shown: Layout | undefined;
  const arbor = { x: STAGE.width / 2, y: STAGE.height / 2, there: 1 };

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
  const kindOf = (g: Gear) => KINDS[g.kind];
  const voice = (g: Gear) => sounds(kindOf(g), g.step, bass, keys);
  const named = (g: Gear, notes = settings.names === 'all') => title(kindOf(g), g.step, bass, keys, notes);
  /** As it is called in the middle of a sentence. */
  const called = (g: Gear) => named(g, false).replace(/^[A-Z][a-z]/, (c) => c.toLowerCase());
  const sized = (g: Gear) => `${teethOf(g)} teeth · ${SIZE_NAMES[teethOf(g)]}`;
  /** Left and right in the room, a little, by where it is in the box. */
  const pan = (g: Gear) => 0.5 + (motion(g).x / STAGE.width - 0.5) * 0.6;
  const stepped = (g: Gear) => steps(kindOf(g), bass, keys)[1] > steps(kindOf(g), bass, keys)[0];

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
  /** A tooth meets the striker. Every gear of a kind plays through that kind's part. */
  function strike(g: Gear, k: number, beat: number) {
    const vel = weight(teethOf(g), k);
    for (const { sound, pitch } of voice(g)) send(sound, pitch, vel, seconds(train.gap(g, k)), pan(g), g.kind + 2, beat);
  }
  /** The click of a tooth breaking off or going back, or of a gear finding its next size. */
  const tick = (g: Gear | undefined, up = 0) => send(SOUNDS.indexOf('tick'), up, 0.8, 0.1, g ? pan(g) : 0.5);
  /**
   * A kind has changed: what its gears were to play next is taken back, and sent again as they now are. What is due within
   * SOON may already be on its way to the speakers, where it cannot be taken back, so it is left as it was rather than heard twice.
   */
  const redo = (kind: number) => {
    const after = synth.running ? synth.time + SOON : undefined;
    synth.send({ type: 'cancel', source: kind + 2, after });
    const from = after === undefined ? beatNow() : tempo.beatAt(after);
    for (const g of train.gears) if (g.kind === kind) train.again(from, g);
  };

  const timeline = new Timeline(tempo, (pitch, id) => {
    const sound = made[id % made.length];
    return sound === SOUNDS.indexOf('bass') || sound === SOUNDS.indexOf('keys') ? keys.describe(pitch).name : SOUND_NAMES[sound];
  });
  const scope = new Scope<Part>(synth, timeline, {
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
  /** Whether a gear stands still: stopped, or started and waiting for the downbeat it comes in on. */
  const parked = (g: Gear) => g.held || beatHeard() < g.back;

  // ---- The parts, and the names under the gears ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Gear, { el: HTMLElement; name: HTMLButtonElement; note: HTMLElement; off: HTMLButtonElement; width: number }>();
  /** A part pointed at in the Sound panel, and a gear whose name is pointed at, and which of its buttons. */
  let pointed: number | undefined;
  let signed: { gear: Gear; what: 'name' | 'step' | 'off' } | undefined;
  const present = () => parts.filter((p) => train.gears.some((g) => g.kind === p.slot));
  function show() {
    const there = present();
    for (const p of parts) if (!there.includes(p)) p.mute = p.solo = false;
    const soloing = there.some((p) => p.solo);
    for (const p of parts) {
      const gain = +(soloing ? p.solo : !p.mute);
      gains[p.slot + 2] = gain;
      synth.send({ type: 'level', source: p.slot + 2, level: gain });
    }
    for (const [g, sign] of signs)
      if (!train.gears.includes(g)) {
        sign.el.remove();
        signs.delete(g);
        motions.delete(g);
        if (signed?.gear === g) signed = undefined;
      }
    train.gears.forEach((g, i) => {
      let sign = signs.get(g);
      if (!sign) sign = makeSign(g);
      // In the page's order too, for the Tab key.
      if (signsEl.children[i] !== sign.el) signsEl.insertBefore(sign.el, signsEl.children[i] ?? null);
      sign.el.style.setProperty('--trail', TRAIL_COLOURS[g.kind]);
      const name = named(g, false);
      const notes = settings.names === 'all';
      const note = kindOf(g) === 'bass' || kindOf(g) === 'keys' ? (notes ? named(g, true).split(' ')[1] ?? '' : g.step === 0 ? 'root' : `${g.step > 0 ? '+' : '−'}${Math.abs(g.step)}`) : '';
      sign.name.textContent = name;
      sign.name.title = sign.name.ariaLabel = `${name}: change it to another kind of gear`;
      sign.note.textContent = note;
      sign.el.classList.toggle('quiet', !notes);
      sign.el.classList.toggle('stepped', stepped(g));
      sign.el.dataset.kind = kindOf(g);
      sign.off.title = sign.off.ariaLabel = `Take the ${called(g)} off`;
    });
    signsEl.append(arborButton);
    arborButton.hidden = train.gears.length >= MOST;
    scope.show(there, null, gains, (p) => KIND_NAMES[KINDS[p.slot]]);
  }
  function makeSign(g: Gear) {
    const button = (className: string, text: string) => Object.assign(document.createElement('button'), { type: 'button', className, textContent: text });
    const el = Object.assign(document.createElement('div'), { className: 'sign' });
    const name = button('name', '');
    const down = button('step', '‹');
    const up = button('step', '›');
    const note = Object.assign(document.createElement('span'), { className: 'note' });
    const off = button('take', '×');
    down.ariaLabel = down.title = 'A step down';
    up.ariaLabel = up.title = 'A step up';
    el.append(name, down, note, up, off);
    name.onclick = () => choose({ gear: g });
    down.onclick = () => step(g, -1);
    up.onclick = () => step(g, 1);
    off.onclick = () => takeOff(g);
    for (const [b, what] of [[name, 'name'], [down, 'step'], [up, 'step'], [note, 'step'], [off, 'off']] as const) {
      b.onpointerenter = () => {
        signed = { gear: g, what };
        told.till = 0;
      };
      b.onpointerleave = () => signed?.gear === g && (signed = undefined);
    }
    el.onwheel = (e) => {
      if (!stepped(g)) return;
      e.preventDefault();
      // A trackpad sends many small ones: a step for each notch's worth.
      wheeled += e.deltaY;
      if (Math.abs(wheeled) < 40) return;
      step(g, wheeled < 0 ? 1 : -1);
      wheeled = 0;
    };
    const sign = { el, name, note, off, width: 0 };
    signs.set(g, sign);
    return sign;
  }
  let wheeled = 0;
  /** Moves an 808 or keys up or down the scale, or Perc to the next sound. */
  function step(g: Gear, by: number) {
    const [low, high] = steps(kindOf(g), bass, keys);
    const to = Math.max(low, Math.min(high, g.step + by));
    if (to === g.step) return;
    g.step = to;
    redo(g.kind);
    for (const { sound, pitch } of voice(g)) send(sound, pitch, 0.6, seconds(0.5), pan(g));
    prefer(kindOf(g));
    show();
    tell(kindOf(g) === 'perc' ? named(g) : `${named(g)} · ${stepName(g.step)}`);
    shell.touched();
  }
  function takeOff(g: Gear) {
    for (const [id, h] of hands) if (h.has === 'edge' && h.gear === g) hands.delete(id);
    if (chosen?.gear === g) choose(undefined);
    train.remove(g);
    redo(g.kind);
    tell(`${KIND_NAMES[kindOf(g)]} taken off`);
    show();
  }
  scope.onMix = (what, p) => {
    if (!p) return;
    const on = !p[what];
    p.mute = p.solo = false;
    p[what] = on;
    show();
  };
  scope.onPoint = (p) => (pointed = p?.slot);

  // ---- Putting gears on ----

  /** The chooser, open for a gear to put on the empty arbor or for one to become another kind; and the kind pointed at in it. */
  let chosen: { gear?: Gear } | undefined;
  let chooserHover: Kind | undefined;
  const arborButton = Object.assign(document.createElement('button'), { type: 'button', className: 'arbor', title: 'Add a gear' });
  arborButton.ariaLabel = 'Add a gear';
  arborButton.ariaHasPopup = 'menu';
  let arborHover = false;
  arborButton.onpointerenter = () => {
    arborHover = true;
    told.till = 0;
  };
  arborButton.onpointerleave = () => (arborHover = false);
  arborButton.onclick = () => choose(chosen && !chosen.gear ? undefined : {});
  const choices = new Map<Kind, HTMLButtonElement>();
  for (const kind of KINDS) {
    const { size, teeth } = FRESH[kind];
    const b = Object.assign(document.createElement('button'), { type: 'button' });
    b.setAttribute('role', 'menuitem');
    const look: GearLook = {
      x: STAGE.width * 0.42, y: STAGE.height * 0.34, r: 120, kind: KINDS.indexOf(kind), turn: 0, teeth: SIZES[SIZES.indexOf(Math.min(size, 8))], bend: 0, there: 1,
      cut: teeth ? snapped(teeth, size) : 0, over: -1, ring: 0, hand: 0, colour: TINTS[KINDS.indexOf(kind)], flash: 0, struck: -1, grow: -1, age: 0, unit: 1,
      style: 1, lift: 0, changed: -1, since: 0, held: 0, bigger: 0, smaller: 0,
    };
    b.append(Object.assign(document.createElement('img'), { src: scene.picture(look, 112), alt: '' }), Object.assign(document.createElement('span'), { textContent: KIND_NAMES[kind] }));
    b.onpointerenter = () => (chooserHover = kind);
    b.onpointerleave = () => chooserHover === kind && (chooserHover = undefined);
    b.onclick = () => {
      const target = chosen?.gear;
      choose(undefined);
      if (target) become(target, kind);
      else put(kind);
      shell.touched();
    };
    choices.set(kind, b);
    chooserEl.append(b);
  }
  /** Opens the chooser, for the empty arbor or for a gear, or closes it. */
  function choose(what: { gear?: Gear } | undefined) {
    chosen = what;
    chooserHover = undefined;
    chooserEl.hidden = !what;
    arborButton.ariaExpanded = String(!!what && !what.gear);
    if (what) {
      const kind = what.gear && kindOf(what.gear);
      for (const [k, b] of choices) b.ariaCurrent = k === kind ? 'true' : null;
      chooserEl.ariaLabel = what.gear ? `Change the ${called(what.gear)} to` : 'Gears to put on';
      placeChooser();
      // From the keyboard, the first choice takes the keys.
      if (document.activeElement === arborButton || (what.gear && signs.get(what.gear)?.name === document.activeElement)) choices.get(kind ?? 'kick')!.focus();
    }
  }
  function placeChooser() {
    if (!chosen) return;
    const g = chosen.gear;
    const m = g && motion(g);
    const at = even.shown(m ? m.x : arbor.x, m ? m.y + m.r + 34 * S : arbor.y - ARBOR * S - 8 * S);
    const [w, h] = [chooserEl.offsetWidth, chooserEl.offsetHeight];
    const box = chooserEl.parentElement!.getBoundingClientRect();
    const x = Math.max(8, Math.min(box.width - w - 8, at.x - w / 2));
    // Above the empty arbor, below a gear's name; whichever way there is room.
    let y = g ? at.y : at.y - h;
    if (y + h > box.height - 8) y = even.shown(0, (m ? m.y - m.r : arbor.y) - 12 * S).y - h;
    if (y < 8) y = g ? 8 : even.shown(0, arbor.y + ARBOR * S + 8 * S).y;
    chooserEl.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
    chooserEl.style.transformOrigin = `${(at.x - x).toFixed(0)}px ${g ? 0 : h}px`;
  }
  /** Puts a new gear of a kind on the empty arbor. It comes in on the next downbeat. */
  function put(kind: Kind) {
    const { size, teeth } = FRESH[kind];
    const g = train.add(KINDS.indexOf(kind), size, teeth ? snapped(teeth, size) : 0, beatNow(), 0, train.downbeat(beatNow() + 0.1));
    if (!g) return;
    const m = motion(g);
    Object.assign(m, { x: arbor.x, y: arbor.y, r: RADII[g.size] * S * (calm ? 1 : 0.5), turn: Math.round(turnsNow()) });
    m.park = { from: m.turn - 0.25, to: m.turn, begin: clock(), end: clock() + 0.5 };
    learn(LEARN.add);
    prefer(kind);
    show();
    tell(`${KIND_NAMES[kind]} put on · it comes in on the one`);
  }
  /** Makes a gear another kind, keeping its teeth. */
  function become(g: Gear, kind: Kind) {
    const was = g.kind;
    if (was === KINDS.indexOf(kind)) return;
    g.kind = KINDS.indexOf(kind);
    g.step = 0;
    redo(was);
    redo(g.kind);
    prefer(kind);
    show();
    tell(`Now a ${KIND_NAMES[kind].toLowerCase()} · ${sized(g)}`);
  }

  // ---- Stopping a gear ----

  /** Stops a gear: its striker lifts off and it coasts round to its first tooth, under the striker, and is silent. */
  function halt(g: Gear) {
    if (g.held) return;
    const m = motion(g);
    train.stop(g);
    redo(g.kind);
    m.park = { from: m.turn, to: Math.round(m.turn), begin: clock(), end: clock() + (calm ? 0 : PARK) };
    learn(LEARN.stop);
  }
  /** Starts it again: the striker drops back, and it comes in on the next downbeat. */
  function release(g: Gear) {
    if (!g.held) return;
    train.start(g, beatNow() + 0.1);
    train.again(beatNow(), g);
  }

  // ---- Hands ----

  let hover: Under | undefined;
  let hoverAt: { x: number; y: number } | undefined;
  /** Whether the last hand was a finger, which has nothing to hover with. */
  let finger = matchMedia('(hover: none)').matches;
  /**
   * The tooth picked out under a hand. It stays lit, turning on with its gear, while the hand keeps still, for AIM seconds:
   * what is lit is what a click changes, so a tooth that has moved on by the time the hand presses is still the one meant.
   */
  let aim: { gear: Gear; k: number; x: number; y: number; at: number } | undefined;
  let told = { text: '', till: 0 };
  const tell = (text: string) => (told = { text, till: clock() + 1.4 });

  /** How far round a gear is, as it was last seen. */
  const turnOf = (g: Gear) => motion(g).turn - (settings.turning && !parked(g) ? SEEN / seconds(BAR) : 0);
  /** Which tooth is at a point, by its angle as the gear stands, and how far along the rim from it the point is. */
  function toothAt(g: Gear, x: number, y: number) {
    const m = motion(g);
    const u = (((turnOf(g) - Math.atan2(x - m.x, -(y - m.y)) / (2 * Math.PI)) % 1) + 1) % 1;
    const n = teethOf(g);
    const k = nearest(n, u, train.swing);
    const off = Math.abs(((place(n, k, train.swing) - u + 1.5) % 1) - 0.5);
    return { k, off: off * 2 * Math.PI * Math.hypot(x - m.x, y - m.y) };
  }
  /** What is under a point on the stage. How near that is, is how near it looks. */
  function under(x: number, y: number, touch: boolean): Under | undefined {
    const near = NEAR[touch ? 'touch' : 'mouse'] / even.frame().scale;
    for (const g of train.gears) {
      const { x: gx, y: gy, r: R } = motion(g);
      // The striker and its post are part of it: a click there stops it too.
      if (x > gx + (BLOCK.x - 24) * S && x < gx + 14 * S && y < gy - R + DEPTH * S && y > gy - R - TALL * S) return { gear: g, part: 'body' };
      const r = Math.hypot(x - gx, y - gy);
      if (r > R + near + 14 * S) continue;
      if (r > R + 1 * S) return { gear: g, part: 'edge' };
      if (r > R - DEPTH * S - 13 * S) {
        const { k, off } = toothAt(g, x, y);
        // A tooth is easy to hit, as it may be moving: anywhere half way to the next, or well clear of it on a gear with few.
        if (off < Math.max(ROOT_W * S * 3, near + ROOT_W * S)) return { gear: g, part: 'tooth', k };
      }
      return { gear: g, part: 'body' };
    }
    return undefined;
  }
  /** What a hand that is not pressing is over, and the tooth it has picked out. Called as it moves and as the gears turn under it. */
  function point() {
    if (hands.size || finger || !hoverAt) return void (hover = aim = undefined);
    hover = under(hoverAt.x, hoverAt.y, false);
    if (hover?.part !== 'tooth') return void (aim = undefined);
    const still = aim && aim.gear === hover.gear && Math.hypot(hoverAt.x - aim.x, hoverAt.y - aim.y) * even.frame().scale < 3 && clock() - aim.at < AIM;
    if (!still) aim = { gear: hover.gear, k: hover.k, ...hoverAt, at: clock() };
  }
  function showCursor() {
    const h = [...hands.values()].at(-1);
    let cursor = 'plate';
    if (h) cursor = h.has === 'edge' ? resizeAt(h.gear) : h.has === 'teeth' ? 'tooth' : 'plate';
    else if (hover) cursor = hover.part === 'edge' ? resizeAt(hover.gear) : 'tooth';
    if (canvas.dataset.cursor !== cursor) canvas.dataset.cursor = cursor;
  }
  /** The resize cursor that points out from a gear's axle to where the hand is. */
  function resizeAt(g: Gear) {
    if (!hoverAt) return 'ew';
    const m = motion(g);
    const a = Math.atan2(hoverAt.y - m.y, hoverAt.x - m.x);
    return RESIZE[(Math.round(((a / Math.PI) * 4 + 8) % 4) + 2) % 4];
  }

  /** A tooth snapped off or put back, heard and seen. On a stopped gear, one put back is played, so what is written is heard. */
  function toothChanged(g: Gear, k: number) {
    const there = whole(g, k);
    if (!g.held) redo(g.kind);
    tick(g, there ? 3 : -3);
    if (train.preview(g, k)) for (const { sound, pitch } of voice(g)) send(sound, pitch, weight(teethOf(g), k), seconds(Math.min(1, train.gap(g, k))), pan(g));
    learn(LEARN.snap);
    tell(`${named(g)} on ${counted(teethOf(g), k)} · ${there ? 'put back' : 'snapped off'}`);
    const m = motion(g);
    [m.changed, m.changedAt] = [k, clock()];
    if (there) [m.grow, m.grew] = [k, clock()];
    else {
      if (m.grow === k) m.grow = -1;
      const a = (turnOf(g) - place(teethOf(g), k, train.swing)) * 2 * Math.PI;
      const [ox, oy] = [Math.sin(a), -Math.cos(a)];
      const r = m.r - DEPTH * S * 0.35;
      chips.push({ x: m.x + ox * r, y: m.y + oy * r, vx: ox * 90 * S + (Math.random() - 0.5) * 40 * S, vy: oy * 90 * S - 60 * S, angle: -a, spin: (Math.random() - 0.5) * 12, kind: g.kind, born: clock() });
      if (chips.length > 16) chips.shift();
    }
  }
  function power(on: boolean) {
    if (on === settings.turning) return;
    settings.turning = on;
    if (on) train.restart(stopped, beatNow());
    else {
      stopped = beatNow();
      KINDS.forEach((_, i) => synth.send({ type: 'cancel', source: i + 2 }));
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
    finger = e.pointerType === 'touch';
    const base = { down: { x: e.clientX, y: e.clientY }, moved: false };
    // A click away from the chooser closes it, and does nothing else.
    if (chosen) {
      choose(undefined);
      hands.set(e.pointerId, { ...base, has: 'nothing' });
      return;
    }
    const at = under(x, y, finger);
    if (!at) hands.set(e.pointerId, { ...base, has: 'nothing' });
    else {
      const g = at.gear;
      prefer(kindOf(g));
      if (at.part === 'tooth') {
        // The tooth that was lit, though it may have turned on from under the hand.
        if (aim?.gear === g) at.k = aim.k;
        const there = !whole(g, at.k);
        train.set(g, at.k, there);
        toothChanged(g, at.k);
        hands.set(e.pointerId, { ...base, has: 'teeth', there, last: `${train.gears.indexOf(g)}:${at.k}` });
      } else if (at.part === 'edge') {
        const m = motion(g);
        hands.set(e.pointerId, { ...base, has: 'edge', gear: g, from: Math.hypot(x - m.x, y - m.y), size: g.size, pin: { x: m.x, y: m.y } });
        tell(`${named(g)} · ${sized(g)}`);
      } else {
        // Clicked, it stops so that its teeth can be changed; clicked again, it starts.
        if (g.held) {
          release(g);
          tell(`${named(g)} · it comes in on the one`);
        } else {
          halt(g);
          tell(`${named(g)} stopped · click its teeth to change the beat`);
        }
        hands.set(e.pointerId, { ...base, has: 'nothing' });
      }
    }
    aim = undefined;
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const h = hands.get(e.pointerId);
    const { x, y } = even.at(e);
    hoverAt = { x, y };
    if (!h) {
      if (e.pointerType === 'touch') return;
      finger = false;
      const was = hover && `${train.gears.indexOf(hover.gear)}${hover.part}`;
      point();
      // What was said of the last thing done gives way to what the hand is over now: at once if it is over something else.
      told.till = (hover && `${train.gears.indexOf(hover.gear)}${hover.part}`) === was ? Math.min(told.till, clock() + 0.4) : 0;
      return showCursor();
    }
    h.moved ||= Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > 6;
    if (h.has === 'teeth') {
      // One stroke snaps off, or puts back, every tooth it crosses, as the first.
      const at = under(x, y, e.pointerType === 'touch');
      const key = at?.part === 'tooth' && `${train.gears.indexOf(at.gear)}:${at.k}`;
      if (at?.part === 'tooth' && key !== h.last) {
        h.last = key as string;
        if (train.set(at.gear, at.k, h.there)) toothChanged(at.gear, at.k);
      }
    } else if (h.has === 'edge') {
      // Every size is the same pull further on, whatever its radius.
      const g = h.gear;
      const size = Math.max(0, Math.min(SIZES.length - 1, h.size + Math.round((Math.hypot(x - h.pin.x, y - h.pin.y) - h.from) / (STEP * S))));
      if (size !== g.size) {
        tick(g, size > g.size ? 2 : -2);
        train.resize(g, size);
        if (!g.held) redo(g.kind);
        learn(LEARN.size);
        tell(`${named(g)} · ${sized(g)}`);
      }
    }
    showCursor();
  };
  const lift = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    if (e.pointerType === 'touch') hover = hoverAt = undefined;
    else point();
    showCursor();
  };
  canvas.onpointerup = lift;
  canvas.onpointercancel = lift;
  canvas.onpointerleave = () => {
    if (!hands.size) hover = hoverAt = aim = undefined;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  // A press anywhere else closes the chooser too. One on the gears is theirs to take, and does only that.
  document.addEventListener('pointerdown', (e) => {
    const on = e.target as Node;
    if (chosen && on !== canvas && !chooserEl.contains(on) && !signsEl.contains(on)) choose(undefined);
  }, true);
  // Escape closes the chooser before it stops everything; Enter starts every stopped gear.
  addEventListener('keydown', (e) => {
    if (canvas.closest('main')!.hidden || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Escape' && chosen) {
      e.stopImmediatePropagation();
      const back = chosen.gear ? signs.get(chosen.gear)?.name : arborButton;
      const focus = chooserEl.contains(document.activeElement);
      choose(undefined);
      if (focus) back?.focus();
    } else if (e.key === 'Enter' && !(e.target as HTMLElement).matches('button, input, select, textarea') && train.gears.some((g) => g.held)) {
      e.preventDefault();
      for (const g of train.gears) release(g);
      tell('Started · they come in on the one');
    }
  }, true);

  // ---- Keys ----

  /** Notes that keys are holding, and those the pedal is. */
  const held = new Map<string, { ids: number[]; pitch: number; sound: number }>();
  const sustained = new Set<number>();
  let pedal = false;
  const shiftBy = { col: 0, row: 0 };
  const damp = (id: number) => synth.send({ type: 'damp', id });
  const drum = (kind: Kind) => kind !== 'bass' && kind !== 'keys';
  /** A drum played from the keys, tuned by `at`, 0..1 from low to high: Perc is a clap, a rim or a shaker by it. */
  const drumAt = (kind: Kind, at: number) => {
    const third = Math.min(2, Math.floor(at * 3));
    return kind === 'perc' ? sounds('perc', third, bass, keys).map((s) => ({ ...s, pitch: (at * 3 - third - 0.5) * 4 })) : sounds(kind, 0, bass, keys).map((s) => ({ ...s, pitch: (at - 0.5) * 6 }));
  };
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
    KINDS.forEach((_, i) => synth.send({ type: 'cancel', source: i + 2 }));
    train.gears.length = 0;
    hands.clear();
    chips.length = 0;
    choose(undefined);
    show();
  };
  document.getElementById('strip')!.onclick = empty;
  /** What there is when it is first opened. */
  const begin = (beat: number) => {
    empty();
    train.origin = Math.floor(beat / BAR) * BAR;
    stopped = beat;
    for (const s of START) train.add(KINDS.indexOf(s.kind), s.size, snapped(s.teeth, s.size), beat);
    settle();
    show();
  };

  // ---- Laying out the box ----

  /** Where the box lays everything out now: its gears in order, and the empty arbor at the end if there is room for another. */
  function arrange() {
    const radii = train.gears.map((g) => RADII[g.size]);
    if (radii.length < MOST) radii.push(ARBOR);
    const h = [...hands.values()].find((h) => h.has === 'edge');
    const pin = h?.has === 'edge' ? { i: train.gears.indexOf(h.gear), ...h.pin } : undefined;
    return layout(radii, AREA, U, pin);
  }
  /** Puts everything where it is laid out at once, as on opening. */
  function settle() {
    const l = arrange();
    shown = l;
    S = U * l.k;
    train.gears.forEach((g, i) => {
      const m = motion(g);
      Object.assign(m, { x: l.at[i].x, y: l.at[i].y, r: RADII[g.size] * S, rv: 0, born: -Infinity });
    });
    const last = l.at[train.gears.length];
    if (last) Object.assign(arbor, { x: last.x, y: last.y });
  }
  tune();
  begin(0);

  // ---- Drawing ----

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
    if (k < 0 || !settings.turning || parked(g)) return { bend: 0, flash: 0, k: -1 };
    // The hammer rests between teeth: one coming shoves it aside until it slips past, which is the hit.
    const contact = (ROOT_W * 0.95 + HEAD) * S;
    const ahead = next * 2 * Math.PI * (r - DEPTH * S);
    const push = ahead < contact ? contact - ahead : 0;
    const t = seconds(since * BAR);
    const w = weight(n, k);
    const ring = contact * 0.85 * w * Math.exp(-t * 14) * Math.cos(t * 58);
    return { bend: calm ? 0 : push + ring, flash: Math.exp(-t * 6) * w, k };
  }

  // ---- The readout ----

  const readoutEl = document.getElementById('readout')!;
  /** With nothing in hand: the next thing to learn, until each has been done once. */
  function coach() {
    if (film || !document.body.classList.contains('awake') || document.body.classList.contains('fresh')) return '';
    const press = finger ? 'Tap' : 'Click';
    if (!train.gears.length) return `${press} the empty arbor to add a gear`;
    if (!(learned.bits & LEARN.stop)) return `${press} a gear to stop it and change its teeth`;
    if (!(learned.bits & LEARN.snap)) return `${press} a tooth to snap it off, and its stub to put it back`;
    if (!(learned.bits & LEARN.size)) return "Drag a gear's edge to change its rhythm";
    if (!(learned.bits & LEARN.add)) return `${press} the empty arbor at the end to add a gear`;
    return '';
  }
  /** What the hand would do, or is doing, in words. */
  function say(now: number) {
    if (now < told.till) return told.text;
    const key = [...held.values()].at(-1);
    if (key) return key.sound === SOUNDS.indexOf('bass') || key.sound === SOUNDS.indexOf('keys') ? keys.spell(key.pitch) : SOUND_NAMES[key.sound];
    const h = [...hands.values()].at(-1);
    if (h?.has === 'edge') return `${named(h.gear)} · ${sized(h.gear)} · out for more, in for fewer`;
    if (h?.has === 'teeth') return h.there ? 'Putting teeth back' : 'Snapping teeth off';
    if (chosen) {
      const g = chosen.gear;
      if (chooserHover) return g ? `Make the ${called(g)} a ${KIND_NAMES[chooserHover].toLowerCase()}` : `Put on a ${KIND_NAMES[chooserHover].toLowerCase()}`;
      return g ? `What the ${called(g)} becomes` : 'Choose a gear to put on';
    }
    if (arborHover) return train.gears.length ? 'Add a gear' : 'Add a gear: it plays from the next bar';
    if (signed) {
      const g = signed.gear;
      if (signed.what === 'off') return `Take the ${called(g)} off`;
      if (signed.what === 'step') return kindOf(g) === 'perc' ? `${named(g)} · click ‹ › or scroll for a clap, a rim or a shaker` : `${named(g)} · ${stepName(g.step)} · click ‹ › or scroll to change its ${kindOf(g) === 'keys' ? 'chord' : 'note'}`;
      return `${named(g)} · click to make it another kind`;
    }
    if (!hover || !hoverAt) {
      const still = train.gears.find((g) => g.held);
      return still ? `${named(still)} stopped · ${finger ? 'tap' : 'click'} it to start it` : coach();
    }
    const g = hover.gear;
    const name = named(g);
    if (hover.part === 'edge') return `${name} · ${sized(g)} · drag to change its rhythm`;
    if (hover.part === 'tooth' && aim?.gear === g) return `${name} on ${counted(teethOf(g), aim.k)} · ${finger ? 'tap' : 'click'} to ${whole(g, aim.k) ? 'snap it off' : 'put it back'}`;
    if (g.held) return `${name} stopped · click teeth to change the beat · click the gear to start it`;
    if (parked(g)) return `${name} · it comes in on the one`;
    return `Click to stop the ${called(g)} and edit its teeth`;
  }

  return {
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 1,
    changed(which) {
      if (!which || ['key', 'scale', 'temperament'].includes(which)) tune();
      pushSound();
      // Every tooth still to come may now fall elsewhere, or sound otherwise.
      if (!which || ['key', 'scale', 'temperament', 'swing', 'bpm', 'a4'].includes(which)) KINDS.forEach((_, i) => redo(i));
      show();
      syncButtons();
    },
    hint() {
      const text = (press: string) => `Each tooth that passes the striker plays. ${press} a gear to stop it and change its teeth. Drag its edge to change its rhythm.`;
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
        if (drum(as)) return play(key, drumAt(as, at), vel, at);
        play(key, kind === 'bass' ? note('bass', bass.tune(midi - 24)) : note('keys', keys.tune(midi)), vel, clamp((midi - 36) / 60));
      },
      // While a drum is chosen, the rows are kick, snare, hat and perc, tuned from left to right. Otherwise the 808's notes, or a chord on each step of the scale.
      place(key, col, row, vel) {
        const { kind } = settings;
        if (drum(kind)) {
          const at = clamp((col + shiftBy.col + 0.5) / 12);
          return play(key, drumAt(KINDS[Math.min(3, row + shiftBy.row)], at), vel, at);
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
      // The box glides to where it lays everything out, and grows or shrinks with what is in it.
      const l = arrange();
      const glide = calm ? 1 : 1 - Math.exp(-step * 11);
      const was = shown ?? l;
      const towards = (a: number, b: number) => a + (b - a) * glide;
      shown = {
        k: towards(was.k, l.k),
        at: l.at,
        box: { x: towards(was.box.x, l.box.x), y: towards(was.box.y, l.box.y), w: towards(was.box.w, l.box.w), h: towards(was.box.h, l.box.h) },
        rows: l.rows.map((r, i) => (was.rows.length === l.rows.length ? { ...r, y: towards(was.rows[i].y, r.y) } : r)),
      };
      S = U * shown.k;
      const last = l.at[train.gears.length];
      if (last) Object.assign(arbor, { x: towards(arbor.x, last.x), y: towards(arbor.y, last.y) });
      const looks: GearLook[] = [];
      const seen = (g: Gear) => (gains[g.kind + 2] ? 1 : 0.4) * (pointed !== undefined && pointed !== g.kind ? 0.55 : 1) * (signed && signed.gear !== g ? 0.8 : 1);
      // The gears turn on under a hand that keeps still.
      point();
      showCursor();
      train.gears.forEach((g, i) => {
        const m = motion(g);
        m.x = towards(m.x, l.at[i].x);
        m.y = towards(m.y, l.at[i].y);
        // Stopped, or waiting for its downbeat, it stands still, its first tooth under the striker; otherwise the drive turns it.
        if (parked(g) || (m.park && now < m.park.end)) {
          const p = m.park;
          if (p) m.turn = p.from + (p.to - p.from) * (1 - (1 - clamp((now - p.begin) / Math.max(1e-3, p.end - p.begin))) ** 3);
        } else m.turn = turns;
        if (!parked(g) && m.park && now >= m.park.end) m.park = undefined;
        m.lift += ((g.held ? 1 : 0) - m.lift) * (calm ? 1 : 1 - Math.exp(-step * 12));
        // Its size springs to the next one, just past it and back.
        const R = RADII[g.size] * S;
        if (calm) m.r = R;
        else {
          m.rv += ((R - m.r) * 520 - m.rv * 26) * step;
          m.r += m.rv * step;
        }
        const h = [...hands.values()].find((h) => h.has === 'edge' && h.gear === g);
        const on = !hands.size && !chosen && hover?.gear === g ? hover : undefined;
        const hit = struck(g, m.turn, m.r);
        const age = now - m.grew;
        if (m.grow >= 0 && age > 0.4) m.grow = -1;
        // Near its edge, or pulling it, a collar shows where to take hold, with the sizes either side of it.
        const sizing = !!h || on?.part === 'edge';
        const ghost = (i: number) => (sizing && i >= 0 && i < RADII.length ? RADII[i] * S : 0);
        looks.push({
          x: m.x, y: m.y, r: m.r, kind: g.kind, turn: m.turn, teeth: teethOf(g), bend: hit.bend, there: seen(g) * smooth((now - m.born) / 0.25 + 0.2),
          cut: g.snapped[g.size], over: aim?.gear === g ? aim.k : -1, ring: sizing ? m.r + 12 * S : 0, hand: h ? 2 : on || signed?.gear === g || chosen?.gear === g ? 1 : 0, colour: TINTS[g.kind],
          flash: calm ? 0 : hit.flash, struck: hit.k, grow: m.grow, age, unit: S, style: 0, lift: m.lift,
          changed: now - m.changedAt < 0.6 ? m.changed : -1, since: now - m.changedAt, held: m.lift, bigger: ghost(g.size + 1), smaller: ghost(g.size - 1),
        });
      });
      if (train.gears.length < MOST)
        looks.push({
          x: arbor.x, y: arbor.y, r: ARBOR * S, kind: 0, turn: 0, teeth: 8, bend: 0, there: 1, cut: 0, over: -1, ring: 0, hand: chosen && !chosen.gear ? 2 : arborHover ? 1 : 0,
          colour: [0, 0, 0], flash: 0, struck: -1, grow: -1, age: 0, unit: S, style: 4, lift: 0, changed: -1, since: 0, held: 0, bigger: 0, smaller: 0,
        });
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
          c.vy += 900 * S * step;
          c.x += c.vx * step;
          c.y += c.vy * step;
          c.angle += c.spin * step;
        }
        fallen.push({ x: c.x, y: c.y, angle: c.angle, unit: S * (1 - 0.25 * age), kind: c.kind, there: 1 - smooth((age - 0.3) / 0.4) });
      }
      const rows = shown.rows;
      scene.draw(dt, train.swing, looks, fallen, { box: shown.box, rows: rows.map((r) => r.y), bridges: rows.slice(1).map((r, i) => (rows[i].bottom + r.top) / 2), turn: turns, k: shown.k });

      const { scale } = even.frame();
      for (const [g, sign] of signs) {
        const m = motion(g);
        const { x, y } = even.shown(m.x, m.y + m.r + 6 * S);
        // Centred as it is at rest, so that what opens on hover opens to the right, and nothing moves from under the hand.
        if (!sign.el.matches(':hover, :focus-within')) sign.width = sign.el.offsetWidth;
        sign.el.style.translate = `${(x - sign.width / 2).toFixed(1)}px ${y.toFixed(1)}px`;
        sign.el.classList.toggle('off', !gains[g.kind + 2]);
        sign.el.classList.toggle('held', g.held);
      }
      const a = even.shown(arbor.x, arbor.y);
      const size = ARBOR * 2 * S * scale;
      arborButton.style.translate = `${(a.x - size / 2).toFixed(1)}px ${(a.y - size / 2).toFixed(1)}px`;
      arborButton.style.width = arborButton.style.height = `${size.toFixed(1)}px`;
      placeChooser();
    },
    readout(now) {
      const text = say(now);
      readoutEl.classList.toggle('coach', text !== '' && text === coach());
      return text;
    },
    letGo() {
      hands.clear();
      hover = hoverAt = aim = undefined;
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
      gears: train.gears.map((g) => ({ kind: KINDS[g.kind], teeth: SIZES[g.size], snapped: [...g.snapped], ...(g.step ? { step: g.step } : {}), ...(g.held ? { stopped: true } : {}) })),
      parts: parts.filter((p) => p.mute || p.solo).map((p) => ({ kind: KINDS[p.slot], mute: p.mute, solo: p.solo })),
      // Where in the bar it was, which only matters for going on from this very moment.
      ...(film && { origin: train.origin, stopped }),
    }),
    open(kept) {
      const { kind, turning, gears: saved, parts: mix, origin, stopped: was } = obj(kept);
      this.letGo();
      empty();
      settings.kind = KINDS.find((k) => k === kind) ?? DEFAULTS.kind;
      settings.turning = turning !== false;
      if (typeof origin === 'number') train.origin = num(origin, -1e9, 1e9);
      stopped = num(was, -1e9, 1e9, beatNow());
      /** Gears were once kept with six rings, of these teeth, and the one their pick was on. */
      const RINGS = [16, 12, 8, 6, 4, 3];
      const mixOf = (k: Kind, m: { mute?: unknown; solo?: unknown }) => {
        const p = parts[KINDS.indexOf(k)];
        if (m.solo === true) [p.solo, p.mute] = [true, false];
        else if (m.mute === true && !p.solo) p.mute = true;
      };
      // Where they stood once, and their places among eight, mean nothing now: only their order, what they are and their teeth.
      for (const s of list(saved, MOST)) {
        const at = KINDS.find((k) => k === s.kind) ?? 'kick';
        const teeth = typeof s.teeth === 'number' ? s.teeth : RINGS[count(s.ring, 0, RINGS.length - 1)];
        const size = Math.max(0, SIZES.indexOf(teeth));
        const cuts = Array.isArray(s.snapped) ? s.snapped : [];
        const cut = SIZES.map((n, i) => {
          const v = typeof s.teeth === 'number' ? cuts[i] : cuts[RINGS.indexOf(n)];
          return typeof v === 'number' && v >= 0 ? count(v, 0, 2 ** n - 1) : i === size ? 0 : -1;
        });
        const [low, high] = steps(at, bass, keys);
        const g = train.add(KINDS.indexOf(at), SIZES[size], 0, beatNow(), count(s.step, low, high, 0))!;
        g.snapped = cut;
        if (s.stopped === true) g.held = true;
        mixOf(at, s);
      }
      for (const p of list(mix, KINDS.length)) {
        const k = KINDS.find((k) => k === p.kind);
        if (k) mixOf(k, p);
      }
      train.skip(beatNow());
      settle();
      for (const g of train.gears) if (g.held) Object.assign(motion(g), { turn: Math.round(turnsNow()), lift: 1 });
      syncButtons();
      show();
    },
  };
}

