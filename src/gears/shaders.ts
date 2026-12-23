/** Everything is in units of the stage, from its top left. The view may go on past its edges. */
const SHARED = /* glsl */ `
precision highp float;
// The size of the view, where its top left corner is, and the pixels for each unit.
uniform vec2 uRes;
uniform vec2 uFrom;
uniform float uRatio;
uniform float uSwing;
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
`;

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/**
 * The plate everything stands on: dark blued steel, finely frosted, under a warm lamp at the top left. Along the bottom a
 * pocket is milled into it, which holds the gears still to be put on. It stands still, so it is drawn once.
 */
export const PLATE_FRAG = /* glsl */ `
${SHARED}
// The pocket, as its corners, and the radius of its own.
uniform vec4 uTray;
out vec4 colour;
float pocket(vec2 p) {
  vec2 c = (uTray.xy + uTray.zw) * .5, h = (uTray.zw - uTray.xy) * .5;
  float r = min(h.y, 40. * uUnit);
  vec2 d = abs(p - c) - h + r;
  return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - r;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom;
  vec2 u = (p - uFrom) / uRes;
  // Frosted: a fine grain, and a slow cloud in how it was blued.
  float grain = hash(floor(p * 1.4)) - .5;
  float cloud = noise(p / 260.) * .6 + noise(p / 90. + 7.) * .4;
  vec3 base = mix(vec3(.062, .078, .096), vec3(.084, .100, .122), cloud);
  // A lamp above the top left, and the plate falling away into the dark.
  float pool = exp(-sq(length((p / vec2(1920., 1012.) - vec2(.4, .3)) * vec2(.8, 1.1))) * 1.8);
  vec3 c = base * (.62 + 1.05 * pool) + LAMP * .045 * pool + grain * .016;
  if (uTray.z > uTray.x) {
    float d = pocket(p);
    // Its floor is lower and darker; its top edge throws a shadow on it, and its bottom edge catches the lamp.
    float inside = 1. - smoothstep(-.6, .6, d);
    float shade = smoothstep(-22. * uUnit, 0., d) * smoothstep(0., -.3, d);
    vec2 e = vec2(1., 0.);
    vec2 grad = normalize(vec2(pocket(p + e.xy) - d, pocket(p + e.yx) - d) + 1e-6);
    float lip = exp(-sq(d / (1.6 * uUnit)));
    c = mix(c, c * .74 * (1. - .5 * shade * max(0., -dot(grad, LIGHT) * .7 + .5)), inside);
    c += LAMP * .05 * lip * max(0., dot(grad, -LIGHT)) * smoothstep(1.5, -1.5, d);
    c *= 1. - .35 * lip * max(0., dot(grad, LIGHT));
  }
  c *= 1. - .5 * smoothstep(.35, 1.15, length((u - .5) * vec2(1.05, 1.25)));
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
// The teeth snapped off, as bits; the tooth a hand is over, or -1; the radius of a ring a hand is sizing it to, or 0; what a hand has of it.
in vec4 aC;
// Its colour among the eight, and how brightly the tooth that last struck shines.
in vec4 aD;
// That tooth; a tooth growing back, and for how long it has; the size of its teeth.
in vec4 aE;
// 0 a gear on the plate, 1 one in the pocket, 2 one being carried; how far it is lifted.
in vec4 aF;
out vec2 vOn;
flat out vec4 vA, vB, vC, vD, vE, vF;
`;

/** How far the quad of a gear reaches past its teeth, in units, for its striker and its shadow. */
export const REACH = 100;

export const GEAR_VERT = /* glsl */ `
${SHARED}
${GEAR}
void main() {
  float reach = aA.z + ${REACH.toFixed(1)} * aE.w;
  vOn = position.xy * reach;
  vA = aA; vB = aB; vC = aC; vD = aD; vE = aE; vF = aF;
  gl_Position = place(aA.xy + vOn);
}
`;

