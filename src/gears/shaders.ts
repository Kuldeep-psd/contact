import { shorter } from './float';
import { SPREAD, STRIP, STRIPS } from './stamps';

/** Everything is in units of the stage, from its top left. The view may go on past its edges. */
const SHARED = /* glsl */ `
precision highp float;
// The size of the view, where its top left corner is, and the pixels for each unit.
uniform vec2 uRes;
uniform vec2 uFrom;
uniform float uRatio;
uniform float uSwing;
uniform vec2 uStage;
// How big the parts are drawn: 1 on a wide stage, less on a phone's.
uniform float uUnit;
// How much the stage is Crunchy's, Heavy's and Dark's. What is left is Classic's.
uniform vec3 uLook;
// Not pow(x, 2.), which is undefined below 0.
float sq(float x) { return x * x; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + 1.), f.x), f.y);
}
vec4 place(vec2 p) { vec2 u = (p - uFrom) / uRes; return vec4(u.x * 2. - 1., 1. - u.y * 2., 0., 1.); }
const float TAU = 6.2831853;
// Towards the lamp, which is high on the left: in the plane, and as it falls.
const vec2 LIGHT = normalize(vec2(-.56, -.83));
const vec3 KEY = normalize(vec3(-.36, -.55, .75));
// Of each: a warm lamp, a low sun, a cold one, and a red one.
vec3 each(vec3 classic, vec3 crunchy, vec3 heavy, vec3 dark) { return classic * (1. - uLook.x - uLook.y - uLook.z) + crunchy * uLook.x + heavy * uLook.y + dark * uLook.z; }
#define LAMP each(vec3(1., .91, .78), vec3(1.06, .93, .66), vec3(.76, .88, 1.08), vec3(1.10, .76, .66))
// Two shapes' overlap, with its corners rounded by k.
float meet(float a, float b, float k) { vec2 v = max(vec2(a, b) + k, 0.); return length(v) + min(max(a, b) + k, 0.) - k; }
// Two shapes joined, with a fillet of k where they meet.
float join(float a, float b, float k) { float h = clamp(.5 + .5 * (b - a) / k, 0., 1.); return mix(b, a, h) - k * h * (1. - h); }
float box(vec2 p, vec2 h, float r) { vec2 d = abs(p) - h + r; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r; }
// How much of the lamp falls on a place: a pool above the middle of the stage, and the view darkening towards its edges.
float lamp(vec2 p) {
  float pool = exp(-sq(length((p / uStage - vec2(.42, .34)) * vec2(.78, 1.05))) * 1.7);
  float edge = 1. - .62 * smoothstep(.35, 1.15, length(((p - uFrom) / uRes - .5) * vec2(1.05, 1.25)));
  return pool * edge;
}
`;

/** The metal each kind of gear is cut from: a gold kick, a copper snare, a pale hat, bronze for Perc, dark steel for the 808, silver for the keys, and for an Extra titanium turned violet by heat. */
const METALS = /* glsl */ `
vec3 metalOf(float kind) {
  vec3 m = kind < .5 ? vec3(.86, .67, .38) : kind < 1.5 ? vec3(.80, .47, .33) : kind < 2.5 ? vec3(.88, .83, .68) : kind < 3.5 ? vec3(.60, .47, .33) : kind < 4.5 ? vec3(.33, .35, .39) : kind < 5.5 ? vec3(.76, .77, .79) : vec3(.50, .44, .72);
  // The same metals each time: aged for Crunchy, blackened for Heavy and rusted for Dark, their colours still there.
  float grey = dot(m, vec3(.3, .55, .15));
  return each(m, mix(vec3(grey), m, .72) * vec3(.98, .93, .76), mix(vec3(grey), m, .8) * vec3(.76, .8, .92), mix(vec3(grey), m, .85) * vec3(.90, .72, .70));
}
`;

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/**
 * What the gears stand on, falling away into the dark from the lamp's pool: a plain bench for Classic, the
 * hammered green enamel of an old machine for Crunchy, for Heavy a floor of blackened steel with a tread pressed into it, and for
 * Dark old brick under a red light. It stands still, so it is only drawn as it changes.
 */
