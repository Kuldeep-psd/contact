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

/**
 * The plate the gearbox stands on: blued steel grained with perlage, the overlapping circles a watchmaker brushes into a
 * movement's plate, under a warm lamp. It stands still, so it is drawn once.
 */
export const PLATE_FRAG = /* glsl */ `
${SHARED}
out vec4 colour;
// Circles laid row by row, each over those before it, and each brushed round its middle: the brushing catches the lamp in a bow.
float perlage(vec2 p, float size) {
  vec2 g = vec2(.62, .54) * size;
  vec2 cell = floor(p / g);
  float best = -1e9;
  vec2 at = vec2(size);
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 c = cell + vec2(float(i), float(j));
      vec2 d = p - (c + vec2(.5 + .5 * mod(c.y, 2.), .5)) * g - (vec2(hash(c), hash(c + 7.1)) - .5) * size * .08;
      float order = c.y * 4096. + c.x;
      if (dot(d, d) < sq(size * .5) && order > best) { best = order; at = d; }
    }
  float r = length(at) / (size * .5);
  float bow = sq(dot(at / max(length(at), 1e-4), LIGHT));
  // Its edge, where it lies over the one before, is a fine bright line on the lit side.
  float rim = smoothstep(.86, 1., r) * max(0., dot(at / max(length(at), 1e-4), -LIGHT));
  return pow(bow, 3.) * (.3 + .7 * r) + rim * .25 + .1 * hash(floor(at * 3.) + best);
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom;
  float light = lamp(p);
  float grain = hash(floor(p * 1.4)) - .5;
  float cloud = noise(p / 260.) * .6 + noise(p / 90. + 7.) * .4;
  vec3 base = mix(vec3(.060, .074, .094), vec3(.080, .094, .118), cloud);
  float pearl = perlage(p, 34. * uUnit);
  vec3 c = base * (.48 + 1.5 * light) * (.97 + .07 * pearl) + LAMP * .025 * light * pearl + LAMP * .045 * sq(light) + grain * .012;
  // Four blued screws hold the plate down at its corners, each in a polished countersink.
  for (int i = 0; i < 4; i++) {
    vec2 o = p - vec2(i % 2 == 0 ? 56. * uUnit : uStage.x - 56. * uUnit, i < 2 ? 96. * uUnit : uStage.y - 56. * uUnit);
    float r = length(o) / uUnit;
    if (r > 16.) continue;
    vec2 n2 = o / max(length(o), 1e-4);
    float sink = smoothstep(16., 14.5, r);
    c = mix(c, base * .45 + LAMP * .3 * max(0., dot(n2, LIGHT)) * light, sink * smoothstep(11., 12., r));
    vec3 sn = normalize(vec3(o / (11.5 * uUnit), .75));
    vec3 screw = vec3(.09, .14, .34) * (.3 + .8 * max(0., dot(sn, KEY))) * (.6 + .6 * light) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), sn), KEY)), 30.) * .7 * light;
    screw *= 1. - .85 * smoothstep(1.5, .8, abs(dot(o / uUnit, normalize(vec2(1., float(i) - 1.5)))));
    c = mix(c, screw, smoothstep(12., 11., r));
  }
  colour = vec4(c + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
}
`;

/**
 * The gearbox: an open brass case with a dark bed sunk into it, a row of arbors in each bay, and under every row a steel
 * shaft that turns them all, run in bearings in the walls. With more than one row, a lay shaft down the left side drives the others.
 */
