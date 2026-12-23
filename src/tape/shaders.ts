import { DECK, LANES } from './deck';

/** Splices a loop can show. */
export const SPLICES = 16;
/** Points printed on the tape for each beat, and so how wide the print is: four bars of them. */
export const PRINT = 64;
export const PRINT_WIDTH = PRINT * 16;
/** Rows of print: one a lane, and one for a piece in the hand. */
export const PRINT_ROWS = LANES + 1;
export const HANDS = 4;

const f = (x: number) => x.toFixed(3);
const COMMON = /* glsl */ `
precision highp float;
uniform vec2 uRes, uFrom;
uniform float uRatio;
const float PI = 3.14159265;
// The lamp, up and to the left, in the stage's units (y goes down).
const vec3 LIGHT = normalize(vec3(-.35, -.6, .72));
#define HEAD ${f(DECK.head)}
#define TOP ${f(DECK.top)}
#define PITCH ${f(DECK.pitch)}
#define R ${f(DECK.r)}
#define W ${f(DECK.tape / 2)}
#define BEAT ${f(DECK.beat)}
// The head, outside the tape where it goes round the first roller, and the metal plate it stands on.
#define HEAD_W ${f(DECK.tape * 1.35)}
#define HEAD_H ${f(DECK.tape * 2.6)}
#define HEAD_X (HEAD - R - W - HEAD_W * .5 - .5)
#define PLATE (HEAD + R + ${f(DECK.tape * 0.9)})
#define ROLLER (R - W - .5)
float sq(float x) { return x * x; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Where a pixel is on the stage, which keeps its shape in any window.
vec2 onStage() { return vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio + uFrom; }
`;

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/** The ground: dark walnut under a lamp, and on the left the machine's plate, brushed metal. It stands still, so it is drawn once. */
export const GROUND_FRAG = /* glsl */ `
${COMMON}
out vec4 colour;
float fbm(vec2 p) { float h = 0., a = .5; for (int i = 0; i < 5; i++) { h += a * noise(p); p = p * 2.03 + 17.; a *= .5; } return h; }
void main() {
  vec2 p = onStage();
  // Walnut: the grain runs along the lanes, with the slow waves of the tree in it.
  float warp = fbm(p / vec2(900., 240.));
  float rings = fbm(vec2(p.x / 1400., p.y / 22. + warp * 6.));
  float grain = .5 + .5 * sin(rings * 46.);
  float pores = smoothstep(.72, .95, noise(p / vec2(9., 1.4)));
  vec3 dark = vec3(.085, .056, .04), light = vec3(.19, .122, .078);
  vec3 c = mix(dark, light, .35 + .4 * grain * grain + .25 * fbm(p / vec2(300., 30.)));
  c *= 1. - .25 * pores;
  // A warm lamp above and to the left, and the room falling off into the dark.
  vec2 lamp = (p - vec2(uRes.x * .35 + uFrom.x, -uRes.y * .25 + uFrom.y)) / max(uRes.x, uRes.y);
  c *= .55 + .75 * exp(-2.2 * dot(lamp, lamp));
  // The plate: dark metal, brushed along, behind the lanes, with its corners rounded and a screw at each.
  vec2 half_ = vec2(PLATE + 400., (${LANES}. * PITCH) * .5 + 26.);
  vec2 q = p - vec2(-400., TOP + ${LANES}. * PITCH * .5);
  vec2 b = abs(q) - half_ + 18.;
  float edge = -(length(max(b, 0.)) + min(max(b.x, b.y), 0.) - 18.);
  // Its shadow on the wood, then itself.
  vec2 sb = abs(q - vec2(4., 9.)) - half_ + 18.;
  c *= 1. - .55 * smoothstep(22., -4., length(max(sb, 0.)) + min(max(sb.x, sb.y), 0.) - 18.);
  if (edge > -1.) {
    float brush = noise(vec2(p.x / 60., p.y * 1.7)) * .5 + noise(vec2(p.x / 9., p.y * 3.1)) * .5;
    vec3 metal = vec3(.2, .19, .18) * (.86 + .22 * brush) * (.75 + .4 * exp(-2. * dot(lamp, lamp)));
    // A bevel: lit at the top and left, dark at the bottom and right.
    float rim = smoothstep(3., 0., edge);
    vec2 nrm = normalize(sign(q) * max(b, 0.) + 1e-4);
    metal += vec3(.6, .55, .48) * rim * .4 * max(0., dot(-nrm, -LIGHT.xy));
    metal *= 1. - rim * .4 * max(0., dot(nrm, -LIGHT.xy));
    for (int k = 0; k < 2; k++) {
      vec2 screw = vec2(PLATE - 22., k == 0 ? TOP - 8. : TOP + ${LANES}. * PITCH + 8.);
      float d = length(p - screw);
      vec3 head_ = vec3(.36, .35, .33) * (.85 + .3 * dot(normalize(p - screw + 1e-3), -LIGHT.xy) * smoothstep(2., 6., d));
      head_ *= 1. - .7 * smoothstep(1.2, .3, abs(dot(p - screw, normalize(vec2(1., .4 + float(k))))) ) * step(d, 5.);
      metal = mix(metal * (1. - .5 * smoothstep(9., 6., length(p - screw - vec2(1, 2)))), head_, smoothstep(6.6, 5.6, d));
    }
    c = mix(c, metal, smoothstep(-.6, .6, edge));
  }
  colour = vec4(c, 1.);
}
`;