export const PLATE_FRAG = /* glsl */ `
${SHARED}
out vec4 colour;
// How high the tread stands: short bars, every other one across the last.
float tread(vec2 p) {
  vec2 q = mat2(.7071, -.7071, .7071, .7071) * p / 46.;
  vec2 i = floor(q), f = fract(q) - .5;
  if (mod(i.x + i.y, 2.) > .5) f = f.yx;
  return 1. - smoothstep(-.075, .03, length(vec2(max(abs(f.x) - .3, 0.), f.y * (1. + 1.1 * abs(f.x)))) - .085);
}
vec3 steel(vec2 p, float light) {
  const float e = 1.2;
  float h = tread(p);
  vec2 slope = vec2(tread(p + vec2(e, 0.)) - tread(p - vec2(e, 0.)), tread(p + vec2(0., e)) - tread(p - vec2(0., e)));
  float worn = noise(p / 90.) * .6 + noise(p / 23. + 3.) * .4;
  float brushed = noise(vec2(p.x / 60., p.y * 1.3)) - .5;
  vec3 c = mix(vec3(.030, .034, .043), vec3(.048, .053, .066), worn) * (.45 + 1.5 * light);
  c *= 1. + .16 * brushed + .22 * h * worn;
  // The lamp catches the near side of each bar, and the far side is in its shade.
  c += vec3(.62, .76, 1.) * max(0., -dot(slope, LIGHT)) * .16 * sq(light) * (.5 + worn);
  c *= 1. - .5 * clamp(dot(slope, LIGHT), 0., 1.);
  return c + LAMP * .022 * sq(light);
}
// How high hammered paint stands: dimples of every size, their edges soft.
float hammered(vec2 p) {
  float near = 9.;
  vec2 q = p / 11. + .25 * vec2(noise(p / 20.), noise(p / 20. + 40.)), i = floor(q);
  for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) {
    vec2 c = i + vec2(x, y);
    near = min(near, length(c + .15 + .7 * vec2(hash(c), hash(c + 19.)) - q));
  }
  return smoothstep(0., .8, near);
}
vec3 enamel(vec2 p, float light) {
  const float e = 1.;
  vec2 slope = vec2(hammered(p + vec2(e, 0.)) - hammered(p - vec2(e, 0.)), hammered(p + vec2(0., e)) - hammered(p - vec2(0., e)));
  float worn = noise(p / 170.) * .6 + noise(p / 40. + 5.) * .4;
  vec3 c = mix(vec3(.060, .066, .055), vec3(.080, .086, .070), worn) * (.45 + 1.6 * light);
  c *= 1. + .5 * dot(slope, -LIGHT) * (.3 + light);
  c += LAMP * sq(max(0., -dot(slope, LIGHT))) * .3 * sq(light);
  // Where it has been knocked, the bare metal shows, with a dark edge.
  float knock = noise(p / 34. + 11.) * .62 + noise(p / 7.) * .38;
  c = mix(c, c * .45, smoothstep(.805, .82, knock));
  c = mix(c, vec3(.16, .145, .115) * (.3 + light), smoothstep(.825, .84, knock));
  return c + LAMP * .02 * sq(light);
}
// How high brick stands, and which it is.
vec3 brick(vec2 p) {
  p += 2.5 * vec2(noise(p / 40.), noise(p / 40. + 9.));
  float row = floor(p.y / 42.);
  vec2 q = vec2(p.x / 112. + .5 * mod(row, 2.), p.y / 42.), f = (fract(q) - .5) * vec2(112., 42.);
  float d = box(f, vec2(52.5, 17.5), 4.) + 2.2 * (noise(p / 6.) - .5);
  return vec3((1. - smoothstep(-3., 1.5, d)) * (.85 + .15 * noise(p / 4.)), floor(q));
}
vec3 bricks(vec2 p, float light) {
  const float e = 1.2;
  vec3 b = brick(p);
  vec2 slope = vec2(brick(p + vec2(e, 0.)).x - brick(p - vec2(e, 0.)).x, brick(p + vec2(0., e)).x - brick(p - vec2(0., e)).x);
  float worn = noise(p / 60.) * .5 + noise(p / 9.) * .5;
  vec3 c = mix(vec3(.022, .015, .016), mix(vec3(.060, .029, .027), vec3(.082, .038, .032), hash(b.yz)) * (.7 + .6 * worn), b.x);
  c *= .35 + 1.7 * light;
  c *= 1. + 1.1 * clamp(-dot(slope, LIGHT), -.6, 1.) * (.3 + light);
  return c + LAMP * .02 * sq(light);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom;
  float light = lamp(p);
  float cloud = noise(p / 300.) * .6 + noise(p / 70. + 7.) * .4;
  vec3 base = mix(vec3(.050, .047, .044), vec3(.064, .060, .056), cloud);
  vec3 c = base * (.5 + 1.3 * light) + vec3(1., .91, .78) * .03 * sq(light);
  c *= 1. - uLook.x - uLook.y - uLook.z;
  if (uLook.x > 0.) c += enamel(p, light) * uLook.x;
  if (uLook.y > 0.) c += steel(p, light) * uLook.y;
  if (uLook.z > 0.) c += bricks(p, light) * uLook.z;
  colour = vec4(c + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
}
`;

export const SHOW_FRAG = /* glsl */ `
${SHARED}
uniform sampler2D uPlate;
// How dark the ground is, while a gear is lifted off it.
uniform float uDusk;
out vec4 colour;
void main() { colour = vec4(texture(uPlate, gl_FragCoord.xy / (uRes * uRatio)).rgb * (1. - .6 * uDusk), 1.); }
`;