export const CASE_FRAG = /* glsl */ `
${SHARED}
// The case, as its corner and size; how many rows; each row's shaft line, and where its first and last arbor are; the bars between rows.
uniform vec4 uBox;
uniform float uRows;
uniform vec4 uRow[4];
uniform float uBridge[3];
// How far the shaft has turned, in turns, and how big parts are drawn.
uniform float uTurn;
uniform float uK;
out vec4 colour;
float S;
// Inside the case's walls, below 0: the bed, cut away round the bars between rows.
float bed(vec2 p) {
  vec2 c = uBox.xy + uBox.zw * .5, h = uBox.zw * .5;
  float d = box(p - c, h - 28. * S, 14. * S);
  for (int i = 0; i < 3; i++) if (float(i) < uRows - 1.) d = max(d, -(abs(p.y - uBridge[i]) - 9. * S));
  return d;
}
float outer(vec2 p) { return box(p - uBox.xy - uBox.zw * .5, uBox.zw * .5, 26. * S); }
// A steel shaft seen from above: round, so lit along one line, with a spiral cut in it that shows it turning.
vec4 shaft(vec2 o, float len, float turn) {
  float rad = 6.5 * S;
  float y = o.y / rad;
  if (abs(y) > 1. || o.x < 0. || o.x > len) return vec4(0.);
  vec3 n = vec3(0., y, sqrt(max(0., 1. - y * y)));
  vec3 c = vec3(.62, .64, .68) * (.18 + .55 * max(0., dot(n, KEY))) + LAMP * .9 * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 22.);
  float groove = fract((o.x / (9. * S)) + asin(clamp(y, -1., 1.)) / 3.1416 * .5 - turn * 9.);
  c *= .86 + .14 * smoothstep(.0, .12, groove) * smoothstep(.5, .38, groove);
  return vec4(c, 1. - smoothstep(.9, 1., abs(y)));
}
// A small bevel wheel where two shafts meet, its teeth round its edge.
vec4 bevel(vec2 o, float turn) {
  float r = length(o), R = 13. * S;
  float a = atan(o.y, o.x) / TAU + turn;
  float teeth = R - 2.2 * S * smoothstep(.2, .5, abs(fract(a * 14.) - .5) * 2.);
  float d = r - teeth;
  if (d > 1.5 * S) return vec4(0.);
  vec3 n = normalize(vec3(o / R * .9, 1.));
  vec3 c = vec3(.84, .68, .42) * (.25 + .6 * max(0., dot(n, KEY))) + LAMP * .5 * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 12.);
  c *= .7 + .3 * smoothstep(3. * S, 4. * S, r);
  return vec4(c, 1. - smoothstep(-.6, .6, d / S));
}
// Where a shaft runs into a wall, a brass bearing block held by a blued screw.
vec4 bearing(vec2 o) {
  float d = box(o, vec2(10., 12.) * S, 3. * S);
  if (d > 1.5 * S) return vec4(0.);
  vec2 e = vec2(.5 * S, 0.);
  vec2 g = normalize(vec2(box(o + e.xy, vec2(10., 12.) * S, 3. * S) - d, box(o + e.yx, vec2(10., 12.) * S, 3. * S) - d) + 1e-6);
  float b = 1. - smoothstep(0., 2.5 * S, -d);
  vec3 n = normalize(vec3(g * b * 1.4, 1.));
  vec3 c = vec3(.84, .68, .42) * (.22 + .62 * max(0., dot(n, KEY))) + LAMP * .6 * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 14.);
  float sr = length(o - vec2(0., -6.5 * S));
  vec3 sn = normalize(vec3((o - vec2(0., -6.5 * S)) / (3.2 * S), .7));
  vec3 screw = vec3(.10, .16, .38) * (.4 + .8 * max(0., dot(sn, KEY))) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), sn), KEY)), 30.) * .8;
  c = mix(c, screw, 1. - smoothstep(3., 3.6, sr / S));
  return vec4(c, 1. - smoothstep(-.6, .6, d / S));
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom;
  S = uUnit * uK;
  float px = 1. / uRatio;
  float o = outer(p);
  float light = lamp(p);
  // Its shadow on the plate, soft and to the lower right, and dark where it stands on it.
  if (o > 0.) {
    float sh = (1. - smoothstep(-14. * S, 40. * S, outer(p - vec2(.45, .75) * 18. * S))) * .72;
    sh = max(sh, (1. - smoothstep(0., 5. * S, o)) * .5);
    colour = vec4(0., 0., 0., sh);
    return;
  }
  float b = bed(p);
  vec3 c;
  if (b > 0.) {
    // The walls: brass brushed in stripes, a chamfer round every edge that catches the lamp on the side that faces it.
    vec2 e = vec2(.7 * S, 0.);
    // Côtes de Genève: broad bands, each brushed in arcs, so that a soft bright bow runs down every one.
    vec2 w = (p - uBox.xy) / S;
    float band = (w.x + w.y * .35) / 70.;
    float across_ = fract(band) - .5;
    float bow = exp(-sq((across_ + .18 * sin(w.y / 70. * 1.7 + floor(band))) / .2));
    vec3 brass = vec3(.74, .57, .33);
    c = brass * (.27 + .08 * bow + .035 * (noise(w * vec2(.05, 1.6)) - .5));
    float edgeIn = 1. - smoothstep(0., 3.5 * S, b), edgeOut = 1. - smoothstep(0., 3.5 * S, -o);
    vec2 gi = normalize(vec2(bed(p + e.xy) - b, bed(p + e.yx) - b) + 1e-6);
    vec2 go = normalize(vec2(outer(p + e.xy) - o, outer(p + e.yx) - o) + 1e-6);
    // Down into the bed the chamfer faces away from the bed; at the outside, out of the case.
    vec3 n = normalize(vec3(gi * edgeIn * 1.3 + go * edgeOut * 1.3, 1.));
    c += brass * LAMP * (.6 * max(0., dot(n, KEY)) - .2) * max(edgeIn, edgeOut);
    c += LAMP * .9 * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 16.) * max(edgeIn, edgeOut);
    c *= .5 + .9 * light;
    // Blued screws at its corners, holding it to the plate.
    vec2 h = uBox.zw * .5 - 14. * S;
    vec2 q = abs(p - uBox.xy - uBox.zw * .5) - h;
    float sr = length(q) / S;
    if (sr < 6.) {
      vec3 sn = normalize(vec3(q / (5. * S), .7));
      vec3 screw = vec3(.10, .16, .38) * (.35 + .8 * max(0., dot(sn, KEY))) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), sn), KEY)), 30.) * .8;
      screw *= 1. - .8 * (1. - smoothstep(.6, 1.2, abs(dot(q / S, normalize(vec2(1., .6))))));
      c = mix(c * .4, screw, smoothstep(5.6, 4.9, sr));
    }
  } else {
    // The bed: dark frosted steel, sunk below the walls, in their shadow on the side the lamp is behind.
    float grain = noise(p / S * .9) * .5 + noise(p / S * 2.7) * .5;
    vec3 floor_ = vec3(.066, .066, .070) * (.85 + .3 * grain) + vec3(.022, .019, .015) * hash(floor(p / S * 1.3));
    float shade = smoothstep(-10. * S, 4. * S, bed(p + LIGHT * 16. * S));
    c = floor_ * (.55 + 1.1 * light) * (1. - .55 * shade);
    c *= 1. - .35 * (1. - smoothstep(0., 2. * S, -b));
    // The shafts, and the lay shaft that joins them.
    float left = uBox.x + 46. * S, right = uBox.x + uBox.z - 30. * S;
    float top = uRow[0].x, last = uRow[0].x;
    for (int i = 0; i < 4; i++) {
      if (float(i) >= uRows) break;
      last = uRow[i].x;
      vec2 at = vec2(left, uRow[i].x);
      vec4 sh = shaft(p - at, right - left, uTurn);
      // It throws a thin shadow on the bed below it.
      float under = 1. - smoothstep(4. * S, 11. * S, abs(p.y - uRow[i].x - 5. * S));
      c *= 1. - .5 * under * step(left, p.x) * step(p.x, right);
      c = mix(c, sh.rgb * (.6 + .7 * light), sh.a);
      vec4 br = bearing(p - vec2(right - 2. * S, uRow[i].x));
      c = mix(c, br.rgb * (.6 + .7 * light), br.a);
    }
    if (uRows > 1.5) {
      vec2 o2 = (p - vec2(left, 0.)).yx;
      vec4 lay = shaft(vec2(o2.x - top, o2.y), last - top, -uTurn);
      c = mix(c, lay.rgb * (.6 + .7 * light), lay.a);
      for (int i = 0; i < 4; i++) {
        if (float(i) >= uRows) break;
        vec4 bv = bevel(p - vec2(left, uRow[i].x), uTurn);
        c = mix(c, bv.rgb * (.6 + .7 * light), bv.a);
      }
    } else {
      vec4 br = bearing(p - vec2(left - 18. * S, uRow[0].x));
      c = mix(c, br.rgb * (.6 + .7 * light), br.a);
    }
  }
  colour = vec4(c + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
}
`;

