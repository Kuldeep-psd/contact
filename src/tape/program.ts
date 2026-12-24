import { obj } from '../arrangement';
import { calm, narrow } from '../device';
import type { Program, Shell } from '../program';
import { tell } from '../recording';
import { Scope, TRAIL_COLOURS } from '../scope';
import { load } from '../settings';
import { even } from '../stage';
import { SOURCES } from '../synth/instrument';
import { Timeline } from '../timeline';
import { Tuning } from '../tuning';
import { along, DECK, LANES, laneAt, laneY, nearest, reach, run } from './deck';
import type { TapeInside } from './engine';
import type { Asked } from './maker';
import { icon } from './icons';
import { MADE, SAMPLES, type By, type Made, type Sample } from './samples';
import { Scene, type LaneLook } from './scene';
import { DEFAULTS, GROUPS, STORE } from './settings';
import { FIRST, START } from './start';
import { cut, insert, kept, length, lift, opened, pieceAt, print, resized, sound, splices, tape as loop, turn, type Piece, type Tape } from './tapes';

const canvas = document.querySelector<HTMLCanvasElement>('#tape canvas')!;
const badges = document.getElementById('tapes')!;
const labels = document.getElementById('tape-labels')!;
const menu = document.getElementById('tape-sounds')!;

/** The rate the sound runs at, everywhere. */
const SR = 48000;
/** Pixels a press may wander and still be a tap, and how near counts as on the tape. Fingers need more. */
const TAP = 9;
/** Seconds a press on a tape can last and still be a tap, and that a piece takes to turn round. */
const QUICK = 0.3;
const TURN = 0.32;
const NEAR = { mouse: 5, touch: 12 };
/** Where a lane's label ends, on the plate just short of its head; on a phone, inside the loop past its first roller. */
const LABEL_X = narrow ? DECK.head + DECK.r + 4 : DECK.head - DECK.r - DECK.tape * 1.85 - 14;
/** How long a loop made from a lane's + is, in beats. */
const FRESH = 4;
const colour = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
const wrap = (u: number, beats: number) => ((u % beats) + beats) % beats;
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

/** What a hand is doing. `down` is where it came down in the window, `from` the same on the stage. */
type Hand = { down: { x: number; y: number }; from: { x: number; y: number }; x: number; y: number; moved: boolean; last: { x: number; y: number; t: number } } & (
  | { has: 'ground'; does: 'new' | 'cut'; lane: number; beats: number }
  /** `u` is the beat of the tape it came down on, and `at` when. */
  | { has: 'tape'; tape: Tape; does: 'hold' | 'drag'; speed: number; pace: number; u: number; at: number }
  | { has: 'piece'; tape: Tape; piece: Piece; index: number }
  /** The far roller of a loop, dragged to make it longer or shorter: its pieces as they were, and how far the hand is from the roller. */
  | { has: 'end'; tape: Tape; pieces: Piece[]; dx: number }
);

