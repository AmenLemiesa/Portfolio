/*
 * hero3d.js : AMEN LEMIESA // MONOLITH
 * Interactive 3D hero for the portfolio. Drop-in, no build step.
 *
 *   <div id="hero3d" data-hero3d
 *        data-model="assets/3d/monolith.glb"
 *        data-model-fallback="assets/3d/monolith-plain.glb"
 *        data-poster="assets/3d/poster.webp"></div>
 *   <script type="importmap">{ "imports": {
 *     "three": "https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js",
 *     "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/" } }</script>
 *   <script type="module" src="js/hero3d.js"></script>
 *
 * Options (data attributes):
 *   data-mobile="poster" (default) shows the poster on phones, "3d" runs the scene there too
 *   data-autostart="false" waits for hero.replay() instead of playing the intro on load
 *   data-opening="true" arrives with the five-second opening instead of the letters flying in
 *   data-avoid=".controls" keeps the logo and its plinth above these elements (a selector)
 *
 * How it stays crisp: the neon lines are exact shapes with smoothed edges, not model triangles
 * (readLines, LINE_VS/FS), and when the visitor zooms in, the canvas redraws just the part on
 * screen at full detail (setCrop).
 *
 * API: window.hero3d.replay(), .toggle(letterName), .ready (Promise)
 * Fires "hero3d:ready" and "hero3d:fallback" events on the container, and "hero3d:settling" when the
 * opening is about to land (time to show the page's buttons).
 */

const CSS = `
.h3d{position:relative;overflow:hidden;background:#000;isolation:isolate}
.h3d>canvas,.h3d>.h3d-poster{position:absolute;inset:0;width:100%;height:100%;display:block}
.h3d>.h3d-poster{object-fit:cover;object-position:50% 55%;transition:opacity .9s ease}
.h3d>canvas{opacity:0;transition:opacity .9s ease;touch-action:pan-y pinch-zoom}
.h3d.h3d-live>canvas{opacity:1}
.h3d.h3d-opening>canvas{transition:opacity .35s ease}
.h3d.h3d-live>.h3d-poster{opacity:0;pointer-events:none}
.h3d.h3d-hover>canvas{cursor:pointer}
@media (prefers-reduced-motion:reduce){.h3d>canvas,.h3d>.h3d-poster{transition:none}}
`;

const ORDER = ["A", "M", "E", "N", "L", "E1", "M1", "I", "E2", "S", "A1"];
const MAIZE = 0xffcb05;

function injectCSS() {
  if (document.getElementById("h3d-css")) return;
  const s = document.createElement("style");
  s.id = "h3d-css";
  s.textContent = CSS;
  document.head.appendChild(s);
}

function webglOK() {
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl2");
  } catch (e) {
    return false;
  }
}

// small seeded RNG so every visit explodes the same way
function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeInOut = (t) => t * t * (3 - 2 * t);
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));

// ------------------------------------------------------------ camera helpers (pure, so they can be tested outside a browser)
// Put the camera `dist` from the target along `dir`, turned by `yaw` about the vertical and tilted by `pitch`.
export function aimCamera(camera, target, dir, up, dist, yaw, pitch, lookX, lookY, tmp) {
  tmp.copy(dir).applyAxisAngle(up, yaw);
  tmp.y += pitch;
  tmp.normalize().multiplyScalar(dist);
  camera.position.copy(target).add(tmp);
  camera.lookAt(target.x + lookX, target.y + lookY, target.z);
  camera.updateMatrixWorld();
}

// The camera sees the logo from the left, so perspective alone leaves the name a little left of
// center. Slide the lens sideways (like a tilt-shift lens) until the name's left and right edges
// are the same distance from the sides of the screen. The view direction does not change.
export function centerName(camera, points, tmp) {
  camera.filmOffset = 0;
  camera.updateProjectionMatrix();
  let lo = Infinity, hi = -Infinity;
  for (const p of points) {
    tmp.copy(p).project(camera);
    if (tmp.x < lo) lo = tmp.x;
    if (tmp.x > hi) hi = tmp.x;
  }
  const c = (lo + hi) / 2;
  camera.filmOffset = c * camera.aspect * Math.tan((camera.fov * Math.PI) / 360) * camera.getFilmWidth();
  camera.updateProjectionMatrix();
  return c;
}

// 26 directions around a ball, used to test whether a whole letter is out of view
const BALL = [];
for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) {
  if (x || y || z) { const l = Math.hypot(x, y, z); BALL.push([x / l, y / l, z / l]); }
}

// True when a ball (a letter at any spin) is completely outside the picture: past one edge of
// the screen, or behind the camera.
export function ballOutOfView(camera, cx, cy, cz, r, tmp) {
  let behind = 0, left = 0, right = 0, below = 0, above = 0;
  for (const d of BALL) {
    tmp.set(cx + d[0] * r, cy + d[1] * r, cz + d[2] * r).applyMatrix4(camera.matrixWorldInverse);
    if (tmp.z > -camera.near) { behind++; continue; }
    tmp.applyMatrix4(camera.projectionMatrix);
    if (tmp.x < -1) left++;
    if (tmp.x > 1) right++;
    if (tmp.y < -1) below++;
    if (tmp.y > 1) above++;
  }
  const n = BALL.length;
  if (behind) return behind === n;
  return left === n || right === n || below === n || above === n;
}

// How far along `dir` a letter has to start so that neither it nor its reflection in the floor
// (the plane y = floorY) can be seen.
export function offscreenDistance(camera, center, r, dir, floorY, tmp) {
  const out = (t) => {
    const x = center.x + dir.x * t, y = center.y + dir.y * t, z = center.z + dir.z * t;
    return ballOutOfView(camera, x, y, z, r, tmp) && ballOutOfView(camera, x, 2 * floorY - y, z, r, tmp);
  };
  for (let t = 0; t < 60; t += 1) {
    if (!out(t)) continue;
    for (let u = Math.max(0, t - 1); u < t; u += 0.1) if (out(u)) return u; // refine to a tenth
    return t;
  }
  return 60;
}

// ------------------------------------------------------------ crisp lines
// The neon lines are far brighter than white. Ordinary anti-aliasing averages that brightness and
// only then squeezes it to what a screen can show, so a pixel barely touched by a line still comes
// out white and the edges turn into stairs. So everything is drawn already squeezed into 0..1
// (SQUEEZE), smoothed there, and opened up again at the very end (UNSQUEEZE).
// uRaw = 1 leaves the light as it is, for the small picture that the glow is made from.
const SQUEEZE = `uniform float uRaw; vec3 squeeze(vec3 c){ return c / (1.0 + max(c.r, max(c.g, c.b)) * (1.0 - uRaw)); }\n`;
const UNSQUEEZE = `vec3 unsqueeze(vec3 c){ return c / max(1.0 - max(c.r, max(c.g, c.b)), 0.08); }\n`;

