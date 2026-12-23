import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { even, STAGE, view } from '../stage';
import { CHIP_FRAG, CHIP_VERT, FULL_VERT, GEAR_FRAG, GEAR_VERT, PLATE_FRAG, SHOW_FRAG } from './shaders';

/**
 * A gear as it is drawn. `r` is its radius to the tips of its teeth and `teeth` how many it has; `turn` how far it has
 * turned, in turns; `bend` how far its striker's tip is pushed aside; `cut` its teeth gone, as bits; `over` the tooth a hand
 * is over, or -1; `ring` the radius a hand is sizing it to, or 0; `hand` 2 if held, 1 if a hand is near; `flash` how
 * brightly tooth `struck` shines; `grow` a tooth growing back, `age` for how long; `unit` the size of its teeth;
 * `style` 0 on the plate, 1 in the pocket, 2 carried, 3 shown where a click would put it; `lift` how far it is lifted.
 */
export interface GearLook {
  x: number; y: number; r: number; kind: number; turn: number; teeth: number; bend: number; there: number;
  cut: number; over: number; ring: number; hand: number; colour: [number, number, number]; flash: number;
  struck: number; grow: number; age: number; unit: number; style: number; lift: number;
  /** A tooth just snapped off or put back, or -1, and how long ago; whether a hand holds it still; the radii of the sizes either side, or 0; whether it stands over another. */
  changed: number; since: number; held: number; bigger: number; smaller: number; crowded: number;
}
/** A tooth that has snapped off, as it falls: where it is, which way it points, how big, what it was and how much is left. */
export interface ChipLook { x: number; y: number; angle: number; unit: number; kind: number; there: number }

const GEARS = 16;
const CHIPS = 16;

/** Draws the plate, the gears and the teeth that fall from them. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly plate = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uStage: { value: new THREE.Vector2(STAGE.width, STAGE.height) }, uFrom: { value: new THREE.Vector2() }, uRatio: { value: 1 }, uSwing: { value: 0.5 },
    uPlate: { value: this.target.texture }, uUnit: { value: 1 }, uTray: { value: new THREE.Vector4() },
  };
  private readonly gears = this.instances({ aA: 4, aB: 4, aC: 4, aD: 4, aE: 4, aF: 4, aG: 4 }, GEARS);
  private readonly chips = this.instances({ aWhere: 4, aLook: 4 }, CHIPS);

  constructor(canvas: HTMLCanvasElement, unit: number, tray: [number, number, number, number]) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance' });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shaders are already display values.
    this.uniforms.uUnit.value = unit;
    this.uniforms.uTray.value.set(...tray);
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
    add(this.scene, this.gears.quads, look(GEAR_VERT, GEAR_FRAG, 1));
    add(this.scene, this.gears.quads, look(GEAR_VERT, GEAR_FRAG));
    add(this.scene, this.chips.quads, look(CHIP_VERT, CHIP_FRAG));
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

  draw(dt: number, swing: number, gears: GearLook[], chips: ChipLook[]) {
    this.uniforms.uSwing.value = swing;
    const fill = ({ quads, rows }: typeof this.gears, count: number, put: (i: number) => number[][]) => {
      for (let i = 0; i < count; i++) put(i).forEach((v, k) => rows[k].array.set(v, i * rows[k].itemSize));
      for (const row of rows) row.needsUpdate = true;
      quads.instanceCount = count;
    };
    fill(this.gears, Math.min(GEARS, gears.length), (i) => {
      const g = gears[i];
      return [[g.x, g.y, g.r, g.kind], [g.turn % 1, g.teeth, g.bend, g.there], [g.cut, g.over, g.ring, g.hand], [...g.colour, g.flash], [g.struck, g.grow, g.age, g.unit], [g.style, g.lift, g.changed, g.since], [g.held, g.bigger, g.smaller, g.crowded]];
    });
    fill(this.chips, Math.min(CHIPS, chips.length), (i) => {
      const c = chips[i];
      return [[c.x, c.y, c.angle, c.unit], [c.kind, c.there, 0, 0]];
    });
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize();
    this.renderer.render(this.scene, this.camera);
  }
}