const GEAR = /* glsl */ `
// Where its axle is, its radius to the tips of its teeth, and what it is: 0 to 5 the kinds.
in vec4 aA;
// How far it has turned, in turns; how many teeth it has; nothing; how much of it is there.
in vec4 aB;
// The teeth snapped off, as bits; the tooth a hand is over, or -1; the radius of the collar a hand is sizing it by, or 0; what a hand has of it.
in vec4 aC;
// Its colour among the eight; how plain its name is, 1 as usual.
in vec4 aD;
// Nothing; a tooth growing back, and for how long it has; the size of its teeth.
in vec4 aE;
// 0 a gear in the cluster, 1 one alone, as in the chooser, 2 the bare axle of one lifted off, 3 that gear lifted, 4 the
// outline of the next gear, 5 a grey link wheel, 6 the outline of one, 7 the ticker on a link; nothing; a tooth just changed, and how long ago.
in vec4 aF;
// How far it has stopped; the radii of the sizes either side, or 0; how far it is lifted off its axle.
in vec4 aG;
// Nothing; how many fine teeth are round its rim; how strongly its collar shows; how brightly it is lit.
in vec4 aH;
// On a gear: the strip its name is on, or -1.
// On a ticker: nothing; which way it points, in turns. On a link wheel: nothing; the way to each of the gears it meshes, in turns; and how far its teeth lean from the one to the
// other, in turns, so that they fall between both gears'.
in vec4 aI;
out vec2 vOn;
flat out vec4 vA, vB, vC, vD, vE, vF, vG, vH, vI;
`;

/** How far the quad of a gear reaches past its teeth, in units, for its shadow and its glow. */
export const REACH = 64;

export const GEAR_VERT = /* glsl */ `
${SHARED}
${GEAR}
void main() {
  // Lifted, its shadow falls further and softer.
  float reach = max(aA.z, max(aC.z, aG.y)) + (aF.x > 4.5 ? -6. : ${REACH.toFixed(1)} * (1. + 1.2 * aG.w)) * aE.w;
  if (aF.x > 6.5) reach = aA.z + 16. * aE.w;
  vOn = position.xy * reach;
  vA = aA; vB = aB; vC = aC; vD = aD; vE = aE; vF = aF; vG = aG; vH = aH; vI = aI;
  gl_Position = place(aA.xy + vOn);
}
`;

