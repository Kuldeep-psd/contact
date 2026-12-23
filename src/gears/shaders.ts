/** Everything is in units of the stage, from its top left. The view may go on past its edges. */
const SHARED = /* glsl */ `
precision highp float;
// The size of the view, where its top left corner is, and the pixels for each unit.
uniform vec2 uRes;
uniform vec2 uFrom;
uniform float uRatio;
uniform float uSwing;
// Not pow(x, 2.), which is undefined below 0.
float sq(float x) { return x * x; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec4 place(vec2 p) { vec2 u = (p - uFrom) / uRes; return vec4(u.x * 2. - 1., 1. - u.y * 2., 0., 1.); }
const float TAU = 6.2831853;
// Towards the lamp, which is high on the left: in the plane, and as it falls.
const vec2 LIGHT = normalize(vec2(-.56, -.83));
const vec3 KEY = normalize(vec3(-.42, -.62, .66));
const vec3 LAMP = vec3(1., .93, .82);
`;

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/** The plate everything stands on: dark steel, grained in overlapping circles as a watchmaker finishes it. It stands still, so it is drawn once. */
export const PLATE_FRAG = /* glsl */ `
${SHARED}
out vec4 colour;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom;
  const float S = 30.;
  vec2 g = p / S;
  // Each spot is ground after the one before it, so where they overlap the later one is on top.
  float best = -1e9;
  vec2 at = vec2(0.);
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 cell = floor(g) + vec2(i, j);
      vec2 c = (cell + .5 + (vec2(hash(cell), hash(cell + 7.1)) - .5) * .1) * S;
      float order = cell.y * 4096. + cell.x;
      if (length(p - c) < S * .74 && order > best) { best = order; at = c; }
    }
  vec2 d = p - at;
  float r = length(d);
  vec2 along = vec2(-d.y, d.x) / max(r, 1e-3);
  // Grooves that run across the light catch it.
  float across = max(0., 1. - sq(dot(along, LIGHT)));
  float spot = (pow(across, 5.) * .5 + pow(across, 40.) * .35) * smoothstep(S * .74, S * .55, r) * smoothstep(0., S * .2, r);
  vec2 u = (p - uFrom) / uRes;
  // A lamp above the top left, and the plate falling away into the dark.
  float pool = exp(-sq(length((p / vec2(1920., 1012.) - vec2(.3, .18)) * vec2(1., 1.4))) * 2.6);
  vec3 base = vec3(.058, .062, .07);
  vec3 c = base * (.75 + .5 * pool) + vec3(.62, .6, .58) * spot * (.02 + .05 * pool);
  c *= 1. - .35 * smoothstep(.45, 1.2, length((u - .5) * vec2(1.1, 1.3)));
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
// Where its axle is, how big it is, and what it is: 0 to 5 the kinds, 6 the drive.
in vec4 aPlace;
// How far it has turned, the ring its pick rests on, how hard the pick has just been flicked, and how much of it is there.
in vec4 aTurn;
// Teeth snapped off each ring, as bits.
in vec4 aCutA;
// The last two rings', then the ring and the tooth a hand is over, or -1.
in vec4 aCutB;
// Its colour among the eight, and what a hand has of it: 1 the gear, 2 its pick, 3 holding the pick. Half as much is pointing.
in vec4 aLook;
out vec2 vOn;
flat out vec4 vPlace, vTurn, vCutA, vCutB, vLook;
`;

/** Gears reach this far from the axle, in their own size, with the pick and the shadow. */
export const REACH = 1.5;

export const GEAR_VERT = /* glsl */ `
${SHARED}
${GEAR}
void main() {
  vOn = position.xy * ${REACH.toFixed(2)};
  vPlace = aPlace;
  vTurn = aTurn;
  vCutA = aCutA;
  vCutB = aCutB;
  vLook = aLook;
  gl_Position = place(aPlace.xy + vOn * aPlace.z);
}
`;