/** Loops of tape that you put sounds on, cut and hold. Each goes round by itself, as long as it is. */
export function tape(shell: Shell): Program {
  const { synth, tempo, clock } = shell;
  const settings = load(STORE, DEFAULTS);
  const scene = new Scene(canvas, TRAIL_COLOURS.map(colour));
  const tapes: Tape[] = [];
  const hands = new Map<number, Hand>();
  /** Every sample there is, made here, under their names. */
  const samples = new Map<string, Sample>();
  let current: Made = FIRST;
  let tuning: Tuning;
  const tune = () => {
    try {
      tuning = new Tuning(settings);
    } catch {
      Object.assign(settings, { key: DEFAULTS.key, scale: DEFAULTS.scale });
      tuning = new Tuning(settings);
    }
  };

  // ---- Samples ----

  /** What the samples here are made in: when it changes, they are made again. */
  const by = (): By => ({ key: settings.key, scale: settings.scale, temperament: settings.temperament, a4: settings.a4, bpm: settings.bpm });
  const maker = new Worker(new URL('./maker.ts', import.meta.url), { type: 'module' });
  let asked = 0;
  /** What each sample was last asked for in, and the number of that asking, so an answer that is out of date is left. */
  const wanted = new Map<Made, { made: string; id: number }>();
  const ask = (name: Made) => {
    const made = JSON.stringify(by());
    if (wanted.get(name)?.made === made) return;
    wanted.set(name, { made, id: ++asked });
    maker.postMessage({ id: asked, name, by: by(), sr: SR } satisfies Asked);
  };
  maker.onmessage = ({ data: { id, sample } }: MessageEvent<{ id: number; sample: Sample }>) => {
    const name = sample.name as Made;
    if (wanted.get(name)?.id !== id) return;
    samples.set(name, sample);
    for (const t of tapes) if (t.pieces.some((p) => p.sample === name)) refresh(t);
  };
  /** Makes again, in the key and at the tempo there are now, the samples on tapes, and the one to come. */
  let remaking = 0;
  const remake = (soon = 0) => {
    clearTimeout(remaking);
    remaking = window.setTimeout(() => {
      const used = new Set<string>([current, ...tapes.flatMap((t) => t.pieces.map((p) => p.sample))]);
      for (const name of MADE) if (used.has(name)) ask(name as Made);
    }, soon);
  };
  const named = (name: string) => samples.get(name)?.label ?? SAMPLES.find((s) => s.name === name)?.label ?? 'blank tape';
  const known = (name: string) => MADE.includes(name);
  /** What is on a tape, as it is kept. */
  const pieces = (t: Tape) => JSON.stringify(kept([t], known)[0].pieces);

  // ---- Sound ----

  /** Before the sound has started, only the press that is starting it may play. */
  const early = () => !synth.running && clock() - shell.woken() > 1;
  const opened_ = clock();
  const beatNow = () => tempo.beatAt(synth.running ? synth.time : clock() - opened_);
  /** The beat that comes out of the speakers now, which is what is to be seen. */
  const beatHeard = () => (synth.running ? tempo.beatAt(synth.time - synth.latency) : beatNow());
  let wheel = 0;
  const sendTempo = () => synth.send({ type: 'tempo', beat: tempo.beatAt(synth.time), time: synth.time, bpm: tempo.bpm });
  const pushSound = () => {
    const { age, wow, space, volume, a4, bpm } = settings;
    synth.send({ type: 'params', values: { age, wow, space, volume, bend: wheel + 12 * Math.log2(a4 / 440) } });
    tempo.set(bpm, synth.time);
    sendTempo();
  };
  /** Lag, speed and loudness of each tape, as the engine last said. */
  const motion = (slot: number) => {
    const d = synth.detail;
    return d && d.length >= (slot + 1) * 3 ? { lag: d[slot * 3], speed: d[slot * 3 + 1], level: d[slot * 3 + 2] } : { lag: 0, speed: 1, level: 0 };
  };
  /** Which beat of a tape is at its head. */
  const atHead = (t: Tape, beat = beatHeard()) => wrap(beat - motion(t.slot).lag - t.start, t.beats);
  /** Sends what is on a tape to be played from `at`, and prints it. */
  function refresh(t: Tape, at = 0) {
    const data = sound(t, samples, settings.bpm, SR);
    scene.print(t.slot, print(data, t.beats), t.pieces);
    if (!early()) synth.send({ type: 'tape', source: t.slot + 2, data, beats: t.beats, start: t.start, at: at || synth.time });
  }
  /** Lifts or lets go of a tape: 0 stops it, near 1 drags it, null lets it go. */
  const hold = (t: Tape, speed: number | null) => synth.send({ type: 'hand', source: t.slot + 2, speed });

  const timeline = new Timeline(tempo, (pitch) => tuning.describe(pitch).name);
  const scope = new Scope<Tape>(synth, timeline, {
    layers: ['Tapes', 'Keys', 'Hiss', 'Room'],
    values: (s) => {
      const { running, held, keys, hiss, reverb } = s as unknown as TapeInside;
      return [running ? `${running} going round${held ? `, ${held} held` : ''}` : 'none', keys ? `${keys} ringing` : 'silent', hiss > -120 ? `${Math.round(hiss)} dB` : 'none', `${reverb.toFixed(1)} s`];
    },
    other: '', kept: 'Tape',
    wave: '#c98a4e', whole: '#f0c99a', panel: '#17110d', grid: '#2c221b', bars: '#5a4232', faint: '#b39c87', text: '#f4e9dd',
  });

  // ---- What is kept ----

  const gains = Array<number>(SOURCES).fill(1);
  const signs = new Map<Tape, HTMLButtonElement>();
  let pointed: Tape | undefined;
  function show() {
    const soloing = tapes.some((t) => t.solo);
    for (const t of tapes) {
      gains[t.slot + 2] = +(soloing ? t.solo : !t.mute);
      synth.send({ type: 'level', source: t.slot + 2, level: gains[t.slot + 2] });
    }
    for (const [t, sign] of signs)
      if (!tapes.includes(t)) {
        sign.remove();
        signs.delete(t);
        if (pointed === t) pointed = undefined;
      }
    for (const t of tapes) {
      if (signs.has(t)) continue;
      const sign = Object.assign(document.createElement('button'), { type: 'button', title: `Take tape ${t.slot + 1} off`, ariaLabel: `Take tape ${t.slot + 1} off` });
      sign.append(String(t.slot + 1), Object.assign(document.createElement('span'), { textContent: '×' }));
      sign.style.setProperty('--trail', TRAIL_COLOURS[t.slot]);
      sign.onclick = () => takeOff(t);
      sign.onpointerenter = () => (pointed = t);
      sign.onpointerleave = () => (pointed = undefined);
      signs.set(t, sign);
      badges.append(sign);
    }
    scope.show(tapes, null, gains);
  }
  function takeOff(t: Tape) {
    const at = tapes.indexOf(t);
    if (at < 0) return;
    tapes.splice(at, 1);
    synth.send({ type: 'erase', source: t.slot + 2 });
    scene.print(t.slot, new Float32Array(0), []);
    for (const [id, h] of hands) if (h.has !== 'ground' && h.tape === t) hands.delete(id);
    show();
  }
  scope.onMix = (what, t) => {
    if (!t) return;
    const on = !t[what];
    t.mute = t.solo = false;
    t[what] = on;
    show();
  };
  scope.onPoint = (t) => (pointed = t);

  /** The lane a new loop goes in: the free one nearest a height, or, with none free, that of the oldest loop. */
  const laneFor = (y: number) => {
    const free = Array.from({ length: LANES }, (_, i) => i).filter((i) => !tapes.some((t) => t.slot === i));
    if (!free.length) return tapes[0].slot;
    const want = laneAt(y);
    return free.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
  };
  /** A new loop with a sample on it, which comes in on the next beat, in step with the bar. */
  function make(lane: number, beats: number, sample: string) {
    const old = tapes.find((t) => t.slot === lane);
    if (old) takeOff(old);
    // Before the sound runs, its clock is where it will start from: a loop made by the press that starts it plays at once.
    const beat = synth.running ? beatNow() : tempo.beatAt(synth.time);
    const t = loop(lane, beats, sample, Math.floor(beat / 4) * 4);
    tapes.push(t);
    if (MADE.includes(sample) && !samples.has(sample)) ask(sample as Made);
    refresh(t, synth.running ? tempo.timeAt(Math.ceil(beat + 0.05)) : 0);
    show();
    return t;
  }

  // ---- Hands ----

  let told = { text: '', till: 0 };
  const say = (text: string, seconds = 1.6) => (told = { text, till: clock() + seconds });
  /** Where the pointer is on the stage, as the tape goes on under it. */
  let at_ = { x: 0, y: 0 };
  let hover: { tape: Tape; u: number } | 'ground' | undefined;
  /** The piece last turned round, and when. */
  let turned: { tape: Tape; from: number; beats: number; at: number } | undefined;
  let blade = { ax: 0, ay: 0, bx: 0, by: 0, at: -9 };

  /** The tape under a point on the stage, how far along it, and which beat of it is there. */
  function under(x: number, y: number, touch = false) {
    let best: { tape: Tape; s: number; u: number; far: number } | undefined;
    for (const t of tapes) {
      if (Math.abs(y - laneY(t.slot)) > DECK.pitch / 2) continue;
      const { side, s } = nearest(t.beats, t.slot, x, y);
      const far = Math.abs(side) - DECK.tape / 2;
      if (far < (touch ? NEAR.touch : NEAR.mouse) && (!best || far < best.far)) best = { tape: t, s, u: wrap(atHead(t) - s / DECK.beat, t.beats), far };
    }
    return best;
  }
  /** The loop whose far roller is at a point on the stage: on it, on the tape round it, or just beyond, within its own lane. */
  const endAt = (x: number, y: number) =>
    tapes.find((t) => Math.abs(y - laneY(t.slot)) < DECK.pitch / 2 && Math.hypot(x - DECK.head - run(t.beats), y - laneY(t.slot)) < DECK.r + DECK.tape * 1.5);
  let overEnd = false;
  const showCursor = () => {
    const h = [...hands.values()].at(-1);
    canvas.dataset.cursor = h ? (h.has === 'ground' ? (h.does === 'cut' ? 'cut' : 'make') : h.has === 'end' ? 'end' : 'hold') : overEnd ? 'end' : hover && hover !== 'ground' ? 'tape' : 'make';
  };
  /** Cuts every tape the stroke from one point to the next goes across. */
  function slash(a: { x: number; y: number }, b: { x: number; y: number }) {
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 2));
    for (const t of tapes) {
      let was = nearest(t.beats, t.slot, a.x, a.y);
      for (let k = 1; k <= steps; k++) {
        const [x, y] = [a.x + ((b.x - a.x) * k) / steps, a.y + ((b.y - a.y) * k) / steps];
        const now = nearest(t.beats, t.slot, x, y);
        if (Math.sign(now.side) !== Math.sign(was.side) && Math.abs(now.side) < DECK.tape * 2 && Math.abs(was.side) < DECK.tape * 2 && cut(t, atHead(t) - now.s / DECK.beat)) {
          scene.print(t.slot, print(sound(t, samples, settings.bpm, SR), t.beats), t.pieces);
          say(narrow ? 'Tap to flip' : 'Now tap a piece to play it backwards', 3);
        }
        was = now;
      }
    }
  }

  canvas.onpointerdown = (e) => {
    if (e.button !== 0) return;
    // A press away from the list of sounds closes it, and does nothing else.
    if (listFor !== undefined) return close(false);
    canvas.setPointerCapture(e.pointerId);
    const { x, y } = even.at(e);
    const base = { down: { x: e.clientX, y: e.clientY }, from: { x, y }, x, y, moved: false, last: { x, y, t: clock() } };
    const on = under(x, y, e.pointerType === 'touch');
    const end = endAt(x, y);
    if (end) {
      hands.set(e.pointerId, { ...base, has: 'end', tape: end, pieces: end.pieces, dx: DECK.head + run(end.beats) - x });
      say(`Tape ${end.slot + 1}: ${end.beats} beats`);
    } else if (on) {
      hands.set(e.pointerId, { ...base, has: 'tape', tape: on.tape, does: 'hold', speed: 0, pace: 0, u: on.u, at: clock() });
      // A finger on a tape brakes it.
      hold(on.tape, 0);
      say(`Tape ${on.tape.slot + 1}: ${on.tape.beats} beats`);
    } else {
      const lane = laneFor(y);
      hands.set(e.pointerId, { ...base, has: 'ground', does: 'new', lane, beats: reach(x) });
    }
    showCursor();
    shell.touched();
  };
  canvas.onpointermove = (e) => {
    const { x, y } = even.at(e);
    const h = hands.get(e.pointerId);
    if (!h) {
      if (e.pointerType === 'touch') return;
      const on = under(x, y);
      at_ = { x, y };
      hover = on ? { tape: on.tape, u: on.u } : 'ground';
      overEnd = !!endAt(x, y);
      return showCursor();
    }
    const now = clock();
    const { last } = h;
    Object.assign(h, { x, y });
    if (!h.moved && Math.hypot(e.clientX - h.down.x, e.clientY - h.down.y) > TAP) {
      h.moved = true;
      const [dx, dy] = [x - h.from.x, y - h.from.y];
      if (h.has === 'ground') h.does = Math.abs(dy) > Math.abs(dx) ? 'cut' : 'new';
      else if (h.has === 'tape') {
        const t = h.tape;
        const { s } = nearest(t.beats, t.slot, h.from.x, h.from.y);
        const way = along(t.beats, t.slot, s);
        if (Math.abs(dx * way.dx + dy * way.dy) >= 0.6 * Math.hypot(dx, dy)) h.does = 'drag';
        else {
          // Pulled away from the loop, the piece under the hand comes with it, if there is more than one.
          const { index } = pieceAt(t, wrap(atHead(t) - s / DECK.beat, t.beats));
          const piece = lift(t, index);
          if (piece) {
            hold(t, null);
            refresh(t);
            scene.print(LANES, print(sound({ ...t, beats: piece.beats, pieces: [piece] }, samples, settings.bpm, SR), piece.beats), [piece]);
            hands.set(e.pointerId, { ...h, has: 'piece', tape: t, piece, index });
            say(`${piece.beats} ${piece.beats === 1 ? 'beat' : 'beats'} of ${named(piece.sample)}`);
          }
        }
      }
    }
    const hand = hands.get(e.pointerId)!;
    if (hand.has === 'end') {
      // Whole beats, from the pieces it had when it was taken hold of, so making it shorter and then longer loses nothing.
      const t = hand.tape;
      const beats = reach(x + hand.dx);
      if (hand.moved && beats !== t.beats) {
        t.pieces = resized(hand.pieces, beats);
        t.beats = beats;
        refresh(t);
        say(`Tape ${t.slot + 1}: ${beats} beats`);
      }
    } else if (hand.has === 'ground' && hand.moved) {
      if (hand.does === 'cut') {
        slash(last, { x, y });
        blade = { ax: hand.from.x, ay: hand.from.y, bx: x, by: y, at: now };
      } else hand.beats = reach(x);
    } else if (hand.has === 'tape' && hand.does === 'drag') {
      // With the tape's way it runs fast, against it slow: by how fast the hand goes, as far as the tape's own pace.
      const t = hand.tape;
      const { s } = nearest(t.beats, t.slot, x, y);
      const way = along(t.beats, t.slot, s);
      const dt = Math.max(0.008, now - last.t);
      const pace = ((x - last.x) * way.dx + (y - last.y) * way.dy) / dt / (DECK.beat * (tempo.bpm / 60));
      hand.pace += (pace - hand.pace) * Math.min(1, dt * 12);
      const speed = clamp(1 + 0.2 * Math.tanh((hand.pace - 1) * 0.7), 0.8, 1.18);
      if (Math.abs(speed - hand.speed) > 0.004) {
        hand.speed = speed;
        hold(t, speed);
        say(speed < 0.97 ? 'Slower' : speed > 1.03 ? 'Faster' : `Tape ${t.slot + 1}`, 0.6);
      }
    }
    hand.last = { x, y, t: now };
    showCursor();
  };
  /** Turns round the piece that was tapped. A tape that is not cut has none to turn. */
  function tap(t: Tape, u: number) {
    if (t.pieces.length < 2) return say(narrow ? 'Swipe to cut' : 'Swipe across it to cut it, then tap a piece', 3);
    const { index, from } = pieceAt(t, u);
    turn(t, index);
    turned = { tape: t, from, beats: t.pieces[index].beats, at: clock() };
    refresh(t);
    say(t.pieces[index].back ? 'Backwards' : 'Forwards');
  }
  const lift_ = (e: PointerEvent) => {
    const h = hands.get(e.pointerId);
    if (!h) return;
    hands.delete(e.pointerId);
    const gone = e.type !== 'pointerup';
    if (h.has === 'tape') {
      hold(h.tape, null);
      if (!gone && !h.moved && clock() - h.at < QUICK) tap(h.tape, h.u);
    } else if (h.has === 'piece') {
      const { tape: from, piece, index } = h;
      const onto = gone ? undefined : landing(h);
      if (onto && insert(onto, piece, wrap(atHead(onto) - nearest(onto.beats, onto.slot, h.x, h.y).s / DECK.beat, onto.beats))) {
        refresh(onto);
        if (onto !== from) say(`Tape ${onto.slot + 1}: ${onto.beats} beats`);
      } else if (gone || onto) {
        // Let go of by the system, or with no room for it where it was put: it goes back.
        from.pieces.splice(index, 0, piece);
        from.beats += piece.beats;
        refresh(from);
        if (onto) say(`That loop is as long as it can be`);
      } else say(`Tape ${from.slot + 1}: ${from.beats} beats`);
    } else if (h.has === 'ground' && !gone && (h.does === 'new' || !h.moved)) {
      make(h.lane, h.moved ? h.beats : reach(h.x), current);
      say(`${named(current)}, ${tapes.at(-1)!.beats} beats`);
    }
    showCursor();
  };
  /** The loop a piece in the hand would be spliced into, if it were let go now. */
  function landing(h: { x: number; y: number }) {
    const lane = laneAt(h.y);
    return tapes.find((t) => t.slot === lane && Math.abs(h.y - laneY(lane)) < DECK.pitch / 2);
  }
  canvas.onpointerup = lift_;
  canvas.onpointercancel = lift_;
  canvas.onpointerleave = () => {
    hover = undefined;
    overEnd = false;
  };
  canvas.oncontextmenu = (e) => e.preventDefault();

  // ---- The labels on the plate, and the list of sounds ----

  /** A button on the plate for each lane: what is on its tape, or a + where there is none. */
  const tags = Array.from({ length: LANES }, (_, lane) => {
    const b = Object.assign(document.createElement('button'), { type: 'button' });
    b.ariaHasPopup = 'menu';
    b.ariaExpanded = 'false';
    b.style.setProperty('--trail', TRAIL_COLOURS[lane]);
    b.onclick = () => (listFor === lane ? close() : unfold(lane));
    b.onpointerenter = () => (pointed = tapes.find((t) => t.slot === lane));
    b.onpointerleave = () => (pointed = undefined);
    labels.append(b);
    return b;
  });
  labels.classList.toggle('narrow', narrow);
  /** The sounds on a tape, each once, in the order they first come; none for blank tape. */
  const soundsOn = (t: Tape) => [...new Set(t.pieces.map((p) => p.sample))].filter((n): n is Made => MADE.includes(n));
  /** Writes each lane's label again, when what it says has changed. */
  function relabel() {
    for (const [lane, b] of tags.entries()) {
      const t = tapes.find((t) => t.slot === lane);
      const on = t ? soundsOn(t) : [];
      const said = t ? on.join(' ') || '-' : '';
      if (b.dataset.said === said) continue;
      b.dataset.said = said;
      b.classList.toggle('empty', !t);
      const name = !t ? '' : on.length > 1 ? 'Mixed' : on.length ? named(on[0]) : 'Blank';
      b.innerHTML = t ? on.slice(0, 3).map(icon).join('') + `<span>${name}</span>` : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>';
      const list = new Intl.ListFormat('en').format(on.map(named)) || 'blank tape';
      b.title = t ? `Tape ${lane + 1}: ${list}. Change its sound` : `Add a loop on lane ${lane + 1}`;
      b.ariaLabel = b.title;
    }
  }
  const items = new Map<Made, HTMLButtonElement>();
  for (const { name, label } of SAMPLES) {
    const b = Object.assign(document.createElement('button'), { type: 'button', innerHTML: `${icon(name)}<span>${label}</span>` });
    b.setAttribute('role', 'menuitemradio');
    b.onclick = () => choose(name);
    items.set(name, b);
    menu.append(b);
  }
  /** The lane the list is open for. */
  let listFor: number | undefined;
  /** Opens the list of sounds beside a lane's label, the sound on it marked, and gives it the keys. */
  function unfold(lane: number) {
    close(false);
    listFor = lane;
    const t = tapes.find((t) => t.slot === lane);
    const on = t ? soundsOn(t) : [current];
    for (const [name, b] of items) b.ariaChecked = String(on.length === 1 && on[0] === name);
    menu.ariaLabel = t ? `Sound for tape ${lane + 1}` : `Sound for a new loop on lane ${lane + 1}`;
    tags[lane].ariaExpanded = 'true';
    menu.hidden = false;
    place();
    items.get(on.length === 1 ? on[0] : 'keys')!.focus();
  }
  /** Closes the list; the keys go back to the label it came from, if they were in it and were being used. */
  function close(back = true) {
    if (listFor === undefined) return;
    const tag = tags[listFor];
    // Not after a pointer, which leaves no button with the keys, so that Space still sustains.
    const inside = !!menu.querySelector(':focus-visible');
    tag.ariaExpanded = 'false';
    menu.hidden = true;
    listFor = undefined;
    if (back && inside) tag.focus();
  }
  /** How large the labels are drawn. */
  const tagSize = () => (narrow ? 1 : clamp(even.frame().scale * 1.2, 0.72, 1));
  /** Beside its label, as near level with it as there is room for, between the name and buttons at the top and the tabs; scrolled if there is not room for all of it. */
  function place() {
    if (listFor === undefined) return;
    // Where draw() puts the label, worked out the same way, as after a resize it may not have been drawn there yet.
    const at = even.shown(LABEL_X, laneY(listFor));
    const box = menu.parentElement!.getBoundingClientRect();
    const [x, y] = [at.x + (narrow ? tags[listFor].offsetWidth : 0) + 10, at.y];
    const edge = (id: string, side: 'top' | 'bottom') => document.getElementById(id)!.getBoundingClientRect()[side] - box.top;
    const [lo, hi] = [edge('head', 'bottom') + 8, Math.min(box.height, edge('tabs', 'top')) - 8];
    menu.style.maxHeight = `${Math.max(120, hi - lo)}px`;
    const top = Math.max(lo, Math.min(hi - menu.offsetHeight, y - menu.offsetHeight / 2));
    menu.style.translate = `${x.toFixed(1)}px ${top.toFixed(1)}px`;
    menu.style.transformOrigin = `0px ${(y - top).toFixed(0)}px`;
  }
  /** Puts back the pieces a tape had, if it is still as it was after they were changed. */
  function putBack(lane: number, now: string, was: Tape['pieces']) {
    const t = tapes.find((t) => t.slot === lane && pieces(t) === now);
    if (!t) return;
    shell.note('putBack', lane, now, was);
    // Its own, as a recording keeps the ones it was given.
    t.pieces = was.map((p) => ({ ...p }));
    t.beats = length(t);
    refresh(t);
  }
  /** Puts a sound on the whole of a tape, or a new loop of it in an empty lane, and it is what the ground makes next. */
  function choose(name: Made) {
    const lane = listFor!;
    close();
    current = name;
    shell.renamed();
    if (!samples.has(name)) ask(name);
    const t = tapes.find((t) => t.slot === lane);
    const label = named(name);
    if (!t) {
      make(lane, FRESH, name);
      say(`${label}, ${FRESH} beats`);
    } else if (t.pieces.some((p) => p.sample !== name)) {
      // Each piece keeps where it was cut and where in its sound it starts, so cuts and splices stay as they were.
      const was = t.pieces.map((p) => ({ ...p }));
      for (const p of t.pieces) Object.assign(p, { sample: name, lost: undefined });
      refresh(t);
      // By what is on it, not which object it is: Clear's and Esc's Undo bring tapes back as new ones.
      const now = pieces(t);
      tell(`Tape ${lane + 1} is ${label} now.`, 'Undo', () => putBack(lane, now, was));
    }
    shell.touched();
  }
  /** Closed by something other than a click on a button of its own. */
  const shut = (back = true) => {
    shell.note('shut');
    close(back);
  };
  menu.onkeydown = (e) => {
    const all = [...items.values()];
    const at = all.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === 'Tab') {
      e.preventDefault();
      shut();
    } else if (to !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      all[(to + all.length) % all.length].focus();
    }
  };
  // A press anywhere else closes it too; one on a label is that label's to take.
  document.addEventListener('pointerdown', (e) => {
    if (listFor !== undefined && !menu.contains(e.target as Node) && !labels.contains(e.target as Node) && e.target !== canvas) shut(false);
  }, true);
  // Escape closes it before it stops everything.
  addEventListener('keydown', (e) => {
    if (listFor === undefined || e.key !== 'Escape') return;
    e.stopImmediatePropagation();
    shut();
  }, true);

  // ---- Keys ----

  const keys = new Map<string, { id: number; pitch: number }>();
  const sustained = new Set<number>();
  let pedal = false;
  let ids = 0;
  const shift = { col: 0, row: 0 };
  const damp = (id: number) => synth.send({ type: 'damp', id });
  const play = (key: string, pitch: number, vel: number) => {
    const id = ++ids;
    keys.set(key, { id, pitch });
    if (!early()) synth.send({ type: 'note', id, pitch, vel });
  };

  const empty = () => {
    for (const t of [...tapes]) takeOff(t);
  };
  document.getElementById('erase')!.onclick = empty;

  /** What there is when it is first opened. */
  function begin() {
    empty();
    for (const { slot, sample, beats } of START) {
      const t = loop(slot, beats, sample, 0);
      tapes.push(t);
      ask(sample);
      refresh(t);
    }
    current = FIRST;
    shell.renamed();
    ask(FIRST);
    show();
  }
  tune();
  begin();

  return {
    acts: { shut, putBack },
    settings, defaults: DEFAULTS, store: STORE, groups: GROUPS, scope, settles: 1,
    changed(which) {
      if (!which || ['key', 'scale', 'temperament', 'octave'].includes(which)) tune();
      pushSound();
      if (!which || ['key', 'scale', 'temperament', 'a4', 'bpm'].includes(which)) remake(which ? 350 : 0);
      show();
    },
    hint() {
      const text = (press: string) => `Swipe across a tape to cut it, then ${press.toLowerCase()} a piece to play it backwards. Hold a tape to stop it. ${press} the ground for a loop of ${named(current)}.`;
      return { mouse: text('Click'), touch: text('Tap') };
    },
    reset() {
      Object.assign(settings, DEFAULTS);
      Object.assign(shift, { col: 0, row: 0 });
      hands.clear();
      begin();
    },
    wake() {
      pushSound();
      show();
      for (const t of tapes) refresh(t);
    },
    layout() {
      scene.resize();
      place();
    },
    play() {},
    keys: {
      note: (key, midi, vel) => play(key, tuning.tune(midi), vel),
      place(key, col, row, vel) {
        play(key, tuning.note(Math.max(0, col + shift.col + (row + shift.row) * tuning.size)).pitch, vel);
      },
      shift(cols, rows) {
        shift.col = Math.max(0, Math.min(tuning.size - 1, shift.col + cols));
        shift.row = Math.max(0, Math.min(3, shift.row + rows));
        return { ...shift };
      },
      up(key) {
        const note = keys.get(key);
        if (!note) return;
        keys.delete(key);
        if (pedal) sustained.add(note.id);
        else damp(note.id);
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
        for (const { id } of keys.values()) damp(id);
        sustained.forEach(damp);
        keys.clear();
        sustained.clear();
      },
      release(which = () => true) {
        for (const key of [...keys.keys()]) if (which(key)) this.up(key);
        if (which('pedal')) this.setPedal(false);
      },
    },
    draw(dt, now) {
      const beat = beatHeard();
      const flutter = calm ? 0 : settings.wow;
      const lanes: (LaneLook | undefined)[] = Array(LANES).fill(undefined);
      const holding = [...hands.values()];
      for (const t of tapes) {
        const m = motion(t.slot);
        lanes[t.slot] = {
          beats: t.beats, at: atHead(t, beat), level: Math.min(1, (m.level / 0.25) ** 0.7) * gains[t.slot + 2], speed: m.speed, flutter: flutter * Math.min(1, m.speed),
          chosen: (pointed === t ? 1 : 0) + (hover !== 'ground' && hover?.tape === t ? 0.6 : 0), splices: splices(t),
          held: holding.some((h) => h.has === 'tape' && h.tape === t) ? 1 : 0,
        };
      }
      // The piece under the pointer, if its tape is cut; not while a hand is doing something.
      const over = !holding.length && hover !== 'ground' && !overEnd && hover && hover.tape.pieces.length > 1 ? hover.tape : undefined;
      const pointedAt = over && under(at_.x, at_.y);
      const lit = pointedAt && pieceAt(pointedAt.tape, pointedAt.u);
      const round = turned && !calm ? (now - turned.at) / TURN : 1;
      const piece = holding.find((h): h is Extract<Hand, { has: 'piece' }> => h.has === 'piece');
      const making = holding.find((h): h is Extract<Hand, { has: 'ground' }> => h.has === 'ground' && h.does === 'new');
      const ghost = making && { lane: making.lane, beats: making.moved ? making.beats : reach(making.x), there: 1 };
      scene.draw(dt, now, lanes, {
        lit: lit && { lane: pointedAt.tape.slot, from: lit.from, beats: pointedAt.tape.pieces[lit.index].beats },
        turned: turned && round < 1 ? { lane: turned.tape.slot, from: turned.from, beats: turned.beats, round: -Math.cos(Math.PI * round) } : undefined,
        piece: piece && { x: piece.x, y: piece.y, beats: piece.piece.beats, there: landing(piece) ? 1 : 0.72 },
        ghost,
        blade: { ...blade, there: clamp(1 - (now - blade.at) / 0.35, 0, 1) },
        hands: holding.filter((h) => h.has === 'tape').map((h) => ({ x: h.x, y: h.y, press: 1 })),
      });

      for (const [t, sign] of signs) {
        const { x, y } = even.shown(DECK.head + run(t.beats) + DECK.r + (narrow ? 22 : 40), laneY(t.slot));
        sign.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
        sign.classList.toggle('off', !gains[t.slot + 2]);
      }
      relabel();
      labels.style.setProperty('--size', tagSize().toFixed(3));
      for (const [lane, tag] of tags.entries()) {
        const { x, y } = even.shown(LABEL_X, laneY(lane));
        tag.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
        tag.classList.toggle('off', !!tapes.find((t) => t.slot === lane && !gains[t.slot + 2]));
      }
    },
    readout(now) {
      for (const h of hands.values()) {
        if (h.has === 'piece') {
          const onto = landing(h);
          return onto ? `${h.piece.beats} beats of ${named(h.piece.sample)}: let go to splice it into tape ${onto.slot + 1}` : `${h.piece.beats} beats of ${named(h.piece.sample)}: let go to take it off`;
        }
        if (h.has === 'tape' && h.does === 'hold' && now - h.last.t > 0.3) return `Tape ${h.tape.slot + 1} stopped`;
      }
      if (now < told.till) return told.text;
      const key = [...keys.values()].at(-1);
      if (key) return tuning.spell(key.pitch);
      if (hover && hover !== 'ground') {
        const p = hover.tape.pieces[pieceAt(hover.tape, hover.u).index];
        return `Tape ${hover.tape.slot + 1}: ${named(p.sample)}${p.back ? ', backwards' : ''}`;
      }
      return '';
    },
    letGo() {
      for (const h of hands.values()) {
        if (h.has === 'tape') hold(h.tape, null);
        if (h.has === 'piece') {
          h.tape.pieces.splice(h.index, 0, h.piece);
          h.tape.beats += h.piece.beats;
          refresh(h.tape);
        }
      }
      hands.clear();
      hover = undefined;
      close(false);
      showCursor();
    },
    stop() {
      this.keys.silence();
      this.letGo();
      empty();
      synth.send({ type: 'panic' });
    },
    keep: () => ({ tapes: kept(tapes, known) }),
    open(saved) {
      this.letGo();
      empty();
      // A sound that is not made here, such as a file from before, leaves its piece blank.
      const back = opened(obj(saved).tapes, known);
      tapes.push(...back);
      for (const t of back) for (const p of t.pieces) if (MADE.includes(p.sample)) ask(p.sample as Made);
      for (const t of back) refresh(t);
      show();
    },
  };
}