export const GEAR_FRAG = /* glsl */ `
${SHARED}
uniform float uShadow;
uniform sampler2D uNames;
in vec2 vOn;
flat in vec4 vA, vB, vC, vD, vE, vF, vG, vH, vI;
out vec4 colour;

// Sizes of the parts, in units before uUnit: the depth of a tooth, its half width at the root, the rim under the teeth, and the fine teeth.
const float DEPTH = 32., ROOT_W = 16., RIM = 12., FINE = 5.;

float R, U, N;
bool tray, home, link;

// How far a beat tooth stands up from its root.
float tall() { return (DEPTH - (N < 4.5 ? ${shorter(4).toFixed(1)} : 0.)) * U; }

// Where tooth k of n plays, in the bar. Sixteenths swing. slot() is the nearest tooth to a place, as train.ts's nearest().
float pos(float n, float k) { return n > 15.5 && mod(k, 2.) > .5 ? (k - 1. + 2. * uSwing) / 16. : k / n; }
float slot(float n, float u) {
  if (n < 15.5) return mod(floor(u * n + .5), n);
  float j = floor(u * 8.);
  float a = abs(u - j / 8.), b = abs(u - (j + uSwing) / 8.), c = abs(u - (j + 1.) / 8.);
  float k = j * 2.;
  return b < a && b <= c ? k + 1. : c < a ? mod(k + 2., 16.) : k;
}
// In whole numbers: as floats, a bit can read wrong when those below it are all clear, and a tooth is drawn where none is.
bool gone(float k) { return ((int(vC.x + .5) >> int(k + .5)) & 1) == 1; }
// As float.ts's boss().
float bossR() { return link ? 9. * U + .14 * (R - 34.5 * U) : max(30. * U, .34 * R); }
// The fine teeth's roots, and the web between the boss and the rim, which is turned lower than both: from where to where.
float inner() { return R - (DEPTH + FINE) * U; }
vec2 web() { return link ? vec2(bossR() + 4. * U, inner() - max(6. * U, .12 * (R - 34.5 * U))) : vec2(bossR() + 6. * U, inner() - max(RIM * U, .1 * R)); }
float sunk(float r) { vec2 w = web(); return w.y - w.x < 12. * U ? 1. : max(r - w.y, w.x - r); }

// The gear's own shape, in units from its axle: below 0 inside. k is the tooth nearest. All teeth there if whole.
float gear(vec2 q, out float k, bool whole) {
  float r = length(q);
  float u = fract(vB.x - atan(q.x, -q.y) / TAU);
  // Fine teeth all round the rim, which mesh with the links: the wheel is a gear whatever beat teeth it has.
  if (link && vI.w != 0.) {
    float a = abs(fract(atan(q.x, -q.y) / TAU - vI.y + .5) - .5), b = abs(fract(atan(q.x, -q.y) / TAU - vI.z + .5) - .5);
    u += vI.w * smoothstep(0., 1., a / (a + b));
  }
  float f = abs(fract(u * vH.y) - .5) * 2.;
  if (link) {
    // A link's teeth are narrower at their tips, to fall into the gaps between a gear's.
    k = -1.;
    float s = r - (inner() + FINE * U * smoothstep(.62, .1, f));
    vec2 wb = web();
    float band = wb.y - wb.x;
    // Its outline has no spokes, as they would only be a tangle.
    if (band < 14. * U || vF.x > 5.5) return s;
    float n = band < 40. * U ? 4. : 5.;
    float a = (fract(u * n) - .5) * TAU / n;
    return max(s, -meet(abs(r - (wb.x + wb.y) * .5) - band * .5 + 3. * U, 4.5 * U - (TAU / (2. * n) - abs(a)) * r, 5. * U));
  }
  k = slot(N, u);
  float depth = tall(), root = R - DEPTH * U;
  // An outline's are narrower, so that a thin line can follow them.
  bool line = vF.x > 3.5 && vF.x < 4.5;
  float rim = r - (inner() + FINE * U * smoothstep(line ? .62 : .95, line ? .1 : .45, f));
  float d = (fract(u - pos(N, k) + .5) - .5) * TAU * r;
  // A beat tooth: full at its root, rounding in to its tip.
  float t = clamp((r - root) / depth, 0., 1.);
  float w = ROOT_W * U * sqrt(max(0., 1. - sq(t * .87)));
  float top = root + depth;
  // One snapped off is broken down to a low stump.
  if (!whole && gone(k)) top = root + depth * .3;
  if (k == vE.y) top = mix(root + depth * .3, root + depth, smoothstep(0., .2, vE.z));
  float s = join(rim, meet(abs(d) - w, max(r - top, inner() - r), 3. * U), 3. * U);
  // Crossings: the web is cut away between spokes, as in a clock's wheels.
  vec2 wb = web();
  float band = wb.y - wb.x;
  if (band < 24. * U) return s;
  // Each kind its own way: three broad spokes for the kick, five for the snare, nine thin ones for the hat, six for Perc, seven
  // for the keys, four for an Extra, and the 808 a solid disc with seven holes drilled in it.
  float n = vA.w < .5 ? 3. : vA.w < 1.5 ? 5. : vA.w < 2.5 ? 9. : vA.w < 3.5 ? 6. : vA.w < 5.5 ? 7. : 4.;
  float spoke = vA.w < .5 ? 13. : vA.w > 1.5 && vA.w < 2.5 ? 2.6 : vA.w > 5.5 ? 9. : 5.;
  float a = (fract(u * n) - .5) * TAU / n;
  float mid = (wb.x + wb.y) * .5;
  if (vA.w > 3.5 && vA.w < 4.5) return max(s, min(band * .5 - 3. * U, mid * TAU / (2. * n) - 4. * U) - length(vec2(r * cos(a) - mid, r * sin(a))));
  float win = meet(abs(r - mid) - band * .5 + 4. * U, spoke * U - (TAU / (2. * n) - abs(a)) * r, 5. * U);
  return max(s, -win);
}

const vec3 BRASS = vec3(.84, .68, .42), STEEL = vec3(.80, .82, .86);
${METALS}

// Light on metal. A turned face has the lathe's circles, which throw a bright bar across it; a polished one a broad soft sheen.
vec3 lit(vec3 metal, vec3 n, vec2 q, float face, float turned) {
  float r = length(q);
  vec2 along = vec2(-q.y, q.x) / max(r, 1e-4);
  float across = max(0., 1. - sq(dot(along, LIGHT)));
  float rings = mix(1., .8 + .2 * hash(vec2(floor(r / U * 1.4), vA.w)) + .1 * (noise(vec2(r / U * .35, vA.w * 3.)) - .5), turned);
  float near = smoothstep(-1.2, 1., -dot(q / max(R, 1.), LIGHT));
  float diff = max(0., dot(n, KEY));
  vec3 c = metal * (.12 + .3 * diff + .38 * near * face);
  c += metal * LAMP * (pow(across, 4.) * .26 + pow(across, 18.) * .5 * turned + pow(across, 160.) * .15 * turned) * rings * face * (.5 + .6 * near);
  c += metal * LAMP * .12 * (1. - turned) * face * smoothstep(-.6, 1., -dot(q / max(R, 1.), LIGHT));
  float spec = pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 18.);
  c += mix(metal, vec3(1.), .45) * LAMP * spec * (1. - face) * 1.5;
  c *= mix(.55, 1., max(0., dot(n, KEY)) * (1. - face) + face);
  return c;
}

// A step turned on the hub, size across: its edge rounded, and a fine dark line round its foot.
vec3 turnedTo(vec3 b, vec2 q, float size, vec3 metal, float px) {
  float r = length(q), rim = 1. - smoothstep(0., 1.6 * U, size - r);
  vec3 c = lit(metal, normalize(vec3(q / max(r, 1e-4) * rim * 1.3, 1.)), q, 1. - rim, 1.);
  b *= 1. - .45 * (1. - smoothstep(0., 1.4 * U, abs(r - size)));
  return mix(b, c, 1. - smoothstep(-px, px, r - size));
}
// A fine line cut round it at size.
float line(float r, float size, float px) { return 1. - smoothstep(.25 * U, max(1.2 * px, .9 * U), abs(r - size)); }

// Where a lifted gear sat, its axle, bare: a turned brass collar, and in it the steel pivot the gear turns on.
vec4 post(vec2 q, float px) {
  float r = length(q), pr = 15. * U;
  if (r > pr + px) return vec4(0.);
  float rim = 1. - smoothstep(0., 3. * U, pr - r);
  vec3 c = lit(BRASS, normalize(vec3(q / max(r, 1e-4) * rim * 1.4, 1.)), q, 1. - rim, 1.) * (.5 + .7 * lamp(vA.xy + q));
  float pin = 6.5 * U;
  vec3 pn = normalize(vec3(q / pin, sqrt(max(0., 1. - dot(q, q) / (pin * pin))) + .2));
  vec3 steel = STEEL * (.18 + .6 * max(0., dot(pn, KEY))) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), pn), KEY)), 30.);
  c *= 1. - .55 * (1. - smoothstep(0., 1.2 * U, abs(r - pin - .9 * U)));
  c = mix(c, steel, 1. - smoothstep(-px, px, r - pin));
  return vec4(c, 1. - smoothstep(-px, px, r - pr));
}

// The ticker on a link: a sprung steel finger, tapering to its tip, that turns on a pin over the link's axle. Below 0 inside.
float finger(vec2 q) {
  float A = vI.y * TAU;
  vec2 dir = vec2(sin(A), -cos(A));
  float along = dot(q, dir), side = dot(q, vec2(-dir.y, dir.x));
  float tip = 1.9 * U, at = clamp(along, -9. * U, R - tip);
  float arm = length(vec2(side, along - at)) - mix(4.6 * U, tip, max(0., at) / (R - tip));
  return join(arm, length(q) - 7.5 * U, 4. * U);
}

// How deep in a letter of its name a place is, in units: below 0 outside. The name is cut round the gear, mid from its axle, twice, and turns with it.
float letter(vec2 q, float mid) {
  const vec2 size = vec2(${STRIP.join('., ')}.);
  float unit = TAU * .5 * mid / size.x;
  vec2 at = vec2(fract((atan(q.x, -q.y) / TAU - vB.x) * 2.) * size.x, size.y * .5 - (length(q) - mid) / unit);
  at = clamp(at, vec2(2.), size - 2.) + size * vec2(mod(vI.x, ${STRIPS[0]}.), floor(vI.x / ${STRIPS[0]}.));
  float v = textureLod(uNames, at / (size * vec2(${STRIPS.join('., ')}.)), max(0., log2((1. / uRatio) / unit))).r;
  return (v - .5) * 2. * ${SPREAD}. * unit;
}

void main() {
  vec2 q = vOn;
  R = vA.z; U = vE.w; N = vB.y;
  tray = vF.x > .5 && vF.x < 1.5;
  home = vF.x > 1.5 && vF.x < 2.5;
  link = vF.x > 4.5 && vF.x < 6.5;
  float F = vG.w;
  float px = 1. / uRatio;
  float there = vB.w;
  float hand = vC.w;
  float held = vG.x;
  float kk;

  if (vF.x > 6.5) {
    float s = finger(q);
    if (uShadow > .5) {
      colour = vec4(0., 0., 0., (1. - smoothstep(-1.5 * U, 4.5 * U, finger(q - vec2(.45, .75) * 5. * U))) * .75 * there);
      return;
    }
    vec2 e = vec2(.8 * px, 0.);
    vec2 grad = normalize(vec2(finger(q + e.xy) - s, finger(q + e.yx) - s) + 1e-7);
    float bevel = 1. - smoothstep(0., 2.2 * U, -s);
    vec3 c = STEEL * (.62 + .3 * max(0., dot(normalize(vec3(grad * bevel * 1.5, 1.)), KEY))) + LAMP * bevel * .55 * max(0., dot(grad, LIGHT)) - .3 * bevel * max(0., -dot(grad, LIGHT));
    // The pin it turns on, slotted.
    float r = length(q), pr = 3.6 * U;
    float slot = max(abs(q.x + q.y) * .7071 - .7 * U, r - pr);
    c *= 1. - .6 * (1. - smoothstep(0., 1.1 * U, abs(r - pr)));
    c *= 1. - .75 * (1. - smoothstep(-px * .7, px * .7, slot));
    colour = vec4(c * vH.w * (.5 + .7 * lamp(vA.xy + q)), 1.) * (1. - smoothstep(-px, px, s)) * there;
    return;
  }
  if (vF.x > 3.5 && (vF.x < 4.5 || vF.x > 5.5)) {
    // The faint outline of the next gear and its link, where they would mesh, and on the gear a turned post with a + cut in it.
    float r = length(q);
    if (uShadow > .5) {
      // Only the post throws a shadow; a link's outline has none.
      colour = link ? vec4(0.) : vec4(0., 0., 0., (1. - smoothstep(20. * U, 34. * U, length(q - vec2(.45, .75) * 7. * U))) * .6 * there);
      return;
    }
    float glow = hand > 1.5 ? 1. : .6;
    float k;
    float g = gear(q, k, true);
    float ring = 1. - smoothstep(.6 * px, 2. * px, abs(g));
    // One clean line, brighter once it is chosen; a link's is fainter. The gear lies over its links, so they are dark under it.
    vec4 c = vec4(LAMP * .9, 1.) * ring * (link ? .3 : .55) * glow;
    if (!link) c += vec4(LAMP * .03, .6) * (1. - smoothstep(-px, px, g)) * (1. - ring);
    float pr = 24. * U;
    if (r < pr + px && !link) {
      float rim = 1. - smoothstep(0., 3. * U, pr - r);
      vec3 post = lit(BRASS, normalize(vec3(q / max(r, 1e-4) * rim * 1.4, 1.)), q, 1. - rim, 1.) * (.5 + .7 * lamp(vA.xy + q));
      float plus = max(min(abs(q.x), abs(q.y)) - 2. * U, max(abs(q.x), abs(q.y)) - 12. * U);
      float cut = 1. - smoothstep(-px, px, plus);
      post = mix(post, mix(vec3(.05, .04, .03), LAMP * .95, glow - .3), cut);
      c = mix(c, vec4(post, 1.), 1. - smoothstep(-px, px, r - pr));
    }
    colour = c * there;
    return;
  }

  if (uShadow > .5) {
    // A soft shadow cast down and to the right, and a dark line where it meets the bench. Lifted off, the gear's shadow falls
    // further, wider and fainter, and where it sat its axle throws its own.
    vec2 off = vec2(.45, .75) * U * (10. + 54. * F);
    float a;
    if (home) a = (1. - smoothstep(12. * U, 22. * U, length(q - vec2(.45, .75) * 4. * U))) * .55;
    else {
      a = (1. - smoothstep(-(8. + 18. * F) * U, (10. + 34. * F) * U, gear(q - off, kk, false))) * (.8 - .12 * min(F, 1.));
      // And round it, the dusk of something held above the bench.
      a = max(a, (1. - smoothstep(-30. * U, 90. * U, gear(q - off * .6, kk, true))) * .4 * min(F, 1.));
      float contact = 1. - smoothstep(-.5 * U, 2. * U, gear(q - vec2(.6, 1.) * U * 2.5, kk, false));
      a = max(a, contact * .7 * (1. - min(F * 4., 1.)));
    }
    colour = vec4(0., 0., 0., a * there);
    return;
  }

  float r = length(q);
  // The links are plain grey steel, quieter than the gears.
  vec3 metal = link ? vec3(.50, .51, .53) : metalOf(vA.w);
  vec3 c = vec3(0.);
  float cover = 0.;
  if (home) {
    vec4 p = post(q, px);
    c = p.rgb;
    cover = p.a;
  } else {
  float s = gear(q, kk, false);
  float k = kk;
  // Its side, seen a little below its top face: lit at the top, falling dark below. Lifted, more of it shows.
  vec2 drop = vec2(.18, 1.) * (7. + 3. * F) * U;
  float side = gear(q - drop, kk, false);
  cover = 1. - smoothstep(-px, px, min(s, side));
  if (side < px && s > -px) c = metal * mix(.34, .08, clamp(s / (7. * U), 0., 1.)) * (.7 + .3 * smoothstep(-R, R, -q.x));
  float depth = tall(), root = R - DEPTH * U;
  if (s < px) {
    // A chamfer round every edge, which catches the light.
    vec2 e = vec2(.8 * px, 0.);
    vec2 grad = normalize(vec2(gear(q + e.xy, kk, false) - s, gear(q + e.yx, kk, false) - s) + 1e-7);
    float bevel = 1. - smoothstep(0., 3. * U, -s);
    vec3 n = normalize(vec3(grad * bevel * 1.6, 1.));
    vec3 top = lit(metal, n, q, 1. - bevel, 0.);
    bool onTooth = r > root - 1.5 * U;
    // The web is lower and was turned: its wall catches the light on the far side, and the rim shades it on the near.
    float w = sunk(r);
    if (w < px) {
      vec2 e2 = vec2(.8 * px, 0.);
      float wall = 1. - smoothstep(0., 2.4 * U, -w);
      vec2 wg = normalize(vec2(sunk(length(q + e2.xy)) - w, sunk(length(q + e2.yx)) - w) + 1e-7);
      vec3 low = lit(metal, normalize(vec3(-wg * wall * 1.6, 1.)), q, 1. - wall, 1.) * .8;
      low *= .45 + .55 * smoothstep(-2. * U, -.5 * U, -sunk(length(q + LIGHT * 6. * U)));
      top = mix(top, low, 1. - smoothstep(-px, px, w));
    }
    if (onTooth && !link) {
      if (gone(k) && k != vE.y) {
        // A stump's top was broken fresh: rough, and brighter than the rest.
        float fresh = smoothstep(root + depth * .12, root + depth * .26, r);
        top = mix(top, mix(metal, vec3(1.), .5) * (.5 + .35 * hash(floor(q / U * 1.5))) * (.6 + .5 * max(0., -dot(normalize(q), LIGHT))), fresh * .8);
      } else {
        // A beat tooth's tip is hardened steel, polished.
        vec3 tip = lit(STEEL, n, q, 1. - bevel, 0.) * 1.15 + vec3(.03);
        top = mix(top, tip, smoothstep(root + depth - 11. * U, root + depth - 9. * U, r));
      }
      // The one a hand just changed shines.
      if (k == vF.z) top += LAMP * .55 * exp(-vF.w * 6.);
      // The tooth a press would change is lit.
      if (k == vC.y && !gone(k)) top = top * 1.35 + mix(vD.rgb, vec3(1.), .5) * LAMP * .3;
    }
    // The four beats are engraved on the rim, the first a dot; stopped, they are picked out in the lamp's colour.
    float uu = fract(vB.x - atan(q.x, -q.y) / TAU);
    float bk = floor(uu * 4. + .5);
    float db = (fract(uu - bk / 4. + .5) - .5) * TAU * r;
    float rad = inner() - RIM * U * .5;
    float mark = mod(bk, 4.) < .5 ? length(vec2(db, r - rad)) - 2.6 * U : max(abs(db) - 1. * U, abs(r - rad) - 4. * U);
    float cut = link ? 0. : 1. - smoothstep(-px * .7, px * .7, mark);
    top *= 1. - .6 * cut;
    top += LAMP * .7 * cut * held;
    c = mix(c, top, 1. - smoothstep(-px, px, s));
  }

  // The boss in the middle: plain turned metal, the gear's own, and each kind's cut a little differently. A link's holds its axle.
  float br = bossR();
  if (r < br + px) {
    vec3 b = turnedTo(c, q, br, metal * 1.04, px);
    float turned = vB.x * TAU;
    if (link) b = turnedTo(turnedTo(b, q, br * .58, STEEL * .8, px), q, br * .3, STEEL, px);
    else if (vA.w < .5) {
      // The kick: one broad step.
      b = turnedTo(b, q, br * .46, metal * 1.1, px);
      b = turnedTo(b, q, br * .13, metal * .55, px);
    } else if (vA.w < 1.5) {
      // The snare: fine rings, closer and closer in.
      for (int i = 0; i < 4; i++) b *= 1. - .38 * line(r, br * (.50 - .085 * float(i)), px);
      b = turnedTo(b, q, br * .15, metal * 1.1, px);
    } else if (vA.w < 2.5) {
      // The hat: a thin raised ring, and the bore dark inside it.
      b = turnedTo(b, q, br * .44, metal * 1.12, px);
      b = turnedTo(b, q, br * .33, metal * .4, px);
      b = turnedTo(b, q, br * .16, metal, px);
    } else if (vA.w < 3.5) {
      // Perc: a plain slotted screw.
      b = turnedTo(b, q, br * .32, STEEL, px);
      float slit = max(abs(dot(q, vec2(cos(turned), sin(turned)))) - br * .035, r - br * .32);
      b *= 1. - .75 * (1. - smoothstep(-px * .7, px * .7, slit));
    } else if (vA.w < 4.5) {
      // The 808: a broad satin steel face.
      b = turnedTo(b, q, br * .48, STEEL * .9, px);
      b *= 1. - .3 * line(r, br * .34, px);
    } else if (vA.w > 5.5) {
      // An Extra: two plain steps down.
      b = turnedTo(b, q, br * .52, metal * .8, px);
      b = turnedTo(b, q, br * .3, metal * 1.15, px);
    } else {
      // The keys: a dark ring round a small bright face.
      b = turnedTo(b, q, br * .5, metal * .3, px);
      b = turnedTo(b, q, br * .38, metal * 1.1, px);
    }
    c = mix(c, b, 1. - smoothstep(-px, px, r - br));
  }

  // Its name is cut into the hub, and filled with black, or on the 808's dark steel with silver.
  if (!link && vI.x > -.5) {
    float mid = br * .73;
    if (abs(r - mid) < mid * .27) {
      float in_ = letter(q, mid);
      vec2 e = vec2(px, 0.);
      vec2 slope = vec2(letter(q + e.xy, mid) - in_, letter(q + e.yx, mid) - in_) / px;
      float cut = smoothstep(-px * .6, px * .6, in_), lip = 1. - smoothstep(px * .3, px * 1.6, abs(in_ + px * .6));
      // The far edge of each cut catches the lamp.
      c += metal * LAMP * .35 * lip * max(0., dot(slope, LIGHT)) * vD.w;
      vec3 filled = vA.w > 3.5 && vA.w < 4.5 ? c + STEEL * .5 : c * .16;
      c = mix(c, filled, cut * mix(.35, 1., vD.w));
    }
  }

  // A stump a press would put back shows the tooth it would be, filled faintly in the gear's colour.
  if (vC.y > -.5 && gone(vC.y) && !tray) {
    float ws = gear(q, kk, true);
    if (kk == vC.y && r > root - 2. * U) {
      float line = 1. - smoothstep(.9 * px, 2.2 * px, abs(ws));
      float fill = (1. - smoothstep(-px, px, ws)) * (1. - smoothstep(-px, px, s));
      vec3 tint = mix(vD.rgb, vec3(1., .9, .7), .45);
      c = mix(c, tint, max(line * .95, fill * .4));
      cover = max(cover, max(line * .95, fill * .4));
    }
  }
  // Round its edge, a collar shows where to take hold of it to size it: faint while a hand is on the gear, bright near the
  // edge, with rings at the sizes either side while it is being sized.
  if (vC.z > 0.) {
    float band = abs(r - vC.z) - 1.4 * U;
    float notch = abs((fract(atan(q.x, -q.y) / TAU * 12.) - .5) * TAU / 12. * r) - 1.3 * U;
    float tick = max(notch, abs(r - vC.z - 4. * U) - 4. * U);
    float a = (1. - smoothstep(-px, px, min(band, tick))) * .8 * vH.z;
    for (int j = 0; j < 2; j++) {
      float gr = j == 0 ? vG.y : vG.z;
      if (gr > 0.) a = max(a, (1. - smoothstep(.5 * px, 1.6 * px, abs(r - gr))) * .45);
    }
    c = mix(c, LAMP * .95, a * (1. - cover * .3));
    cover = max(cover, a);
  }
  }

  // A hand near it warms it a little, and one on it more. While one gear is stopped, it is lit as if on the bench, and the
  // rest are in the dark.
  c += metal * (hand > 1.5 ? .06 : hand > .25 ? .035 : 0.);
  c *= vH.w;
  // It stands in the lamp's light like the bench.
  c *= tray ? .75 + .3 * lamp(vA.xy + q) : .5 + .7 * lamp(vA.xy + q);
  colour = vec4(c * there, 1.) * cover;
}
`;

