import { read, type Arrangement } from './arrangement';
import { count } from './count';
import { PROGRAMS } from './programs';
import { download, tell } from './recording';
import { STAGE } from './stage';
import type { ProgramId } from './synth/worklet';

interface Built { slug: string; name: string }
/** Made with Contact, best first. Each is in public/pieces/<program>/<slug>.<stage>.contact, with its picture beside it. */
export const BUILT: Record<ProgramId, Built[]> = {
  grass: [
    { slug: 'swarm', name: 'Swarm' },
    { slug: 'gamelan', name: 'Gamelan' },
    { slug: 'waterfall', name: 'Waterfall' },
    { slug: 'falling-canon', name: 'Falling canon' },
    { slug: 'wind-song', name: 'Wind song' },
  ],
  ice: [
    { slug: 'only-echoes', name: 'Only echoes' },
    { slug: 'engine-room', name: 'Engine room' },
    { slug: 'ripple-run', name: 'Ripple run' },
    { slug: 'under-the-ice', name: 'Under the ice' },
    { slug: 'bell-circle', name: 'Bell circle' },
  ],
  silk: [
    { slug: 'vertigo', name: 'Vertigo' },
    { slug: 'music-box', name: 'Music box' },
    { slug: 'three-against-four', name: 'Three against four' },
    { slug: 'falling-glass', name: 'Falling glass' },
    { slug: 'undertow', name: 'Undertow' },
  ],
  beads: [
    { slug: 'downpour', name: 'Downpour' },
    { slug: 'marble-run', name: 'Marble run' },
    { slug: 'rattles', name: 'Rattles' },
    { slug: 'clockwork', name: 'Clockwork' },
    { slug: 'round', name: 'Round' },
  ],
  ink: [
    { slug: 'ghost-tune', name: 'Ghost tune' },
    { slug: 'whirlpool', name: 'Whirlpool' },
    { slug: 'one-note', name: 'One note, eight colours' },
    { slug: 'glass', name: 'Glass' },
    { slug: 'one-drop', name: 'One drop' },
  ],
  gears: [
    { slug: 'rage', name: 'Rage' },
    { slug: 'west-coast', name: 'West Coast' },
    { slug: 'cloud', name: 'Cloud' },
    { slug: 'after-hours', name: 'After hours' },
    { slug: 'chill', name: 'Lo-fi' },
    { slug: 'trap', name: 'Trap' },
    { slug: 'crates', name: 'Boom bap' },
    { slug: 'memphis', name: 'Memphis' },
    { slug: 'drill', name: 'Drill' },
  ],
  tape: [
    { slug: 'breakneck', name: 'Breakneck' },
    { slug: 'echo', name: 'Echo' },
    { slug: 'lapped', name: 'Lapped' },
    { slug: 'flipped', name: 'Flipped' },
    { slug: 'long-way-round', name: 'Long way round' },
  ],
  // Two for each instrument, as unlike as can be: electric, acoustic, sitar.
  wire: [
    { slug: 'star', name: 'Star' },
    { slug: 'feedback-choir', name: 'Feedback choir' },
    { slug: 'fingerpicked', name: 'Fingerpicked' },
    { slug: 'dead-strings', name: 'Dead strings' },
    { slug: 'raga-rising', name: 'Raga rising' },
    { slug: 'raga-storm', name: 'Raga storm' },
  ],
};

/** One of yours, kept in this browser. */
interface Kept { id: string; name: string; made: number; picture: string; arrangement: Arrangement }
const STORE = 'contact-pieces';

export interface PiecesHost {
  program(): ProgramId;
  stage: Arrangement['stage'];
  arrangement(): Arrangement;
  /** A small picture of the stage as it is now. */
  picture(): Promise<string>;
  open(a: Arrangement, name: string): Promise<void>;
  /** A program as it first opens. */
  fresh(p: ProgramId): Promise<void>;
  openFile(file: File): void;
}

const $ = (id: string) => document.getElementById(id)!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};
const base = `${import.meta.env.BASE_URL}pieces`;

/** The panel behind the Pieces tab: one list, for the program on screen. How it first opens, those you kept, the last first, and ours. */
export class Pieces {
  private showing: ProgramId;
  private kept: Kept[] = [];
  /** The last one opened, marked as playing. */
  private now = '';

  constructor(private host: PiecesHost) {
    // Nothing is chosen yet when the page starts: it follows as soon as something is.
    this.showing = host.program() ?? 'grass';
    // Each picture has the stage's shape.
    $('pieces').style.setProperty('--shape', `${STAGE.width} / ${STAGE.height}`);
    $('pieces').style.setProperty('--card', STAGE.width > STAGE.height ? '200px' : '112px');
    this.kept = this.stored();
    $('keep-this').onclick = () => void this.keep();
    $('open').onclick = () => $('file').click();
    ($('file') as HTMLInputElement).onchange = ({ target }) => {
      const input = target as HTMLInputElement;
      if (input.files?.[0]) host.openFile(input.files[0]);
      input.value = '';
    };
    this.draw();
  }

  /** Those in this browser now, which another tab may have changed. */
  private stored(): Kept[] {
    try {
      const all = JSON.parse(localStorage.getItem(STORE) ?? '[]');
      if (Array.isArray(all)) return all.filter((k) => k && typeof k.id === 'string' && k.arrangement);
    } catch { /* Unreadable or blocked storage: there are none. */ }
    return [];
  }

  /** The program on screen changed: these are its own. */
  follow(p: ProgramId) {
    this.showing = p;
    this.draw();
  }

