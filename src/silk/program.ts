import { mixed, num, obj, short, slotted } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { Scope, TRAIL_COLOURS } from '../scope';
import { tell } from '../recording';
import { load, save } from '../settings';
import { at, below, shown, STAGE, view } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { bands, chord, VOICINGS } from './chords';
import { Camera, sketch } from './camera';
import { Cloth, type Hold } from './cloth';
import { GROUPS as CHORDS, type SilkEvent } from './events';
import { Gesture, pair, palm, type Mark } from './gesture';
import { blown, Pins, type Pin } from './pins';
import { Scene, type Light } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { LIGHTS } from './shaders';

const canvas = document.querySelector<HTMLCanvasElement>('#silk canvas')!;
const labels = document.querySelector<HTMLElement>('#silk .names')!;
const pinsEl = document.getElementById('pins')!;

/** Fingers closed on the cloth. */
interface Hand {
  group: number;
  id: number;
  u: number;
  v: number;
  /** Where they closed, and where they have the cloth now, on the stage. The pointer can be further on, as silk does not stretch. */
  from: { x: number; y: number };
  x: number;
  y: number;
  /** From the pointer to where the hand would be, for a pin taken hold of again. */
  off: { x: number; y: number };
  at: number;
  pull: number;
  open: number;
  pitches: number[];
  /** The pin they took hold of, if they did. */
  pin?: Pin;
  keep: boolean;
  /** Whether the other holds do not keep it back: a hand in the air cannot feel why it would be stopped. */
  free?: boolean;
}