/** Everything that moves: the loops of tape, their rollers and heads, and what hands do with them. */
export const DECK_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uGround, uPrint;
uniform float uTime;
// For each lane: how many beats its loop is (0 if none), which beat of it is at the head, how loud it is, how chosen.
uniform vec4 uLane[${LANES}];
// And how fast it goes, how hard a hand holds it, how much it flutters, and how much it is pointed at.
uniform vec4 uMove[${LANES}];
uniform vec3 uColour[${LANES}];
uniform float uSplice[${LANES * SPLICES}];
uniform float uSplices[${LANES}];
// A piece in the hand: where, how many beats, how much it is there. Then the piece that is chosen: lane, from, to, how much.
uniform vec4 uPiece, uPick;
// A new loop as it is being made: lane, beats, how much. A knife's stroke, and how fresh it is.
uniform vec4 uGhost, uBlade;
uniform float uBladeThere;
uniform vec4 uHands[${HANDS}];
out vec4 colour;

const vec3 OXIDE = vec3(.2, .108, .062);
const vec3 PRINTED = vec3(.62, .4, .22);
float run_(float beats) { return max(0., (beats * BEAT - 2. * PI * R) * .5); }

// The nearest point of a loop's path: how far outside it, how far along from the head, how long a run is, and which part it is on.
vec4 nearest(float beats, float yc, vec2 p, out vec2 dir) {
  float l = run_(beats), q = PI * R * .5;
  if (p.x <= HEAD || p.x >= HEAD + l) {
    bool right = p.x >= HEAD + l && p.x > HEAD;
    vec2 d = p - vec2(right ? HEAD + l : HEAD, yc);
    float a = atan(d.y, d.x);
    dir = vec2(sin(a), -cos(a));
    float s = right ? q + l + (PI * .5 - a) * R : a >= 0. ? (PI - a) * R : 4. * q + 2. * l - (a + PI) * R;
    return vec4(length(d) - R, s, l, 0.);
  }
  if (p.y < yc) { dir = vec2(-1, 0); return vec4(yc - R - p.y, 3. * q + l + HEAD + l - p.x, l, 1.); }
  dir = vec2(1, 0);
  return vec4(p.y - yc - R, q + p.x - HEAD, l, 2.);
}

// Tape: matt brown oxide, flat, with a satin sheen across it that moves as it bends. What is on it is printed along the middle,
// as wide as it is loud, and every bar has a grease-pencil mark at its edge. 'across' runs -1..1 from the inside edge out.
vec3 oxide(float across, vec2 dir, float u, float row, float px) {
  float streak = noise(vec2(u * BEAT * .05, across * 7. + row * 7.)) * .6 + noise(vec2(u * BEAT * .8, across * 3.)) * .4;
  vec3 c = OXIDE * (.9 + .14 * streak) * (.95 + .08 * dot(vec2(-dir.y, dir.x), -LIGHT.xy));
  float printed = texture(uPrint, vec2(u * ${f(PRINT)} / ${f(PRINT_WIDTH)}, (row + .5) / ${f(PRINT_ROWS)})).r;
  float reach = printed * .78;
  float band = smoothstep(reach + px / W * 1.2, reach - px / W * 1.2, abs(across)) * step(.04, printed);
  c = mix(c, PRINTED * (.85 + .2 * streak), band * (.42 + .3 * printed));
  // The bar marks, across the tape.
  float bar = abs(mod(u + 2., 4.) - 2.) * BEAT;
  c = mix(c, vec3(.93, .88, .8), smoothstep(.9 + px, .2, bar) * smoothstep(.95, .7, abs(across)) * .55);
  // Edges: dark where it is cut, with a thin bright line just inside the lit one.
  float sheen = smoothstep(.5, 0., abs(across + .55)) * .12 + smoothstep(.16, 0., abs(across + .82)) * .18;
  c += vec3(1., .86, .7) * sheen * (.7 + .3 * streak);
  return c * (1. - .45 * smoothstep(.82, 1., abs(across)));
}

