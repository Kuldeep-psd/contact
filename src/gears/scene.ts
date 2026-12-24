import * as THREE from 'three';
import { narrow } from '../device';
import { Pace } from '../pace';
import { even, STAGE, view } from '../stage';
import { engrave, STRIP, STRIPS } from './stamps';
import { CHIP_FRAG, CHIP_VERT, FULL_VERT, GEAR_FRAG, GEAR_VERT, PLATE_FRAG, SHOW_FRAG } from './shaders';

/**
 * A gear as it is drawn. `r` is its radius to the tips of its teeth and `teeth` how many it has; `turn` how far it has
 * turned, in turns; `cut` its teeth gone, as bits; `over` the tooth a hand is over, or -1; `ring` the radius a hand is
 * sizing it to, or 0; `hand` 2 if held, 1 if a hand is near;
 * `grow` a tooth growing back, `age` for how long; `unit` the size of its teeth; `style` 0 in the cluster, 1 alone, 2 the
 * bare axle of a gear lifted off it, 3 that gear lifted, 4 the outline of the next gear, 5 a grey link wheel, 6 the outline
 * of one, 7 the ticker on a link, `r` long. A link wheel's `r` is its pitch radius and PITCH, as if it were a gear's to its tips, and `fine` its teeth.
 */
export interface GearLook {
  x: number; y: number; r: number; kind: number; turn: number; teeth: number; there: number;
  cut: number; over: number; ring: number; hand: number; colour: [number, number, number];
  grow: number; age: number; unit: number; style: number;
  /** A tooth just snapped off or put back, or -1, and how long ago; how far it has stopped; the radii of the sizes either side, or 0. */
  changed: number; since: number; held: number; bigger: number; smaller: number;
  /** How many fine teeth its rim has; how strongly its collar shows, 0 to 1; how brightly it is lit, 1 as usual. */
  fine: number; collar: number; light: number;
  /** How far it is lifted off its axle, 0 to 1. */
  float: number;
  /** On a ticker, `pointer` is which way it points, in turns. On a link wheel that meshes two gears, `pointer` and `knob` are the ways to them, and `skew` how far its teeth lean, in turns, from the one to the other. */
  pointer: number; knob: number; skew: number;
  /** What is engraved round its hub, and how plainly, 1 as usual. */
  name?: string; shine?: number;
}
/** A tooth that has snapped off, as it falls: where it is, which way it points, how big, what it was and how much is left. */
export interface ChipLook { x: number; y: number; angle: number; unit: number; kind: number; there: number }

/** The most drawn at once: every gear there can be and the outline of the next; and the wheels of the links between them. */
const GEARS = 17;
const LINKS = 96;
const CHIPS = 16;