  private draw() {
    const p = this.showing;
    const picture = (src: string) => el('img', { src, alt: '', loading: 'lazy', decoding: 'async' });
    const first = this.card(`${p}/default`, picture(`${base}/${p}/default.wide.webp`), 'Default', () => this.host.fresh(p));
    const mine = this.kept.filter((k) => k.arrangement.program === p && k.arrangement.stage === this.host.stage).map((k) => {
      const act = (label: string, mark: string, then: () => void) => {
        const b = el('button', { type: 'button', title: label, ariaLabel: `${label}: ${k.name}`, textContent: mark });
        b.onclick = then;
        return b;
      };
      return this.card(k.id, el('img', { src: k.picture, alt: '' }), k.name, () => this.host.open(k.arrangement, k.name),
        act('Rename', '✎', () => this.rename(k)),
        act('Save as a file', '↓', () => {
          // Not called JSON, or some browsers would add that to its name.
          download(new Blob([JSON.stringify(k.arrangement)], { type: 'application/octet-stream' }), `${k.name}.contact`);
          count('Saved arrangement');
        }),
        act('Remove', '×', () => this.remove(k)),
      );
    });
    const ours = BUILT[p].map((piece) => {
      const at = `${base}/${p}/${piece.slug}.${this.host.stage}`;
      // A phone's cards show the middle of the same pictures.
      return this.card(`${p}/${piece.slug}`, picture(`${base}/${p}/${piece.slug}.wide.webp`), piece.name, async () => {
        const text = await fetch(`${at}.contact`).then((r) => (r.ok ? r.text() : '')).catch(() => '');
        if (!text) return void tell(`${piece.name} could not be loaded. Check the connection and try again.`);
        count('Opened piece');
        await this.host.open(read(text, PROGRAMS), piece.name);
      });
    });
    const shelf = $('pieces').querySelector<HTMLElement>('.shelf')!;
    shelf.style.setProperty('--sky', PROGRAMS[p].sky);
    // Only the cards, so that the buttons after them keep the keys.
    shelf.querySelectorAll('.card').forEach((c) => c.remove());
    shelf.prepend(first, ...mine, ...ours);
  }

  private card(id: string, picture: HTMLElement, name: string, open: () => Promise<void>, ...acts: HTMLElement[]) {
    const go = el('button', { type: 'button', className: 'go' }, el('span', { className: 'picture' }, picture), el('b', { textContent: name, title: name }));
    go.onclick = async () => {
      go.classList.add('opening');
      try {
        await open();
        this.now = id;
        this.mark();
      } finally {
        go.classList.remove('opening');
      }
    };
    const card = el('article', { className: 'card' }, go, ...(acts.length ? [el('div', { className: 'acts' }, ...acts)] : []));
    card.dataset.id = id;
    card.classList.toggle('now', id === this.now);
    return card;
  }

  private mark() {
    for (const c of document.querySelectorAll<HTMLElement>('#pieces .card')) c.classList.toggle('now', c.dataset.id === this.now);
  }

  private async keep() {
    const a = this.host.arrangement();
    const { key, scale } = a.settings;
    const first = `${PROGRAMS[a.program].name} in ${key} ${scale}`;
    let name = first;
    const all = this.stored();
    for (let n = 2; all.some((k) => k.name === name); n++) name = `${first} ${n}`;
    const k: Kept = { id: `mine-${Date.now().toString(36)}`, name, made: Date.now(), picture: await this.host.picture(), arrangement: a };
    if (!this.store((all) => [k, ...all])) return this.full(k);
    this.now = k.id;
    this.draw();
    $('pieces').querySelector('.shelf')!.scrollLeft = 0;
    count('Saved piece');
    tell(`Saved as ${name}.`, 'Rename', () => this.rename(k));
  }

  private full({ name, arrangement }: Kept) {
    tell('This browser has no room left to keep it. Remove one of yours, or save this as a file.', 'Save as a file', () => download(new Blob([JSON.stringify(arrangement)], { type: 'application/octet-stream' }), `${name}.contact`));
  }

  private rename(k: Kept) {
    const card = document.querySelector<HTMLElement>(`#pieces .card[data-id='${k.id}']`);
    const shown = card?.querySelector('b');
    if (!card || !shown) return;
    const input = document.createElement('input');
    Object.assign(input, { value: k.name, ariaLabel: 'Name', maxLength: 60 });
    let ended = false;
    const done = (keep: boolean) => {
      // Enter takes it away, which blurs it too.
      if (ended) return;
      ended = true;
      const name = input.value.trim();
      if (keep && name && name !== k.name) {
        k.name = name;
        this.store((all) => all.map((o) => (o.id === k.id ? { ...o, name } : o)));
      }
      this.draw();
    };
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') done(true);
      if (e.key === 'Escape') done(false);
    };
    input.onblur = () => done(true);
    // Not inside the button, which would open it.
    const naming = document.createElement('div');
    naming.className = 'go naming';
    naming.append(card.querySelector('.picture')!, input);
    card.querySelector('.go')!.replaceWith(naming);
    input.focus();
    input.select();
  }

  private remove(k: Kept) {
    const at = this.kept.findIndex((o) => o.id === k.id);
    if (!this.store((all) => all.filter((o) => o.id !== k.id))) return;
    this.draw();
    tell(`${k.name} removed.`, 'Undo', () => {
      const back = this.store((all) => [...all.slice(0, Math.max(0, at)), k, ...all.slice(Math.max(0, at))]);
      this.draw();
      if (!back) this.full(k);
    }).className = 'back';
  }

  /** Changes those there are now, so that what another tab kept since stays. */
  private store(change: (all: Kept[]) => Kept[]) {
    const all = change(this.stored());
    try {
      localStorage.setItem(STORE, JSON.stringify(all));
      this.kept = all;
      return true;
    } catch {
      return false;
    }
  }
}