export const GEAR_FRAG = /* glsl */ `
${SHARED}
uniform float uShadow;
in vec2 vOn;
flat in vec4 vPlace, vTurn, vCutA, vCutB, vLook;
out vec4 colour;

// Rings step in from the edge by this much, and their teeth stand this tall, in units of the gear.
const float STEP = .135, DEPTH = .085, HUB = .14;
// Where the pick's post stands, above the axle.
const vec2 POST = vec2(0., -1.22);
int teeth(int i) { return i == 0 ? 16 : i == 1 ? 12 : i == 2 ? 8 : i == 3 ? 6 : i == 4 ? 4 : 3; }
float tipOf(int i) { return 1. - STEP * float(i); }
float cutOf(int i) { return i < 4 ? vCutA[i] : i == 4 ? vCutB.x : vCutB.y; }
bool gone(int i, int k) { return ((int(cutOf(i)) >> k) & 1) == 1; }
// Where tooth k of a ring of n meets the pick, in the bar. Sixteenths swing.
float pos(int n, int k) { return n == 16 && k % 2 == 1 ? (float(k - 1) + 2. * uSwing) / 16. : float(k) / float(n); }
int slot(int n, float u) {
  if (n != 16) return int(mod(floor(u * float(n) + .5), float(n)));
  float j = floor(u * 8.);
  float a = abs(u - j / 8.), b = abs(u - (j + uSwing) / 8.), c = abs(u - (j + 1.) / 8.);
  int k = int(j) * 2;
  return b < a && b <= c ? k + 1 : c < a ? (k + 2) % 16 : k;
}
// Two shapes' overlap, with its corners rounded by k.
float meet(float a, float b, float k) { vec2 v = max(vec2(a, b) + k, 0.); return length(v) + min(max(a, b) + k, 0.) - k; }

// How far outside ring i a point is (inside below 0), in units of the gear. k is the tooth nearest it. Whole draws it as if none were snapped.
float ringAt(int i, vec2 q, float r, float u, out int k, bool whole) {
  int n = vPlace.w > 5.5 ? 32 : teeth(i);
  float tip = vPlace.w > 5.5 ? 1. : tipOf(i), depth = vPlace.w > 5.5 ? .05 : DEPTH, root = tip - depth;
  k = slot(n, u);
  float d = (fract(u - pos(n, k) + .5) - .5) * TAU * r;
  float half_ = (vPlace.w > 5.5 ? .03 : .07) * (1. - .38 * clamp((r - root) / depth, 0., 1.));
  float top = !whole && gone(i, k) ? root + depth * (.2 + .14 * hash(vec2(float(i * 17 + k), floor(d * 140.)))) : tip;
  return min(r - root, meet(abs(d) - half_, r - top, .009));
}
float ring(int i, vec2 q, out int k) {
  float r = length(q);
  return ringAt(i, q, r, fract(vTurn.x - atan(q.x, -q.y) / TAU), k, false);
}
// The drive has four arms, which are the four beats. This is what is cut away between them.
float holes(vec2 q) {
  float r = length(q);
  float u = fract(vTurn.x - atan(q.x, -q.y) / TAU) * 4.;
  float side = abs(fract(u + .5) - .5) * TAU / 4. * r;
  return meet(meet(.075 - side, r - .76, .02), .31 - r, .02);
}
// The pick: a strip of spring steel from its post down to the ring it rests on, bent as a tooth flicks it.
float tine(vec2 q, float tipY) {
  float t = clamp((q.y - POST.y) / (tipY - POST.y), 0., 1.);
  float bend = vTurn.z * .06 * t * t;
  float w = mix(.03, .014, t);
  float d = abs(q.x - bend) - w;
  return max(d, max(POST.y - q.y, q.y - tipY - .004));
}
float post(vec2 q) { return length(q - POST) - .085; }

const vec3 METALS[7] = vec3[7](
  vec3(.62, .42, .24), // kick: bronze
  vec3(.86, .68, .40), // snare: brass
  vec3(.74, .76, .79), // hat: steel
  vec3(.82, .80, .70), // perc: nickel silver
  vec3(.83, .48, .32), // 808: copper
  vec3(.90, .76, .50), // keys: pale gold
  vec3(.30, .31, .34)  // the drive: blackened steel
);

// Light on metal: what faces the lamp, a turned face's bright bar across the light, and a glint where an edge turns to it.
vec3 lit(vec3 metal, vec3 n, vec2 q, float face, float polish) {
  float r = length(q);
  vec2 along = vec2(-q.y, q.x) / max(r, 1e-4);
  float across = max(0., 1. - sq(dot(along, LIGHT)));
  float grain = .8 + .2 * hash(vec2(floor(r * vPlace.z * .9), vPlace.w));
  float diff = max(0., dot(n, KEY));
  // The lamp's broad reflection lies across the side of the gear nearest it.
  float near = smoothstep(-1.1, 1.1, -dot(q, LIGHT));
  vec3 c = metal * (.08 + .36 * diff + .3 * near * face) * polish;
  c += metal * LAMP * (pow(across, 10.) * .3 + pow(across, 120.) * .65) * grain * face * polish;
  vec3 mirror = reflect(vec3(0., 0., -1.), n);
  c += mix(metal, vec3(1.), .35) * LAMP * pow(max(0., dot(mirror, KEY)), 14.) * (1. - face) * 1.4 * sqrt(polish);
  return c;
}

void main() {
  vec2 q = vOn;
  float R = vPlace.z, px = 1. / (uRatio * R);
  bool drive = vPlace.w > 5.5;
  int pick = int(vTurn.y + .5);
  float tipY = -(tipOf(pick) - DEPTH * .4);
  float there = .45 + .55 * vTurn.w;
  float held = vLook.w;

  if (uShadow > .5) {
    // Cast down and to the right, softer and further for one that is lifted.
    float lift = held > .9 && held < 1.1 ? 1.8 : 1.;
    vec2 s = q - vec2(.05, .075) * lift;
    float d = length(s) - .98;
    float a = (1. - smoothstep(-.14 * lift, .1 * lift, d)) * .72;
    if (!drive) a = max(a, (1. - smoothstep(-.02, .05, min(tine(s - vec2(.02, .03), tipY), post(s - vec2(.03, .04))))) * .6);
    colour = vec4(0., 0., 0., a * there);
    return;
  }

  float r = length(q);
  float u = fract(vTurn.x - atan(q.x, -q.y) / TAU);
  // Which ring is on top here: the inner ones stand higher, as on the back wheel of a bike.
  int level = -1, k = 0, kk;
  float edge = 1., above = 1.;
  if (drive) {
    edge = ringAt(0, q, r, u, k, false);
    if (edge < 0.) level = 0;
  } else
    for (int i = 5; i >= 0; i--) {
      float s = ringAt(i, q, r, u, kk, false);
      if (s < 0.) { level = i; edge = s; k = kk; break; }
      above = s;
    }
  float outside = drive ? edge : ringAt(0, q, r, u, kk, false);

  vec3 metal = METALS[int(vPlace.w + .5)];
  vec3 c = vec3(0.);
  float cover = 1. - smoothstep(-px, px, outside);
  if (level >= 0) {
    // A chamfer round every edge, which catches the light.
    vec2 e = vec2(px * 1.5, 0.);
    float dx, dy;
    if (drive) {
      dx = ringAt(0, q + e.xy, length(q + e.xy), fract(vTurn.x - atan(q.x + e.x, -q.y) / TAU), kk, false) - edge;
      dy = ringAt(0, q + e.yx, length(q + e.yx), fract(vTurn.x - atan(q.x, -q.y - e.x) / TAU), kk, false) - edge;
    } else {
      dx = ring(level, q + e.xy, kk) - edge;
      dy = ring(level, q + e.yx, kk) - edge;
    }
    vec2 grad = normalize(vec2(dx, dy) + 1e-7);
    float bevel = 1. - smoothstep(0., .02 + px, -edge);
    vec3 n = normalize(vec3(grad * bevel * 1.3, 1.));
    int playing = drive ? -1 : pick;
    // The ring that plays is kept bright by the pick; the others are a little dulled.
    float polish = level == playing ? 1.25 : .55;
    c = lit(metal, n, q, 1. - bevel, polish);
    // The ring above throws a shadow on this one, and the corner at its foot is dark.
    if (!drive && level < 5) {
      float s = ring(level + 1, q - LIGHT * .05, kk);
      c *= .5 + .5 * smoothstep(-.01, .035, s);
      c *= .62 + .38 * smoothstep(0., .06, above);
    }
    // The tooth at the pick shines as it is struck.
    if (level == playing && r > tipOf(level) - DEPTH) c += metal * LAMP * vTurn.z * .9 * exp(-sq(atan(q.x, -q.y) / .16));
    // What a press there would snap off, or put back.
    if (int(vCutB.z) == level && k == int(vCutB.w) && r > tipOf(level) - DEPTH * 1.05) c += vec3(.16, .15, .13);
    if (drive) {
      // Between its arms it is cut deep, down into the dark, with a chamfer catching the light on the far side.
      float h = holes(q);
      float wall = smoothstep(0., -.05, h);
      vec2 g = normalize(vec2(holes(q + e.xy) - h, holes(q + e.yx) - h) + 1e-7);
      vec3 floor_ = vec3(.012, .013, .015) + metal * .5 * max(0., dot(-g, LIGHT)) * (1. - wall);
      c = mix(c, floor_, 1. - smoothstep(-px, px, h));
    }
  }
  // A missing tooth that a press would put back is drawn faintly where it was.
  if (!drive && vCutB.z > -.5) {
    int i = int(vCutB.z);
    float s = ringAt(i, q, r, u, kk, true);
    if (kk == int(vCutB.w) && gone(i, kk) && s > -.02 && r > tipOf(i) - DEPTH) {
      float line = 1. - smoothstep(px * .6, px * 1.8, abs(s));
      c = mix(c, vec3(.95, .9, .8), line * .7);
      cover = max(cover, line * .7);
    }
  }

  // The boss in the middle: the beats engraved round it, the first in the gear's colour, and the screw that holds it.
  if (!drive && r < .25) {
    for (int j = 0; j < 4; j++) {
      float a = TAU * (vTurn.x - float(j) * .25);
      vec2 at = .19 * vec2(sin(a), -cos(a));
      float d = length(q - at) - (j == 0 ? .026 : .014);
      float in_ = 1. - smoothstep(-px, px, d);
      c = mix(c, j == 0 ? vLook.rgb * .95 : c * .35, in_);
    }
  }
  if (r < HUB) {
    float rim = 1. - smoothstep(0., .03, HUB - r);
    vec3 n = normalize(vec3(q / max(r, 1e-4) * rim * 1.2, 1.));
    c = lit(drive ? vec3(.80, .64, .38) : vec3(.72, .73, .75), n, q, 1. - rim, 1.);
    float a = TAU * vTurn.x;
    vec2 s = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
    if (!drive) {
      float ring_ = abs(r - .1) - .02;
      c = mix(c, vLook.rgb * (.8 + .3 * dot(normalize(q + 1e-4), -LIGHT)), 1. - smoothstep(-px, px, ring_));
    }
    float slot_ = max(abs(s.x) - .012, abs(s.y) - .05);
    c = mix(c, vec3(.03), (1. - smoothstep(-px, px, slot_)) * step(r, .07));
    c *= 1. - .45 * smoothstep(.065, .072, r) * (1. - smoothstep(.072, .08, r));
  }
  if (drive) {
    // The crank, which points up as each bar begins.
    float a = TAU * vTurn.x;
    vec2 s = mat2(cos(a), sin(a), -sin(a), cos(a)) * q;
    float arm = max(abs(s.x) - mix(.08, .05, clamp(-s.y / .62, 0., 1.)), max(s.y - .02, -s.y - .62));
    arm = min(arm, length(s - vec2(0., -.62)) - .065);
    float in_ = 1. - smoothstep(-px, px, arm);
    vec3 n = normalize(vec3(-normalize(vec2(s.x, 0.) + 1e-4) * smoothstep(.02, 0., -arm) * .9, 1.));
    c = mix(c, lit(vec3(.78, .78, .8), n, q, .6, 1.2) + vec3(.06), in_);
    cover = max(cover, in_);
  }

  if (!drive) {
    // The pick lies over everything, and throws its shadow on the gear.
    float shade = tine(q + LIGHT * .045, tipY);
    c *= .55 + .45 * smoothstep(-.01, .03, shade);
    float t = tine(q, tipY), p = post(q);
    float in_ = 1. - smoothstep(-px, px, t);
    // Spring steel is blued, with a bright line along it where it is round.
    float y = clamp((q.x - vTurn.z * .06 * sq(clamp((q.y - POST.y) / (tipY - POST.y), 0., 1.))) / .028, -1., 1.);
    vec3 steel = vec3(.17, .2, .27) * (.8 + .4 * -y) + LAMP * .85 * exp(-sq((y + .3) / .28));
    c = mix(c, steel * (1. + .45 * step(1.5, held)), in_);
    float pin = 1. - smoothstep(-px, px, p);
    vec2 o = (q - POST) / .085;
    float rim = smoothstep(.6, 1., length(o));
    vec3 n = normalize(vec3(o * rim * .9, 1.));
    vec3 cap = lit(vec3(.7, .71, .74), n, o * .4, 1. - rim, 1.1) + vec3(.03);
    // Its screw, turned to hold the pick.
    float slot_ = max(abs(dot(o, vec2(.8, .6))) - .12, abs(dot(o, vec2(-.6, .8))) - .62);
    cap = mix(cap, vec3(.04), 1. - smoothstep(-.06, .06, slot_));
    c = mix(c, cap * (1. + .3 * step(1.5, held)), pin);
    cover = max(cover, max(in_, pin));
  }
  // A hand on it warms it a little.
  c += metal * .07 * (held > .9 && held < 1.1 ? 1. : held > .4 && held < .6 ? .5 : 0.);
  colour = vec4(c * there, 1.) * cover;
}
`;

