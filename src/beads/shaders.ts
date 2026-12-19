/** Note columns at most: two octaves of every semitone, and the next key note. */
export const COLUMNS = 25;

const COMMON = /* glsl */ `
precision highp float;
uniform vec2 uRes;
float sq(float x) { return x * x; }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * vec3(.1031, .103, .0973)); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
// Pixels from the top left.
vec4 place(vec2 p) { return vec4(p.x / uRes.x * 2. - 1., 1. - p.y / uRes.y * 2., 0., 1.); }
// Where the sun is, and how far and which way it throws a shadow on the wall.
const vec3 SUN = normalize(vec3(-.52, -.62, .6));
const vec2 CAST = vec2(13., 17.);
const vec3 WARM = vec3(1., .9, .74);
`;

export const FULL_VERT = /* glsl */ `
void main() { gl_Position = vec4(position.xy, 0., 1.); }
`;

/** The plaster wall in late sun. It stands still, so it is drawn once. */
export const WALL_FRAG = /* glsl */ `
${COMMON}
uniform float uRatio;
out vec4 colour;

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
// Trowelled: long low strokes, then the grain of the sand.
float plaster(vec2 p) {
  float h = 0., a = 1.;
  vec2 q = p / 210.;
  q += .7 * vec2(noise(q * 1.3 + 3.), noise(q * 1.3 + 19.));
  for (int i = 0; i < 5; i++) { h += a * noise(q * vec2(1., 1.7)); q = mat2(1.6, 1.2, -1.2, 1.6) * q + 7.; a *= .46; }
  return h * 7.5 + .2 * noise(p / 3.1) + .16 * noise(p / 1.4);
}
// A window's light, soft at the edges for how far it has come.
float pane(vec2 p, vec2 a, vec2 b, float soft) {
  vec2 e = smoothstep(a - soft, a + soft, p) * (1. - smoothstep(b - soft, b + soft, p));
  return e.x * e.y;
}
void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y * uRatio - gl_FragCoord.y) / uRatio;
  vec2 at = p / uRes;
  float h = plaster(p);
  vec2 lean = vec2(plaster(p + vec2(1.5, 0.)) - h, plaster(p + vec2(0., 1.5)) - h) / 1.5;
  vec3 n = normalize(vec3(-lean * .55, 1.));
  float wide = uRes.x / uRes.y;
  // The sun comes in aslant.
  vec2 q = vec2((at.x - .5) * wide + (at.y - .5) * .34, at.y - (at.x - .5) * wide * .16);
  float half_ = min(.62, wide * .42);
  float sun = pane(q, vec2(-half_, .2), vec2(-.018, .56), .035) + pane(q, vec2(.018, .2), vec2(half_, .56), .035)
            + pane(q, vec2(-half_, .6), vec2(-.018, .93), .05) + pane(q, vec2(.018, .6), vec2(half_, .93), .05);
  float room = .62 + .38 * exp(-2.2 * dot(q - vec2(0., .5), q - vec2(0., .5)));
  vec3 paint = vec3(.50, .52, .575) * (.965 + .07 * noise(p / 160.));
  vec3 sky = vec3(.44, .56, .86) * room * (.72 + .28 * n.y * -1. + .12 * n.x);
  vec3 light = sky + vec3(1.22, .86, .47) * .95 * sun * max(0., dot(n, SUN)) * 1.35;
  vec3 c = paint * light;
  c *= 1. - .22 * smoothstep(.5, 1.1, length((at - .5) * vec2(1., .9)) * 1.4);
  colour = vec4(c, 1.);
}
`;