// Splicing tape over each joint: clear, but for where the loop was closed, which is the colour of its part.
vec3 spliced(vec3 c, float u, float side, float beats, int lane, float px) {
  int n = int(uSplices[lane]);
  for (int k = 0; k < ${SPLICES}; k++) {
    if (k >= n) break;
    float du = mod(u - uSplice[lane * ${SPLICES} + k] + beats * .5, beats) - beats * .5;
    float d = du * BEAT;
    float patch_ = smoothstep(W * 1.25 + px, W * 1.25 - px, abs(d));
    vec3 tint = k == 0 ? uColour[lane] : vec3(.86, .8, .7);
    c = mix(c, mix(c, tint, k == 0 ? .7 : .2) + .05, patch_);
    c *= 1. - .55 * smoothstep(1.1 + px, .3, abs(d - side * .6)) * step(abs(side), W);
  }
  return c;
}

// A roller from above: a steel drum with a cap, turning, and three screws to see it turn by.
vec3 roller(vec3 c, vec2 q, float turn, float idle) {
  float d = length(q);
  float a = smoothstep(ROLLER + .8, ROLLER - .8, d);
  if (a <= 0.) return c;
  vec2 n2 = q / max(d, 1e-3);
  float rim = smoothstep(ROLLER * .62, ROLLER, d);
  vec3 steel = vec3(.5, .49, .47) * (.72 + .3 * dot(n2, -LIGHT.xy) * rim) * (1. - .25 * idle);
  steel *= 1. - .35 * smoothstep(ROLLER - 2.5, ROLLER, d);
  float cap = smoothstep(ROLLER * .5 + .6, ROLLER * .5 - .6, d);
  steel = mix(steel, vec3(.7, .69, .66) * (.9 + .15 * dot(n2, -LIGHT.xy)) * (1. - .2 * idle), cap);
  for (int k = 0; k < 3; k++) {
    float b = turn + float(k) * 2.0944;
    vec2 screw = vec2(cos(b), sin(b)) * ROLLER * .3;
    steel *= 1. - .6 * smoothstep(ROLLER * .085 + .6, ROLLER * .085 - .4, length(q - screw));
  }
  return mix(c, steel, a);
}

// The head: chrome, with its gap facing the tape, which glows a little with what it reads.
vec3 head(vec3 c, vec2 q, float level, float idle) {
  vec2 b = abs(q) - vec2(HEAD_W, HEAD_H) * .5 + 2.5;
  float d = length(max(b, 0.)) + min(max(b.x, b.y), 0.) - 2.5;
  float a = smoothstep(.8, -.8, d);
  if (a <= 0.) return c;
  float y = q.y / HEAD_H + .5;
  vec3 chrome = mix(vec3(.82, .8, .76), vec3(.3, .29, .28), smoothstep(.15, .85, y));
  chrome += .25 * smoothstep(.05, 0., abs(y - .3));
  chrome *= .93 + .1 * (q.x / HEAD_W);
  chrome *= 1. - .3 * idle;
  float gap = smoothstep(1.2, .2, abs(q.x - HEAD_W * .5 + 1.4)) * smoothstep(HEAD_H * .3, HEAD_H * .24, abs(q.y));
  chrome = mix(chrome, vec3(.05) + vec3(1., .62, .25) * level * 1.6, gap);
  return mix(c, chrome, a);
}