/** Draws the bench, the cluster of gears and its links, and the teeth that fall from the gears. Holds no musical state. */
export class Scene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly plate = new THREE.Scene();
  private readonly camera = new THREE.Camera();
  private readonly pace = new Pace(narrow);
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  /** The names on the gears, one to a strip, and which are there. */
  private readonly names = new THREE.DataTexture(new Uint8Array(STRIP[0] * STRIPS[0] * STRIP[1] * STRIPS[1]), STRIP[0] * STRIPS[0], STRIP[1] * STRIPS[1], THREE.RedFormat);
  private stamped: string[] = [];
  private readonly uniforms = {
    uRes: { value: new THREE.Vector2(1, 1) }, uStage: { value: new THREE.Vector2(STAGE.width, STAGE.height) }, uFrom: { value: new THREE.Vector2() }, uRatio: { value: 1 }, uSwing: { value: 0.5 },
    uPlate: { value: this.target.texture }, uUnit: { value: 1 }, uDusk: { value: 0 }, uLook: { value: new THREE.Vector3() }, uNames: { value: this.names },
  };
  /** The gears alone, to draw one by itself as a picture. */
  private readonly alone = new THREE.Scene();
  private readonly gears = this.instances({ aA: 4, aB: 4, aC: 4, aD: 4, aE: 4, aF: 4, aG: 4, aH: 4, aI: 4 }, GEARS);
  /** The links, under the gears. */
  private readonly links = this.instances({ aA: 4, aB: 4, aC: 4, aD: 4, aE: 4, aF: 4, aG: 4, aH: 4, aI: 4 }, LINKS);
  /** The tickers on the links, over the teeth that flick them. */
  private readonly tickers = this.instances({ aA: 4, aB: 4, aC: 4, aD: 4, aE: 4, aF: 4, aG: 4, aH: 4, aI: 4 }, GEARS);
  /** Gears lifted off the bench, drawn over everything on it. */
  private readonly floats = this.instances({ aA: 4, aB: 4, aC: 4, aD: 4, aE: 4, aF: 4, aG: 4, aH: 4, aI: 4 }, GEARS);
  private readonly chips = this.instances({ aWhere: 4, aLook: 4 }, CHIPS);

  constructor(canvas: HTMLCanvasElement, unit: number) {
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // Colours in the shaders are already display values.
    this.uniforms.uUnit.value = unit;
    Object.assign(this.names, { minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
    // Stamped again once the type is there.
    void document.fonts.load("600 54px 'Instrument Sans Variable'").then(() => (this.stamped = []));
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
    const [shadow, body] = [look(GEAR_VERT, GEAR_FRAG, 1), look(GEAR_VERT, GEAR_FRAG)];
    add(this.scene, this.links.quads, shadow);
    add(this.scene, this.links.quads, body);
    add(this.scene, this.gears.quads, shadow);
    add(this.scene, this.gears.quads, body);
    add(this.scene, this.tickers.quads, shadow);
    add(this.scene, this.tickers.quads, body);
    add(this.scene, this.floats.quads, shadow);
    add(this.scene, this.floats.quads, body);
    add(this.scene, this.chips.quads, look(CHIP_VERT, CHIP_FRAG));
    add(this.alone, this.gears.quads, shadow);
    add(this.alone, this.gears.quads, body);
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
    this.ground();
  }
  private ground() {
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.plate, this.camera);
    this.renderer.setRenderTarget(null);
  }
  /** How much everything looks like each set of sounds, as they are in KITS. The ground is drawn again for it. */
  look([, crunchy, heavy, dark]: number[]) {
    this.uniforms.uLook.value.set(crunchy, heavy, dark);
    this.ground();
  }

  private fill({ quads, rows }: typeof this.gears, count: number, put: (i: number) => number[][]) {
    for (let i = 0; i < count; i++) put(i).forEach((v, k) => rows[k].array.set(v, i * rows[k].itemSize));
    for (const row of rows) row.needsUpdate = true;
    quads.instanceCount = count;
  }
  /** The strips the gears' names are on, or -1, cutting any that are new over ones no longer worn. */
  private strips(gears: GearLook[]) {
    for (const { name } of gears) {
      if (!name || this.stamped.includes(name)) continue;
      let at = 0;
      while (this.stamped[at] !== undefined && this.worn.has(this.stamped[at])) at++;
      this.stamped[at] = name;
      const made = engrave(name);
      const [w, h] = STRIP;
      const wide = w * STRIPS[0];
      const from = Math.floor(at / STRIPS[0]) * h * wide + (at % STRIPS[0]) * w;
      for (let y = 0; y < h; y++) (this.names.image.data as Uint8Array).set(made.subarray(y * w, (y + 1) * w), from + y * wide);
      this.names.needsUpdate = true;
    }
    return gears.map(({ name }) => (name ? this.stamped.indexOf(name) : -1));
  }
  /** Every name on a gear now. */
  private worn = new Set<string>();
  private put(gears: GearLook[], into = this.gears, most = GEARS) {
    const strips = into === this.gears || into === this.floats ? this.strips(gears) : [];
    this.fill(into, Math.min(most, gears.length), (i) => {
      const g = gears[i];
      return [[g.x, g.y, g.r, g.kind], [g.turn % 1, g.teeth, 0, g.there], [g.cut, g.over, g.ring, g.hand], [...g.colour, g.shine ?? 1], [0, g.grow, g.age, g.unit], [g.style, 0, g.changed, g.since], [g.held, g.bigger, g.smaller, g.float], [0, g.fine, g.collar, g.light], [strips[i] ?? 0, g.pointer, g.knob, g.skew]];
    });
  }

  /** A picture of one gear by itself, `px` pixels square, as a data URL: for the chooser. Drawn under the lamp, where it is warmest. */
  picture(g: GearLook, px: number) {
    const u = this.uniforms;
    const was = { res: u.uRes.value.clone(), from: u.uFrom.value.clone(), ratio: u.uRatio.value };
    const span = (g.r + 12 * g.unit) * 2;
    u.uRes.value.set(span, span);
    u.uFrom.value.set(g.x - span / 2, g.y - span / 2);
    u.uRatio.value = px / span;
    const target = new THREE.WebGLRenderTarget(px, px, { depthBuffer: false });
    this.put([g]);
    this.renderer.setRenderTarget(target);
    this.renderer.setClearColor(0, 0);
    this.renderer.clear();
    this.renderer.render(this.alone, this.camera);
    this.renderer.setRenderTarget(null);
    const bytes = new Uint8Array(px * px * 4);
    this.renderer.readRenderTargetPixels(target, 0, 0, px, px, bytes);
    target.dispose();
    Object.assign(u.uRatio, { value: was.ratio });
    u.uRes.value.copy(was.res);
    u.uFrom.value.copy(was.from);
    // The shaders give colours already multiplied by how much is there, and upside down.
    const image = new ImageData(px, px);
    for (let y = 0; y < px; y++)
      for (let x = 0; x < px; x++) {
        const [from, to] = [((px - 1 - y) * px + x) * 4, (y * px + x) * 4];
        const a = bytes[from + 3] / 255;
        for (let c = 0; c < 3; c++) image.data[to + c] = a ? Math.min(255, bytes[from + c] / a) : 0;
        image.data[to + 3] = bytes[from + 3];
      }
    const canvas = Object.assign(document.createElement('canvas'), { width: px, height: px });
    canvas.getContext('2d')!.putImageData(image, 0, 0);
    return canvas.toDataURL();
  }

  /** `dusk` is how far the ground has darkened under a lifted gear, 0 to 1. */
  draw(dt: number, swing: number, dusk: number, gears: GearLook[], floats: GearLook[], chips: ChipLook[], links: GearLook[], tickers: GearLook[]) {
    this.uniforms.uSwing.value = swing;
    this.uniforms.uDusk.value = dusk;
    const fill = this.fill.bind(this);
    this.worn = new Set([...gears, ...floats].map((g) => g.name ?? ''));
    this.put(gears);
    this.put(links, this.links, LINKS);
    this.put(tickers, this.tickers);
    this.put(floats, this.floats);
    fill(this.chips, Math.min(CHIPS, chips.length), (i) => {
      const c = chips[i];
      return [[c.x, c.y, c.angle, c.unit], [c.kind, c.there, 0, 0]];
    });
    // Before drawing, since it wipes the canvas.
    if (this.pace.step(dt)) this.resize();
    this.renderer.render(this.scene, this.camera);
  }
}