/** Shows the wall, with the column of every note that has just sounded lit a little. */
export const SHOW_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uWall;
uniform float uRatio, uColumns, uTonic[${COLUMNS}], uGlow[${COLUMNS}];
out vec4 colour;
void main() {
  vec2 uv = gl_FragCoord.xy / (uRes * uRatio);
  vec3 c = texture(uWall, uv).rgb;
  float x = uv.x * uColumns;
  int k = int(clamp(x, 0., uColumns - 1.));
  float in_ = fract(x), wide = uRes.x / uColumns;
  c *= 1. + uGlow[k] * .34 * sq(sin(in_ * 3.14159)) * vec3(1.15, 1., .8);
  // A line is scored between one note and the next, deeper where the key note begins.
  float edge = (in_ < .5 ? in_ : 1. - in_) * wide;
  int next = in_ < .5 ? k : min(k + 1, int(uColumns) - 1);
  float deep = in_ < .5 && k == 0 ? 0. : in_ >= .5 && k == int(uColumns) - 1 ? 0. : .055 + .11 * uTonic[next];
  float side = in_ < .5 ? 1. : -1.;
  c *= 1. - deep * (1. - smoothstep(.2, 1.3, edge)) + deep * .6 * (1. - smoothstep(.2, 1.2, abs(edge * side - 1.8)));
  colour = vec4(c + (hash(gl_FragCoord.xy) - .5) / 255., 1.);
}
`;

const ROD = /* glsl */ `
${COMMON}
// Its two ends; how thick, how much it is under a hand, how far it swings, and when in its swing.
in vec4 aEnds;
in vec4 aState;
out vec2 vOn;
flat out float vLong;
flat out vec4 vState;
`;

export const ROD_VERT = /* glsl */ `
${ROD}
uniform float uShadow;
void main() {
  vec2 d = aEnds.zw - aEnds.xy;
  vLong = max(length(d), .001);
  vec2 t = d / vLong, n = vec2(-t.y, t.x);
  float pad = aState.x + 16.;
  vOn = vec2(mix(-pad, vLong + pad, position.x * .5 + .5), position.y * pad);
  vState = aState;
  gl_Position = place(aEnds.xy + t * vOn.x + n * vOn.y + CAST * uShadow);
}
`;

export const ROD_FRAG = /* glsl */ `
${COMMON}
uniform float uShadow, uRatio;
in vec2 vOn;
flat in float vLong;
flat in vec4 vState;
out vec4 colour;
void main() {
  float s = clamp(vOn.x / vLong, 0., 1.), r = vState.x;
  // Struck, it bows like a string too stiff to see clearly.
  float bow = vState.z * sin(s * 3.14159) * sin(vState.w);
  vec2 q = vec2(vOn.x - clamp(vOn.x, r, vLong - r), vOn.y - bow);
  float d = length(q) - r;
  // Pins hold it to the wall near its ends.
  vec2 pin = vec2(min(abs(vOn.x - min(16., vLong * .2)), abs(vOn.x - vLong + min(16., vLong * .2))), vOn.y);
  if (uShadow > .5) {
    float dark = 1. - smoothstep(-r, 8., d);
    colour = vec4(vec3(.06, .09, .19), 1.) * dark * .5;
    return;
  }
  float in_ = 1. - smoothstep(-.6, .6, d * 1.);
  float y = clamp(q.y / r, -1., 1.), z = sqrt(max(0., 1. - y * y));
  // Round across, straight along. The sun is above.
  float lit = max(0., -y * .78 + z * .5);
  vec3 c = mix(vec3(.20, .115, .06), vec3(.80, .55, .25), lit);
  c += vec3(1., .86, .58) * .85 * exp(-sq((y + .50) / .16)) ;
  c += vec3(.38, .50, .72) * .30 * exp(-sq((y - .62) / .22));
  c *= .95 + .1 * hash(vec2(floor(vOn.x * .7), 3.));
  float cap = 1. - smoothstep(2.1, 3.1, length(pin));
  c = mix(c, vec3(.30, .18, .09) + vec3(.9, .75, .5) * exp(-sq(length(pin - vec2(-.8, -1.)) / 1.1)), cap * .8);
  c += vec3(1., .85, .55) * vState.y * .3;
  colour = vec4(c, 1.) * in_;
}
`;

const BEAD = /* glsl */ `
// Where it is, how big, and how much of it is there.
in vec4 aPlace;
// Its colour, and what it is made of: 0 wood, 1 glass, 2 metal, 3 the mouth a stream comes from.
in vec4 aLook;
out vec2 vOn;
flat out vec4 vPlace, vLook;
`;

export const BEAD_VERT = /* glsl */ `
${COMMON}
${BEAD}
uniform float uShadow;
void main() {
  vOn = position.xy * 2.1;
  vPlace = aPlace;
  vLook = aLook;
  gl_Position = place(aPlace.xy + vOn * aPlace.z + CAST * uShadow);
}
`;

export const BEAD_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uWall;
uniform float uShadow, uRatio;
in vec2 vOn;
flat in vec4 vPlace, vLook;
out vec4 colour;

// The room as a shiny thing sees it: a window high on the left, blue walls, a dark floor.
vec3 around(vec3 d) {
  vec3 c = mix(vec3(.10, .13, .22), vec3(.46, .56, .74), smoothstep(-.7, .8, -d.y));
  c = mix(c, vec3(.07, .07, .11), smoothstep(.15, .6, d.y) * .75);
  vec2 w = abs(vec2(d.x + .50, d.y + .56));
  float pane = (1. - smoothstep(.20, .25, w.x)) * (1. - smoothstep(.22, .27, w.y)) * smoothstep(.015, .035, w.x);
  return c + vec3(1.25, 1.08, .80) * pane;
}
void main() {
  vec2 p = vOn;
  float r = vPlace.z, kind = vLook.w, d = length(p), fine = 1.2 / r;
  vec3 tint = vLook.rgb;
  if (kind > 2.5) {
    // A short brass tube seen end on, ringed in its stream's colour.
    if (uShadow > .5) { colour = vec4(.05, .08, .18, 1.) * (1. - smoothstep(.55, 1.5, d)) * .55 * vPlace.w; return; }
    float a = atan(p.y, p.x);
    float ring = smoothstep(.62 - fine, .62 + fine, d) * (1. - smoothstep(1.28 - fine, 1.28 + fine, d));
    float across = (d - .95) / .33;
    float face = dot(normalize(p + 1e-4), vec2(-.64, -.77));
    vec3 brass = mix(vec3(.26, .15, .07), vec3(.86, .62, .31), .5 + .5 * face * sign(across) * smoothstep(0., .6, abs(across)));
    brass += vec3(1., .85, .6) * .55 * pow(max(0., face * -sign(.2 - across)), 6.);
    float band = 1. - smoothstep(.07, .07 + fine, abs(d - .95));
    vec3 c = mix(brass, tint * (.75 + .35 * face), band);
    float hole = 1. - smoothstep(.62 - fine, .62 + fine, d);
    c = mix(c, vec3(.06, .06, .10) + .12 * max(0., -face) * d, hole);
    colour = vec4(c, 1.) * max(ring, hole) * vPlace.w;
    return;
  }
  if (uShadow > .5) {
    float dark = 1. - smoothstep(.35, 1.75, d);
    if (kind > .5 && kind < 1.5) {
      // Glass gathers the sun into its own shadow.
      float edge = dark * .42;
      float spot = exp(-sq(length(p - vec2(.16, .2)) / .40)) + .35 * exp(-sq((length(p - vec2(.1, .12)) - .62) / .16));
      vec3 through = mix(vec3(1.), tint, .75) * WARM;
      colour = vec4(vec3(.05, .08, .18) * edge + through * spot * .52, edge) * vPlace.w;
    } else colour = vec4(vec3(.05, .08, .18), 1.) * dark * .58 * vPlace.w;
    return;
  }
  float in_ = 1. - smoothstep(1. - fine, 1. + fine * .4, d);
  if (in_ <= 0.) discard;
  vec3 n = vec3(p, sqrt(max(0., 1. - min(1., d * d))));
  vec3 sun = vec3(SUN.xy, SUN.z);
  float lit = max(0., dot(n, sun));
  vec3 mirror = reflect(vec3(0., 0., -1.), n);
  float rim = pow(1. - n.z, 3.);
  vec3 c;
  if (kind < .5) {
    // Walnut, turned and waxed.
    vec2 g = vec2(p.x * .9 + p.y * .35, p.y - p.x * .25);
    float ring = .5 + .5 * sin(g.y * 11. + 2.2 * sin(g.x * 2.4) + 1.3 * hash(floor(vLook.rg * 90.)) * 6.);
    vec3 wood = mix(vec3(.30, .155, .075), vec3(.58, .35, .18), ring * .7 + .15);
    c = wood * (vec3(.36, .42, .56) + vec3(1.25, 1.05, .75) * lit);
    c += vec3(1., .92, .8) * .42 * pow(max(0., dot(mirror, sun)), 26.) + rim * vec3(.16, .20, .30);
    float bore = 1. - smoothstep(.20, .20 + fine * 1.4, length((p - vec2(.06, .08)) * vec2(1., 1.1)));
    c = mix(c, vec3(.07, .04, .03), bore * .92);
  } else if (kind < 1.5) {
    // Seen through, the wall behind is upside down and gathered in.
    vec2 from = vPlace.xy + CAST * .4 - p * r * (1.4 + 2.2 * d * d);
    vec3 behind = texture(uWall, vec2(from.x / uRes.x, 1. - from.y / uRes.y)).rgb;
    float thick = n.z;
    vec3 body = pow(max(tint, vec3(.03)), vec3(.35 + 1.15 * thick));
    c = behind * 1.55 * body;
    // Light comes in at the top left and pools at the far side.
    c += tint * WARM * .95 * pow(max(0., dot(normalize(vec3(p, .35)), normalize(vec3(-SUN.xy, .30)))), 5.) * smoothstep(.1, .85, d);
    c *= 1. - .55 * smoothstep(.72, 1., d);
    c += around(mirror) * (.06 + .55 * rim);
    c += vec3(1., .97, .9) * 1.1 * smoothstep(.955, .985, dot(mirror, sun));
  } else {
    c = around(mirror) * vec3(1.02, .97, .90);
    c *= .72 + .42 * lit;
    c += vec3(1., .95, .85) * .9 * pow(max(0., dot(mirror, sun)), 60.);
    c = mix(c, vec3(.42, .52, .70), rim * .45);
  }
  colour = vec4(c, 1.) * in_ * vPlace.w;
}
`;
