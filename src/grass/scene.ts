import * as THREE from 'three';
import { Noise } from '../synth/effects';
import type { Field } from './field';
import { gust } from './gust';
import { BLADE_FRAG, BLADE_VERT, HEAD_FRAG, HEAD_VERT, SEED_FRAG, SEED_VERT, SKY_FRAG, SKY_VERT } from './shaders';
import { GRID_X, GRID_Y, type Sway } from './sway';
import { BLADE, scale, soil, UP } from './view';

const SEEDS = 320;
const SEGMENTS = 8;

const ribbon = () => {
  const at: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= SEGMENTS; i++) at.push(-1, i / SEGMENTS, 0, 1, i / SEGMENTS, 0);
  for (let i = 0; i < SEGMENTS * 2; i += 2) index.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
  return { at, index };
};

/** Draws the field. Holds no musical state: everything it shows comes from Sway and the wind clock. */
export class Scene {
  width = 1;
  height = 1;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uTime: { value: 0 }, uWind: { value: 0 }, uCalm: { value: 1 },
    uState: { value: null as THREE.DataTexture | null }, uRatio: { value: 1 },
  };
  private grass: THREE.Mesh[] = [];
  private readonly seeds: { x: number; y: number; depth: number; vx: number; vy: number; age: number; life: number; size: number }[] = [];
  private readonly seedAt = new THREE.BufferAttribute(new Float32Array(SEEDS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  private readonly seedFade = new THREE.BufferAttribute(new Float32Array(SEEDS * 2), 2).setUsage(THREE.DynamicDrawUsage);
  private ratio = Math.min(devicePixelRatio, innerWidth < 700 ? 1.75 : 2);
  private pace = 1 / 60;
  private frames = 0;
  private settled = false;
  private before: { pace: number; ratio: number } | null = null;

  constructor(canvas: HTMLCanvasElement, sway: Sway, private readonly calm: boolean) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shaders are already display values.
    this.uniforms.uCalm.value = calm ? 0.25 : 1;
    this.uniforms.uState.value = new THREE.DataTexture(sway.state, GRID_X, GRID_Y, THREE.RGBAFormat, THREE.FloatType);
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material(SKY_VERT, SKY_FRAG));
    this.add(sky, 0);
    const g = new THREE.BufferGeometry().setAttribute('position', this.seedAt).setAttribute('aFade', this.seedFade);
    this.add(new THREE.Points(g, this.material(SEED_VERT, SEED_FRAG)), 9);
  }

  private material(vertexShader: string, fragmentShader: string) {
    return new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: this.uniforms, glslVersion: THREE.GLSL3, transparent: true, depthTest: false, depthWrite: false });
  }

  private add(o: THREE.Object3D, order: number) {
    o.frustumCulled = false;
    o.renderOrder = order;
    this.scene.add(o);
  }

  /** Plants the field again: call when the layout or the size changes. */
  plant(field: Field, count: number) {
    const rnd = new Noise(42);
    const u = () => rnd.next() * 0.5 + 0.5;
    const bell = () => (u() + u() + u() - 1.5) * 0.8;
    for (const m of this.grass) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
      this.scene.remove(m);
    }
    this.grass = [];

    const { across, rows } = field.o;
    const size = Math.min(1.15, 0.6 + this.height / 2000);
    interface Plant { x: number; y: number; long: number; half: number; lean: [number, number]; hue: number; heart: number; spikes: number; tonic: boolean }
    const plants: Plant[] = [];
    const add = (x: number, y: number, long: number, half: number, splay: number, heart: number, spikes = 0, tonic = false) => {
      const turn = u() * 6.283;
      plants.push({ x, y, long, half: half * size, lean: [Math.cos(turn) * splay, Math.sin(turn) * splay], hue: u(), heart, spikes, tonic });
    };
    // Short grass everywhere, running past the edges so the field has none.
    for (let i = 0; i < count * 0.55; i++) add(-0.04 + 1.08 * u(), -0.14 + 1.5 * u(), 0.3 + 0.28 * u(), 2.2 + 1.5 * u(), 0.12 + 0.4 * u(), 0);
    // Tall clumps on the notes, splaying out from the middle.
    const each = Math.max(5, Math.round((count * 0.45) / field.tufts.length));
    for (const t of field.tufts) {
      for (let i = 0; i < each; i++) {
        const dx = bell() * 0.5;
        const dy = bell() * 0.5;
        const out = Math.hypot(dx, dy);
        add(t.x + dx / across, t.y + dy / rows, 0.74 + 0.3 * u() - 0.55 * out, 2 + 1.4 * u(), 0.1 + 0.55 * out, Math.max(0.15, 1 - 1.9 * out));
      }
      for (let i = 0; i < (t.tonic ? 4 : 3); i++)
        add(t.x + bell() * 0.12 / across, t.y + bell() * 0.12 / rows, 0.98 + 0.2 * u() + (t.tonic ? 0.1 : 0), 1.5, 0.08 + 0.2 * u(), 1, t.tonic ? 13 : 9, t.tonic);
    }
    // Far to near, so near grass covers what is behind it.
    plants.sort((a, b) => b.y - a.y);

    const root: number[] = [];
    const look: number[] = [];
    const heart: number[] = [];
    const heads: { root: number[]; look: number[]; seed: number[] }[] = [];
    for (const p of plants) {
      const r = [p.x, p.y, p.long, p.half];
      const l = [...p.lean, u(), p.hue];
      root.push(...r);
      look.push(...l);
      heart.push(p.heart);
      for (let i = 0; i < p.spikes; i++)
        heads.push({ root: r, look: l, seed: [0.7 + (0.29 * i) / p.spikes, i % 2 ? 1 : -1, (p.tonic ? 12 : 10) * size * (1.05 - (0.55 * i) / p.spikes), p.tonic ? 1 : 0] });
    }

    const { at, index } = ribbon();
    const instanced = (count: number) => {
      const g = new THREE.InstancedBufferGeometry();
      g.instanceCount = count;
      return g;
    };
    const attr = (v: number[], size: number) => new THREE.InstancedBufferAttribute(new Float32Array(v), size);
    const g = instanced(heart.length);
    g.setAttribute('position', new THREE.Float32BufferAttribute(at, 3)).setIndex(index);
    g.setAttribute('aRoot', attr(root, 4)).setAttribute('aLook', attr(look, 4)).setAttribute('aHeart', attr(heart, 1));
    const blades = new THREE.Mesh(g, this.material(BLADE_VERT, BLADE_FRAG));

    const q = instanced(heads.length);
    q.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3)).setIndex([0, 1, 2, 1, 3, 2]);
    q.setAttribute('aRoot', attr(heads.flatMap((h) => h.root), 4)).setAttribute('aLook', attr(heads.flatMap((h) => h.look), 4)).setAttribute('aSeed', attr(heads.flatMap((h) => h.seed), 4));
    const seedHeads = new THREE.Mesh(q, this.material(HEAD_VERT, HEAD_FRAG));

    this.grass = [blades, seedHeads];
    this.grass.forEach((m, i) => {
      (m.material as THREE.ShaderMaterial).side = THREE.DoubleSide;
      this.add(m, i + 1);
    });
  }

  resize(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.renderer.setPixelRatio(this.ratio);
    this.renderer.setSize(width, height, false);
    this.uniforms.uRes.value.set(width, height);
    this.uniforms.uRatio.value = this.ratio;
  }

  /** Lets go of a few seeds at a place; they drift for as long as the note's tail does. */
  shed(p: { x: number; y: number }, count: number, life: number) {
    const near = scale(p.y);
    const spread = this.width * 0.012 * near;
    for (let i = 0; i < (this.calm ? 1 : count) && this.seeds.length < SEEDS; i++)
      this.seeds.push({
        x: p.x * this.width + (Math.random() - 0.3) * spread * 2, y: this.height * (soil(p.y) + BLADE * UP * near * (0.7 + 0.3 * Math.random())), depth: p.y,
        vx: 8 + 26 * Math.random(), vy: 10 + 22 * Math.random(), age: 0, life: life * (0.7 + 0.8 * Math.random()), size: (8 + 9 * Math.random()) * near,
      });
  }

  private drift(dt: number, time: number, wind: number) {
    const at = this.seedAt.array as Float32Array;
    const fade = this.seedFade.array as Float32Array;
    for (let i = this.seeds.length - 1; i >= 0; i--) {
      const s = this.seeds[i];
      s.age += dt;
      if (s.age > s.life) {
        this.seeds[i] = this.seeds[this.seeds.length - 1];
        this.seeds.pop();
        continue;
      }
      const g = gust(s.x / this.width, s.depth, time) * wind;
      s.vx += (14 + 170 * g - s.vx) * dt * 0.9;
      s.vy += (7 + 16 * Math.sin(s.age * 1.3 + s.size * 9) - s.vy) * dt * 1.2;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    fade.fill(0);
    this.seeds.forEach((s, i) => {
      at[i * 3] = s.x;
      at[i * 3 + 1] = s.y;
      fade[i * 2] = Math.min(1, s.age * 4) * (1 - s.age / s.life) ** 1.2 * 0.95;
      fade[i * 2 + 1] = s.size;
    });
    this.seedAt.needsUpdate = this.seedFade.needsUpdate = true;
  }

  draw(dt: number, time: number, wind: number) {
    this.uniforms.uState.value!.needsUpdate = true;
    this.uniforms.uTime.value = time;
    this.uniforms.uWind.value = wind;
    this.drift(dt, time, wind);
    this.renderer.render(this.scene, this.camera);

    this.keepPace(dt);
  }

  /**
   * Gives up sharpness for smoothness, but only where that works: browsers also cap the frame rate themselves
   * (low power mode, for one), and then a blurrier picture would be no faster.
   */
  private keepPace(dt: number) {
    if (this.settled || dt > 0.2) return;
    this.pace += (dt - this.pace) * 0.04;
    if (++this.frames < 90) return;
    this.frames = 0;
    if (this.before && this.pace > this.before.pace * 0.85) {
      this.ratio = this.before.ratio;
      this.settled = true;
    } else if (this.pace > 0.021 && this.ratio > 1) {
      this.before = { pace: this.pace, ratio: this.ratio };
      this.ratio = Math.max(1, this.ratio - 0.35);
    } else {
      this.before = null;
      return;
    }
    this.resize(this.width, this.height);
  }
}
