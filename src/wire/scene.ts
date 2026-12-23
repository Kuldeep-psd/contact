import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { even, view } from '../stage';
import { WIRES } from './events';
import { FULL_VERT, GROUND_FRAG, MAGNET_FRAG, MAGNET_VERT, POST_FRAG, POST_VERT, SHOW_FRAG, STRUM_FRAG, STRUM_VERT, WIRE_FRAG, WIRE_VERT } from './shaders';

/** A wire as it is drawn, in stage units. `hand` is 1 when pointed at, 2 when held up. `swing` how far it swings as plucked, `sing` as a magnet holds it on harmonic `n`. */
/** `thick` is against the usual wire, `metal` its colour against steel's, `wound` how much it is wound. */
export interface WireLook { ax: number; ay: number; bx: number; by: number; hand: number; at: number; aside: number; swing: number; n: number; sing: number; heat: number; thick: number; metal: [number, number, number]; wound: number }
export interface PostLook { x: number; y: number; hand: number }
/** `turn` is the way its wire runs, `pull` how strongly it pulls now. */
export interface MagnetLook { x: number; y: number; turn: number; colour: [number, number, number]; there: number; pull: number; hand: number }
/** A kept strum: `u` is where along it the shuttle is, 0 at a, and `tail` where it was a moment ago; `flash` how lately it struck. */
export interface StrumLook { ax: number; ay: number; bx: number; by: number; kind: number; there: number; hand: number; grown: number; u: number; tail: number; flash: number; seed: number }

const POSTS = WIRES * 2 + 2;
const MAGNETS = 10;
const STRUMS = 24;
export const THICK = narrow ? 3.4 : 4.2;
export const POST = narrow ? 8.5 : 10.5;
export const MAGNET = narrow ? 17 : 21;

/** Draws the slate, and the wires, posts and magnets on it. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly ground = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uFrom: { value: new THREE.Vector2() }, uRatio: { value: 1 }, uTime: { value: 0 }, uHot: { value: 0 },
    uLamp: { value: new THREE.Vector3() }, uFill: { value: new THREE.Vector3() }, uAmp: { value: new THREE.Vector3() }, uGround: { value: this.target.texture },
    uWires: { value: Array.from({ length: WIRES }, () => new THREE.Vector4()) }, uHeat: { value: new Float32Array(WIRES) },
    uLook: { value: new THREE.Vector3(1, 0, 0) },
  };
  private readonly wires = this.instances({ aEnds: 4, aShape: 4, aWave: 4, aString: 4 }, 2 * WIRES + 1);
  private readonly posts = this.instances({ aPost: 4 }, POSTS);
  private readonly magnets = this.instances({ aMagnet: 4, aMark: 4, aPull: 4 }, MAGNETS);
  private readonly strums = this.instances({ aEnds: 4, aLook: 4, aMove: 4 }, STRUMS);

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
    add(this.ground, full, look(FULL_VERT, GROUND_FRAG));
    add(this.scene, full, look(FULL_VERT, SHOW_FRAG));
    add(this.scene, this.wires.quads, look(WIRE_VERT, WIRE_FRAG, 1));
    add(this.scene, this.posts.quads, look(POST_VERT, POST_FRAG, 1));
    add(this.scene, this.magnets.quads, look(MAGNET_VERT, MAGNET_FRAG, 1));
    add(this.scene, this.wires.quads, look(WIRE_VERT, WIRE_FRAG));
    add(this.scene, this.posts.quads, look(POST_VERT, POST_FRAG));
    add(this.scene, this.strums.quads, look(STRUM_VERT, STRUM_FRAG));
    add(this.scene, this.magnets.quads, look(MAGNET_VERT, MAGNET_FRAG));
  }

  private instances(names: Record<string, number>, most: number) {
    const quads = new THREE.InstancedBufferGeometry();
    quads.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3)).setIndex([0, 1, 2, 1, 3, 2]);
    const rows = Object.entries(names).map(([name, size]) => {
      const row = new THREE.InstancedBufferAttribute(new Float32Array(most * size), size).setUsage(THREE.DynamicDrawUsage);
      quads.setAttribute(name, row);
      return row;
    });
    return { quads, rows, most };
  }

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
    this.renderer.render(this.ground, this.camera);
    this.renderer.setRenderTarget(null);
  }

  /** How much the stage is each instrument's: electric, acoustic, sitar. The ground is drawn again for it. */
  look(w: [number, number, number]) {
    this.uniforms.uLook.value.set(...w);
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.ground, this.camera);
    this.renderer.setRenderTarget(null);
  }

  /** `lights` are where the lamp, the fill and the amp are, in stage units, with their heights. */
  draw(dt: number, time: number, hot: number, lights: [number, number, number][], wires: WireLook[], posts: PostLook[], magnets: MagnetLook[], strums: StrumLook[]) {
    const { uniforms } = this;
    uniforms.uTime.value = time % 1000;
    uniforms.uHot.value = hot;
    const [lamp, side, amp] = lights;
    uniforms.uLamp.value.set(...lamp);
    uniforms.uFill.value.set(...side);
    uniforms.uAmp.value.set(...amp);
    uniforms.uWires.value.forEach((v, i) => {
      const w = wires[i];
      if (w) v.set(w.ax, w.ay, w.bx, w.by);
      uniforms.uHeat.value[i] = w?.heat ?? 0;
    });
    const fill = ({ quads, rows, most }: typeof this.wires, some: unknown[], put: (i: number) => number[][]) => {
      const count = Math.min(most, some.length);
      for (let i = 0; i < count; i++) put(i).forEach((v, k) => rows[k].array.set(v, i * rows[k].itemSize));
      for (const row of rows) row.needsUpdate = true;
      quads.instanceCount = count;
    };
    fill(this.wires, wires, (i) => {
      const w = wires[i];
      return [[w.ax, w.ay, w.bx, w.by], [THICK * w.thick, w.hand, w.at, w.aside], [w.swing, w.n, w.sing, w.heat], [...w.metal, w.wound]];
    });
    fill(this.posts, posts, (i) => [[posts[i].x, posts[i].y, POST, posts[i].hand]]);
    fill(this.magnets, magnets, (i) => {
      const m = magnets[i];
      return [[m.x, m.y, m.turn, MAGNET], [...m.colour, m.there], [m.pull, m.hand, 0, 0]];
    });
    fill(this.strums, strums, (i) => {
      const s = strums[i];
      return [[s.ax, s.ay, s.bx, s.by], [s.kind, s.there, s.hand, s.grown], [s.u, s.tail, s.flash, s.seed]];
    });
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize();
    this.renderer.render(this.scene, this.camera);
  }
}