export const SHOW_FRAG = /* glsl */ `
${SHARED}
uniform sampler2D uPlate;
out vec4 colour;
void main() { colour = vec4(texture(uPlate, gl_FragCoord.xy / (uRes * uRatio)).rgb, 1.); }
`;

const GEAR = /* glsl */ `
// Where its axle is, its radius to the tips of its teeth, and what it is: 0 to 5 the kinds.
in vec4 aA;
// How far it has turned, in turns; how many teeth it has; how far the striker's tip is pushed aside; how much of it is there.
in vec4 aB;
// The teeth snapped off, as bits; the tooth a hand is over, or -1; the radius of the collar a hand is sizing it by, or 0; what a hand has of it.
in vec4 aC;
// Its colour among the eight, and how brightly the tooth that last struck shines.
in vec4 aD;
// That tooth; a tooth growing back, and for how long it has; the size of its teeth.
in vec4 aE;
// 0 a gear in the box, 1 one alone, as in the chooser, 4 the empty arbor; how far its striker is lifted off; a tooth just changed, and how long ago.
in vec4 aF;
// How far it has stopped; the radii of the sizes either side, or 0; unused.
in vec4 aG;
out vec2 vOn;
flat out vec4 vA, vB, vC, vD, vE, vF, vG;
`;

