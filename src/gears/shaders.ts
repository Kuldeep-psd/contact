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
const vec3 LAMP = vec3(1., .91, .78);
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

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/** What the gears stand on: a dark bench in the lamp's pool, falling away towards the edges. It stands still, so it is drawn once. */
export const PLATE_FRAG = /* glsl */ `
${SHARED}
out vec4 colour;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom;
  float light = lamp(p);
  float cloud = noise(p / 300.) * .6 + noise(p / 70. + 7.) * .4;
  vec3 base = mix(vec3(.050, .047, .044), vec3(.064, .060, .056), cloud);
  vec3 c = base * (.5 + 1.3 * light) + LAMP * .03 * sq(light);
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
// Its colour among the eight, and how brightly the tooth that last played glows.
in vec4 aD;
// That tooth; a tooth growing back, and for how long it has; the size of its teeth.
in vec4 aE;
// 0 a gear in the cluster, 1 one alone, as in the chooser, 2 the bare axle of one lifted off, 3 that gear lifted, 4 the
// outline of the next gear, 5 a grey link wheel, 6 the outline of one, 7 the mark on a link where it strikes a gear; nothing; a tooth just changed, and how long ago.
in vec4 aF;
// How far it has stopped; the radii of the sizes either side, or 0; how far it is lifted off its axle.
in vec4 aG;
// Nothing; how many fine teeth are round its rim; how strongly its collar shows; how brightly it is lit.
in vec4 aH;
// The dial in its hub: how many detents, or 0 for none; where its pointer is, as a detent; whether a hand is on it; nothing.
// On a link wheel: nothing; the way to each of the gears it meshes, in turns; and how far its teeth lean from the one to the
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
  if (aF.x > 6.5) reach = aA.z * 4.;
  vOn = position.xy * reach;
  vA = aA; vB = aB; vC = aC; vD = aD; vE = aE; vF = aF; vG = aG; vH = aH; vI = aI;
  gl_Position = place(aA.xy + vOn);
}
`;