export const GEAR_FRAG = /* glsl */ `
${SHARED}
uniform float uShadow;
in vec2 vOn;
flat in vec4 vA, vB, vC, vD, vE, vF;
out vec4 colour;

// Sizes of the parts, in units before uUnit: the depth of a tooth, its half width at the root and at the tip, and the rim under them.
const float DEPTH = 30., ROOT_W = 23., TIP_W = 15., RIM = 16.;
// The striker: its block, how far above the tips it is, and its felt tip.
const float BLOCK = 64., FELT = 9.;

float R, U, N;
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
vec2 web(float R) { return vec2(bossR() + 7. * U, R - DEPTH * U - max(RIM * U, .14 * R)); }
float sunk(float r) { vec2 w = web(R); return w.y - w.x < 12. * U ? 1. : max(r - w.y, w.x - r); }

// The gear's own shape, in units from its axle: below 0 inside. k is the tooth nearest. All teeth there if whole.
float gear(vec2 q, out float k, bool whole) {
  float r = length(q);
  float u = fract(vB.x - atan(q.x, -q.y) / TAU);
  k = slot(N, u);
  float depth = DEPTH * U, root = R - depth;
  float d = (fract(u - pos(N, k) + .5) - .5) * TAU * r;
  float t = clamp((r - root) / depth, 0., 1.);
  float w = mix(ROOT_W, TIP_W, pow(t, .8)) * U;
  float top = R;
  if (!whole && gone(k)) top = root + depth * (.14 + .06 * sin(k * 1.7 + vA.w) * d / (ROOT_W * U));
  if (k == vE.y) top = mix(root + depth * .3, R, smoothstep(0., .2, vE.z));
  float tooth = meet(abs(d) - w, r - top, 5. * U);
  float s = join(r - root, tooth, 4.5 * U);
  // Small round holes through its web, where it is big enough to have them.
  float band = web(R).y - web(R).x;
  if (band < 30. * U) return s;
  float holes = R < 130. * U ? 3. : R < 165. * U ? 4. : 6.;
  float a = (fract(u * holes + .5) - .5) * TAU / holes;
  float window = length(vec2(r * sin(a), r * cos(a) - (web(R).x + web(R).y) * .5)) - band * .3;
  return max(s, -window);
}

// The felt rests on the rim between teeth, so that every tooth must push it aside.
float tipY() { return -R + DEPTH * U + FELT * U * .82; }
// The striker: a spring steel finger hanging from its block, bent at its tip by the tooth that pushes it.
float finger(vec2 q, float bend) {
  float top = -R - BLOCK * U + 10. * U, tip = tipY();
  float t = clamp((q.y - top) / (tip - top), 0., 1.);
  float x = q.x - bend * t * t;
  return max(abs(x) - mix(4.4, 2.6, t) * U, max(top - q.y, q.y - tip));
}
float felt(vec2 q, float bend) { return length(q - vec2(bend, tipY())) - FELT * U; }
float block(vec2 q) {
  vec2 d = abs(q - vec2(0., -R - BLOCK * U)) - vec2(24., 13.) * U + 4. * U;
  return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - 4. * U;
}

const vec3 METALS[6] = vec3[6](
  vec3(.50, .51, .55), // kick: dark iron
  vec3(.88, .68, .38), // snare: brass
  vec3(.80, .82, .85), // hat: bright steel
  vec3(.78, .76, .68), // perc: nickel silver
  vec3(.88, .50, .34), // 808: copper
  vec3(.96, .80, .46)  // keys: gold
);

// Light on turned metal: the lamp's broad light, a bright bar across the circles the lathe left, and a glint on edges that face it.
vec3 lit(vec3 metal, vec3 n, vec2 q, float face, float dark) {
  float r = length(q);
  vec2 along = vec2(-q.y, q.x) / max(r, 1e-4);
  float across = max(0., 1. - sq(dot(along, LIGHT)));
  // The circles themselves, finer than a pixel and not all alike.
  float rings = .78 + .22 * hash(vec2(floor(r / U * 1.4), vA.w)) + .1 * (noise(vec2(r / U * .35, vA.w * 3.)) - .5);
  float near = smoothstep(-1.2, 1., -dot(q / max(R, 1.), LIGHT));
  float diff = max(0., dot(n, KEY));
  vec3 c = metal * dark * (.1 + .3 * diff + .34 * near * face);
  c += metal * LAMP * (pow(across, 5.) * .3 + pow(across, 30.) * .6 + pow(across, 250.) * .5) * rings * face * (.5 + .6 * near) * dark;
  vec3 mirror = reflect(vec3(0., 0., -1.), n);
  float spec = pow(max(0., dot(mirror, KEY)), 18.);
  c += mix(metal, vec3(1.), .45) * LAMP * spec * (1. - face) * 1.5;
  c *= mix(.55, 1., max(0., dot(n, KEY)) * (1. - face) + face);
  return c;
}

void main() {
  vec2 q = vOn;
  R = vA.z; U = vE.w; N = vB.y;
  tray = vF.x > .5 && vF.x < 1.5;
  bool carried = vF.x > 1.5;
  float px = 1. / uRatio;
  float there = vB.w;
  float hand = vC.w;
  float bend = vB.z;
  float lift = vF.y;
  float kk;

  if (uShadow > .5) {
    // A soft shadow cast down and to the right, further for one that is lifted, and a dark line where it meets the plate.
    vec2 off = vec2(.45, .75) * U * (7. + 26. * lift);
    float blur = U * (9. + 22. * lift);
    float s = gear(q - off, kk, false);
    float a = (1. - smoothstep(-blur, blur, s)) * (.72 - .2 * lift);
    float contact = 1. - smoothstep(-1. * U, 3.5 * U, gear(q - vec2(.6, 1.) * U * 2., kk, false));
    a = max(a, contact * .55 * (1. - lift));
    if (!tray) {
      vec2 so = q - off * .9;
      a = max(a, (1. - smoothstep(-2. * U, 6. * U, min(finger(so, bend), min(felt(so, bend), block(so))))) * .55);
    }
    colour = vec4(0., 0., 0., a * there * (carried ? .5 : 1.));
    return;
  }

  float r = length(q);
  vec3 metal = METALS[int(vA.w + .5)];
  float s = gear(q, kk, false);
  float k = kk;
  // Its side, seen a little below its top face.
  float side = gear(q - vec2(0., 4.5 * U), kk, false);
  vec3 c = vec3(0.);
  float cover = 1. - smoothstep(-px, px, min(s, side));
  if (side < px && s > -px) c = metal * .16 * (.6 + .4 * smoothstep(-R, R, q.x));
  if (s < px) {
    // A chamfer round every edge, which catches the light.
    vec2 e = vec2(.8 * px, 0.);
    vec2 grad = normalize(vec2(gear(q + e.xy, kk, false) - s, gear(q + e.yx, kk, false) - s) + 1e-7);
    float bev = 3.2 * U;
    float bevel = 1. - smoothstep(0., bev, -s);
    vec3 n = normalize(vec3(grad * bevel * 1.6, 1.));
    vec3 top = lit(metal, n, q, 1. - bevel, 1.);
    float depth = DEPTH * U, root = R - depth;
    bool onTooth = r > root - 1.5 * U;
    // The web is lower: its wall catches the light on the far side, and the rim shades it on the near.
    float w = sunk(r);
    if (w < px) {
      vec2 e2 = vec2(.8 * px, 0.);
      float wall = 1. - smoothstep(0., 2.6 * U, -w);
      vec2 wg = normalize(vec2(sunk(length(q + e2.xy)) - w, sunk(length(q + e2.yx)) - w) + 1e-7);
      vec3 wn = normalize(vec3(-wg * wall * 1.6, 1.));
      vec3 low = lit(metal, wn, q, 1. - wall, .78);
      low *= .45 + .55 * smoothstep(-2. * U, -.5 * U, -sunk(length(q + LIGHT * 7. * U)));
      top = mix(top, low, 1. - smoothstep(-px, px, w));
    }
    // A missing tooth's stub is broken, rough and duller.
    // A missing tooth's stub is broken off: its top is torn, matte and pale.
    if (onTooth && gone(k) && k != vE.y && r > root + depth * .02) top = mix(top, metal * (.22 + .08 * hash(floor(q / U * 2.))) + .02, .7);
    // The tooth that just struck shines.
    if (onTooth && k == vE.x) top += mix(metal, vec3(1.), .5) * LAMP * vD.w * .85 * smoothstep(root - 2. * U, R, r);
    // The tooth a press would snap off is lit.
    if (onTooth && k == vC.y && !gone(k)) top = top * 1.25 + mix(metal, vec3(1.), .5) * LAMP * .22;
    // Beats are engraved on the rim, the first deepest.
    float u = fract(vB.x - atan(q.x, -q.y) / TAU);
    for (int j = 0; j < 4; j++) {
      float b = float(j) * .25;
      float dd = (fract(u - b + .5) - .5) * TAU * r;
      float rad = root - RIM * U * .5;
      float dot_ = length(vec2(dd, r - rad)) - (j == 0 ? 2.6 : 1.5) * U;
      top *= 1. - .6 * (1. - smoothstep(-px, px, dot_));
    }
    c = mix(c, top, 1. - smoothstep(-px, px, s));
  }

  // The boss in the middle: turned, with an enamel line in its own colour, and the screw on the arbor.
  float br = bossR();
  if (r < br + px) {
    float rim = 1. - smoothstep(0., 3. * U, br - r);
    vec3 n = normalize(vec3(q / max(r, 1e-4) * rim * 1.4, 1.));
    vec3 b = lit(metal * 1.05, n, q, 1. - rim, 1.15);
    float enamel = abs(r - br * .68) - 1.6 * U;
    b = mix(b, vD.rgb * (.75 + .35 * max(0., -dot(normalize(q + 1e-4), LIGHT))), (1. - smoothstep(-px, px, enamel)) * (tray ? 0. : .85));
    float ar = br * .38;
    if (r < ar + px) {
      float arim = 1. - smoothstep(0., 2. * U, ar - r);
      vec3 an = normalize(vec3(q / max(r, 1e-4) * arim * 1.5, 1.));
      vec3 steel = lit(vec3(.72, .74, .78), an, q * 2., 1. - arim, 1.2) + vec3(.02);
      float a = TAU * vB.x;
      vec2 sq_ = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
      float cut = max(abs(sq_.x) - 1.3 * U, abs(sq_.y) - ar * .8);
      steel = mix(steel, vec3(.02), 1. - smoothstep(-px, px, cut));
      b = mix(b, steel, 1. - smoothstep(-px, px, r - ar));
    }
    b *= 1. - .5 * (1. - smoothstep(0., 1.6 * U, abs(r - br)));
    c = mix(c, b, 1. - smoothstep(-px, px, r - br));
  }

  // A stub a press would put back shows the tooth it would be.
  if (vC.y > -.5 && gone(vC.y) && !tray) {
    float ws = gear(q, kk, true);
    if (kk == vC.y && r > R - DEPTH * U * 1.1) {
      float line = 1. - smoothstep(.5 * px, 1.6 * px, abs(ws));
      float fill = (1. - smoothstep(-px, px, ws)) * (1. - smoothstep(-px, px, s));
      c = mix(c, vec3(1., .9, .72), max(line * .85, fill * .16));
      cover = max(cover, max(line * .85, fill * .16));
    }
  }
  // A ring that shows the size a hand is pulling it to.
  if (vC.z > 0.) {
    float line = 1. - smoothstep(.6 * px, 1.8 * px, abs(r - vC.z));
    c = mix(c, vec3(.98, .92, .8), line * .55);
    cover = max(cover, line * .55);
  }

  if (!tray) {
    // The striker lies over the gear, and throws its shadow on it.
    float shade = min(finger(q + LIGHT * 5. * U, bend), felt(q + LIGHT * 5. * U, bend));
    c *= .55 + .45 * smoothstep(-1. * U, 3. * U, shade);
    float f = finger(q, bend);
    float in_ = 1. - smoothstep(-px, px, f);
    // Spring steel is blued, with a bright line along it where it is round.
    float top = -R - BLOCK * U + 10. * U, tip = tipY();
    float t = clamp((q.y - top) / (tip - top), 0., 1.);
    float y = clamp((q.x - bend * t * t) / (mix(4.4, 2.6, t) * U), -1., 1.);
    vec3 steel = vec3(.14, .17, .24) * (.8 + .4 * -y) + LAMP * .75 * exp(-sq((y + .35) / .3));
    c = mix(c, steel, in_);
    // Its felt tip, soft and pale.
    float fe = felt(q, bend);
    vec2 fo = (q - vec2(bend, tip)) / (FELT * U);
    vec3 wool = vec3(.82, .76, .66) * (.55 + .5 * max(0., -dot(fo, LIGHT))) * (.92 + .08 * hash(floor(q / U * 2.)));
    float fin = 1. - smoothstep(-px, px, fe);
    c = mix(c, wool, fin);
    // The block it hangs from, screwed down.
    float bl = block(q);
    vec2 bo = q - vec2(0., -R - BLOCK * U);
    vec2 bg = vec2(block(q + vec2(px, 0.)) - bl, block(q + vec2(0., px)) - bl);
    float bb = 1. - smoothstep(0., 2.5 * U, -bl);
    vec3 bn = normalize(vec3(normalize(bg + 1e-7) * bb * 1.5, 1.));
    vec3 steelB = vec3(.42, .44, .48) * (.35 + .5 * max(0., dot(bn, KEY))) + LAMP * .5 * pow(max(0., dot(reflect(vec3(0., 0., -1.), bn), KEY)), 16.) * bb;
    steelB += vec3(.05) * exp(-sq(bo.y / (5. * U))) * (1. - bb);
    for (int j = -1; j <= 1; j += 2) {
      float sc = length(bo - vec2(float(j) * 13.5 * U, 0.)) - 3.8 * U;
      steelB = mix(steelB, vec3(.07, .075, .085) + .12 * max(0., -dot(normalize(bo - vec2(float(j) * 13.5 * U, 0.) + 1e-4), LIGHT)), 1. - smoothstep(-px, px, sc));
    }
    float bin = 1. - smoothstep(-px, px, bl);
    c = mix(c, steelB, bin);
    cover = max(cover, max(max(in_, fin), bin));
  }
  // A hand near it warms it a little, and one on it more.
  c += metal * (hand > 1.5 ? .07 : hand > .25 ? .04 : 0.);
  colour = vec4(c * there, 1.) * cover * (carried ? .62 : 1.);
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
const vec3 METALS[6] = vec3[6](vec3(.50, .51, .55), vec3(.88, .68, .38), vec3(.80, .82, .85), vec3(.78, .76, .68), vec3(.88, .50, .34), vec3(.96, .80, .46));
float piece(vec2 p) {
  float U = vWhere.w;
  float t = clamp((-p.y + 7. * U) / (34. * U), 0., 1.);
  float w = mix(22., 15., t) * U;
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
  vec3 c = metal * (.14 + .4 * max(0., dot(n, KEY))) + LAMP * pow(max(0., dot(reflect(vec3(0., 0., -1.), n), KEY)), 14.) * .9 * bevel;
  float in_ = 1. - smoothstep(-px, px, s);
  vec4 under = vec4(0., 0., 0., shadow);
  vec4 over = vec4(c, 1.) * in_;
  colour = (over + under * (1. - over.a)) * vLook.y;
}
`;