// The model holds each line as a thin strip of triangles. Read the strips back as plain segments
// (two ends, a width and the way the strip faces) so they can be drawn as exact shapes.
// `boxes` is for lines modelled as little boxes instead of flat strips.
export function readLines(geometry, boxes = false) {
  const pos = geometry.attributes.position, idx = geometry.index;
  const P = (i) => [pos.getX(i), pos.getY(i), pos.getZ(i)];
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  // group triangles into pieces: a strip is flat, so its triangles share an edge and face the same
  // way; a box only needs a shared edge
  const n = idx ? idx.count : pos.count, at = (k) => (idx ? idx.getX(k) : k);
  const all = [];
  for (let k = 0; k < n; k += 3) all.push([at(k), at(k + 1), at(k + 2)]);
  const facing = all.map(([a, b, c]) => {
    const u = sub(P(b), P(a)), v = sub(P(c), P(a));
    const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...f) || 1;
    return f.map((x) => x / l);
  });
  const parent = all.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
  const shared = new Map();
  const names = new Map(), name = (i) => { const k = P(i).join(); if (!names.has(k)) names.set(k, names.size); return names.get(k); };
  const edge = (a, b) => { a = name(a); b = name(b); return a < b ? a + "," + b : b + "," + a; };
  all.forEach((t, i) => {
    for (let e = 0; e < 3; e++) {
      const k = edge(t[e], t[(e + 1) % 3]);
      for (const j of shared.get(k) || []) if (boxes || dot(facing[i], facing[j]) > 0.99) parent[find(i)] = find(j);
      shared.set(k, [...(shared.get(k) || []), i]);
    }
  });
  const pieces = new Map();
  all.forEach((t, i) => { const root = find(i); pieces.set(root, [...(pieces.get(root) || []), t]); });
  const out = [];
  for (const tris of pieces.values()) {
    if (tris.length < 2) continue; // the small corner triangles: the round line ends cover those
    const ids = [...new Set(tris.flat())];
    let axis, normal;
    if (boxes) {
      const lo = [0, 1, 2].map((c) => Math.min(...ids.map((i) => P(i)[c])));
      const hi = [0, 1, 2].map((c) => Math.max(...ids.map((i) => P(i)[c])));
      const size = sub(hi, lo), c = size.indexOf(Math.max(...size));
      axis = [0, 1, 2].map((d) => (d === c ? 1 : 0));
      normal = [0, 0, 0]; // seen from every side
    } else {
      // the strip runs along its longest outer edge (an edge that belongs to one triangle only)
      const edges = new Map();
      for (const t of tris) for (let e = 0; e < 3; e++) {
        const a = t[e], b = t[(e + 1) % 3], k = edge(a, b);
        edges.set(k, edges.has(k) ? null : [a, b]);
      }
      let best = 0;
      for (const e of edges.values()) {
        if (!e) continue;
        const d = sub(P(e[1]), P(e[0])), l = Math.hypot(...d);
        if (l > best) { best = l; axis = d.map((x) => x / l); }
      }
      normal = facing[all.indexOf(tris[0])];
    }
    // The strip has two long sides. At sharp corners one of them runs past the tip and the other
    // stops short; the side on the letter's true outline (nearer the middle of its thickness) ends
    // exactly at the tip, so take the ends from that one and step half a width in from it.
    const o0 = P(ids[0]);
    const off = ids.map((i) => { const d = sub(P(i), o0), t = dot(d, axis); return d.map((x, c) => x - axis[c] * t); });
    const far = off.reduce((m, d) => (Math.hypot(...d) > Math.hypot(...m) ? d : m), [0, 0, 0]);
    const width = Math.hypot(...far) || 1e-4;
    const side = off.map((d) => dot(d, far) / (width * width)); // 0 on one long side, 1 on the other
    const depth = (pick) => { const own = ids.filter((_, k) => pick(side[k])); return own.reduce((t, i) => t + Math.abs(pos.getZ(i)), 0) / own.length; };
    const z0 = depth((x) => x < 0.5), z1 = depth((x) => x >= 0.5);
    const use = Math.abs(z0 - z1) < 1e-4 ? () => true : z0 < z1 ? (x) => x < 0.5 : (x) => x >= 0.5;
    const along = ids.map((i) => dot(sub(P(i), o0), axis));
    // the ends of the other side: corners of the flat face, which neighboring strips share
    const rim = ids.filter((_, k) => !use(side[k])).sort((i, j) => along[ids.indexOf(i)] - along[ids.indexOf(j)]);
    const reach = along.filter((_, k) => use(side[k]));
    const point = (t) => o0.map((x, c) => x + axis[c] * t + far[c] * 0.5);
    out.push({ a: point(Math.min(...reach)), b: point(Math.max(...reach)), width, normal, axis, rim: rim.length ? [rim[0], rim[rim.length - 1]] : [] });
  }
  // Join neighbors: both lines end where their middles cross. At needle-sharp corners carry on to
  // the very tip instead, as the strips do.
  const corners = new Map(), joints = [];
  for (const l of out) (l.rim || []).forEach((i, e) => { const k = name(i); corners.set(k, [...(corners.get(k) || []), { l, end: e ? "b" : "a", rim: P(i) }]); });
  const join = (m, n) => {
    const pair = [m, n], d = sub(n.l[n.end], m.l[m.end]), c = dot(m.l.axis, n.l.axis), det = 1 - c * c;
    if (det < 1e-4) return;
    m.done = n.done = true;
    const dm = dot(d, m.l.axis), dn = dot(d, n.l.axis), tm = (dm - c * dn) / det, tn = (c * dm - dn) / det;
    let joint = m.l.a.map((_, k) => (m.l[m.end][k] + m.l.axis[k] * tm + n.l[n.end][k] + n.l.axis[k] * tn) / 2);
    const out1 = m.end === "b" ? m.l.axis : m.l.axis.map((x) => -x), out2 = n.end === "b" ? n.l.axis : n.l.axis.map((x) => -x);
    if (dot(out1, out2) > 0.8) {
      const tip = dot(sub(pair[0].rim, joint), out1) > 0 ? pair[0].rim : joint.map((x, k) => 2 * x - pair[0].rim[k]);
      joint = tip.map((x, k) => (k === 2 ? joint[2] : x));
    }
    m.l[m.end] = joint; n.l[n.end] = joint;
    // the two walls that meet here, and whether the corner points outward
    const wall = (l) => { const w = [l.normal[0], l.normal[1], 0], k = Math.hypot(...w) || 1; return w.map((x) => x / k); };
    joints.push({ at: joint, walls: [wall(m.l), wall(n.l)], outward: dot(wall(n.l), out1) > 0, sharp: dot(out1, out2) > 0.8 });
  };
  for (const pair of corners.values()) if (pair.length === 2) join(...pair);
  // where the model has a sliver between two lines they share no corner: join ends that nearly touch
  const sizes = out.map((l) => l.width).sort((x, y) => x - y), width = sizes[out.length >> 1];
  const loose = [...corners.values()].flat().filter((c) => !c.done);
  for (const m of loose) for (const n of loose) {
    if (m.done || n.done || m.l === n.l) continue;
    if (Math.hypot(...sub(m.l[m.end], n.l[n.end])) < width * 4) join(m, n);
  }
  // The short lines from front to back follow the edge between two walls. They are drawn while
  // that edge faces the camera; in an inner corner, only while both walls do.
  for (const l of out) if (l.rim && !l.rim.length && joints.length) {
    const gap = (j, e) => Math.hypot(...sub(j.at, l[e]));
    const near = (e) => joints.reduce((best, j) => (gap(j, e) < gap(best, e) ? j : best));
    const j = near("a");
    [l.normal, l.normal2] = j.walls;
    l.inner = !j.outward;
    if (j.sharp && j.outward) { l.b = near("b").at; l.a = j.at; }
  }
  // one even width: around sharp corners the model's strips get wider or pinch to nothing
  if (!boxes) out.forEach((l) => (l.width = width));
  return out;
}

const LINE_VS = /* glsl */`
  uniform vec2 uRes; uniform float uScale;
  attribute vec3 aA; attribute vec3 aB; attribute vec3 aN; attribute vec4 aM; attribute float aW;
  varying vec2 vP; varying vec2 vA; varying vec2 vB; varying vec2 vR; varying float vFace; varying float vX; varying vec4 vEnds; varying vec2 vDeep;
  void main(){
    vec3 a = (modelViewMatrix * vec4(aA, 1.0)).xyz, b = (modelViewMatrix * vec4(aB, 1.0)).xyz;
    vec3 ray = normalize((a + b) * 0.5);
    float flat_ = dot(aN, aN);
    float f1 = dot(normalize(normalMatrix * aN), -ray), f2 = dot(normalize(normalMatrix * aM.xyz), -ray);
    float facing = flat_ < 0.5 ? 1.0 : aM.w > 0.5 ? min(f1, f2) : dot(normalize(normalMatrix * (aN + aM.xyz)), -ray);
    vFace = smoothstep(0.02, 0.12, facing); // strips turning away from the camera fade instead of breaking into dots
    float near = -0.11;
    if (vFace <= 0.0 || (a.z > near && b.z > near)) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; }
    if (a.z > near) a = mix(b, a, (b.z - near) / (b.z - a.z));
    if (b.z > near) b = mix(a, b, (a.z - near) / (a.z - b.z));
    // pull the line a hair toward the camera (along the view ray, so it does not move on screen)
    // to keep it on top of the surface that it lies on
    a *= 1.0 - 0.03 / length(a); b *= 1.0 - 0.03 / length(b);
    vec4 ca = projectionMatrix * vec4(a, 1.0), cb = projectionMatrix * vec4(b, 1.0);
    vec3 na = ca.xyz / ca.w, nb = cb.xyz / cb.w;
    vec2 pa = (na.xy * 0.5 + 0.5) * uRes, pb = (nb.xy * 0.5 + 0.5) * uRes;
    float px = 0.22 * uScale * aW * (flat_ < 0.5 ? 1.0 : mix(0.6, 1.0, smoothstep(0.1, 0.6, facing))) * projectionMatrix[1][1] * uRes.y;
    vec2 radius = px / vec2(ca.w, cb.w);
    vec2 d = pb - pa; float len = length(d);
    d = len > 1e-4 ? d / len : vec2(1.0, 0.0);
    float pad = max(max(radius.x, radius.y), 0.5) + 1.5;
    bool second = position.x > 0.0;
    vec2 p = (second ? pb + d * pad : pa - d * pad) + vec2(-d.y, d.x) * position.y * pad;
    vP = p; vA = pa; vB = pb; vR = radius;
    vEnds = vec4((modelMatrix * vec4(aA, 1.0)).xy, (modelMatrix * vec4(aB, 1.0)).xy); vDeep = vec2(ca.w, cb.w);
    vX = second ? vEnds.z : vEnds.x;
    // depth of this very corner, not of the line's end: the mirror's slanted near plane makes depth
    // change across the width of a line, and half of it would sink into the letter
    vec2 ndc = p / uRes * 2.0 - 1.0;
    float w = second ? cb.w : ca.w;
    vec3 v = vec3((ndc.x + projectionMatrix[2][0]) * w / projectionMatrix[0][0], (ndc.y + projectionMatrix[2][1]) * w / projectionMatrix[1][1], -w);
    float z = projectionMatrix[0][2] * v.x + projectionMatrix[1][2] * v.y + projectionMatrix[2][2] * v.z + projectionMatrix[3][2];
    gl_Position = vec4(ndc, clamp(z / w, -1.0, 1.0), 1.0);
  }`;
const LINE_FS = /* glsl */`
  uniform vec3 uColor; uniform float uI; uniform float uAlpha; uniform float uFade;
  uniform float uRise; uniform float uWake; uniform float uDim;
  varying vec2 vP; varying vec2 vA; varying vec2 vB; varying vec2 vR; varying float vFace; varying float vX; varying vec4 vEnds; varying vec2 vDeep;
  ${SQUEEZE}
  void main(){
    vec2 ab = vB - vA, ap = vP - vA;
    float t = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-6), 0.0, 1.0);
    float r = mix(vR.x, vR.y, t);
    float rr = max(r, 0.5); // never thinner than a pixel: thinner lines get fainter instead of breaking up
    float off = length(ap - ab * t);
    // for the glow the edge is a plain ramp, which passes on the same light wherever the line falls
    // between pixels; a smoother edge looks better but would make the glow pulse along the line
    float cover = mix(1.0 - smoothstep(rr - 0.7, rr + 0.7, off), clamp(rr + 0.5 - off, 0.0, 1.0), uRaw) * min(1.0, r / rr);
    float i = uI * mix(1.0, 1.0 - smoothstep(0.25, 1.0, abs(vX - 0.8) / 8.0), uFade);
    // the opening: light climbs the letters (uRise), then runs along the name (uWake)
    vec2 at = mix(vEnds.xy, vEnds.zw, t * vDeep.x / mix(vDeep.y, vDeep.x, t));
    i *= smoothstep(0.0, 0.55, uRise - at.y) * mix(uDim, 1.0, smoothstep(0.0, 2.8, uWake - at.x));
    gl_FragColor = vec4(squeeze(uColor * i), cover * vFace * uAlpha * min(1.0, i * 2.0));
  }`;

