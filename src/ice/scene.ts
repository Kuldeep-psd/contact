import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { STAGE, view } from '../stage';
import { Noise } from '../synth/effects';
import { PARTIALS, SHEETS } from './events';
import type { Floe, Pond } from './pond';
import { HANDS, ICE_FRAG, ICE_VERT, WATER_FRAG, WATER_VERT, WAVES } from './shaders';

/** A wave as it is drawn: where it began, how far it has come in pixels, how strong it still is. */
export interface Ring { x: number; y: number; far: number; force: number }
/** A hand on the ice, or in the water. `speed` runs 0..1. */
export interface Touch { x: number; y: number; ice: boolean; speed: number }

/** Smooth noise that tiles: two kinds of cloud in red and green, and specks in alpha. */
function grain() {
  const size = 256;
  const rnd = new Noise(3);
  const data = new Uint8Array(size * size * 4);
  const layer = (channel: number, octaves: number[]) => {
    const sum = new Float32Array(size * size);
    for (const cells of octaves) {
      const grid = Float32Array.from({ length: cells * cells }, () => rnd.next());
      const ease = (t: number) => t * t * (3 - 2 * t);
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++) {
          const [u, v] = [(x / size) * cells, (y / size) * cells];
          const [i, j] = [Math.floor(u), Math.floor(v)];
          const [a, b] = [ease(u - i), ease(v - j)];
          const g = (di: number, dj: number) => grid[((j + dj) % cells) * cells + ((i + di) % cells)];
          sum[y * size + x] += ((g(0, 0) * (1 - a) + g(1, 0) * a) * (1 - b) + (g(0, 1) * (1 - a) + g(1, 1) * a) * b) * (octaves[0] / cells) ** 0.7;
        }
    }
    const [lo, hi] = [sum.reduce((a, b) => Math.min(a, b)), sum.reduce((a, b) => Math.max(a, b))];
    sum.forEach((v, i) => (data[i * 4 + channel] = ((v - lo) / (hi - lo)) * 255));
  };
  layer(0, [4, 8, 16, 32, 64]);
  layer(1, [8, 16, 32, 64]);
  for (let i = 0; i < size * size; i++) data[i * 4 + 3] = (rnd.next() * 0.5 + 0.5) * 255;
  return finish(new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType));
}

/** Old cracks in clear ice, seen from above: red is where they break the surface, green the sheet of them going down, blue trapped air. */
function cracks() {
  const size = 1024;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const g = canvas.getContext('2d')!;
  const rnd = new Noise(29);
  const u = () => rnd.next() * 0.5 + 0.5;
  g.fillStyle = '#000';
  g.fillRect(0, 0, size, size);
  g.globalCompositeOperation = 'lighter';
  g.lineJoin = g.lineCap = 'round';
  // Drawn nine times over, so it meets itself at every edge.
  const tile = (draw: () => void) => {
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++) {
        g.setTransform(1, 0, 0, 1, i * size, j * size);
        draw();
      }
  };
  const crack = (x: number, y: number, turn: number, long: number, strength: number, depth: number) => {
    const path: [number, number][] = [[x, y]];
    const bend = rnd.next() * 0.05;
    for (let gone = 0; gone < long; ) {
      const step = 10 + 22 * u();
      turn += bend + rnd.next() * 0.16;
      x += Math.cos(turn) * step;
      y += Math.sin(turn) * step;
      gone += step;
      path.push([x, y]);
      if (depth && u() < 0.11) crack(x, y, turn + (u() < 0.5 ? -1 : 1) * (0.5 + 0.6 * u()), long * (0.2 + 0.3 * u()), strength * 0.7, depth - 1);
    }
    const line = new Path2D();
    for (const [px, py] of path) line.lineTo(px, py);
    const side = Math.sign(rnd.next()) * (5 + 12 * u());
    tile(() => {
      g.lineWidth = 1.3;
      g.strokeStyle = `rgb(${Math.round(235 * strength)} 0 0)`;
      g.stroke(line);
      // The wall of it, going down and away.
      for (let k = 1; k <= 12; k++) {
        g.save();
        g.translate((-Math.sin(turn) * side * k) / 12, (Math.cos(turn) * side * k) / 12);
        g.lineWidth = 2.4;
        g.strokeStyle = `rgb(0 ${Math.round(60 * strength * (1 - k / 13))} 0)`;
        g.stroke(line);
        g.restore();
      }
    });
  };
  for (let i = 0; i < 9; i++) crack(u() * size, u() * size, u() * 6.3, 380 + 620 * u(), 0.45 + 0.55 * u(), 2);
  // Air comes up in strings, and freezes where it stops.
  for (let i = 0; i < 26; i++) {
    const [x, y] = [u() * size, u() * size];
    for (let k = 0; k < 3 + 9 * u(); k++) {
      const [bx, by, br] = [x + rnd.next() * 46, y + rnd.next() * 46, 1 + 5.5 * u() ** 3];
      const bright = Math.round(70 + 130 * u());
      tile(() => {
        g.beginPath();
        g.arc(bx, by, br, 0, 7);
        g.fillStyle = `rgb(0 0 ${bright})`;
        g.fill();
      });
    }
  }
  return finish(new THREE.CanvasTexture(canvas));
}

