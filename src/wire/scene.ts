import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { even, view } from '../stage';
import { WIRES } from './events';
import { FULL_VERT, GROUND_FRAG, SHOW_FRAG, THING_FRAG, THING_VERT, WIRE_FRAG, WIRE_VERT } from './shaders';
import { U } from './start';
import type { Layout } from './wires';

/**
 * A wire as it is drawn, in stage units. `hint` is how much it shines as the pick hovers by, `wound` whether it is a coil,
 * `there` how much of it shows. `swing` how far it swings as plucked, `sing` as a magnet holds it on harmonic `n`.
 * The kick is the pick's last: where along it, how far, how long ago, and its glint.
 */
export interface WireLook {
  ax: number; ay: number; bx: number; by: number; thick: number; hint: number; wound: number; there: number;
  swing: number; n: number; sing: number; heat: number; at: number; kick: number; age: number; flash: number;
  /** How muted its last stroke was: a chug shakes only the part by the felt. */
  mute: number;
}
/** A solid thing: see KIND. `turn` in radians, `size` half its width. `more` is what its kind needs. */
export interface ThingLook {
  x: number; y: number; turn: number; size: number; kind: number; hand: number; lift: number; there: number;
  tint: [number, number, number, number]; more: [number, number, number, number];
}

const THINGS = 128;

/** Draws the slate and the felt, and the wires and things on it. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly ground = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uFrom: { value: new THREE.Vector2() }, uRatio: { value: 1 }, uTime: { value: 0 }, uHot: { value: 0 }, uUnit: { value: U },
    uLamp: { value: new THREE.Vector3() }, uFill: { value: new THREE.Vector3() }, uAmp: { value: new THREE.Vector3() }, uGround: { value: this.target.texture },
    uWires: { value: Array.from({ length: WIRES }, () => new THREE.Vector4()) }, uHeat: { value: new Float32Array(WIRES) },
    uCentre: { value: new THREE.Vector2() }, uFelt: { value: new THREE.Vector2() }, uArc: { value: new THREE.Vector2() }, uSockets: { value: new THREE.Vector4() }, uShake: { value: new THREE.Vector4() }, uLit: { value: new THREE.Vector4() }, uBar: { value: 0 },
  };
  private readonly wires = this.instances({ aEnds: 4, aShape: 4, aWave: 4, aKick: 4, aMute: 1 }, WIRES + 3);
  private readonly under = this.instances({ aPlace: 4, aKind: 4, aTint: 4, aMore: 4 }, THINGS);
  private readonly over = this.instances({ aPlace: 4, aKind: 4, aTint: 4, aMore: 4 }, THINGS);

  constructor(canvas: HTMLCanvasElement, layout: Layout) {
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
    add(this.scene, this.under.quads, look(THING_VERT, THING_FRAG, 1));
    add(this.scene, this.under.quads, look(THING_VERT, THING_FRAG));
    add(this.scene, this.wires.quads, look(WIRE_VERT, WIRE_FRAG, 1));
    add(this.scene, this.over.quads, look(THING_VERT, THING_FRAG, 1));
    add(this.scene, this.wires.quads, look(WIRE_VERT, WIRE_FRAG));
    add(this.scene, this.over.quads, look(THING_VERT, THING_FRAG));
    const u = this.uniforms;
    const rad = (deg: number) => (deg * Math.PI) / 180;
    u.uCentre.value.set(layout.centre.x, layout.centre.y);
    u.uFelt.value.set(...layout.felt);
    u.uArc.value.set(rad(layout.arc[0]), rad(layout.arc[1]));
    u.uSockets.value.set(...(layout.sockets.map(rad) as [number, number, number, number]));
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

  /**
   * `lights` are where the lamp, the fill and the amp are, in stage units, with their heights. `shake` is how hard each
   * socket's felt is shaking, `lit` how much it is lit, and `bar` how far through its bar the beat is, 0..1. `under` lie
   * below the wires, `over` above them.
   */
  draw(dt: number, time: number, hot: number, lights: [number, number, number][], shake: number[], lit: number[], bar: number, wires: WireLook[], under: ThingLook[], over: ThingLook[]) {
    const { uniforms } = this;
    uniforms.uTime.value = time % 1000;
    uniforms.uHot.value = hot;
    const [lamp, side, amp] = lights;
    uniforms.uLamp.value.set(...lamp);
    uniforms.uFill.value.set(...side);
    uniforms.uAmp.value.set(...amp);
    uniforms.uShake.value.set(shake[0] ?? 0, shake[1] ?? 0, shake[2] ?? 0, shake[3] ?? 0);
    uniforms.uLit.value.set(lit[0] ?? 0, lit[1] ?? 0, lit[2] ?? 0, lit[3] ?? 0);
    uniforms.uBar.value = bar;
    uniforms.uWires.value.forEach((v, i) => {
      const w = wires[i];
      if (w) v.set(w.ax, w.ay, w.bx, w.by);
      uniforms.uHeat.value[i] = w?.heat ?? 0;
    });
    const fill = ({ quads, rows, most }: typeof this.wires, count: number, put: (i: number) => number[][]) => {
      count = Math.min(most, count);
      for (let i = 0; i < count; i++) put(i).forEach((v, k) => rows[k].array.set(v, i * rows[k].itemSize));
      for (const row of rows) row.needsUpdate = true;
      quads.instanceCount = count;
    };
    fill(this.wires, wires.length, (i) => {
      const w = wires[i];
      return [[w.ax, w.ay, w.bx, w.by], [w.thick, w.hint, w.wound, w.there], [w.swing, w.n, w.sing, w.heat], [w.at, w.kick, w.age, w.flash], [w.mute]];
    });
    const things = (set: typeof this.under, list: ThingLook[]) =>
      fill(set, list.length, (i) => {
        const t = list[i];
        return [[t.x, t.y, t.turn, t.size], [t.kind, t.hand, t.lift, t.there], t.tint, t.more];
      });
    things(this.under, under);
    things(this.over, over);
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize();
    this.renderer.render(this.scene, this.camera);
  }
}