const SOFTBOX = /* glsl */`
  uniform vec4 uEnd; uniform vec4 uFront;
  // The lens is so long that a flat face mirrors one single spot of a real lamp and turns plain grey.
  // So the light is laid out along the letters themselves, and every face gets a gradient of its own.
  float sweep(float d, float lead, float tail){ // d: how far the light has already passed this spot
    float a = smoothstep(-lead, lead * 0.35, d), b = max(d, 0.0) / tail;
    return a * (0.8 * exp(-b * b * 5.0) + 0.2 * exp(-b * 1.6));
  }
  vec3 softboxes(vec3 n){
    if (uEnd.w + uFront.w <= 0.0) return vec3(0.0);
    vec3 e = (vec4(-vViewPosition, 0.0) * viewMatrix).xyz, p = cameraPosition + e;
    vec3 N = normalize((vec4(n, 0.0) * viewMatrix).xyz), v = normalize(e);
    float graze = pow(1.0 - clamp(-dot(v, N), 0.0, 1.0), 4.0);
    float stone = smoothstep(-0.004, 0.012, p.y);                      // letters 1, plinth 0
    float left = smoothstep(0.15, 0.6, -N.x), front = smoothstep(0.6, 0.95, N.z), up = smoothstep(0.3, 0.8, N.y);
    float tower = 1.0 - smoothstep(-2.25, -2.0, p.x);                  // the steps, up to the tallest edge
    float deep = clamp((0.17 - p.z) / 0.34, 0.0, 1.0);                 // 0 at the front of a letter, 1 at its back

    // climbing: a slanted highlight slides up the steps, brightest off-centre, over a faint sheen
    float across = exp(-pow((deep - 0.34) / 0.25, 2.0));
    float facet = 0.05 * sin(9.0 * dot(p.xy, N.xy));                   // each step is cut a little differently
    float climb = sweep(uEnd.x - p.y - 0.14 * (deep - 0.5) + facet, 0.2, uEnd.y);
    float tread = mix(0.3, 1.0, smoothstep(0.08, 0.35, N.y));          // sloping tops shine, the upright parts stay back
    float steps = left * tower * mix(0.12, tread, stone) * (climb * mix(0.09, 1.0, across) + 0.085 * uEnd.z * across);

    // crossing: one leaning band runs along the fronts; it only brushes the walls between the letters
    float run = sweep(uFront.x - p.x + uFront.y * p.y, uFront.z, uFront.z * 2.6);
    float fronts = front * mix(0.10, 1.0, stone) * mix(0.55, 1.0, smoothstep(0.0, 0.9, p.y)) * (1.0 + 0.6 * graze);
    float walls = left * (1.0 - tower) * stone * 0.55 * exp(-deep * 3.2) * smoothstep(-0.1, 0.8, p.y);
    float crest = up * (1.0 - left) * stone * 0.8;
    float shelf = up * (1.0 - stone) * 0.16 * exp(-max(abs(p.z) - 0.17, 0.0) * 5.0);

    float l = uEnd.w * steps + uFront.w * run * (fronts + walls + crest + shelf);
    l *= 1.0 + 0.05 * (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5); // no banding in the dark
    return vec3(1.0, 0.985, 0.96) * l;
  }\n`;

export function mount(el, opts = {}) {
  injectCSS();
  el.classList.add("h3d");
  const o = {
    model: el.dataset.model || opts.model || "assets/3d/monolith.glb",
    fallback: el.dataset.modelFallback || opts.fallback || "",
    poster: el.dataset.poster || opts.poster || "",
    mobile: el.dataset.mobile || opts.mobile || "poster",
    autostart: (el.dataset.autostart || "true") !== "false",
    opening: el.dataset.opening === "true",
    avoid: el.dataset.avoid || opts.avoid || "",
  };

  let poster = el.querySelector(".h3d-poster");
  if (!poster && o.poster) {
    poster = document.createElement("img");
    poster.className = "h3d-poster";
    poster.alt = "";
    poster.decoding = "async";
    poster.src = o.poster;
    el.appendChild(poster);
  }

  let resolveReady;
  const api = { ready: new Promise((r) => (resolveReady = r)), replay() {}, toggle() {} };

  const small = matchMedia("(max-width: 768px), (pointer: coarse)").matches;
  const saveData = navigator.connection && navigator.connection.saveData;
  if (!webglOK() || saveData || (small && o.mobile !== "3d")) {
    el.dispatchEvent(new CustomEvent("hero3d:fallback"));
    resolveReady(api);
    return api;
  }

  // lazy: start only when the hero is near the viewport
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) {
      io.disconnect();
      start(el, o, api, resolveReady).catch((err) => {
        console.warn("[hero3d] falling back to poster:", err);
        el.dispatchEvent(new CustomEvent("hero3d:fallback"));
        resolveReady(api);
      });
    }
  }, { rootMargin: "200px" });
  io.observe(el);
  return api;
}