void main() {
  vec2 p = onStage();
  float px = 1. / uRatio;
  vec3 c = texture(uGround, gl_FragCoord.xy / (uRes * uRatio)).rgb;
  int lane = int(floor((p.y - TOP) / PITCH));
  bool inside = lane >= 0 && lane < ${LANES};
  if (inside) {
    float yc = TOP + PITCH * (float(lane) + .5);
    vec4 l = uLane[lane], m = uMove[lane];
    float beats = l.x;
    bool here = beats > 0.;
    float idle = here ? 0. : 1.;
    vec2 dir;
    float runs = here ? run_(beats) : 0.;
    // Shadows first: of the tape, the rollers and the head, cast down and to the right.
    vec2 sh = p - vec2(3., 5.) * (W / 8.);
    float shade = 0.;
    if (here) shade = max(shade, smoothstep(W + 5., W - 1., abs(nearest(beats, yc, sh, dir).x)) * .5);
    shade = max(shade, smoothstep(ROLLER + 4., ROLLER - 2., length(sh - vec2(HEAD, yc))) * .55);
    if (here) shade = max(shade, smoothstep(ROLLER + 4., ROLLER - 2., length(sh - vec2(HEAD + runs, yc))) * .55);
    vec2 hb = abs(sh - vec2(HEAD_X, yc)) - vec2(HEAD_W, HEAD_H) * .5;
    shade = max(shade, smoothstep(4., -2., max(hb.x, hb.y)) * .5);
    c *= 1. - shade;
    float turn = -(l.y * BEAT) / ROLLER;
    c = roller(c, p - vec2(HEAD, yc), turn, idle);
    if (here) {
      c = roller(c, p - vec2(HEAD + runs, yc), turn, 0.);
      vec4 n = nearest(beats, yc, p, dir);
      float side = n.x;
      // Flutter: the free runs shiver a little as they go, most in the middle, not at all where they touch a roller.
      if (n.w > 0. && runs > 1.) {
        float t = n.w == 1. ? (HEAD + runs - p.x) / runs : (p.x - HEAD) / runs;
        side += m.z * sin(t * 3.14159) * sin(n.y * .05 - uTime * 21. * m.x) * W * .14;
      }
      float a = smoothstep(W + px, W - px, abs(side));
      if (a > 0.) {
        float u = mod(l.y - n.y / BEAT, beats);
        vec3 t = oxide(side / W, dir, u, float(lane), px);
        t = spliced(t, u, side, beats, lane, px);
        // The piece that is chosen is lighter.
        if (uPick.w > 0. && int(uPick.x) == lane) {
          float into = mod(u - uPick.y, beats), long_ = mod(uPick.z - uPick.y - 1e-4, beats) + 1e-4;
          t *= 1. + .3 * uPick.w * step(into, long_);
        }
        t *= 1. + .12 * l.w;
        c = mix(c, t, a);
      }
    }
    // A new loop, as it would be.
    if (uGhost.z > 0. && int(uGhost.x) == lane) {
      vec4 g = nearest(uGhost.y, yc, p, dir);
      float a = smoothstep(W + px, W - px, abs(g.x));
      float rim = smoothstep(1.4 + px, .2, abs(abs(g.x) - W + .8));
      float dash = step(.45, fract(g.y / (W * 2.2)));
      c = mix(c, vec3(.9, .8, .64), uGhost.z * (a * .14 + rim * dash * .6));
    }
    c = head(c, p - vec2(HEAD_X, yc), here ? l.z : 0., idle);
  }
  // Hands pressing on the tape: a fingertip's soft shadow, and a ring of light where it presses.
  for (int k = 0; k < ${HANDS}; k++) {
    vec4 h = uHands[k];
    if (h.z <= 0.) continue;
    float d = length(p - h.xy);
    c *= 1. - .35 * h.z * smoothstep(W * 3.2, W * .8, length(p - h.xy - vec2(3, 6) * (W / 8.)));
    c = mix(c, vec3(1., .9, .76), h.z * .55 * smoothstep(1.6 + px, 0., abs(d - W * 2.1)));
  }
  // A piece in the hand, lifted, so its shadow falls further. It is shown as long as it is, up to a bar.
  if (uPiece.w > 0.) {
    float half_ = min(uPiece.z, 4.) * BEAT * .5;
    vec2 q = p - uPiece.xy;
    vec2 s = q - vec2(9., 16.) * (W / 8.);
    float fall = smoothstep(W + 10., W - 3., abs(s.y)) * smoothstep(half_ + 10., half_ - 3., abs(s.x));
    c *= 1. - .5 * fall * uPiece.w;
    float a = smoothstep(W + px, W - px, abs(q.y)) * smoothstep(px, -px, abs(q.x) - half_);
    if (a > 0.) {
      float u = (q.x + half_) / (2. * half_) * min(uPiece.z, 4.);
      vec3 t = oxide(-q.y / W, vec2(-1, 0), u, ${f(LANES)}, px) * 1.12;
      // Its cut ends, square, with a little splicing tape still on them.
      t = mix(t, vec3(.86, .8, .7), smoothstep(W * .9 + px, W * .9 - px, half_ - abs(q.x)) * .3);
      c = mix(c, t, a * uPiece.w);
    }
  }
  // The stroke of a knife.
  if (uBladeThere > 0.) {
    vec2 ab = uBlade.zw - uBlade.xy, ap = p - uBlade.xy;
    float t = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-3), 0., 1.);
    float d = length(ap - ab * t);
    c = mix(c, vec3(1., .95, .86), uBladeThere * smoothstep(1.4 + px, 0., d) * (.25 + .75 * t));
  }
  colour = vec4(c, 1.);
}
`;