/** Seconds after which a press is a hold and no longer a tap. */
const HOLD = 0.35;
/** How far the cloth must be drawn for a fold to stay, as a part of the whole way. */
const FOLD = 0.14;
/** How far pinched fingers must drag before they take hold, as a part of the way to taut. A pinch alone holds nothing. */
const DRAG = 0.18;
/** The same for a fold they leave to stay. */
const KEEP = 0.3;
/** Seconds in which what they hold comes most of the way to where they were last seen, as the camera has fewer pictures than the screen. */
const EASE = 0.028;
/** Pixels at the bottom that belong to buttons. */
const BELOW = [48, 130] as const;
/** How loud the breeze's own notes are. */
const BREATH = 0.5;
/** Pixels around a pin that are the pin. */
const NEAR = 34;
/** The same for a hand in the camera, which cannot aim as well. */
const NEAR_HAND = 60;
/** Seconds since word last came of a hand in the camera before it is taken to be gone. On a busy computer there are only a few pictures a second. */
const LOST = 0.4;
/** The same for one that holds the silk, which a fast tug can blur for a moment. */
const LOST_HOLDING = 0.7;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** A hanging sheet of silk. Pulling it opens a chord, and a fold that is pinned goes on sounding. */
export function silk(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas);
  const cloth = new Cloth(STAGE.width, STAGE.height, narrow ? 56 : 72);
  const pins = new Pins(tempo);
  const hands = new Map<number, Hand>();

  let tuning: Tuning;
  /** The chord of every band, in its lowest voicing. */
  let dyed: ReturnType<typeof chord>[] = [];
  let marks: HTMLElement[] = [];
  const tune = () => {
    try {
      tuning = new Tuning(settings);
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      tuning = new Tuning(settings);
    }
    dyed = Array.from({ length: bands(tuning.size, narrow) }, (_, i) => chord(tuning, i, 0));
    marks = settings.names === 'none' ? [] : dyed.map(({ name, tonic }) => Object.assign(document.createElement('span'), { textContent: name, className: tonic ? 'tonic' : '' }));
    labels.replaceChildren(...marks);
  };
  const bandAt = (u: number) => Math.min(dyed.length - 1, Math.floor(clamp(u) * dyed.length));
  const chordAt = (u: number, v: number) => chord(tuning, bandAt(u), Math.min(VOICINGS - 1, Math.floor((1 - clamp(v)) * VOICINGS)));

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  const send = (e: SilkEvent) => {
    if (!early()) synth.send(e);
  };
  let ids = 0;
  /** What each of the engine's chords is called, for the timeline. Only lately used ones are looked up. */
  const called = new Map<number, string>();
  const naming = (name: string) => {
    called.set(++ids, name);
    if (!pins.list.some((p) => p.id === ids - 400)) called.delete(ids - 400);
    return ids;
  };
  /** Where each of the engine's chords lights the cloth, for as long as it can be heard. */
  const lit = Array.from({ length: CHORDS }, () => ({ u: 0, v: 0, open: 0 }));
  /** When each of the engine's chords was let go, or Infinity while something holds it. */
  const freed = new Float64Array(CHORDS);
  function take() {
    let group = 0;
    // With the pedal down notes pile up. The oldest of those makes way, never a pin.
    if (sustained.size && freed.every((t) => t === Infinity)) {
      const [oldest] = sustained;
      sustained.delete(oldest);
      release(oldest);
    }
    for (let i = 1; i < CHORDS; i++) if (freed[i] < freed[group]) group = i;
    freed[group] = Infinity;
    return group;
  }
  const release = (group: number) => {
    // Said even when a press would not be, so that nothing is left sounding.
    synth.send({ type: 'let', group });
    freed[group] = clock();
  };

  let wheel = 0;
  const pushSound = () => {
    const { tone, swell, space, volume, a4, bpm } = settings;
    synth.send({ type: 'params', values: { tone, swell, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
  };

  const timeline = new Timeline(tempo, (pitch, id) => called.get(id) ?? tuning.describe(pitch).name);
  const scope = new Scope<Pin>(synth, timeline, {
    layers: ['Low', 'Middle', 'Top', 'Room'],
    values: (s) => [s.low ? `${Math.round(s.low)} Hz` : 'silent', `${s.notes} ${s.notes === 1 ? 'chord' : 'chords'}`, `${Math.round(s.open * 100)}% open`, `${s.reverb.toFixed(1)} s`],
    other: 'Breeze', kept: 'Pin',
    wave: '#d99a86', whole: '#f3c99a', panel: '#1d0a18', grid: '#3a1a30', bars: '#5e2c48', faint: '#b48b98', text: '#f8e9e2',
  });

  // ---- What is pinned ----

  /** Who gets through: those soloed if there are any, otherwise those not muted. You always do. */
  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Pin, HTMLButtonElement>();
  /** The breeze's track, there while it is on. */
  const breezeTrack = { mute: false, solo: false };
  let pointed: Pin | undefined;
  function show() {
    const soloing = breezeTrack.solo || pins.list.some((p) => p.solo);
    if (settings.breezeOn) gains[1] = +(soloing ? breezeTrack.solo : !breezeTrack.mute);
    if (breath !== undefined) send({ type: 'level', group: breath, level: BREATH * gains[1] });
    for (const p of pins.list) gains[p.slot + 2] = +(soloing ? p.solo : !p.mute);
    for (const [p, sign] of signs)
      if (!pins.list.includes(p)) {
        sign.remove();
        signs.delete(p);
        if (pointed === p) pointed = undefined;
      }
    for (const p of pins.list) {
      if (signs.has(p)) continue;
      const sign = Object.assign(document.createElement('button'), { type: 'button', title: `Remove pin ${p.slot + 1}`, ariaLabel: `Remove pin ${p.slot + 1}` });
      sign.append(String(p.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
      sign.style.setProperty('--trail', TRAIL_COLOURS[p.slot]);
      sign.onclick = () => unpin(p);
      sign.onpointerenter = () => (pointed = p);
      sign.onpointerleave = () => (pointed = undefined);
      signs.set(p, sign);
      pinsEl.append(sign);
    }
    scope.show(pins.list, settings.breezeOn ? breezeTrack : null, gains);
  }
  /** Its chord fades, and a hand that still has it is left with nothing. */
  function drop(p: Pin) {
    for (const [id, h] of hands) if (h.pin === p) hands.delete(id);
    release(p.group);
  }
  function unpin(p: Pin) {
    drop(p);
    pins.remove(p);
    show();
  }
  scope.onMix = (what, p) => {
    const track = p ?? breezeTrack;
    const on = !track[what];
    track.mute = track.solo = false;
    track[what] = on;
    show();
  };
  scope.onPoint = (p) => (pointed = p);

  const held = (p: Pin) => [...hands.values()].some((h) => h.pin === p);
  /** What was last said of each pin's loudness, so the engine is only told of changes. */
  const said = new Map<Pin, number>();
  /** How loud a pin is let through now. The more there are, the softer each, so that a full cloth is no louder than a few. */
  function loud(p: Pin, time: number) {
    if (held(p)) return 1;
    const sway = settings.breezeOn ? settings.breeze : 0;
    return (gains[p.slot + 2] * pins.swell(p, pins.front(time, settings.bars), sway)) / Math.sqrt(1 + 0.22 * (pins.list.length - 1));
  }

  // ---- Breeze ----

  /** The chord the breeze is drawing a note from, and how many bands it has passed. */
  let breath: number | undefined;
  let passed: number | undefined;
  function still() {
    if (breath !== undefined) release(breath);
    breath = passed = undefined;
  }
  /** As it passes the middle of each band it draws one soft note there: out of what is pinned, or else the band's own chord. */
  function blow(now: number) {
    const n = dyed.length;
    const count = Math.floor((tempo.beatAt(now) / (settings.bars * 4)) * n - 0.5);
    if (count === passed) return;
    const first = passed === undefined;
    if (breath !== undefined) release(breath);
    breath = undefined;
    passed = count;
    if (first || count < 0) return;
    const band = count % n;
    const pinned = pins.list.filter((p) => gains[p.slot + 2]).flatMap((p) => p.pitches);
    const pitch = blown(pinned.length ? pinned : dyed[band].pitches, band, Math.floor(count / n));
    const x = (band + 0.5) / n;
    breath = take();
    lit[breath] = { u: x, v: 0.3 + 0.4 * ((count * 0.618) % 1), open: 0.9 };
    send({ type: 'chord', group: breath, id: naming(tuning.describe(pitch).name), pitches: [pitch], source: 1, x, pull: 0.3, open: 0.15, level: BREATH * gains[1] });
  }

  // ---- Hands ----

  /** The chord is at its fullest when the cloth is taut. */
  const pulled = (from: { x: number; y: number }, x: number, y: number) => clamp(Math.hypot(x - from.x, y - from.y) / (cloth.slack * 0.94));
  /** Upwards is "ah", downwards "oo". */
  const opening = (from: { y: number }, y: number) => clamp(0.4 + (0.6 * (from.y - y)) / cloth.slack);
  /** Everything that holds the cloth: hands, and the pins no hand has. */
  const holding = (): (Hold & { of: Hand | Pin })[] => [
    ...[...hands.values()].map((h) => ({ u: h.u, v: h.v, x: h.x, y: h.y, lift: 1, of: h })),
    ...pins.list.filter((p) => !held(p)).map((p) => ({ u: p.u, v: p.v, ...place(p), lift: 0.8, of: p })),
  ];
  let hover: { u: number; v: number } | undefined;
  let overPin = false;
  /** A place as a part of the screen. A hand can go past its edges. */
  const part = (p: { x: number; y: number }) => ({ x: clamp(p.x / STAGE.width), y: clamp(p.y / STAGE.height) });
  /** Where a pin holds the cloth. */
  const place = (p: Pin) => ({
    x: Math.max(30, Math.min(STAGE.width - 30, p.to.x * STAGE.width)),
    y: Math.max(76, Math.min(STAGE.height - BELOW[+narrow], p.to.y * STAGE.height)),
  });
  /** Where in the window it is taken hold of, which is always clear of the buttons. This must not move the cloth, or the window would be heard. */
  const grip = (p: Pin) => {
    const { x, y } = shown(place(p).x, place(p).y);
    return { x: Math.max(30, Math.min(view.width - 30, x)), y: Math.max(76, Math.min(view.height - below(70, 130), y)) };
  };
  const spoken = ({ group, id, pitches, x, pull, open }: Hand): SilkEvent => ({ type: 'chord', group, id, pitches, x: x / STAGE.width, pull, open });
  /** Says all of a pin's chord to the engine, which begins it or, if it sounds already, only moves it. */
  const sing = (p: Pin) => {
    lit[p.group] = { u: p.u, v: p.v, open: p.open };
    synth.send({ type: 'chord', group: p.group, id: p.id, pitches: p.pitches, source: p.slot + 2, x: p.to.x, pull: p.pull, open: p.open, level: loud(p, synth.time) });
  };
  /** Pinned chords move to the key and scale there are now. */
  function retune() {
    for (const p of pins.list) {
      const { pitches, name } = chordAt(p.u, p.v);
      if (pitches.every((pitch, i) => pitch === p.pitches[i])) continue;
      Object.assign(p, { pitches, id: naming(name) });
      for (const h of hands.values()) if (h.pin === p) Object.assign(h, { pitches, id: p.id });
      sing(p);
    }
  }
  /** The pin under a hand. How near that is, is how near it looks. */
  const pinAt = (hand: { x: number; y: number }, near = NEAR) => {
    const { x, y } = shown(hand.x, hand.y);
    return pins.list.filter((p) => !held(p)).map((p) => {
      const on = grip(p);
      return { p, far: Math.hypot(on.x - x, on.y - y) };
    }).filter(({ far }) => far < near).sort((a, b) => a.far - b.far)[0]?.p;
  };
  const showCursor = () => (canvas.dataset.cursor = hands.size ? 'pull' : overPin ? 'pin' : 'open');

  canvas.onpointerdown = (e) => {
    if (e.button !== 0 || early()) return;
    canvas.setPointerCapture(e.pointerId);
    down(e.pointerId, at(e), settings.pinOn !== e.shiftKey);
  };
  /** A hand closes on the cloth, at a place on the stage. */
  function down(id: number, { x, y }: { x: number; y: number }, keep: boolean, free = false) {
    const pin = pinAt({ x, y }, free ? NEAR_HAND : NEAR);
    if (pin) {
      const from = { x: pin.from.x * STAGE.width, y: pin.from.y * STAGE.height };
      const now = place(pin);
      const come = Math.hypot(now.x - from.x, now.y - from.y) || 1;
      const more = cloth.given(come) / come;
      const off = { x: from.x + (now.x - from.x) * more - x, y: from.y + (now.y - from.y) * more - y };
      hands.set(id, { group: pin.group, id: pin.id, u: pin.u, v: pin.v, from, ...now, off, at: clock(), pull: pin.pull, open: pin.open, pitches: pin.pitches, pin, keep: true, free });
    } else {
      const { u, v } = cloth.under(x, y);
      const { pitches, name } = chordAt(u, v);
      const h: Hand = { group: take(), id: naming(name), u, v, from: { x, y }, x, y, off: { x: 0, y: 0 }, at: clock(), pull: 0, open: 0.4, pitches, keep, free };
      hands.set(id, h);
      lit[h.group] = { u, v, open: 0.5 };
      send(spoken(h));
      cloth.poke(u, v, 1);
    }
    hover = undefined;
    showCursor();
    shell.touched();
  }
  canvas.onpointermove = (e) => move(e.pointerId, at(e), e.pointerType === 'touch');
  function move(id: number, { x, y }: { x: number; y: number }, touch: boolean) {
    const h = hands.get(id);
    if (!h) {
      hover = touch ? undefined : cloth.under(x, y);
      overPin = !touch && !!pinAt({ x, y });
      showCursor();
      return;
    }
    const others = h.free ? [] : holding().filter((o) => o.of !== h && o.of !== h.pin);
    Object.assign(h, cloth.reach(h, h.from, { x: x + h.off.x, y: y + h.off.y }, others));
    shape(h);
  }
  function shape(h: Hand) {
    h.pull = pulled(h.from, h.x, h.y);
    h.open = opening(h.from, h.y);
    const { pull, open } = h;
    if (h.pin) Object.assign(h.pin, { pull, open, to: part(h) });
    send({ type: 'pull', group: h.group, pull, open, x: h.x / STAGE.width });
  }
  /** A hand opens: `up` if it let go, and not if it was taken away. */
  const lift = (id: number, up: boolean, touch: boolean) => {
    const h = hands.get(id);
    if (!h) return;
    hands.delete(id);
    hover = touch ? undefined : cloth.under(h.x, h.y);
    if (h.pin) {
      // Taken back to where it came from, it slips out.
      if (h.pull < FOLD && up) unpin(h.pin);
      else pins.time(settings.bars, synth.time);
    } else if (up && h.keep && !early() && (h.pull >= FOLD || clock() - h.at > HOLD)) pin(h);
    else release(h.group);
    showCursor();
  };
  function pin(h: Hand) {
    const { group, id, u, v, pitches, pull, open } = h;
    const { pin: p, gone } = pins.add({ group, id, u, v, from: part(h.from), to: part(h), pitches, pull, open }, settings.bars, synth.time);
    if (gone) drop(gone);
    show();
    sing(p);
  }
  canvas.onpointerup = canvas.onpointercancel = (e) => lift(e.pointerId, e.type === 'pointerup', e.pointerType === 'touch');
  canvas.onpointerleave = () => {
    hover = undefined;
    overPin = false;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();

  // ---- Hands in the camera ----

  /** Hands the camera sees. Each is a hand like a pointer's, with an id no pointer has. */
  interface Seen { gesture: Gesture; palm: Mark; x: number; y: number; to: { x: number; y: number }; at: number; from?: { x: number; y: number }; glow: HTMLElement; line: HTMLElement }
  const seen = new Map<number, Seen>();
  let unseen = 0;
  const mark = (className: string) => Object.assign(document.createElement('div'), { className });
  /** Pinching thumb and finger and dragging pulls the silk along from where they closed, as the pointer does. Anything less only shows where the hand is. */
  function follow(found: Mark[][], time: number, wide = camera.wide) {
    if (canvas.parentElement!.hidden) return setCamera(false);
    shell.note('follow', found, time, wide);
    const before = [...seen];
    const palms = found.map(palm);
    const closed: boolean[] = [];
    pair(before.map(([, s]) => s.palm), palms).forEach((was, i) => {
      const [id, s]: readonly [number, Seen] = was >= 0 ? before[was] : [--unseen, { gesture: new Gesture(), palm: palms[i], x: 0, y: 0, to: { x: 0, y: 0 }, at: 0, glow: mark('glow'), line: mark('tug') }] as const;
      const held = s.gesture.pinched;
      const { x, y, pinched } = s.gesture.read(found[i], time, STAGE, wide);
      closed[i] = pinched;
      if (!seen.has(id)) {
        canvas.after(s.line, s.glow);
        Object.assign(s, { x, y });
      }
      seen.set(id, Object.assign(s, { palm: palms[i], to: { x, y }, at: clock() }));
      if (!pinched) s.from = undefined;
      else if (!held) s.from = { x: Math.max(0, Math.min(STAGE.width, x)), y: Math.max(0, Math.min(STAGE.height, y)) };
      if (s.from && !early() && Math.hypot(x - s.from.x, y - s.from.y) > DRAG * cloth.slack) {
        down(id, s.from, settings.pinOn, true);
        s.from = undefined;
        steps.hidden = true;
        document.body.classList.remove('fresh');
      }
      const h = hands.get(id);
      if (h && !pinched) {
        // Hardly pulled, or brought back to where it was picked up, it is let go, however long it was held.
        h.keep &&= h.pull >= KEEP;
        lift(id, true, false);
      }
    });
    sketch(marked, found, closed);
    const says = !found.length ? 'Show a hand' : [...seen.keys()].some((id) => hands.has(id)) ? 'Holding the silk' : closed.some(Boolean) ? 'Now drag' : 'Fingertips together';
    if (caption.textContent !== says) caption.textContent = says;
    // The step to do now.
    [...steps.children].forEach((li, i) => li.classList.toggle('now', i === (!found.length ? 0 : closed.some(Boolean) ? 2 : 1)));
  }
  function gone(id: number) {
    lift(id, false, true);
    hover = undefined;
    seen.get(id)?.glow.remove();
    seen.get(id)?.line.remove();
    seen.delete(id);
  }
  const camera = new Camera(follow);
  const handsButton = document.getElementById('hands')!;
  const marked = document.querySelector<HTMLCanvasElement>('#hands-view canvas')!;
  const caption = document.querySelector('#hands-view figcaption')!;
  marked.before(camera.video);
  /** How to hold the silk, step by step, until a hand has done it. */
  const steps = document.querySelector<HTMLElement>('#hands-view ol')!;
  async function setCamera(on: boolean) {
    handsButton.setAttribute('aria-pressed', String(on));
    if (!on) {
      delete handsButton.dataset.waiting;
      camera.stop();
      for (const id of seen.keys()) gone(id);
      sketch(marked, [], []);
      return;
    }
    handsButton.dataset.waiting = '';
    caption.textContent = 'Starting the camera';
    for (const li of steps.children) li.classList.remove('now');
    try {
      await camera.start();
    } catch (e) {
      tell((e as Error).message);
      setCamera(false);
    } finally {
      // Unless it was turned off and on again, and is still waiting.
      if (camera.on || handsButton.ariaPressed !== 'true') delete handsButton.dataset.waiting;
    }
  }
  // By what it shows, so that a second press while the camera is being asked for turns it off.
  handsButton.onclick = () => setCamera(handsButton.ariaPressed !== 'true');
  document.addEventListener('visibilitychange', () => document.hidden && setCamera(false));
  // So that a picture of hands can be made without one.
  if (import.meta.env.DEV) Object.assign(window, { silkHands: follow });

  // ---- Keys ----

  /** Keys held, each a note of its own over the chords. */
  interface Note { group: number; id: number; pitch: number; u: number; vel: number; pull: number; open: number }
  const keys = new Map<string, Note>();
  const struck = ({ group, id, pitch, u, pull, open }: Note): SilkEvent => ({ type: 'chord', group, id, pitches: [pitch], x: u, pull, open });
  const sustained = new Set<number>();
  let pedal = false;
  const shift = { col: 0, row: 0 };
  function play(key: string, pitch: number, vel: number, u: number) {
    const old = keys.get(key);
    if (old) release(old.group);
    const group = take();
    const note = { group, id: naming(tuning.describe(pitch).name), pitch, u, vel, pull: vel, open: 0.45 };
    keys.set(key, note);
    lit[group] = { u, v: 0.55, open: 0.8 };
    send(struck(note));
    cloth.poke(u, 0.55, 0.4 + vel);
  }

  const pinButton = document.getElementById('pin')!;
  const breezeButton = document.getElementById('breeze')!;
  const syncButtons = () => {
    pinButton.setAttribute('aria-pressed', String(settings.pinOn));
    breezeButton.setAttribute('aria-pressed', String(settings.breezeOn));
    shell.renamed();
  };
  pinButton.onclick = () => {
    settings.pinOn = !settings.pinOn;
    save(STORE, settings);
    syncButtons();
  };
  const setBreeze = (on: boolean) => {
    settings.breezeOn = on;
    if (!on) {
      still();
      breezeTrack.mute = breezeTrack.solo = false;
    }
    save(STORE, settings);
    syncButtons();
    show();
  };
  breezeButton.onclick = () => setBreeze(!settings.breezeOn);

  const program: Program = {
    acts: { follow },
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 4,
    changed(which) {
      if (!which || ['key', 'scale', 'octave', 'temperament', 'names'].includes(which)) {
        tune();
        retune();
      }
      if (!which || which === 'bars') pins.time(settings.bars, synth.time);
      if (!settings.breezeOn) still();
      show();
      syncButtons();
      pushSound();
    },
    hint() {
      const text = `Pull the silk to open a chord.${settings.pinOn ? ' Let go and it stays.' : ''}`;
      return { mouse: text, touch: text };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shift, { col: 0, row: 0 });
    },
    wake() {
      still();
      pushSound();
      said.clear();
      show();
      pins.list.forEach(sing);
      // What was taken hold of before there was a sound to make begins now.
      for (const h of hands.values()) if (!h.pin) synth.send(spoken(h));
      for (const n of keys.values()) synth.send(struck(n));
    },
    layout: () => scene.resize(STAGE.width, STAGE.height),
    play() {
      if (settings.breezeOn && synth.running) blow(synth.time);
      for (const p of said.keys()) if (!pins.list.includes(p)) said.delete(p);
      for (const p of pins.list) {
        const level = loud(p, synth.time);
        if (Math.abs(level - (said.get(p) ?? -1)) < 0.004) continue;
        said.set(p, level);
        send({ type: 'level', group: p.group, level });
      }
    },
    keys: {
      note: (key, midi, vel) => play(key, tuning.tune(midi), vel, clamp((midi - 30) / 66)),
      place(key, col, row, vel) {
        const i = Math.max(0, col + shift.col + (row + shift.row) * tuning.size);
        play(key, tuning.note(i).pitch, vel, clamp(((i % dyed.length) + 0.5) / dyed.length));
      },
      shift(cols, rows) {
        shift.col = Math.max(0, Math.min(tuning.size - 1, shift.col + cols));
        shift.row = Math.max(0, Math.min(4, shift.row + rows));
        return { ...shift };
      },
      up(key) {
        const note = keys.get(key);
        if (!note) return;
        keys.delete(key);
        if (pedal) sustained.add(note.group);
        else release(note.group);
      },
      shape(key, { timbre, press }) {
        const note = keys.get(key);
        if (!note) return;
        if (timbre !== undefined) note.open = timbre;
        if (press !== undefined) note.pull = Math.max(note.vel, press);
        send({ type: 'pull', group: note.group, pull: note.pull, open: note.open, x: note.u });
      },
      bend(semitones) {
        wheel = semitones;
        pushSound();
      },
      setPedal(on) {
        pedal = on;
        if (on) return;
        for (const group of sustained) release(group);
        sustained.clear();
      },
      silence() {
        for (const { group } of keys.values()) release(group);
        for (const group of sustained) release(group);
        keys.clear();
        sustained.clear();
        for (const h of hands.values()) if (!h.pin) release(h.group);
        hands.clear();
      },
      release(which = () => true) {
        for (const key of [...keys.keys()]) if (which(key)) this.up(key);
        if (which('pedal')) this.setPedal(false);
      },
    },
    draw(dt, now) {
      const heard = synth.time - synth.latency;
      const front = pins.front(heard, settings.bars);
      const gust = calm ? 0 : settings.breezeOn ? 1 : 0.25;
      cloth.move(dt, holding(), settings.breezeOn ? front : -1, gust);

      const lights: Light[] = lit.map((l, group) => ({ ...l, level: (synth.detail?.[group] ?? 0) + (group === pointed?.group ? 0.5 : 0) }));
      lights.sort((a, b) => b.level - a.level);
      scene.draw(dt, now, cloth, lights.slice(0, LIGHTS), dyed.map((c) => c.tonic), front, settings.breezeOn ? 1 : 0, hands.size || !hover ? undefined : bandAt(hover.u));

      for (const [id, s] of seen) {
        const { to, gesture, glow, line, at } = s;
        const h = hands.get(id);
        // Here, and not only as pictures come, so that a camera that stops lets go too.
        if (now - at > (h ? LOST_HOLDING : LOST)) {
          gone(id);
          continue;
        }
        const come = 1 - Math.exp(-dt / EASE);
        s.x += (to.x - s.x) * come;
        s.y += (to.y - s.y) * come;
        move(id, s, false);
        // The light is always where the fingers are. While they hold the silk, a thread runs back to where it was picked up.
        const on = shown(s.x, s.y);
        glow.style.translate = `${on.x.toFixed(1)}px ${on.y.toFixed(1)}px`;
        glow.classList.toggle('pinched', gesture.pinched);
        line.classList.toggle('held', !!h);
        if (!h) continue;
        const from = shown(h.from.x, h.from.y);
        line.style.width = `${Math.hypot(on.x - from.x, on.y - from.y).toFixed(1)}px`;
        line.style.transform = `translate(${from.x.toFixed(1)}px, ${from.y.toFixed(1)}px) rotate(${Math.atan2(on.y - from.y, on.x - from.x).toFixed(4)}rad)`;
      }
      for (const [p, sign] of signs) {
        const { x, y } = grip(p);
        // Below the fold, or above it near the bottom.
        sign.style.translate = `${x.toFixed(1)}px ${(y + (y > view.height - below(70, 130) - 40 ? -70 : 14)).toFixed(1)}px`;
        sign.classList.toggle('off', !gains[p.slot + 2]);
      }
      marks.forEach((m, i) => {
        const on = cloth.where((i + 0.5) / marks.length, 0.86);
        const { x, y } = shown(on.x, on.y);
        m.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      });
    },
    readout() {
      const h = [...hands.values()].at(-1);
      if (h) return called.get(h.id) ?? '';
      const key = [...keys.values()].at(-1);
      if (key) return tuning.spell(key.pitch);
      return hover ? chordAt(hover.u, hover.v).name : '';
    },
    letGo() {
      for (const h of hands.values()) if (!h.pin) release(h.group);
      hands.clear();
      hover = undefined;
      showCursor();
    },
    stop() {
      this.keys.silence();
      pins.list.length = 0;
      setBreeze(false);
      freed.fill(0);
      synth.send({ type: 'panic' });
      showCursor();
    },
    keep() {
      const spot = ({ x, y }: { x: number; y: number }) => ({ x: short(x), y: short(y) });
      return {
        pins: pins.list.map(({ slot, mute, solo, u, v, from, to, pull, open }) => ({ slot, mute, solo, u: short(u), v: short(v), from: spot(from), to: spot(to), pull: short(pull), open: short(open) })),
        breeze: { ...breezeTrack },
      };
    },
    open(kept) {
      this.letGo();
      pins.list.forEach(drop);
      pins.list.length = 0;
      const spot = (p: unknown) => ({ x: num(obj(p).x, 0, 1, 0.5), y: num(obj(p).y, 0, 1, 0.5) });
      for (const { slot, mute, solo, ...p } of slotted(obj(kept).pins)) {
        const [u, v] = [num(p.u, 0, 1, 0.5), num(p.v, 0, 1, 0.5)];
        const { pitches, name } = chordAt(u, v);
        pins.list.push({ slot, mute, solo, u, v, pitches, group: take(), id: naming(name), from: spot(p.from), to: spot(p.to), pull: num(p.pull, 0, 1), open: num(p.open, 0, 1), start: 0, beats: 4 });
      }
      pins.time(settings.bars, synth.time);
      Object.assign(breezeTrack, mixed(obj(kept).breeze));
      said.clear();
      show();
      pins.list.forEach(sing);
    },
  };
  // Opening nothing takes away all that is kept, and leaves the switches as they are.
  document.getElementById('silk-clear')!.onclick = () => program.open({});
  return program;
}