function finish<T extends THREE.Texture>(t: T) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = t.needsUpdate = true;
  return t;
}

/** Draws the water and the ice. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, uRatio: { value: new THREE.Vector2(1, 1) },
    uWaves: { value: Array.from({ length: WAVES }, () => new THREE.Vector4()) }, uHands: { value: Array.from({ length: HANDS }, () => new THREE.Vector4()) },
    uGrain: { value: grain() }, uCracks: { value: cracks() },
  };
  private readonly quads = new THREE.InstancedBufferGeometry();
  private readonly rows = Object.fromEntries(
    ['aPlace', 'aNxA', 'aNxB', 'aNyA', 'aNyB', 'aHA', 'aHB', 'aLevel', 'aMore', 'aLook'].map((name) => [name, new THREE.InstancedBufferAttribute(new Float32Array(SHEETS * 4), 4).setUsage(THREE.DynamicDrawUsage)]),
  );
  /** Each partial of each sheet, how formed its figure is, how lit and how loud: eased, so nothing on screen jumps. */
  private readonly level = new Float32Array(SHEETS * PARTIALS);
  private readonly formed = new Float32Array(SHEETS);
  private readonly lit = new Float32Array(SHEETS);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shaders are already display values.
    const look = (vertexShader: string, fragmentShader: string) =>
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, glslVersion: THREE.GLSL3, transparent: true, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), look(WATER_VERT, WATER_FRAG));
    this.quads.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3)).setIndex([0, 1, 2, 1, 3, 2]);
    for (const [name, row] of Object.entries(this.rows)) this.quads.setAttribute(name, row);
    const ice = new THREE.Mesh(this.quads, look(ICE_VERT, ICE_FRAG));
    [water, ice].forEach((m, i) => {
      m.frustumCulled = false;
      m.renderOrder = i;
      this.scene.add(m);
    });
  }

  resize(width: number, height: number) {
    const { ratio } = this.pace;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(view.width, view.height, false);
    this.uniforms.uRes.value.set(width, height);
    // Pixels for each unit of the stage.
    this.uniforms.uRatio.value.set((ratio * view.width) / STAGE.width, (ratio * view.height) / STAGE.height);
  }

  /** How brightly a sheet glows now, 0..1. */
  glow(i: number) {
    return Math.min(1, this.level[i * PARTIALS] * 1.3);
  }

  /** `partials` are the engine's own levels, and `lit` is how much light to put on each sheet, 0..1. */
  draw(dt: number, time: number, pond: Pond, partials: Float32Array | undefined, lit: ArrayLike<number>, tonic: boolean[], rings: Ring[], hands: Touch[]) {
    const { rows, level, uniforms } = this;
    uniforms.uTime.value = time % 1000;
    uniforms.uWaves.value.forEach((v, i) => {
      const r = rings[i];
      if (r) v.set(r.x, r.y, r.far, r.force);
      else v.w = 0;
    });
    uniforms.uHands.value.forEach((v, i) => {
      const h = hands[i];
      if (h) v.set(h.x, h.y, h.ice ? 1 : -1, h.speed);
      else v.z = 0;
    });
    const put = (name: string, i: number, v: ArrayLike<number>, from = 0) => {
      const { array } = rows[name];
      for (let k = 0; k < 4; k++) array[i * 4 + k] = v[from + k];
    };
    pond.floes.forEach((f: Floe, i) => {
      let sum = 0;
      for (let k = 0; k < PARTIALS; k++) {
        const at = i * PARTIALS + k;
        const to = partials?.[at] ?? 0;
        level[at] += (to - level[at]) * Math.min(1, dt * (to > level[at] ? 30 : 9));
        sum += level[at];
      }
      // Frost walks quickly to its lines, and takes its time to settle again.
      const form = Math.min(1, (sum * 9) ** 0.6);
      this.formed[i] += (form - this.formed[i]) * Math.min(1, dt * (form > this.formed[i] ? 7 : 0.8));
      this.lit[i] += (lit[i] - this.lit[i]) * Math.min(1, dt * 12);
      put('aPlace', i, [f.x, f.y, f.r, f.turn]);
      put('aNxA', i, f.nx);
      put('aNxB', i, f.nx, 4);
      put('aNyA', i, f.ny);
      put('aNyB', i, f.ny, 4);
      put('aHA', i, f.h);
      put('aHB', i, f.h, 4);
      put('aLevel', i, level, i * PARTIALS);
      put('aMore', i, [level[i * PARTIALS + 4], this.formed[i], this.lit[i], Math.min(1, (sum * 1.15) ** 0.8)]);
      put('aLook', i, [f.leanX, f.leanY, f.seed, +tonic[i]]);
    });
    for (const row of Object.values(rows)) row.needsUpdate = true;
    this.quads.instanceCount = pond.floes.length;
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize(uniforms.uRes.value.x, uniforms.uRes.value.y);
    this.renderer.render(this.scene, this.camera);
  }
}