const CHAIN = /* glsl */ `
// The axles it runs between.
in vec4 aEnds;
// The radius of the sprockets it goes round, how far it has run, how much of it is there, and the length of a link.
in vec4 aRun;
out vec2 vOn;
flat out vec4 vRun;
flat out float vLong;
`;

export const CHAIN_VERT = /* glsl */ `
${SHARED}
${CHAIN}
uniform float uShadow;
void main() {
  vec2 d = aEnds.zw - aEnds.xy;
  vLong = max(length(d), .001);
  vec2 t = d / vLong, n = vec2(-t.y, t.x);
  float pad = aRun.x + aRun.w;
  vOn = vec2((position.x * .5 + .5) * vLong, position.y * pad);
  vRun = aRun;
  gl_Position = place(aEnds.xy + t * vOn.x + n * vOn.y + uShadow * vec2(4., 6.));
}
`;

/** A roller chain, as on a bike: plates between pins, the outer and inner plates taking turns. Both strands run, one each way. */
export const CHAIN_FRAG = /* glsl */ `
${SHARED}
uniform float uShadow;
in vec2 vOn;
flat in vec4 vRun;
flat in float vLong;
out vec4 colour;
void main() {
  float rs = vRun.x, pitch = vRun.w, px = 1. / uRatio;
  vec3 c = vec3(0.);
  float cover = 0.;
  for (int side = -1; side <= 1; side += 2) {
    float across = vOn.y - float(side) * rs;
    float along = vOn.x + float(side) * vRun.y;
    float m = along / pitch;
    float f = fract(m) - .5;
    bool outer = mod(floor(m), 2.) < .5;
    // Plates are waisted between the pins, which are at the ends of each.
    float half_ = pitch * (outer ? .34 : .28) * (1. - .28 * sq(cos(3.14159 * f)));
    float plate = abs(across) - half_;
    float pin = length(vec2((fract(m + .5) - .5) * pitch, across)) - pitch * .12;
    float in_ = 1. - smoothstep(-px, px, plate);
    if (uShadow > .5) { cover = max(cover, (1. - smoothstep(-2., 3., plate)) * .55); continue; }
    float y = clamp(across / half_, -1., 1.);
    vec3 steel = (outer ? vec3(.34, .35, .38) : vec3(.2, .21, .23)) * (.8 + .3 * -y) + LAMP * (outer ? .22 : .1) * exp(-sq((y + .5) / .3));
    // The edge of each outer plate over the inner ones.
    steel *= outer ? 1. - .35 * smoothstep(.36, .5, abs(f)) : 1.;
    float p = 1. - smoothstep(-px, px, pin);
    steel = mix(steel, vec3(.62, .62, .64) * (.55 + .6 * smoothstep(0., -pitch * .12, pin)), p);
    c = mix(c, steel, in_);
    cover = max(cover, in_);
  }
  if (uShadow > .5) { colour = vec4(0., 0., 0., cover * vRun.z); return; }
  colour = vec4(c * (.45 + .55 * vRun.z), 1.) * cover;
}
`;