/** How far the quad of a gear reaches past its teeth, in units, for its striker and its shadow. */
export const REACH = 100;

export const GEAR_VERT = /* glsl */ `
${SHARED}
${GEAR}
void main() {
  float reach = max(aA.z, max(aC.z, aG.y)) + ${REACH.toFixed(1)} * aE.w;
  vOn = position.xy * reach;
  vA = aA; vB = aB; vC = aC; vD = aD; vE = aE; vF = aF; vG = aG;
  gl_Position = place(aA.xy + vOn);
}
`;

export const GEAR_FRAG = /* glsl */ `
${SHARED}
uniform float uShadow;
in vec2 vOn;
flat in vec4 vA, vB, vC, vD, vE, vF, vG;
out vec4 colour;

// Sizes of the parts, in units before uUnit: the depth of a tooth, its half width at the root, and the rim under the teeth.
const float DEPTH = 32., ROOT_W = 18., RIM = 14.;
// The striker: where its block is, up and to the left of the tips, and half its hammer's width and height.
const vec2 BLOCK = vec2(-44., -46.);
const float HEAD_W = 11., HEAD_H = 7.;

float R, U, N, LIFT;
bool tray;

// Where tooth k of n meets the striker, in the bar. Sixteenths swing.
float pos(float n, float k) { return n > 15.5 && mod(k, 2.) > .5 ? (k - 1. + 2. * uSwing) / 16. : k / n; }
float slot(float n, float u) {
  if (n < 15.5) return mod(floor(u * n + .5), n);
  float j = floor(u * 8.);
  float a = abs(u - j / 8.), b = abs(u - (j + uSwing) / 8.), c = abs(u - (j + 1.) / 8.);
  float k = j * 2.;
  return b < a && b <= c ? k + 1. : c < a ? mod(k + 2., 16.) : k;
}
bool gone(float k) { return mod(floor(vC.x / exp2(k)), 2.) > .5; }
float bossR() { return max(19. * U, .2 * R); }
// The web between the boss and the rim, which is turned lower than both: from where to where.
vec2 web() { return vec2(bossR() + 6. * U, R - DEPTH * U - max(RIM * U, .12 * R)); }
float sunk(float r) { vec2 w = web(); return w.y - w.x < 12. * U ? 1. : max(r - w.y, w.x - r); }

// The gear's own shape, in units from its axle: below 0 inside. k is the tooth nearest. All teeth there if whole.
float gear(vec2 q, out float k, bool whole) {
  float r = length(q);
  float u = fract(vB.x - atan(q.x, -q.y) / TAU);
  k = slot(N, u);
  float depth = DEPTH * U, root = R - depth;
  float d = (fract(u - pos(N, k) + .5) - .5) * TAU * r;
  // A clock's tooth: full at its root, rounding in to its tip.
  float t = clamp((r - root) / depth, 0., 1.);
  float w = ROOT_W * U * sqrt(max(0., 1. - sq(t * .87)));
  float top = R;
  // One snapped off is cut down clean to a low stub.
  if (!whole && gone(k)) top = root + depth * .13;
  if (k == vE.y) top = mix(root + depth * .13, R, smoothstep(0., .2, vE.z));
  float s = join(r - root, meet(abs(d) - w, r - top, 3.5 * U), 4. * U);
  // Crossings: the web is cut away between spokes, as in a clock's wheels.
  vec2 wb = web();
  float band = wb.y - wb.x;
  if (band < 24. * U) return s;
  float n = R < 112. * U ? 3. : R < 160. * U ? 4. : 5.;
  float a = (fract(u * n) - .5) * TAU / n;
  float win = meet(abs(r - (wb.x + wb.y) * .5) - band * .5 + 4. * U, 6.5 * U - (TAU / (2. * n) - abs(a)) * r, 7. * U);
  return max(s, -win);
}

// The hammer rests on the rim between teeth, so that every tooth must push it aside.
// Stopped, the striker is lifted clear of the teeth, back towards its post.
vec2 head(float bend) { return vec2(bend - 20. * U * LIFT, -R + DEPTH * U - HEAD_H * U - 50. * U * LIFT); }
float hammer(vec2 q, float bend) { return box(q - head(bend), vec2(HEAD_W, HEAD_H) * U, 2.5 * U); }
// The spring steel arm the hammer is on, from its block down to the rim, bent along its length by the tooth that pushes it.
vec2 blockAt() { return vec2(0., -R) + BLOCK * U; }
vec2 armFrom() { return blockAt(); }
// How far along the arm a point is, 0 at the post to 1 at the hammer; how far to one side of it; and how far past its ends.
vec3 arm(vec2 q, float bend) {
  vec2 a = armFrom(), ab = head(0.) - vec2(0., HEAD_H * U) - a;
  float L = length(ab);
  vec2 dir = ab / L, n = vec2(-dir.y, dir.x);
  float t = clamp(dot(q - a, dir) / L, 0., 1.);
  vec2 p = q - a - vec2(bend * t * t, 0.);
  return vec3(t, dot(p, n), max(-dot(p, dir), dot(p, dir) - L));
}
float width(float t) { return mix(4.6, 2.8, t) * U; }
float finger(vec2 q, float bend) { vec3 a = arm(q, bend); return max(abs(a.y) - width(a.x), a.z); }
// The post it is screwed to.
float block(vec2 q) { return length(q - blockAt()) - 13. * U; }
float striker(vec2 q, float bend) { return min(min(finger(q, bend), hammer(q, bend)), block(q)); }

// Two steels and two gilts, so they belong to one movement: dark steel, yellow brass, bright steel, nickel, red gilt, gilt.
const vec3 METALS[6] = vec3[6](vec3(.44, .46, .50), vec3(.84, .68, .42), vec3(.80, .82, .85), vec3(.68, .68, .66), vec3(.80, .56, .42), vec3(.90, .78, .52));

// Light on metal. A turned face has the lathe's circles, which throw a bright bar across it; a polished one a broad soft sheen.
vec3 lit(vec3 metal, vec3 n, vec2 q, float face, float turned) {
  float r = length(q);
  vec2 along = vec2(-q.y, q.x) / max(r, 1e-4);
  float across = max(0., 1. - sq(dot(along, LIGHT)));
  float rings = mix(1., .8 + .2 * hash(vec2(floor(r / U * 1.4), vA.w)) + .1 * (noise(vec2(r / U * .35, vA.w * 3.)) - .5), turned);
  float near = smoothstep(-1.2, 1., -dot(q / max(R, 1.), LIGHT));
  float diff = max(0., dot(n, KEY));
  vec3 c = metal * (.1 + .3 * diff + .36 * near * face);
  c += metal * LAMP * (pow(across, 4.) * .26 + pow(across, 18.) * .5 * turned + pow(across, 160.) * .15 * turned) * rings * face * (.5 + .6 * near);
  c += metal * LAMP * .12 * (1. - turned) * face * smoothstep(-.6, 1., -dot(q / max(R, 1.), LIGHT));
  float spec = pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 18.);
  c += mix(metal, vec3(1.), .45) * LAMP * spec * (1. - face) * 1.5;
  c *= mix(.55, 1., max(0., dot(n, KEY)) * (1. - face) + face);
  return c;
}

void main() {
  vec2 q = vOn;
  R = vA.z; U = vE.w; N = vB.y;
  tray = vF.x > .5 && vF.x < 1.5;
  float px = 1. / uRatio;
  float there = vB.w;
  float hand = vC.w;
  float bend = vB.z;
  LIFT = vF.y;
  float held = vG.x;
  float kk;

  if (vF.x > 3.5) {
    // The empty arbor at the end of the row: a turned post with a + cut in it, and the faint outline of a gear that could go there.
    float r = length(q);
    if (uShadow > .5) {
      colour = vec4(0., 0., 0., (1. - smoothstep(18. * U, 30. * U, length(q - vec2(.45, .75) * 7. * U))) * .6 * there);
      return;
    }
    float glow = hand > 1.5 ? 1. : hand > .25 ? .7 : .3;
    float k;
    float g = mix(r - R + DEPTH * U * .5, gear(q, k, true), step(.65, glow));
    float ring = 1. - smoothstep(.5 * px, 1.8 * px, abs(g));
    float dash = step(.5, fract(atan(q.x, -q.y) / TAU * 40.));
    vec4 c = vec4(LAMP * .9, 1.) * ring * mix(dash, 1., step(.65, glow)) * .5 * glow;
    c += vec4(LAMP * .05, .05) * (1. - smoothstep(-px, px, g)) * step(.65, glow);
    float pr = 22. * U;
    if (r < pr + px) {
      float rim = 1. - smoothstep(0., 3. * U, pr - r);
      vec3 post = lit(vec3(.84, .68, .42), normalize(vec3(q / max(r, 1e-4) * rim * 1.4, 1.)), q, 1. - rim, 1.) * (.5 + .7 * lamp(vA.xy + q));
      float plus = max(min(abs(q.x), abs(q.y)) - 1.8 * U, max(abs(q.x), abs(q.y)) - 11. * U);
      float cut = 1. - smoothstep(-px, px, plus);
      post = mix(post, mix(vec3(.05, .04, .03), LAMP * .95, glow - .3), cut);
      c = mix(c, vec4(post, 1.), 1. - smoothstep(-px, px, r - pr));
    }
    colour = c * there;
    return;
  }

  if (uShadow > .5) {
    // A soft shadow cast down and to the right, and a dark line where it meets the bed. A striker lifted off throws its further.
    vec2 off = vec2(.45, .75) * U * 10.;
    float a = (1. - smoothstep(-8. * U, 10. * U, gear(q - off, kk, false))) * .8;
    float contact = 1. - smoothstep(-.5 * U, 2. * U, gear(q - vec2(.6, 1.) * U * 2.5, kk, false));
    a = max(a, contact * .7);
    if (!tray) a = max(a, (1. - smoothstep(-2. * U, (5. + 4. * LIFT) * U, striker(q - off * (.8 + 1.4 * LIFT), bend))) * (.6 - .2 * LIFT));
    colour = vec4(0., 0., 0., a * there);
    return;
  }

  float r = length(q);
  vec3 metal = METALS[int(vA.w + .5)];
  float s = gear(q, kk, false);
  float k = kk;
  // Its side, seen a little below its top face: lit at the top, falling dark below.
  vec2 drop = vec2(.18, 1.) * 7. * U;
  float side = gear(q - drop, kk, false);
  vec3 c = vec3(0.);
  float cover = 1. - smoothstep(-px, px, min(s, side));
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
    if (onTooth) {
      // A stub's top was cut fresh, and is brighter than the rest.
      if (gone(k) && k != vE.y && r > root + depth * .02) top = mix(top, mix(metal, vec3(1.), .3) * (.4 + .3 * max(0., -dot(normalize(q), LIGHT))), .55);
      // The tooth that just struck flares, and the one a hand just changed.
      top += mix(metal, vec3(1.), .6) * LAMP * vD.w * (k == vE.x ? 1. : 0.) * smoothstep(root, R, r) * 1.1;
      if (k == vF.z) top += LAMP * .55 * exp(-vF.w * 6.);
      // The tooth a press would change is lit.
      if (k == vC.y && !gone(k)) top = top * 1.4 + mix(metal, vec3(1.), .5) * LAMP * .28;
    }
    // Every step is engraved on the rim, the beats longer, and one a dot.
    float dk = (fract(fract(vB.x - atan(q.x, -q.y) / TAU) - pos(N, k) + .5) - .5) * TAU * r;
    float rad = root - RIM * U * .5;
    float beat = mod(pos(N, k) * 4. + .001, 1.) < .01 ? 1. : 0.;
    float mark = k < .5 ? length(vec2(dk, r - rad)) - 2.4 * U : max(abs(dk) - mix(.55, .95, beat) * U, abs(r - rad) - mix(2.6, 4.4, beat) * U);
    float cut = 1. - smoothstep(-px * .7, px * .7, mark);
    top *= 1. - .62 * cut;
    // Stopped, the beats are picked out in the lamp's colour, so the teeth read in order from the one under the striker.
    top += LAMP * .55 * cut * held * max(beat, k < .5 ? 1. : 0.);
    top += LAMP * .05 * (1. - smoothstep(-px, px, mark + .8 * U)) * (1. - cut);
    c = mix(c, top, 1. - smoothstep(-px, px, s));
  }

  // The boss in the middle, turned, and the jewel its arbor runs in, in its own colour: dark while a hand holds it still.
  float br = bossR();
  if (r < br + px) {
    float rim = 1. - smoothstep(0., 3. * U, br - r);
    vec3 b = lit(metal * 1.04, normalize(vec3(q / max(r, 1e-4) * rim * 1.4, 1.)), q, 1. - rim, 1.);
    float cr = br * .58;
    // The chaton the jewel is set in: polished steel.
    float crim = 1. - smoothstep(0., 2. * U, cr - r);
    vec3 chaton = lit(vec3(.78, .80, .83), normalize(vec3(q / max(r, 1e-4) * crim * 1.6, 1.)), q * 2., 1. - crim, 0.) + vec3(.03);
    b = mix(b, chaton, 1. - smoothstep(-px, px, r - cr));
    float jr = cr * .64;
    vec3 jn = normalize(vec3(q / jr, sqrt(max(0., 1. - dot(q, q) / (jr * jr))) + .25));
    vec3 hue = tray ? vec3(.62, .10, .14) : vD.rgb;
    // Deep in its colour, glowing on the side away from the lamp where the light comes through, with a sharp glint.
    vec3 jewel = hue * (.16 + .4 * max(0., dot(jn, KEY))) + hue * .7 * smoothstep(.1, .9, dot(q / jr, -LIGHT)) * smoothstep(1., .6, length(q / jr));
    jewel = jewel * (1. - .7 * held) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), jn), KEY)), 60.) * 1.3;
    b = mix(b, jewel, 1. - smoothstep(-px, px, r - jr));
    b *= 1. - .45 * (1. - smoothstep(0., 1.4 * U, abs(r - br)));
    c = mix(c, b, 1. - smoothstep(-px, px, r - br));
  }

  // A stub a press would put back shows the tooth it would be.
  if (vC.y > -.5 && gone(vC.y) && !tray) {
    float ws = gear(q, kk, true);
    if (kk == vC.y && r > root - 2. * U) {
      float line = 1. - smoothstep(.5 * px, 1.6 * px, abs(ws));
      float fill = (1. - smoothstep(-px, px, ws)) * (1. - smoothstep(-px, px, s));
      float a = max(line * .9, fill * .32);
      c = mix(c, vec3(1., .88, .66), a);
      cover = max(cover, a);
    }
  }
  // Near its edge, a collar shows where to take hold of it to size it, with faint rings at the sizes either side.
  if (vC.z > 0.) {
    float band = abs(r - vC.z) - 1.4 * U;
    float notch = abs((fract(atan(q.x, -q.y) / TAU * 12.) - .5) * TAU / 12. * r) - 1.2 * U;
    float tick = max(notch, abs(r - vC.z - 4. * U) - 4. * U);
    float a = (1. - smoothstep(-px, px, min(band, tick))) * .75;
    for (int j = 0; j < 2; j++) {
      float gr = j == 0 ? vG.y : vG.z;
      if (gr > 0.) a = max(a, (1. - smoothstep(.4 * px, 1.4 * px, abs(r - gr))) * .3);
    }
    c = mix(c, LAMP * .92, a * (1. - cover * .3));
    cover = max(cover, a);
  }

  if (!tray) {
    // The striker lies over the gear, and throws its shadow on it.
    c *= .5 + .5 * smoothstep(-1. * U, 4. * U, striker(q + LIGHT * 6. * U, bend));
    // Its arm: blued spring steel, with a bright line along it where it is round.
    float f = finger(q, bend);
    float fin = 1. - smoothstep(-px, px, f);
    vec3 am = arm(q, bend);
    vec2 ad = normalize(head(0.) - armFrom());
    float y = clamp(am.y / width(am.x), -1., 1.);
    vec3 an = vec3(vec2(-ad.y, ad.x) * y, sqrt(max(0., 1. - y * y)));
    vec3 blued = vec3(.10, .16, .34) * (.35 + .8 * max(0., dot(an, KEY))) + LAMP * .8 * pow(max(0., dot(reflect(vec3(0., 0., -1.), an), KEY)), 24.);
    c = mix(c, blued, fin);
    // Its hammer: polished brass, with a felt pad in its own colour where it meets the teeth.
    float h = hammer(q, bend);
    vec2 he = vec2(px, 0.);
    vec2 hg = normalize(vec2(hammer(q + he.xy, bend) - h, hammer(q + he.yx, bend) - h) + 1e-7);
    float hb = 1. - smoothstep(0., 2. * U, -h);
    vec3 hn = normalize(vec3(hg * hb * 1.5, 1.));
    vec2 ho = (q - head(bend)) / (vec2(HEAD_W, HEAD_H) * U);
    vec3 brass = vec3(.84, .68, .42) * (.3 + .55 * max(0., dot(hn, KEY)) + .25 * (1. - hb) * smoothstep(1., -1., ho.y)) + LAMP * .9 * pow(max(0., dot(reflect(vec3(0., 0., -1.), hn), KEY)), 16.);
    vec3 felt = mix(vD.rgb, vec3(.80, .74, .64), .5) * (.55 + .2 * hash(floor(q / U * 2.)));
    brass = mix(brass, felt, smoothstep(.45, .55, ho.y));
    float hin = 1. - smoothstep(-px, px, h);
    c = mix(c, brass, hin);
    // The post it is on: turned steel, domed, with a blued screw down its middle.
    float bl = block(q);
    vec2 bo = q - blockAt();
    float bb = 1. - smoothstep(0., 3.5 * U, -bl);
    vec3 bn = normalize(vec3(bo / max(length(bo), 1e-4) * bb * 1.4, 1.));
    vec3 steel = lit(vec3(.72, .74, .78), bn, bo * 6., 1. - bb, 1.) + vec3(.02);
    float sc = length(bo) - 6. * U;
    vec3 sn = normalize(vec3(bo / (6. * U), .7));
    vec3 screw = vec3(.10, .16, .38) * (.4 + .8 * max(0., dot(sn, KEY))) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), sn), KEY)), 30.) * .9;
    screw *= 1. - .8 * (1. - smoothstep(-px, px, max(abs(dot(bo, normalize(vec2(1., .5)))) - .9 * U, length(bo) - 5. * U)));
    steel = mix(steel * (1. - .5 * (1. - smoothstep(0., 1.5 * U, abs(sc)))), screw, 1. - smoothstep(-px, px, sc));
    float bin = 1. - smoothstep(-px, px, bl);
    c = mix(c, steel, bin);
    cover = max(cover, max(max(fin, hin), bin));
  }

  // A hand near it warms it a little, and one on it more. Held still it is dimmed; over another, cooled.
  c += metal * (hand > 1.5 ? .06 : hand > .25 ? .035 : 0.);
  c *= 1. - .2 * held;
  // It stands in the lamp's light like the plate.
  c *= tray ? .75 + .3 * lamp(vA.xy + q) : .45 + .75 * lamp(vA.xy + q);
  colour = vec4(c * there, 1.) * cover;
  // Where a tooth has just struck the hammer, a glint.
  if (!tray) {
    vec2 at = q - head(bend) - vec2(0., HEAD_H * U);
    colour.rgb += LAMP * sq(vD.w) * exp(-dot(at, at) / sq(7. * U)) * 1.3 * there;
  }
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
const vec3 METALS[6] = vec3[6](vec3(.44, .46, .50), vec3(.84, .68, .42), vec3(.80, .82, .85), vec3(.68, .68, .66), vec3(.80, .56, .42), vec3(.90, .78, .52));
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
  vec3 metal = METALS[int(vLook.x + .5)];
  vec3 c = metal * (.14 + .4 * max(0., dot(n, KEY))) * (.45 + .75 * lamp(vWhere.xy)) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 14.) * .9 * bevel;
  float in_ = 1. - smoothstep(-px, px, s);
  vec4 under = vec4(0., 0., 0., shadow);
  vec4 over = vec4(c, 1.) * in_;
  colour = (over + under * (1. - over.a)) * vLook.y;
}
`;