async function start(el, o, api, resolveReady) {
  const [THREE, { GLTFLoader }, { RoomEnvironment }, { Reflector }, { MeshSurfaceSampler }, meshopt] = await Promise.all([
    import("three"),
    import("three/addons/loaders/GLTFLoader.js"),
    import("three/addons/environments/RoomEnvironment.js"),
    import("three/addons/objects/Reflector.js"),
    import("three/addons/math/MeshSurfaceSampler.js"),
    import("three/addons/libs/meshopt_decoder.module.js").catch(() => null), // without it the plain model is used
  ]);
  const fontsIn = document.fonts && document.fonts.ready ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))]) : null;

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ------------------------------------------------------------ renderer
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 1);
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  el.appendChild(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.28;
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(-4, 8, 3);
  scene.add(key);

  const camera = new THREE.PerspectiveCamera(33, 16 / 9, 0.1, 80);
  const TARGET = new THREE.Vector3(0.1, 0.75, -0.3);
  const CAM_DIR = new THREE.Vector3(-2.3, 1.85, 10.1).normalize(); // same view as the Blender poster
  const UP = new THREE.Vector3(0, 1, 0);
  const EXPOSURE = 0.95; // dimmed while scrolling away
  const tmpV = new THREE.Vector3();
  let baseDist = 10.4;

  // ------------------------------------------------------------ model
  const loader = new GLTFLoader();
  let gltf;
  try {
    const { MeshoptDecoder } = meshopt; // (throws when it did not load)
    await MeshoptDecoder.ready;
    loader.setMeshoptDecoder(MeshoptDecoder);
    gltf = await loader.loadAsync(o.model);
  } catch (err) {
    if (!o.fallback) throw err;
    gltf = await new GLTFLoader().loadAsync(o.fallback); // quantized only, no decoder needed
  }
  const root = gltf.scene;
  scene.add(root);

  const byName = (n) => root.getObjectByName(n);

  // every surface writes squeezed light (see SQUEEZE)
  const raw = { value: 0 };
  // the opening's two lights, see SOFTBOX and openLight(). Both strengths at 0 leave the page's own look
  const softbox = { uEnd: { value: new THREE.Vector4(-9, 3, 1, 0) }, uFront: { value: new THREE.Vector4(0, 9, 1, 0) } };
  const squeezed = (m) => {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uRaw = raw;
      const lit = m.isMeshStandardMaterial;
      if (lit) Object.assign(sh.uniforms, softbox);
      sh.fragmentShader = sh.fragmentShader
        .replace("void main() {", SQUEEZE + (lit ? SOFTBOX : "") + "void main() {")
        .replace("#include <tonemapping_fragment>", (lit ? "gl_FragColor.rgb += softboxes(normal);\n" : "") + "gl_FragColor.rgb = squeeze(gl_FragColor.rgb);");
    };
    m.needsUpdate = true;
    return m;
  };
  root.traverse((m) => { if (m.isMesh) squeezed(m.material); });

  // a set of lines that shares one color and brightness
  const quad = new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]);
  const view4 = new THREE.Vector4();
  const open = { rise: { value: 99 }, wake: { value: 99 }, dim: { value: 1 } };
  let zoomNow = 1; // how far the picture being drawn is zoomed in
  function makeLines(lines, color, intensity, { fade = 0, still = false } = {}) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(quad, 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const put = (name, size, get) => g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(lines.flatMap(get)), size));
    put("aA", 3, (l) => l.a); put("aB", 3, (l) => l.b); put("aN", 3, (l) => l.normal); put("aM", 4, (l) => [...(l.normal2 || l.normal), l.inner ? 1 : 0]); put("aW", 1, (l) => [l.width]);
    g.instanceCount = lines.length;
    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, vertexShader: LINE_VS, fragmentShader: LINE_FS,
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) }, uScale: { value: 1 }, uColor: { value: new THREE.Color(color) },
        uI: { value: intensity }, uAlpha: { value: 1 }, uFade: { value: fade }, uRaw: raw, uRise: still ? { value: 99 } : open.rise, uWake: still ? { value: 99 } : open.wake, uDim: open.dim,
      },
    });
    const mesh = new THREE.Mesh(g, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = 3;
    mesh.onBeforeRender = (rend, sc, cam) => {
      // the same line is drawn into the picture, the mirror and the glow, each with its own size;
      // world scale comes from the letters, which grow as they land
      rend.getCurrentViewport(view4);
      mat.uniforms.uRes.value.set(view4.z, view4.w);
      mat.uniforms.uScale.value = mesh.matrixWorld.getMaxScaleOnAxis();
      mat.uniformsNeedUpdate = true;
    };
    return mesh;
  }
  const R = rng(1337);

  // ------------------------------------------------------------ letters
  const letters = [];
  const pickables = [];
  for (const name of ORDER) {
    const g = byName(name);
    if (!g) continue;
    const L = {
      name, g, i: letters.length,
      rest: g.position.clone(), restQ: g.quaternion.clone(), restS: g.scale.clone(),
      jitter: new THREE.Vector3(R() - 0.5, R(), R()), off: new THREE.Vector3(), dir: new THREE.Vector3(), center: new THREE.Vector3(), radius: 1,
      spin: new THREE.Quaternion().setFromEuler(new THREE.Euler((R() - 0.5) * 5, (R() - 0.5) * 5, (R() - 0.5) * 4)),
      drift: new THREE.Vector3((R() - 0.5) * 2.4, 0.4 + R() * 1.4, 1.2 + R() * 2.6),
      driftQ: new THREE.Quaternion().setFromEuler(new THREE.Euler((R() - 0.5) * 1.2, (R() - 0.5) * 1.6, (R() - 0.5) * 0.8)),
      hover: 0, active: 0, activeTarget: 0, face: null, edge: null, edgeBase: 7,
    };
    g.traverse((m) => {
      if (!m.isMesh) return;
      m.material = squeezed(m.material.clone());
      if (m.material.name === "EdgeGlow") {
        L.edgeMesh = m;
        L.edgeBase = m.material.emissiveIntensity || 4;
      } else {
        L.face = m.material;
        L.face.emissive = new THREE.Color(0xffffff);
        L.face.emissiveIntensity = 0;
        m.userData.letter = L;
        pickables.push(m);
      }
      m.userData.letter = L;
      if (!pickables.includes(m)) pickables.push(m); // edges are clickable too
    });
    if (L.edgeMesh) {
      // every letter gets the same line width, whatever the size of its own coordinates
      const own = L.edgeMesh.getWorldScale(new THREE.Vector3()).x;
      const lines = makeLines(readLines(L.edgeMesh.geometry).map((l) => ({ ...l, width: 0.0163 / own })), 0xffffff, L.edgeBase);
      L.edge = lines.material;
      L.edgeMesh.add(lines);
      if (L.face) L.edgeMesh.material = L.face; // what is left of the strip closes the letter's bevel
    }
    letters.push(L);
  }

  // ------------------------------------------------------------ framing data
  // Points on every letter at rest (to center the name) and a ball around each letter (to start
  // it off screen). Each letter drops in from above, leaning outward on its side of the name.
  root.updateMatrixWorld(true);
  const namePts = [];
  const nameBox = new THREE.Box3();
  for (const L of letters) {
    const box = new THREE.Box3();
    L.g.traverse((m) => {
      if (!m.isMesh || m.geometry.isInstancedBufferGeometry) return;
      const a = m.geometry.attributes.position;
      const step = Math.max(1, Math.floor(a.count / 300));
      for (let k = 0; k < a.count; k += step) namePts.push(new THREE.Vector3().fromBufferAttribute(a, k).applyMatrix4(m.matrixWorld));
      box.expandByObject(m);
    });
    box.getCenter(L.center);
    L.radius = box.getSize(new THREE.Vector3()).length() / 2;
    nameBox.union(box);
  }
  const basePts = [];
  ["Plinth", "MaizeStrip", "PlinthTicks"].forEach((n) => { const b = byName(n); b && b.traverse((m) => {
    if (!m.isMesh || m.geometry.isInstancedBufferGeometry) return;
    const a = m.geometry.attributes.position;
    for (let k = 0; k < a.count; k++) basePts.push(new THREE.Vector3().fromBufferAttribute(a, k).applyMatrix4(m.matrixWorld));
  }); });
  const nameMid = (nameBox.min.x + nameBox.max.x) / 2, nameHalf = Math.max(0.01, (nameBox.max.x - nameBox.min.x) / 2);
  for (const L of letters) {
    const side = (L.center.x - nameMid) / nameHalf;
    L.dir.set(side * 0.5 + L.jitter.x * 0.3, 0.9 + L.jitter.y * 0.3, 0.15 + L.jitter.z * 0.35).normalize();
  }

  // fixed pieces
  const strip = byName("MaizeStrip");
  const ticks = byName("PlinthTicks");
  const toLines = (mesh, boxes) => {
    const base = mesh.material;
    const lines = makeLines(readLines(mesh.geometry, boxes), base.emissive, base.emissiveIntensity);
    mesh.add(lines);
    return lines;
  };
  // the model's own strips turn black and the lines shine on top of them
  const dark = squeezed(new THREE.MeshBasicMaterial({ color: 0x000000 }));
  const stripLines = strip && toLines(strip, true);
  if (strip) strip.material = dark;
  const stripMat = stripLines && stripLines.material;
  const stripBase = stripMat ? stripMat.uniforms.uI.value : 3;
  const hudMats = [];
  if (ticks) {
    hudMats.push(toLines(ticks, true).material);
    ticks.material = dark;
  }
  const plinth = byName("Plinth");
  plinth && [...plinth.children, plinth].forEach((m) => {
    if (m.isMesh && m.material.name === "PlinthEdge") { toLines(m, false); m.material = dark; }
  });

  // ------------------------------------------------------------ CAD backdrop
  // The model ships the grid as thin strips for the Blender poster. On screen those are
  // under a pixel wide and shimmer, so the wall draws its own anti-aliased grid instead.
  ["BG_WallGridMinor", "BG_WallGridMajor", "BG_FloorGrid"].forEach((n) => { const o = byName(n); if (o) o.visible = false; });
  const WORLD_VS = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
  // The wall: anti-aliased grid, a faint backlight behind the logo, a warm band that rides
  // along with each lidar scan, and a soft pool of light that follows the cursor.
  const wallMat = new THREE.ShaderMaterial({
    uniforms: {
      uOn: { value: 0 }, uMinor: { value: 0.06 }, uMajor: { value: 0.16 }, uBack: { value: 0.03 },
      uScan: { value: -50 }, uScanOn: { value: 0 },
      uPtr: { value: new THREE.Vector2(0, 0.6) }, uPtrOn: { value: 0 }, uRaw: raw,
    },
    vertexShader: WORLD_VS,
    fragmentShader: /* glsl */`
      uniform float uOn; uniform float uMinor; uniform float uMajor; uniform float uBack;
      uniform float uScan; uniform float uScanOn; uniform vec2 uPtr; uniform float uPtrOn;
      varying vec3 vW;
      ${SQUEEZE}
      float grid(vec2 p, float step, float px, out float density){
        vec2 g = p / step; vec2 fw = max(fwidth(g), vec2(1e-5));
        vec2 a = abs(fract(g - 0.5) - 0.5) / fw;
        density = max(fw.x, fw.y);
        return 1.0 - clamp(min(a.x, a.y) / px, 0.0, 1.0);
      }
      void main(){
        vec2 p = vW.xy;
        float d = length(vec2((p.x - 0.8) / 9.0, (p.y - 0.6) / 4.4));
        float f = 1.0 - smoothstep(0.25, 1.0, d);
        float dn, dj;
        float mn = grid(p, 0.25, 0.9, dn) * (1.0 - smoothstep(0.08, 0.2, dn)); // drop the fine grid where it gets too dense
        float mj = grid(p, 1.0, 1.2, dj);
        float line = max(mn * uMinor, mj * uMajor);
        // cursor: lines brighten in a soft pool around where the pointer meets the wall
        vec2 dp = (p - uPtr) / vec2(1.6, 1.2);
        float pool = exp(-dot(dp, dp)) * uPtrOn;
        vec3 col = vec3(line) * f * (1.0 + pool * 2.6);
        // backlight: a dim glow behind the letters so they read against the wall
        float bd = length(vec2((p.x - 0.6) / 6.0, (p.y - 0.7) / 2.4));
        col += vec3(1.0, 0.97, 0.92) * uBack * (1.0 - smoothstep(0.25, 1.0, bd));
        // scan band: maize light travelling along x with the lidar sweep
        float bx = (p.x - uScan) * 1.5; float band = exp(-bx * bx) * uScanOn;
        col += vec3(1.0, 0.6, 0.0) * band * (max(mn, mj) * 0.55 + 0.012) * f;
        gl_FragColor = vec4(squeeze(col * uOn), 1.0);
      }`,
  });
  const wall = byName("BG_Wall");
  wall && wall.traverse((m) => { if (m.isMesh) m.material = wallMat; });
  const wallBox = new THREE.Box3();
  if (wall) { wall.updateWorldMatrix(true, false); wallBox.setFromObject(wall); }
  const wallPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), wallBox.isEmpty() ? 5 : -wallBox.max.z);
  const ptrHit = new THREE.Vector3(), ptrTarget = new THREE.Vector2(0, 0.6);

  // horizon: a thin line of light where the wall meets the floor, fading toward both ends
  const horizon = byName("BG_Horizon");
  if (horizon) horizon.visible = false;
  const horizonLine = makeLines([{ a: [-9, -0.118, -4.98], b: [11, -0.118, -4.98], width: 0.014, normal: [0, 0, 0] }], 0xffffff, 0, { fade: 1, still: true });
  const horizonMat = horizonLine.material;
  horizonLine.renderOrder = 1;
  scene.add(horizonLine);

  // ------------------------------------------------------------ reflective floor (replaces the baked Ground mesh)
  const groundMesh = byName("Ground");
  let aoTex = null;
  groundMesh && groundMesh.traverse((m) => { if (m.isMesh && m.material.aoMap) aoTex = m.material.aoMap; });
  if (groundMesh) groundMesh.visible = false;
  if (!aoTex) {
    aoTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    aoTex.needsUpdate = true;
  }
  const FloorShader = {
    name: "MonolithFloor",
    uniforms: {
      color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
      tAO: { value: aoTex }, uScan: { value: -50 }, uOn: { value: 0 }, uRaw: { value: 0 },
    },
    vertexShader: /* glsl */`
      uniform mat4 textureMatrix;
      varying vec4 vUv; varying vec2 vUv2; varying vec3 vWorld;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main(){
        vUv = textureMatrix * vec4(position, 1.0);
        vUv2 = uv;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse; uniform sampler2D tAO; uniform float uScan; uniform float uOn;
      varying vec4 vUv; varying vec2 vUv2; varying vec3 vWorld;
      #include <logdepthbuf_pars_fragment>
      ${SQUEEZE}
      void main(){
        #include <logdepthbuf_fragment>
        vec2 uvp = vUv.xy / vUv.w;
        // one clean sample: averaging a few offset ones showed up as double outlines
        vec3 r = texture2D(tDiffuse, uvp).rgb;
        // (the mirror holds squeezed light, which also keeps the name brighter than its reflection)
        vec2 p = vWorld.xz;
        float d = length((p - vec2(0.0, -0.3)) * vec2(0.62, 1.0));
        float fade = smoothstep(6.8, 0.8, d);
        float ao = texture2D(tAO, vec2(vUv2.x, 1.0 - vUv2.y)).r;
        vec2 gp = p;
        vec2 gw = fwidth(gp);
        vec2 gg = abs(fract(gp - 0.5) - 0.5) / max(gw, vec2(1e-4));
        float line = 1.0 - min(min(gg.x, gg.y), 1.0);
        float sx0 = (p.x - uScan) * 2.6; float scan = exp(-sx0 * sx0);
        vec3 col = r * 0.46 * fade;
        float gd = length(vec2((p.x - 0.8) / 9.0, (-p.y - 5.0) / 6.0)) + 0.12;
        float behind = smoothstep(-0.9, -1.2, p.y) * smoothstep(-4.9, -4.8, p.y); // the horizon marks the far edge itself
        col += vec3(1.0) * line * 0.16 * (1.0 - smoothstep(0.25, 1.0, gd)) * behind * uOn;
        col += vec3(1.0, 0.62, 0.0) * scan * (0.08 + line * 0.9) * fade;
        col *= mix(0.12, 1.0, ao);
        gl_FragColor = vec4(squeeze(col), 1.0);
      }`,
  };
  const floorGeo = new THREE.PlaneGeometry(14, 14);
  const floor = new Reflector(floorGeo, { clipBias: 0.003, textureWidth: 512, textureHeight: 512, shader: FloorShader });
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.131, -0.3);
  floor.getRenderTarget().resolveDepthBuffer = false;
  scene.add(floor);
  // The mirror draws the scene flipped left to right, so the sideways lens shift from centerName()
  // has to flip too. Otherwise the mirror picture stops short of one side of the screen and its
  // last pixels smear into long horizontal lines there.
  const drawMirror = floor.onBeforeRender;
  floor.onBeforeRender = function (r, s, cam) {
    const e = cam.projectionMatrix.elements;
    e[8] = -e[8];
    drawMirror.call(this, r, s, cam);
    e[8] = -e[8];
  };

  // ------------------------------------------------------------ lidar point cloud on every letter
  const pointMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uScan: { value: -50 }, uSize: { value: 18 }, uPixel: { value: 1 }, uRaw: raw },
    vertexShader: /* glsl */`
      uniform float uScan; uniform float uSize; uniform float uPixel;
      attribute float aRand; varying float vI; varying float vHead;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float d = uScan - wp.x;
        float head = exp(-d * d * 28.0);
        float trail = d > 0.0 ? exp(-d * 1.7) : 0.0;
        vI = head * 1.0 + trail * 0.3 * (0.4 + aRand);
        vHead = head;
        vec4 mv = viewMatrix * wp;
        gl_PointSize = uSize * uPixel * (0.5 + aRand * 0.8) * (1.0 + head * 1.4) / -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying float vI; varying float vHead;
      ${SQUEEZE}
      void main(){
        float a = smoothstep(0.5, 0.05, length(gl_PointCoord - 0.5));
        vec3 col = mix(vec3(1.0), vec3(1.0, 0.72, 0.02), clamp(vHead, 0.0, 1.0));
        gl_FragColor = vec4(squeeze(col * vI * a), 1.0);
      }`,
  });

  const ptsPer = matchMedia("(pointer: coarse)").matches ? 900 : 2400;
  const pos = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (const L of letters) {
    const faceMesh = pickables.find((m) => m.userData.letter === L && m.material === L.face);
    if (!faceMesh) continue;
    const sampler = new MeshSurfaceSampler(faceMesh).build();
    const arr = new Float32Array(ptsPer * 3), rnd = new Float32Array(ptsPer);
    for (let k = 0; k < ptsPer; k++) {
      sampler.sample(pos, nrm);
      pos.addScaledVector(nrm, 0.006);
      arr.set([pos.x, pos.y, pos.z], k * 3);
      rnd[k] = Math.random();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
    geo.setAttribute("aRand", new THREE.BufferAttribute(rnd, 1));
    const pts = new THREE.Points(geo, pointMat);
    pts.frustumCulled = false;
    pts.onBeforeRender = (rend) => {
      rend.getCurrentViewport(view4);
      pointMat.uniforms.uPixel.value = (view4.w / 900) * zoomNow;
      pointMat.uniformsNeedUpdate = true;
    };
    pts.renderOrder = 5;
    faceMesh.parent.add(pts);
  }

  // scanning light sheet
  const sheetMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uAlpha: { value: 0 }, uRaw: { value: 0 } }, // always squeezed: the sheet itself does not glow
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uAlpha; varying vec2 vUv; ${SQUEEZE}
      void main(){ float v = smoothstep(0.0,0.25,vUv.y) * smoothstep(1.0,0.55,vUv.y) * smoothstep(0.0,0.3,vUv.x) * smoothstep(1.0,0.7,vUv.x);
      gl_FragColor = vec4(squeeze(vec3(1.0,0.66,0.02) * v * uAlpha * 1.6), 1.0); }`,
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.4), sheetMat);
  sheet.rotation.y = Math.PI / 2;
  sheet.position.set(-50, 1.0, -0.1);
  sheet.scale.set(1, 1, 1);
  scene.add(sheet);
  const sheetLine = makeLines([{ a: [0, -1.2, 0], b: [0, 1.2, 0], width: 0.012, normal: [0, 0, 0] }], MAIZE, 6, { still: true });
  sheetLine.material.uniforms.uAlpha.value = 0;
  sheetLine.position.copy(sheet.position);
  scene.add(sheetLine);

  // ------------------------------------------------------------ picture + glow
  // picture: the scene with smoothed edges, at the screen's own resolution
  // glow:    the bright parts of a small copy of the scene, blurred in halving steps and added back.
  //          It is always made from the whole view at one size, so it looks the same on every
  //          screen and at every zoom.
  const HALF = { type: THREE.HalfFloatType, depthBuffer: false };
  const picture = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4, resolveDepthBuffer: false });
  const small = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const GLOW = [0.5, 0.62, 0.42, 0.2, 0.07, 0.03]; // how much each step adds, tight to wide
  const down = GLOW.map(() => new THREE.WebGLRenderTarget(1, 1, HALF));
  const up = GLOW.map(() => new THREE.WebGLRenderTarget(1, 1, HALF));
  const screenTri = new THREE.BufferGeometry();
  screenTri.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const flatCam = new THREE.Camera();
  const FLAT_VS = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
  const passes = []; // shrink, grow, finish
  const pass = (uniforms, fragmentShader) => {
    const m = new THREE.ShaderMaterial({ uniforms, fragmentShader, vertexShader: FLAT_VS, depthTest: false, depthWrite: false, toneMapped: false });
    const mesh = new THREE.Mesh(screenTri, m);
    mesh.frustumCulled = false;
    passes.push(mesh);
    return (target, values) => {
      for (const k in values) uniforms[k].value = values[k];
      renderer.setRenderTarget(target);
      renderer.render(mesh, flatCam);
    };
  };
  const exposure = { value: EXPOSURE }, glowSize = new THREE.Vector2(1, 1), cropUv = new THREE.Vector4(0, 0, 1, 1);
  const px = new THREE.Vector2();
  const texel = (t) => px.set(1 / t.width, 1 / t.height);
  const shrink = pass({ tMap: { value: null }, uPx: { value: px }, uFirst: { value: 0 } }, /* glsl */`
    uniform sampler2D tMap; uniform vec2 uPx; uniform float uFirst; varying vec2 vUv;
    vec3 tap(vec2 o){
      vec3 c = texture2D(tMap, vUv + o * uPx).rgb;
      if (uFirst < 0.5) return c;
      return c * smoothstep(0.4, 0.9, max(c.r, max(c.g, c.b))); // only bright things glow
    }
    void main(){
      vec3 c = tap(vec2(0.0)) * 0.125;
      c += (tap(vec2(-1.0, -1.0)) + tap(vec2(1.0, -1.0)) + tap(vec2(-1.0, 1.0)) + tap(vec2(1.0, 1.0))) * 0.125;
      c += (tap(vec2(-2.0, 0.0)) + tap(vec2(2.0, 0.0)) + tap(vec2(0.0, -2.0)) + tap(vec2(0.0, 2.0))) * 0.0625;
      c += (tap(vec2(-2.0, -2.0)) + tap(vec2(2.0, -2.0)) + tap(vec2(-2.0, 2.0)) + tap(vec2(2.0, 2.0))) * 0.03125;
      gl_FragColor = vec4(c, 1.0);
    }`);
  const grow = pass({ tMap: { value: null }, tOwn: { value: null }, uPx: { value: px }, uOwn: { value: 1 }, uRest: { value: 1 } }, /* glsl */`
    uniform sampler2D tMap; uniform sampler2D tOwn; uniform vec2 uPx; uniform float uOwn; uniform float uRest; varying vec2 vUv;
    vec3 tap(float x, float y){ return texture2D(tMap, vUv + vec2(x, y) * uPx).rgb; }
    void main(){
      vec3 c = tap(0.0, 0.0) * 4.0 + (tap(-1.0, 0.0) + tap(1.0, 0.0) + tap(0.0, -1.0) + tap(0.0, 1.0)) * 2.0
             + tap(-1.0, -1.0) + tap(1.0, -1.0) + tap(-1.0, 1.0) + tap(1.0, 1.0);
      gl_FragColor = vec4(c / 16.0 * uRest + texture2D(tOwn, vUv).rgb * uOwn, 1.0);
    }`);
  const finish = pass({
    tPicture: { value: null }, tGlow: { value: null }, uGlowSize: { value: glowSize },
    uCrop: { value: cropUv }, uGlow: { value: 0.18 }, toneMappingExposure: exposure,
  }, /* glsl */`
    uniform sampler2D tPicture; uniform sampler2D tGlow; uniform vec2 uGlowSize; uniform vec4 uCrop; uniform float uGlow;
    varying vec2 vUv;
    #include <tonemapping_pars_fragment>
    ${UNSQUEEZE}
    // smooth (bicubic) enlarging, so the glow shows no blocks when zoomed in
    vec3 soft(vec2 uv){
      vec2 p = uv * uGlowSize - 0.5, f = fract(p); p -= f;
      vec2 f2 = f * f, f3 = f2 * f;
      vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0, w3 = f3 / 6.0, w2 = 1.0 - w0 - w1 - w3;
      vec2 g0 = w0 + w1, g1 = w2 + w3;
      vec2 a = (p - 0.5 + w1 / g0) / uGlowSize, b = (p + 1.5 + w3 / g1) / uGlowSize;
      return (texture2D(tGlow, a).rgb * g0.x + texture2D(tGlow, vec2(b.x, a.y)).rgb * g1.x) * g0.y
           + (texture2D(tGlow, vec2(a.x, b.y)).rgb * g0.x + texture2D(tGlow, b).rgb * g1.x) * g1.y;
    }
    void main(){
      vec3 c = unsqueeze(texture2D(tPicture, vUv).rgb) + soft(uCrop.xy + vUv * uCrop.zw) * uGlow;
      c = AgXToneMapping(c);
      gl_FragColor = sRGBTransferOETF(vec4(c, 1.0));
      // a trace of noise, so the long fades to black do not show steps
      gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
    }`);

  // When the visitor zooms in on the page, the canvas moves to the part that is on screen and draws
  // only that, with all its pixels. null: the whole hero. Otherwise { x, y, w, h } in page pixels.
  let crop = null;
  function drawScene() {
    floor.visible = false;
    raw.value = 1;
    renderer.setRenderTarget(small);
    renderer.render(scene, camera);
    raw.value = 0;
    floor.visible = true;
    if (crop) { camera.setViewOffset(viewW, viewH, crop.x, crop.y + liftNow, crop.w, crop.h); zoomNow = viewH / crop.h; }
    renderer.setRenderTarget(picture);
    renderer.render(scene, camera);
    if (crop) { setLift(liftNow); zoomNow = 1; }

    let from = small;
    down.forEach((t, i) => { shrink(t, { tMap: from.texture, uPx: texel(from), uFirst: i ? 0 : 1 }); from = t; });
    const n = GLOW.length - 1;
    let acc = down[n], rest = GLOW[n];
    for (let i = n - 1; i >= 0; i--) {
      grow(up[i], { tMap: acc.texture, tOwn: down[i].texture, uPx: texel(acc), uOwn: GLOW[i], uRest: rest });
      acc = up[i]; rest = 1;
    }
    finish(null, { tPicture: picture.texture, tGlow: acc.texture });
  }

  // ------------------------------------------------------------ sizing + quality
  // Each step is a share of the screen's own pixels for the picture, and a share of the picture for
  // the mirror in the floor. Sharpness is what people notice, so the mirror gives way first. The
  // last step is only for machines that truly struggle.
  const QUALITY = [
    { density: 1, mirror: 1 },
    { density: 1, mirror: 0.6 },
    { density: 0.75, mirror: 0.6 },
    { density: 0.5, mirror: 0.6 },
  ];
  const MAX_PIXELS = 15e6; // a 5K screen
  const LOWEST = 2;       // the lowest step in normal use
  const SLOW = 1 / 40;    // seconds per frame that count as slow...
  const CRAWL = 1 / 18;   // ...and as a real struggle, which allows the last step
  const GAIN = 0.88;      // a lower step has to cut the frame time at least this much to be kept
  let q = matchMedia("(pointer: coarse)").matches ? 1 : 0; // phones have less graphics memory: smaller mirror
  let sizeKey = "", heldResize = false;
  let compiled = false; // drawing before the shaders are ready would build them all on the spot
  function resize(force) {
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    const own = window.devicePixelRatio || 1;
    const dpr = Math.min(Math.max(own * QUALITY[q].density, Math.min(1, own)), Math.sqrt(MAX_PIXELS / (w * h)));
    // Layout observers fire for many reasons (fonts arriving, the button settling). Skip the work
    // when nothing that matters changed, and while the letters are flying in, hold a change that
    // only moves the buttons until they land, so the picture never jumps mid-flight.
    const mirror = QUALITY[q].mirror;
    const key = w + "x" + h + "@" + dpr + "/" + mirror;
    const room = Math.round(roomAbove(h));
    if (!force && key + "|" + room === sizeKey) return;
    const roomOnly = !force && sizeKey.startsWith(key + "|");
    if (roomOnly && introPlaying()) { heldResize = true; return; }
    sizeKey = key + "|" + room;
    heldResize = false;
    if (roomOnly) { frame(w, h, true); if (!running) renderOnce(); return; } // only the buttons moved

    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    picture.setSize(canvas.width, canvas.height);
    // on narrow screens the name is small and its lines thin, so its glow needs a finer copy
    const fine = clamp(1100 / w, 1, 2.5), gw = Math.round(w * fine), gh = Math.round(h * fine);
    small.setSize(gw, gh);
    down.forEach((t, i) => t.setSize(Math.max(1, gw >> (i + 1)), Math.max(1, gh >> (i + 1))));
    up.forEach((t, i) => t.setSize(down[i].width, down[i].height));
    glowSize.set(up[0].width, up[0].height);
    const aspect = w / h;
    camera.aspect = aspect;
    // keep at least ~50 degrees across so the whole name fits on tall screens
    const minH = THREE.MathUtils.degToRad(52);
    const vFromH = 2 * Math.atan(Math.tan(minH / 2) / aspect);
    camera.fov = THREE.MathUtils.radToDeg(Math.min(THREE.MathUtils.degToRad(72), Math.max(THREE.MathUtils.degToRad(33), vFromH)));
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * aspect);
    baseDist = Math.max(10.4, 5.6 / Math.tan(hfov / 2));
    frame(w, h);
    floor.getRenderTarget().setSize(Math.round(w * dpr * mirror), Math.round(h * dpr * mirror));
    if (crop) setCrop(zoomedPart());
    if (!running && compiled) renderOnce();
  }

  // Zoomed in (pinch): a browser only enlarges the pixels a canvas already has. So once the zoom
  // settles, move the canvas onto the part that is on screen and draw just that at full detail.
  function setCrop(c) {
    crop = c;
    const st = canvas.style;
    st.inset = c ? "auto" : "";
    st.left = c ? c.x + "px" : ""; st.top = c ? c.y + "px" : "";
    st.width = c ? c.w + "px" : ""; st.height = c ? c.h + "px" : "";
    const w = el.clientWidth, h = el.clientHeight;
    if (c) cropUv.set(c.x / w, 1 - (c.y + c.h) / h, c.w / w, c.h / h); else cropUv.set(0, 0, 1, 1);
  }
  function zoomedPart() {
    const vv = window.visualViewport;
    if (!vv || vv.scale < 1.05) return null;
    const r = el.getBoundingClientRect(), W = el.clientWidth, H = el.clientHeight;
    // the canvas keeps its shape, so a hero shorter than the window needs a little more than its share
    let z = Math.min(W / vv.width, H / vv.height);
    if (Math.abs(z / vv.scale - 1) < 0.015 || z > vv.scale) z = vv.scale; // exact: one canvas pixel per screen pixel
    if (z < 1.02) return null;
    const w = W / z, h = H / z;
    const x = clamp(vv.offsetLeft - r.left, 0, W - w), y = clamp(vv.offsetTop - r.top, 0, H - h);
    return { x, y, w, h };
  }
  let zoomTimer = 0;
  function onZoom() {
    if (!live || (!crop && !zoomedPart())) return;
    // while fingers are moving, show the whole hero, so no edge of the moved canvas ever comes into view
    if (crop) { setCrop(null); renderOnce(); }
    clearTimeout(zoomTimer);
    zoomTimer = setTimeout(() => { setCrop(zoomedPart()); renderOnce(); }, 160);
  }
  if (window.visualViewport) {
    visualViewport.addEventListener("resize", onZoom);
    visualViewport.addEventListener("scroll", onZoom);
    addEventListener("scroll", onZoom, { passive: true });
  }
  const avoidEls = o.avoid ? [...document.querySelectorAll(o.avoid)] : [];
  // space from the top of the scene to the first element it must stay above
  function roomAbove(h) {
    if (!avoidEls.length) return h;
    const top0 = el.getBoundingClientRect().top;
    return Math.min(...avoidEls.map((a) => a.getBoundingClientRect().top - top0));
  }
  function onLayout() {
    if (!live) return;
    const size = () => sizeKey.split("|")[0], was = size();
    resize();
    // a new size wipes the canvas, so redraw it (same moment, same camera) before it is shown
    if (running && size() !== was) renderOnce();
  }
  const ro = new ResizeObserver(onLayout);
  ro.observe(el);
  avoidEls.forEach((a) => ro.observe(a));
  // moving the window to a screen with another pixel density does not change the element's size,
  // so the observer above never hears about it
  (function watchDensity() {
    matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`)
      .addEventListener("change", () => { onLayout(); watchDensity(); }, { once: true });
  })();

  // Center the name, then work out where each letter starts so that it begins fully off screen.
  // The check covers the camera's whole pointer range, so moving the mouse never reveals a letter
  // that is waiting to come in.
  const POSES = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  const NAME_Y = 0.40; // middle of the name and plinth, as a share of the room above the buttons
  // glide: when only the buttons moved, ease the picture to its new height instead of jumping
  let liftNow = 0, liftGoal = 0, viewW = 1, viewH = 1;
  function setLift(v) {
    liftNow = v;
    if (Math.abs(v) > 0.5) camera.setViewOffset(viewW, viewH, 0, v, viewW, viewH);
    else camera.clearViewOffset();
  }
  function frame(w, h, glide) {
    aimCamera(camera, TARGET, CAM_DIR, UP, baseDist, 0, 0, 0, 0, tmpV);
    camera.view = null;
    centerName(camera, namePts, tmpV);
    // Place the name and its plinth in the upper part of the space above the page's own buttons
    // (or of the whole hero when there are none): this slides the picture up or down without
    // changing the view, so the name stays centered left to right.
    const room = roomAbove(h);
    const limit = room - Math.max(20, h * 0.04); // the plinth stays this far above the buttons
    let low = -Infinity, high = Infinity;
    for (const p of basePts) { tmpV.copy(p).project(camera); low = Math.max(low, ((1 - tmpV.y) / 2) * h); }
    for (const p of namePts) { tmpV.copy(p).project(camera); high = Math.min(high, ((1 - tmpV.y) / 2) * h); }
    let lift = (high + low) / 2 - room * NAME_Y;
    lift = Math.max(lift, low - limit);           // keep clear of the buttons
    lift = Math.min(lift, high - h * 0.1);        // never closer than 10% to the top
    viewW = w; viewH = h; liftGoal = lift;
    const from = liftNow;
    setLift(lift);
    camera.updateMatrixWorld(); measureRest();
    lettersPlaced = false;
    if (T < INTRO_END) placeLetters(); // only needed while the intro plays; replay() redoes it
    if (glide) setLift(from);
    aimCamera(camera, TARGET, CAM_DIR, UP, baseDist, 0, 0, 0, 0, tmpV);
  }
  let lettersPlaced = false;
  function placeLetters() {
    const floorY = floor.position.y;
    for (const L of letters) {
      let t = 0;
      for (const [px, py] of POSES) {
        aimCamera(camera, TARGET, CAM_DIR, UP, baseDist, px * 0.22, py * -0.08, px * 0.25, 0, tmpV);
        t = Math.max(t, offscreenDistance(camera, L.center, L.radius, L.dir, floorY, tmpV));
      }
      L.off.copy(L.dir).multiplyScalar(t * 1.08 + 0.4);
    }
    lettersPlaced = true;
  }

  // ------------------------------------------------------------ input
  const pointer = new THREE.Vector2(0, 0), pSmooth = new THREE.Vector2(0, 0);
  const ray = new THREE.Raycaster();
  let hovered = null, pointerIn = false;
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    pointerIn = true;
    if (!running && live) renderOnce();
  });
  el.addEventListener("pointerleave", () => { pointerIn = false; pointer.set(0, 0); });
  el.addEventListener("click", () => {
    if (!hovered) return;
    hovered.activeTarget = hovered.activeTarget ? 0 : 1;
    if (!running) renderOnce();
  });

  let scrollP = 0;
  const readScroll = () => {
    const r = el.getBoundingClientRect();
    scrollP = clamp(-r.top / Math.max(1, r.height));
  };
  addEventListener("scroll", readScroll, { passive: true });
  readScroll();

  // ------------------------------------------------------------ the opening
  // Five calm seconds. Seen from its end, the name is one stepped black tower. Light climbs it, the
  // camera walks around it, and the tower turns out to be eleven letters. The letters never move, and
  // the camera's last position is the page's own, so there is nothing to cut or fade between.
  const OPEN_END = 5;            // s: the camera has arrived
  const OPEN_TAIL = 6.6;         // s: pointer and scroll have their full say again
  const OPEN_BUTTONS = 3.95;     // s: the page's own buttons start to appear
  const TOWER = { yaw: -1.55, pitch: 0.035, fov: 12, tall: 0.66 };
  let opening = o.opening && !reduced, O = 0, rush = 1, rushTo = 1, told = false;
  const seg = (t, a, b) => clamp((t - a) / (b - a));
  const ramp = (t, a, b) => easeInOut(seg(t, a, b));
  const glide7 = (x) => x * x * x * x * (35 + x * (-84 + x * (70 - 20 * x))); // starts and stops without any push
  const REST_YAW = Math.atan2(CAM_DIR.x, CAM_DIR.z), REST_PITCH = Math.asin(CAM_DIR.y);
  const camDir = new THREE.Vector3();
  // the name's two feet and its summit: three fixed points, so nothing they steer can ever jump
  // (the outermost of many points changes from one letter's corner to another's, with a small kick)
  const summit = namePts.reduce((a, b) => (b.y > a.y ? b : a)).clone().setZ(0);
  const feet = new THREE.Box3().setFromPoints(namePts); // (nameBox also counts the helper quads of the edge lines)
  const footL = new THREE.Vector3(feet.min.x, feet.min.y, 0), footR = new THREE.Vector3(feet.max.x, feet.min.y, 0);
  const lens = (deg) => Math.log(Math.tan((deg * Math.PI) / 360));
  const between = (a, b, k) => a + (b - a) * k;
  let rest = null; // the landing page's own framing

  // how large the name is on screen (half its diagonal), its middle and the height of its summit
  function nameSpan() {
    const l = tmpV.copy(footL).project(camera).x, low = tmpV.y;
    const r = tmpV.copy(footR).project(camera).x;
    const top = tmpV.copy(summit).project(camera).y;
    return { size: Math.hypot((r - l) / 2, (top - low) / 2), mid: (l + r) / 2, top };
  }
  // called by frame() with the camera at rest
  function measureRest() {
    const view = camera.view;
    camera.view = null; camera.updateProjectionMatrix();
    rest = { ...nameSpan(), fov: camera.fov };
    camera.view = view; camera.updateProjectionMatrix();
  }
  function poseAt(yaw, pitch, dist) {
    camDir.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
    camera.position.copy(TARGET).addScaledVector(camDir, dist);
    camera.lookAt(TARGET);
    camera.updateMatrixWorld();
  }
  // Angle and lens glide to the page's own. The distance is solved so that the name's size on screen
  // changes evenly, which makes the same move work on a phone and on a wide screen. The summit (N|L)
  // stays at one height all the way: the tower unfolds underneath a point that holds still.
  function openCamera(t) {
    // Upright screens: a tall frame suits the tower and leaves the finished name small. So the move starts
    // earlier there and does most of its turning late, while the tower is still large.
    const upright = clamp((1.25 - camera.aspect) / 0.6), late = 1.6 * upright;
    const k = 0.95 * glide7(seg(t, 0.8 - 0.5 * upright, OPEN_END)) + 0.05 * ramp(t, -1.2, OPEN_END);
    const turn = late > 0.01 ? (Math.exp(late * k) - 1) / (Math.exp(late) - 1) : k;
    const yaw = between(TOWER.yaw, REST_YAW, turn), pitch = between(TOWER.pitch, REST_PITCH, k);
    camera.view = null; camera.filmOffset = 0;
    camera.fov = (Math.atan(Math.exp(between(lens(TOWER.fov), lens(rest.fov), k))) * 360) / Math.PI;
    camera.updateProjectionMatrix();
    const tall = TOWER.tall + 0.02 * upright;
    const size = Math.exp(between(Math.log(tall), Math.log(rest.size), k));
    let lo = 5.5, hi = 120;
    for (let i = 0; i < 24; i++) {
      const d = Math.sqrt(lo * hi);
      poseAt(yaw, pitch, d);
      if (nameSpan().size > size) lo = d; else hi = d;
    }
    const now = nameSpan();
    camera.filmOffset = (now.mid - between(0, rest.mid, k)) * camera.aspect * Math.tan((camera.fov * Math.PI) / 360) * camera.getFilmWidth();
    camera.updateProjectionMatrix();
    setLift(((between(tall, rest.top + (2 * liftGoal) / viewH, k) - now.top) * viewH) / 2);
  }
  // hand the camera back: exactly what frame() sets up for the page
  function openLand() {
    camera.fov = rest.fov;
    camera.view = null;
    aimCamera(camera, TARGET, CAM_DIR, UP, baseDist, 0, 0, 0, 0, tmpV);
    centerName(camera, namePts, tmpV);
    setLift(liftGoal);
  }
  // One light climbs the tower, slides along the fronts and leaves the lines lit behind it.
  // Past the end every value here is the page's own. Returns how far the grid behind has come up.
  function openLight(t) {
    const over = t >= OPEN_TAIL;
    open.rise.value = over ? 99 : -0.3 + 2.5 * ramp(t, 0, 1.4);
    open.wake.value = over ? 99 : -6.4 + 14.2 * ramp(t, 1.85, 4.15);
    open.dim.value = 0.018 + 0.032 * ramp(t, 1.5, 2.6); // unlit lines: barely there while the faces do the talking
    // uEnd: height of the climbing highlight, length of its tail, sheen it leaves on the steps, strength
    softbox.uEnd.value.set(-0.2 + 1.75 * ramp(t, 0.0, 2.0), 0.42, ramp(t, 0.3, 1.4), 0.75 * ramp(t, 0.0, 0.5) * (1 - ramp(t, 1.9, 3.2)));
    // uFront: place of the crossing band, its lean, width, strength. It runs just ahead of the lines it lights
    softbox.uFront.value.set(-4.9 + 11.2 * THREE.MathUtils.smoothstep(t, 1.25, 5), 0.45, 0.62, (0.42 + 0.2 * ramp(t, 2.6, 3.4)) * ramp(t, 1.4, 2.2) * (1 - ramp(t, 3.8, 4.8)));
    const fill = ramp(t, 2.8, 4.8);
    scene.environmentIntensity = 0.28 * fill;
    key.intensity = 1.4 * fill;
    return ramp(t, 3.3, 4.9);
  }
  function openTell() { if (!told) { told = true; el.dispatchEvent(new CustomEvent("hero3d:settling")); } }
  // Nobody has to wait for it: any sign of wanting to get on speeds the same move up.
  const HURRY = ["wheel", "touchmove", "pointerdown", "keydown", "scroll"];
  const onHurry = (e) => { if (e.type === "scroll" ? scrollY < 8 : e.metaKey || e.ctrlKey || e.altKey) return; if (opening && live) { if (O < OPEN_END) { if (rushTo !== 5) dispatchEvent(new CustomEvent("opening:skipped")); rushTo = 5; } openTell(); } };
  if (opening) HURRY.forEach((n) => addEventListener(n, onHurry, { passive: true }));
  function openEnd() {
    openLight(99);
    opening = false;
    openTell();
    HURRY.forEach((n) => removeEventListener(n, onHurry));
  }

  // ------------------------------------------------------------ timeline
  let T = o.autostart ? 0 : -1e9;      // intro clock (s)
  let scanT = -10;                     // scan clock (s)
  const FLY = 1.5; // seconds for each letter to fly in
  const INTRO_END = 0.25 + (letters.length - 1) * 0.14 + FLY;
  let nextScan = INTRO_END + 0.35;
  if (reduced) T = 999;
  if (opening) { T = 100; scanT = 10; nextScan = T + 7.4; }

  api.replay = () => { if (opening) { pSmooth.multiplyScalar(ramp(O, OPEN_END, OPEN_TAIL)); if (rest && O < OPEN_END) openLand(); openEnd(); } if (!lettersPlaced) { placeLetters(); aimCamera(camera, TARGET, CAM_DIR, UP, baseDist, 0, 0, 0, 0, tmpV); } T = 0; nextScan = INTRO_END + 0.35; letters.forEach((L) => (L.activeTarget = 0)); wake(); };
  api.toggle = (n) => { const L = letters.find((x) => x.name === n); if (L) { L.activeTarget = L.activeTarget ? 0 : 1; wake(); } };

  const tmpQ = new THREE.Quaternion(), idQ = new THREE.Quaternion();
  let time = 0;

  function update(dt) {
    time += dt;
    T += dt;
    pSmooth.x = damp(pSmooth.x, pointer.x, 3.5, dt);
    pSmooth.y = damp(pSmooth.y, pointer.y, 3.5, dt);

    // camera: orbit a little with the pointer, rise and pull back with scroll
    let own = 1, grid = 1; // how far the page's own movements (pointer, scroll, drift) are switched on
    if (opening && live) {
      const before = O;
      if (!before) dispatchEvent(new CustomEvent("opening:shown")); // for js/track.js
      rush = damp(rush, rushTo, 4, dt);
      O += dt * rush;
      own = ramp(O, OPEN_END, OPEN_TAIL); grid = openLight(O);
      if (O >= OPEN_BUTTONS) openTell();
      if (O < OPEN_END) openCamera(O);
      else if (before < OPEN_END) { openLand(); rush = rushTo = 1; }
      if (O >= OPEN_TAIL) openEnd();
    }
    const ex = easeInOut(scrollP) * own;
    if (!opening || !live || O >= OPEN_END) aimCamera(camera, TARGET, CAM_DIR, UP, baseDist * (1 + ex * 0.35),
      own * pSmooth.x * 0.22 + ex * 0.25, own * pSmooth.y * -0.08 + ex * 0.22, own * pSmooth.x * 0.25, ex * 0.6, tmpV);
    // the scene sinks into darkness as the page scrolls on to the introduction
    exposure.value = EXPOSURE * (1 - 0.75 * ex);

    // hover pick
    hovered = null;
    if (pointerIn && T > INTRO_END * 0.7 && own > 0.5) {
      ray.setFromCamera(pointer, camera);
      const hit = ray.intersectObjects(pickables, false)[0];
      if (hit) hovered = hit.object.userData.letter;
    }
    el.classList.toggle("h3d-hover", !!hovered);

    // letters
    for (const L of letters) {
      const st = 0.25 + L.i * 0.14;
      const k = easeOutExpo(clamp((T - st) / FLY));
      const land = st + FLY * 0.5;
      L.hover = damp(L.hover, hovered === L ? 1 : 0, 10, dt);
      L.active = damp(L.active, L.activeTarget, 8, dt);
      const bob = reduced ? 0 : own * Math.sin(time * 1.1 + L.i * 0.7) * 0.012;
      L.g.position.copy(L.rest).addScaledVector(L.off, 1 - k).addScaledVector(L.drift, ex * 1.4);
      L.g.position.y += L.hover * 0.12 + bob;
      L.g.position.z += L.hover * 0.18;
      tmpQ.copy(L.spin).slerp(idQ, k);
      L.g.quaternion.copy(L.restQ).premultiply(tmpQ);
      tmpQ.copy(idQ).slerp(L.driftQ, ex);
      L.g.quaternion.premultiply(tmpQ);
      const s = 0.6 + 0.4 * k;
      L.g.scale.copy(L.restS).multiplyScalar(s);
      const flash = T > land ? Math.exp(-(T - land) * 3.5) : 0;
      if (L.edge) L.edge.uniforms.uI.value = L.edgeBase * easeInOut(clamp((k - 0.3) / 0.6)) * (1 + flash * 1.2 + L.hover * 0.5);
      if (L.face) {
        L.face.emissiveIntensity = flash * 0.25 + L.active * 1.4 + L.hover * 0.05;
      }
    }

    // plinth light + HUD
    const on = clamp(T / 1.4);
    if (stripMat) stripMat.uniforms.uI.value = stripBase * easeInOut(on) * (0.92 + 0.08 * Math.sin(time * 2.2));
    let hudOn = easeInOut(clamp((T - 0.5) / 1.6));
    hudMats.forEach((m) => (m.uniforms.uAlpha.value = hudOn));
    hudOn *= grid;
    // drawing grid comes up with the plinth and fades as you scroll away
    wallMat.uniforms.uOn.value = hudOn * (1 - clamp(ex * 1.6));
    horizonMat.uniforms.uI.value = 0.9 * grid * easeInOut(clamp((T - 0.9) / 1.2)) * (1 - clamp(ex * 1.6));
    floor.material.uniforms.uOn.value = hudOn;

    // lidar scan sweep every ~7 s
    if (!reduced && T > nextScan) { scanT = 0; nextScan = T + 7.5; }
    scanT += dt;
    const sx = scanT < 2.6 ? -6.2 + (scanT / 2.6) * 12.4 : 50;
    const sOn = scanT < 2.6 ? Math.sin(Math.PI * scanT / 2.6) : 0;
    pointMat.uniforms.uScan.value = scanT < 6 ? -6.2 + (scanT / 2.6) * 12.4 : -50;
    floor.material.uniforms.uScan.value = sx;
    wallMat.uniforms.uScan.value = sx;
    wallMat.uniforms.uScanOn.value = sOn;
    // cursor pool on the wall
    if (pointerIn) {
      ray.setFromCamera(pointer, camera);
      if (ray.ray.intersectPlane(wallPlane, ptrHit)) ptrTarget.set(ptrHit.x, ptrHit.y);
    }
    const pu = wallMat.uniforms.uPtr.value;
    pu.x = damp(pu.x, ptrTarget.x, 6, dt);
    pu.y = damp(pu.y, ptrTarget.y, 6, dt);
    wallMat.uniforms.uPtrOn.value = damp(wallMat.uniforms.uPtrOn.value, pointerIn && !reduced ? 1 : 0, 3, dt);
    sheet.position.x = sheetLine.position.x = sx;
    sheetMat.uniforms.uAlpha.value = sOn * 0.5;
    sheetLine.material.uniforms.uAlpha.value = sOn;
  }

  function renderOnce() {
    update(reduced ? 1 : 0); // reduced motion: jump straight to each state
    drawScene();
  }

  // ------------------------------------------------------------ loop (paused off-screen and in background tabs)
  let running = false, visible = true, live = false, last = 0, raf = 0, ema = 1 / 60;
  const introPlaying = () => (opening && live) || (T > -1 && T < INTRO_END + 0.3);
  // (named tick, not frame: a second function called frame here replaced the framing function
  // above, so the name was never centered or lifted and every resize started an extra loop)
  function tick(now) {
    raf = 0;
    if (!running) return;
    // Follow the real clock (a late frame catches up instead of freezing the motion); only a long
    // stall, such as a tab coming back, is cut short.
    const gap = (now - last) / 1000 || 0.016;
    const dt = Math.min(opening && O < OPEN_END ? 0.25 : 1 / 15, gap);
    last = now;
    // anything that resizes comes before drawing, because a resize wipes the canvas
    if (heldResize && !introPlaying()) resize();
    if (!introPlaying()) adapt(gap); // never while the letters fly in: new buffers cost a frame or two
    if (!(opening && O < OPEN_END) && Math.abs(liftGoal - liftNow) > 0.05) setLift(damp(liftNow, liftGoal, 5, dt));
    update(dt);
    drawScene();
    raf = requestAnimationFrame(tick);
  }
  // Adaptive quality. Slow frames do not always mean a slow graphics chip: a screen or a battery
  // saver that caps the frame rate looks the same from here. So when frames are late, try a lower
  // step for a moment and keep it only if it really helps; otherwise go back and stay sharp.
  let slow = 0, fast = 0, trial = null, settled = false, retried = false;
  function setQuality(n) { q = n; resize(); }
  function adapt(dt) {
    if (dt > 0.6) { // a covered or throttled window, not a slow chip: forget the streak and start over
      slow = fast = 0;
      if (trial) { const back = trial.from; trial = null; setQuality(back); }
      return;
    }
    if (trial) {
      if (trial.skip-- > 0) return; // the first frames after a change pay for new buffers
      trial.sum += dt;
      if (++trial.n < 45) return;
      const now = trial.sum / trial.n;
      if (now > trial.was * GAIN) { setQuality(trial.from); settled = true; }
      ema = now;
      trial = null;
      return;
    }
    ema = ema * 0.95 + dt * 0.05;
    slow = ema > SLOW ? slow + 1 : 0;
    fast = ema < 1 / 50 ? fast + dt : 0;
    const bottom = ema > CRAWL ? QUALITY.length - 1 : LOWEST;
    if (slow > 90 && q < bottom && !settled) {
      trial = { from: q, was: ema, skip: 6, n: 0, sum: 0 };
      slow = 0;
      setQuality(bottom);
    } else if (fast > 10 && q >= LOWEST && !retried) {
      retried = true; // smooth for ten seconds: whatever was slowing things down is over, so sharpen up again
      fast = 0;
      setQuality(1);
    }
  }
  function wake() {
    if (!live) return;
    if (reduced) { renderOnce(); return; }
    if (running || !visible || document.hidden) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }
  function sleep() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }
  new IntersectionObserver((es) => { visible = es[0].isIntersecting; visible ? wake() : sleep(); }).observe(el);
  document.addEventListener("visibilitychange", () => (document.hidden ? sleep() : wake()));

  // Warm up before anything is shown, so the first second on screen is as smooth as the rest:
  // 1. wait (briefly) for the page's web fonts, so the buttons are their final size and the
  //    framing is worked out once;
  // 2. compile every shader, in the background where the browser supports it;
  // 3. draw a few frames unseen (this also builds the mirror and glow passes and uploads every
  //    texture) and pick the sharpest step that keeps up.
  // The intro clock only starts once the scene is on screen.
  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));
  await fontsIn;
  resize(true);
  // A shader made for the screen is not the one used for an off-screen picture, so compile each for
  // the target it is drawn to. Otherwise the first frame builds them all a second time, and waits.
  const built = [[picture, scene, camera], [picture, passes[0], flatCam], [picture, passes[1], flatCam], [null, passes[2], flatCam]]
    .map(([target, what, cam]) => { renderer.setRenderTarget(target); return renderer.compileAsync(what, cam); });
  renderer.setRenderTarget(null);
  await Promise.all(built);
  compiled = true;
  renderOnce();
  // The opening never changes quality while it plays, so judge it by one of its own busy frames
  // (both studio lights on, letters stacked behind each other), not by the resting page.
  const busy = () => { if (opening) { openLight(1.8); openCamera(1.8); } };
  busy();
  const measure = async (n) => {
    if (n !== q) { q = n; resize(true); busy(); drawScene(); await nextFrame(); }
    const times = [];
    let prev = await nextFrame();
    for (let i = 0; i < 6; i++) {
      drawScene();
      const now = await nextFrame();
      times.push((now - prev) / 1000);
      prev = now;
    }
    return times.sort((a, b) => a - b)[3];
  };
  const top = q, atTop = await measure(top);
  let chosen = top, took = atTop;
  if (atTop > SLOW) {
    const low = atTop > CRAWL ? QUALITY.length - 1 : LOWEST;
    const atLow = await measure(low);
    if (atLow < atTop * GAIN) {
      // lowering does help: take the sharpest step that is about as quick as the lowest one
      chosen = low; took = atLow;
      for (let n = top + 1; n < low; n++) {
        const t = await measure(n);
        if (t <= Math.max(SLOW, atLow * 1.1)) { chosen = n; took = t; break; }
      }
    }
    if (q !== chosen) { q = chosen; resize(true); drawScene(); }
  }
  api.warmup = { density: QUALITY[q].density, pixels: canvas.width + "x" + canvas.height, medianMs: Math.round(took * 10000) / 10 };
  if (opening) { openLand(); openLight(99); } // back from the busy frame to the page's own view
  resize(); // the window may have changed size during the warm-up
  readScroll();
  if (opening && (el.dataset.opening !== "true" || scrollP > 0.05)) openEnd(); // the page gave up waiting for it
  live = true;
  if (opening) { renderOnce(); el.classList.add("h3d-opening"); }
  requestAnimationFrame(() => {
    el.classList.add("h3d-live");
    el.dispatchEvent(new CustomEvent("hero3d:ready"));
    resolveReady(api);
    wake();
  });
}

// auto-mount
const auto = typeof document !== "undefined" && document.querySelector("[data-hero3d]");
if (auto) window.hero3d = mount(auto);