const CHIP = /* glsl */ `
// Where it is, which way it points, and how big its teeth were.
in vec4 aWhere;
// What it was, and how much of it is left.
in vec4 aLook;
out vec2 vOn;
flat out vec4 vWhere, vLook;
`;

export const CHIP_VERT = /* glsl */ `
${SHARED}
${CHIP}
void main() {
  vOn = position.xy * 40. * aWhere.w;
  vWhere = aWhere; vLook = aLook;
  gl_Position = place(aWhere.xy + vOn);
}
`;

/** A tooth that has snapped off, falling away with its shadow under it. */
export const CHIP_FRAG = /* glsl */ `
${SHARED}
in vec2 vOn;
flat in vec4 vWhere, vLook;
out vec4 colour;
${METALS}
float piece(vec2 p) {
  float U = vWhere.w;
  float t = clamp((-p.y + 7. * U) / (34. * U), 0., 1.);
  float w = 18. * U * sqrt(max(0., 1. - sq(t * .87)));
  float jag = (hash(vec2(floor(p.x / U * .6), 3.)) - .5) * 3. * U;
  return meet(abs(p.x) - w, max(-p.y - 22. * U, p.y - 7. * U + jag), 4. * U);
}
void main() {
  float a = vWhere.z, px = 1. / uRatio;
  mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a));
  vec2 p = turn * vOn;
  vec2 sp = turn * (vOn - vec2(.45, .75) * 9. * vWhere.w);
  float shadow = (1. - smoothstep(-4. * vWhere.w, 6. * vWhere.w, piece(sp))) * .5;
  float s = piece(p);
  vec2 e = vec2(px, 0.);
  vec2 g = normalize(vec2(piece(p + e.xy) - s, piece(p + e.yx) - s) + 1e-7);
  float bevel = 1. - smoothstep(0., 2.5 * vWhere.w, -s);
  vec3 n = normalize(vec3(turn * g * bevel * 1.6, 1.));
  vec3 metal = metalOf(vLook.x);
  vec3 c = metal * (.14 + .4 * max(0., dot(n, KEY))) * (.45 + .75 * lamp(vWhere.xy)) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 14.) * .9 * bevel;
  float in_ = 1. - smoothstep(-px, px, s);
  vec4 under = vec4(0., 0., 0., shadow);
  vec4 over = vec4(c, 1.) * in_;
  colour = (over + under * (1. - over.a)) * vLook.y;
}
`;