export const GEAR_FRAG = /* glsl */ `
${SHARED}
uniform float uShadow;
in vec2 vOn;
flat in vec4 vA, vB, vC, vD, vE, vF, vG, vH, vI;
out vec4 colour;

// Sizes of the parts, in units before uUnit: the depth of a tooth, its half width at the root, the rim under the teeth, and the fine teeth.
const float DEPTH = 32., ROOT_W = 16., RIM = 12., FINE = 5.;

float R, U, N;
bool tray, home, link;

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
// Bigger where it holds a dial, as float.ts's boss().
float bossR() { return link ? 9. * U + .14 * (R - 34.5 * U) : vI.x > .5 ? max(30. * U, .34 * R) : max(19. * U, .2 * R); }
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
  float depth = DEPTH * U, root = R - depth;
  // An outline's are narrower, so that a thin line can follow them.
  bool line = vF.x > 3.5 && vF.x < 4.5;
  float rim = r - (inner() + FINE * U * smoothstep(line ? .62 : .95, line ? .1 : .45, f));
  float d = (fract(u - pos(N, k) + .5) - .5) * TAU * r;
  // A beat tooth: full at its root, rounding in to its tip.
  float t = clamp((r - root) / depth, 0., 1.);
  float w = ROOT_W * U * sqrt(max(0., 1. - sq(t * .87)));
  float top = R;
  // One snapped off is broken down to a low stump.
  if (!whole && gone(k)) top = root + depth * .3;
  if (k == vE.y) top = mix(root + depth * .3, R, smoothstep(0., .2, vE.z));
  float s = join(rim, meet(abs(d) - w, max(r - top, inner() - r), 3. * U), 3. * U);
  // Crossings: the web is cut away between spokes, as in a clock's wheels.
  vec2 wb = web();
  float band = wb.y - wb.x;
  if (band < 24. * U) return s;
  float n = R < 112. * U ? 3. : R < 160. * U ? 4. : 5.;
  float a = (fract(u * n) - .5) * TAU / n;
  float win = meet(abs(r - (wb.x + wb.y) * .5) - band * .5 + 4. * U, 6.5 * U - (TAU / (2. * n) - abs(a)) * r, 7. * U);
  return max(s, -win);
}

// Brass for the drums, nickel silver for the 808 and the keys: two metals, so the movement reads as one.
const vec3 BRASS = vec3(.84, .68, .42), NICKEL = vec3(.74, .75, .77), STEEL = vec3(.80, .82, .86);
vec3 metalOf(float kind) { return kind > 3.5 ? NICKEL : BRASS; }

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

// The dial in the hub of the 808, the keys and Perc, which turns with the gear: a silvered ring with its detents cut in it,
// round a knurled knob, and in the knob a pointer enamelled in the gear's own colour, showing where it is set.
vec3 dial(vec2 q, float r, float br, vec3 metal, float px) {
  float n = vI.x, mid = (n - 1.) * .5;
  float gap = n > 1.5 ? min(.75 / (n - 1.), .125) : 0.;
  float turn = atan(q.x, -q.y) / TAU - vB.x;
  float ga = fract(turn + .5) - .5;
  float kr = br * .6;
  float rim = 1. - smoothstep(0., 2.5 * U, br - r);
  vec3 c = lit(vec3(.88, .87, .84), normalize(vec3(q / max(r, 1e-4) * rim * 1.4, 1.)), q, 1. - rim, 1.) * .95;
  // The detents: a fine line for each, a dot for the root, longer lines for the 808's octaves; for Perc a sign for each sound.
  float i = clamp(floor(ga / max(gap, 1e-4) + mid + .5), 0., n - 1.);
  float d = (fract(ga - (i - mid) * gap + .5) - .5) * TAU * r;
  float rm = (kr + br) * .5;
  float mark;
  if (vA.w > 2.5 && vA.w < 3.5) {
    // Two bars for a clap, a ring for a rim, three grains for a shaker.
    vec2 g = vec2(d, r - rm) / U;
    if (i < .5) mark = max(abs(abs(g.x) - 1.2) - .5, abs(g.y) - 2.4);
    else if (i < 1.5) mark = abs(length(g) - 1.9) - .55;
    else mark = length(vec2(g.x - clamp(floor(g.x / 2.9 + .5), -1., 1.) * 2.9, g.y)) - .95;
    mark *= U;
  } else {
    bool root = vA.w < 4.5 ? abs(i - mid) < .1 : i < .5;
    bool octave = vA.w < 4.5 && (i < .5 || i > n - 1.5);
    float half_ = (br - kr) * (octave ? .34 : .22);
    mark = max(abs(d) - .5 * U, abs(r - rm) - half_);
    if (root) mark = length(vec2(d, r - rm)) - 1.6 * U;
  }
  c = mix(c, vec3(.05, .045, .04), (1. - smoothstep(-px * .7, px * .7, mark)) * .85);
  // The knob throws a little shadow on the ring, away from the lamp, and sits in a groove.
  c *= .55 + .45 * smoothstep(-1. * U, 2.5 * U, length(q + LIGHT * 2.5 * U) - kr);
  c *= 1. - .6 * (1. - smoothstep(0., 1.2 * U, abs(r - kr - .5 * U)));
  if (r > kr) return c;
  // The knob: its top turned flat and satin, knurled round its edge so that a finger could turn it, brighter under a hand.
  float band = smoothstep(kr - 4. * U, kr - 3. * U, r);
  vec2 along = vec2(-q.y, q.x) / max(r, 1e-4);
  vec3 kn = normalize(vec3(q / kr * (.25 + .6 * band) + along * band * .9 * sin(turn * TAU * 44.), 1.));
  vec3 knob = mix(lit(metal * 1.08, kn, q, 1., 1.), lit(metal, kn, q, 0., 0.) * .8, band) * (1. + .3 * min(vI.z, 1.));
  // The pointer, enamelled, from the middle out towards the knurling.
  float A = ((vI.y - mid) * gap + vB.x) * TAU;
  vec2 dir = vec2(sin(A), -cos(A));
  float pd = length(q - dir * clamp(dot(q, dir), .1 * kr, kr - 5. * U)) - 3.2 * U;
  vec3 hue = vD.rgb;
  vec3 en = normalize(vec3(q / kr * .5, 1.));
  vec3 enamel = hue * (.6 + .55 * max(0., dot(en, KEY))) + LAMP * .5 * pow(max(0., dot(reflect(vec3(0., 0., -1.), en), KEY)), 40.);
  knob *= 1. - .75 * (1. - smoothstep(0., 1.8 * U, pd));
  knob = mix(knob, enamel, 1. - smoothstep(-px, px, pd));
  // A small steel screw holds it.
  float sr = 2.6 * U;
  vec3 sn = normalize(vec3(q / sr, .8));
  vec3 screw = STEEL * (.2 + .6 * max(0., dot(sn, KEY))) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), sn), KEY)), 30.) * .8;
  knob = mix(knob, screw, 1. - smoothstep(-px, px, length(q) - sr));
  return mix(c, knob, 1. - smoothstep(-px, px, r - kr));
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
    // The mark on a link where it strikes a gear: a small jewel in that gear's colour, in a steel setting. It flashes with a tooth.
    float r = length(q), jr = 4.4 * U, sr = R;
    vec3 n = normalize(vec3(q / jr, sqrt(max(0., 1. - dot(q, q) / (jr * jr))) + .3));
    vec3 c = lit(STEEL, normalize(vec3(q / sr, 1.)), q * 3., .4, 0.) * 1.1;
    vec3 gem = vD.rgb * (.3 + .4 * max(0., dot(n, KEY))) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 40.);
    gem = mix(gem, vD.rgb * .75 + .45, vD.w);
    c = mix(c, vec3(.03), 1. - smoothstep(0., 1.1 * U, abs(r - jr - .3 * U)));
    c = mix(c, gem, 1. - smoothstep(-px, px, r - jr)) * mix(vH.w, 1., vD.w);
    float disc = 1. - smoothstep(-px, px, r - sr);
    float shade = (1. - smoothstep(sr - 1. * U, sr + 5. * U, length(q - vec2(.45, .75) * 2.5 * U))) * .6;
    float halo = vD.w * .55 * exp(-max(0., r - sr) / (4. * U)) * (1. - disc) * smoothstep(sr * 3.6, sr * 2., r);
    colour = (vec4(c, 1.) * disc + vec4(vD.rgb * halo, max(halo * .4, shade * (1. - disc)))) * there;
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
  float cover = 0., glow = 0.;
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
  float depth = DEPTH * U, root = R - depth;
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
        top = mix(top, tip, smoothstep(R - 11. * U, R - 9. * U, r));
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

  // The tooth that just played glows in the gear's own colour, all of it, and a hair past its edge.
  if (vD.w > .004 && k == vE.x) glow = vD.w * smoothstep(root - 3. * U, root + 5. * U, r) * (s < 0. ? 1. : .55 * exp(-s / (3.5 * U)));

  // The boss in the middle, turned, and the jewel its axle runs in, in its own colour; or the dial.
  float br = bossR();
  if (r < br + px && vI.x > .5) c = mix(c, dial(q, r, br, metal, px), 1. - smoothstep(-px, px, r - br));
  else if (r < br + px) {
    float rim = 1. - smoothstep(0., 3. * U, br - r);
    vec3 b = lit(metal * 1.04, normalize(vec3(q / max(r, 1e-4) * rim * 1.4, 1.)), q, 1. - rim, 1.);
    float cr = br * .58;
    // The chaton the jewel is set in: polished steel.
    float crim = 1. - smoothstep(0., 2. * U, cr - r);
    vec3 chaton = lit(STEEL, normalize(vec3(q / max(r, 1e-4) * crim * 1.6, 1.)), q * 2., 1. - crim, 0.) + vec3(.03);
    b = mix(b, chaton, 1. - smoothstep(-px, px, r - cr));
    float jr = cr * .64;
    vec3 jn = normalize(vec3(q / jr, sqrt(max(0., 1. - dot(q, q) / (jr * jr))) + .25));
    vec3 hue = (tray ? vec3(.62, .10, .14) : vD.rgb) * .85;
    if (link) hue = STEEL * .3;
    // Deep in its colour, glowing on the side away from the lamp where the light comes through, with a sharp glint.
    vec3 jewel = hue * (.24 + .46 * max(0., dot(jn, KEY))) + hue * .6 * smoothstep(.1, .9, dot(q / jr, -LIGHT)) * smoothstep(1., .6, length(q / jr));
    jewel = jewel + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), jn), KEY)), 60.) * 1.2;
    b = mix(b, jewel, 1. - smoothstep(-px, px, r - jr));
    b *= 1. - .45 * (1. - smoothstep(0., 1.4 * U, abs(r - br)));
    c = mix(c, b, 1. - smoothstep(-px, px, r - br));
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
  // The glow is its own light, so the lamp does not dim it; only the dark round a lifted gear does.
  c = mix(c, (vD.rgb * 1.2 + .12) * sqrt(min(vH.w, 1.)), glow * .9);
  colour = vec4(c * there, 1.) * max(cover, glow);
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
  vec3 metal = vLook.x > 3.5 ? vec3(.74, .75, .77) : vec3(.84, .68, .42);
  vec3 c = metal * (.14 + .4 * max(0., dot(n, KEY))) * (.45 + .75 * lamp(vWhere.xy)) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 14.) * .9 * bevel;
  float in_ = 1. - smoothstep(-px, px, s);
  vec4 under = vec4(0., 0., 0., shadow);
  vec4 over = vec4(c, 1.) * in_;
  colour = (over + under * (1. - over.a)) * vLook.y;
}
`;
