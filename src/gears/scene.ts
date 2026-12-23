import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { even, view } from '../stage';
import { CHAIN_FRAG, CHAIN_VERT, FULL_VERT, GEAR_FRAG, GEAR_VERT, PLATE_FRAG, SHOW_FRAG } from './shaders';

/**
 * A gear as it is drawn. `turn` is how far it has turned, in turns; `ring` where its pick rests; `flick` how hard a tooth has
 * just flicked the pick; `cut` the teeth gone from each ring, as bits; `over` the ring and tooth a hand is over, or -1;
 * `colour` its own among the eight; `hand` 1 if held, 2 its pick pointed at, 3 its pick held, and half that when only pointed at.
 * A `kind` of 6 is the drive.
 */
export interface GearLook {
  x: number; y: number; r: number; kind: number; turn: number; ring: number; flick: number; there: number;
  cut: number[]; over: [number, number]; colour: [number, number, number]; hand: number;
}
/** A chain from one axle to another, round sprockets of radius `r`, which has run `run` units. */
export interface ChainLook { ax: number; ay: number; bx: number; by: number; r: number; run: number; there: number; link: number }

const GEARS = 9;
const CHAINS = 8;

/** Draws the plate, the chains and the gears. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly plate = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uFrom: { value: new THREE.Vector2() }, uRatio: { value: 1 }, uSwing: { value: 0.5 }, uPlate: { value: this.target.texture },
  };
  private readonly gears = this.instances({ aPlace: 4, aTurn: 4, aCutA: 4, aCutB: 4, aLook: 4 }, GEARS);
  private readonly chains = this.instances({ aEnds: 4, aRun: 4 }, CHAINS);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shaders are already display values.
    const look = (vertexShader: string, fragmentShader: string, shadow = 0) =>
      new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms: { ...this.uniforms, uShadow: { value: shadow } }, glslVersion: THREE.GLSL3, transparent: true, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
    const full = new THREE.PlaneGeometry(2, 2);
    const add = (to: THREE.Scene, geometry: THREE.BufferGeometry, material: THREE.Material) => {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      mesh.renderOrder = to.children.length;
      to.add(mesh);
    };
    add(this.plate, full, look(FULL_VERT, PLATE_FRAG));
    add(this.scene, full, look(FULL_VERT, SHOW_FRAG));
    add(this.scene, this.chains.quads, look(CHAIN_VERT, CHAIN_FRAG, 1));
    add(this.scene, this.gears.quads, look(GEAR_VERT, GEAR_FRAG, 1));
    add(this.scene, this.chains.quads, look(CHAIN_VERT, CHAIN_FRAG));
    add(this.scene, this.gears.quads, look(GEAR_VERT, GEAR_FRAG));
  }

  private instances(names: Record<string, number>, most: number) {
    const quads = new THREE.InstancedBufferGeometry();
    quads.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3)).setIndex([0, 1, 2, 1, 3, 2]);
    const rows = Object.entries(names).map(([name, size]) => {
      const row = new THREE.InstancedBufferAttribute(new Float32Array(most * size), size).setUsage(THREE.DynamicDrawUsage);
      quads.setAttribute(name, row);
      return row;
    });
    return { quads, rows };
  }

  /** The stage as large as fits in the view, never stretched, so that gears stay round. */
  resize() {
    const { ratio } = this.pace;
    const { scale, from } = even.frame();
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(view.width, view.height, false);
    this.uniforms.uRes.value.set(view.width / scale, view.height / scale);
    this.uniforms.uFrom.value.set(from.x, from.y);
    this.uniforms.uRatio.value = ratio * scale;
    this.target.setSize(Math.floor(view.width * ratio), Math.floor(view.height * ratio));
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.plate, this.camera);
    this.renderer.setRenderTarget(null);
  }

  draw(dt: number, swing: number, gears: GearLook[], chains: ChainLook[]) {
    this.uniforms.uSwing.value = swing;
    const fill = ({ quads, rows }: typeof this.gears, count: number, put: (i: number) => number[][]) => {
      for (let i = 0; i < count; i++) put(i).forEach((v, k) => rows[k].array.set(v, i * rows[k].itemSize));
      for (const row of rows) row.needsUpdate = true;
      quads.instanceCount = count;
    };
    fill(this.gears, Math.min(GEARS, gears.length), (i) => {
      const g = gears[i];
      return [[g.x, g.y, g.r, g.kind], [g.turn % 1, g.ring, g.flick, g.there], g.cut.slice(0, 4), [g.cut[4] ?? 0, g.cut[5] ?? 0, ...g.over], [...g.colour, g.hand]];
    });
    fill(this.chains, Math.min(CHAINS, chains.length), (i) => {
      const c = chains[i];
      return [[c.ax, c.ay, c.bx, c.by], [c.r, c.run % (2 * c.link), c.there, c.link]];
    });
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize();
    this.renderer.render(this.scene, this.camera);
  }
}
