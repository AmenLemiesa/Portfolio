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
 *   data-avoid=".controls" keeps the logo and its plinth above these elements (a selector)
 *
 * API: window.hero3d.replay(), .toggle(letterName), .ready (Promise)
 * Fires "hero3d:ready" and "hero3d:fallback" events on the container.
 */

const CSS = `
.h3d{position:relative;overflow:hidden;background:#000;isolation:isolate}
.h3d>canvas,.h3d>.h3d-poster{position:absolute;inset:0;width:100%;height:100%;display:block}
.h3d>.h3d-poster{object-fit:cover;object-position:50% 55%;transition:opacity .9s ease}
.h3d>canvas{opacity:0;transition:opacity .9s ease;touch-action:pan-y}
.h3d.h3d-live>canvas{opacity:1}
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

export function mount(el, opts = {}) {
  injectCSS();
  el.classList.add("h3d");
  const o = {
    model: el.dataset.model || opts.model || "assets/3d/monolith.glb",
    fallback: el.dataset.modelFallback || opts.fallback || "",
    poster: el.dataset.poster || opts.poster || "",
    mobile: el.dataset.mobile || opts.mobile || "poster",
    autostart: (el.dataset.autostart || "true") !== "false",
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
  const [THREE, { GLTFLoader }, { EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass },
    { RoomEnvironment }, { Reflector }, { MeshSurfaceSampler }] = await Promise.all([
    import("three"),
    import("three/addons/loaders/GLTFLoader.js"),
    import("three/addons/postprocessing/EffectComposer.js"),
    import("three/addons/postprocessing/RenderPass.js"),
    import("three/addons/postprocessing/UnrealBloomPass.js"),
    import("three/addons/postprocessing/OutputPass.js"),
    import("three/addons/environments/RoomEnvironment.js"),
    import("three/addons/objects/Reflector.js"),
    import("three/addons/math/MeshSurfaceSampler.js"),
  ]);

  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

  // ------------------------------------------------------------ renderer
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 1);
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 0.95; // EXPOSURE, dimmed while scrolling away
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
  const EXPOSURE = 0.95;
  const tmpV = new THREE.Vector3();
  let baseDist = 10.4;

  // ------------------------------------------------------------ model
  const loader = new GLTFLoader();
  let gltf;
  try {
    const { MeshoptDecoder } = await import("three/addons/libs/meshopt_decoder.module.js");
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
      m.material = m.material.clone();
      if (m.material.name === "EdgeGlow") {
        L.edge = m.material;
        L.edgeBase = m.material.emissiveIntensity || 7;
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
      if (!m.isMesh) return;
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
    if (!m.isMesh) return;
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
  const stripMat = strip && strip.material;
  const stripBase = stripMat ? stripMat.emissiveIntensity : 9;
  const hudMats = [];
  [ticks].forEach((r) => r && r.traverse((m) => {
    if (m.isMesh) {
      m.material = m.material.clone();
      m.material.transparent = true;
      hudMats.push(m.material);
    }
  }));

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
      uPtr: { value: new THREE.Vector2(0, 0.6) }, uPtrOn: { value: 0 },
    },
    vertexShader: WORLD_VS,
    fragmentShader: /* glsl */`
      uniform float uOn; uniform float uMinor; uniform float uMajor; uniform float uBack;
      uniform float uScan; uniform float uScanOn; uniform vec2 uPtr; uniform float uPtrOn;
      varying vec3 vW;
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
        gl_FragColor = vec4(col * uOn, 1.0);
      }`,
  });
  const wall = byName("BG_Wall");
  wall && wall.traverse((m) => { if (m.isMesh) m.material = wallMat; });
  const wallBox = new THREE.Box3();
  if (wall) { wall.updateWorldMatrix(true, false); wallBox.setFromObject(wall); }
  const wallPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), wallBox.isEmpty() ? 5 : -wallBox.max.z);
  const ptrHit = new THREE.Vector3(), ptrTarget = new THREE.Vector2(0, 0.6);

  // horizon: a thin line of light where the wall meets the floor, fading toward both ends
  const horizonMat = new THREE.ShaderMaterial({
    uniforms: { uOn: { value: 0 }, uK: { value: 0.9 } },
    vertexShader: WORLD_VS,
    fragmentShader: `uniform float uOn; uniform float uK; varying vec3 vW;
      void main(){ float f = 1.0 - smoothstep(0.25, 1.0, abs(vW.x - 0.8) / 8.0); gl_FragColor = vec4(vec3(uK * f * uOn), 1.0); }`,
  });
  const horizon = byName("BG_Horizon");
  horizon && horizon.traverse((m) => { if (m.isMesh) { m.material = horizonMat; m.renderOrder = 1; } });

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
      tAO: { value: aoTex }, uScan: { value: -50 }, uOn: { value: 0 },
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
      void main(){
        #include <logdepthbuf_fragment>
        vec2 uvp = vUv.xy / vUv.w;
        // one clean sample: averaging a few offset ones showed up as double outlines
        vec3 r = texture2D(tDiffuse, uvp).rgb;
        r /= 1.0 + 0.8 * max(r.r, max(r.g, r.b)); // rein in the bright lines so the name stays the brightest thing
        vec2 p = vWorld.xz;
        float d = length((p - vec2(0.0, -0.3)) * vec2(0.62, 1.0));
        float fade = smoothstep(6.8, 0.8, d);
        float ao = texture2D(tAO, vec2(vUv2.x, 1.0 - vUv2.y)).r;
        vec2 gp = p;
        vec2 gw = fwidth(gp);
        vec2 gg = abs(fract(gp - 0.5) - 0.5) / max(gw, vec2(1e-4));
        float line = 1.0 - min(min(gg.x, gg.y), 1.0);
        float sx0 = (p.x - uScan) * 2.6; float scan = exp(-sx0 * sx0);
        vec3 col = r * 0.42 * fade;
        float gd = length(vec2((p.x - 0.8) / 9.0, (-p.y - 5.0) / 6.0)) + 0.12;
        float behind = smoothstep(-0.9, -1.2, p.y) * step(-5.0, p.y);
        col += vec3(1.0) * line * 0.16 * (1.0 - smoothstep(0.25, 1.0, gd)) * behind * uOn;
        col += vec3(1.0, 0.62, 0.0) * scan * (0.08 + line * 0.9) * fade;
        col *= mix(0.12, 1.0, ao);
        gl_FragColor = vec4(col, 1.0);
      }`,
  };
  const floorGeo = new THREE.PlaneGeometry(14, 14);
  const floor = new Reflector(floorGeo, { clipBias: 0.003, textureWidth: 512, textureHeight: 512, shader: FloorShader });
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, -0.131, -0.3);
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
    uniforms: { uScan: { value: -50 }, uSize: { value: 18 }, uPixel: { value: 1 } },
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
      void main(){
        float a = smoothstep(0.5, 0.05, length(gl_PointCoord - 0.5));
        vec3 col = mix(vec3(1.0), vec3(1.0, 0.72, 0.02), clamp(vHead, 0.0, 1.0));
        gl_FragColor = vec4(col * vI * a, 1.0);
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
    pts.renderOrder = 5;
    faceMesh.parent.add(pts);
  }

  // scanning light sheet
  const sheetMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { uAlpha: { value: 0 } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform float uAlpha; varying vec2 vUv;
      void main(){ float v = smoothstep(0.0,0.25,vUv.y) * smoothstep(1.0,0.55,vUv.y) * smoothstep(0.0,0.3,vUv.x) * smoothstep(1.0,0.7,vUv.x);
      gl_FragColor = vec4(vec3(1.0,0.66,0.02) * v * uAlpha * 1.6, 1.0); }`,
  });
  const sheet = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 2.4), sheetMat);
  sheet.rotation.y = Math.PI / 2;
  sheet.position.set(-50, 1.0, -0.1);
  sheet.scale.set(1, 1, 1);
  scene.add(sheet);
  const sheetLine = new THREE.Mesh(new THREE.PlaneGeometry(0.012, 2.4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(MAIZE).multiplyScalar(6), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  sheetLine.position.copy(sheet.position);
  scene.add(sheetLine);

  // ------------------------------------------------------------ post
  const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.26, 0, 1.0);
  // Keep the glow close to the lines. The two widest layers are turned well down, because they
  // spread a grey fog over the letter faces that made the whole logo look out of focus.
  bloom.compositeMaterial.uniforms.bloomFactors.value = [1.0, 0.7, 0.35, 0.12, 0.05];
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // ------------------------------------------------------------ sizing + quality
  // Each step is a pixel density for the picture and a share of it for the mirror in the floor.
  // Sharpness is what people notice, so the mirror gives way first and the density stays at 1.5
  // or more on high-density screens. The last step is only for machines that truly struggle.
  const QUALITY = [
    { density: 2, mirror: 1 },
    { density: 2, mirror: 0.6 },
    { density: 1.5, mirror: 0.6 },
    { density: 1, mirror: 0.6 },
  ];
  const LOWEST = 2;       // the lowest step in normal use
  const SLOW = 1 / 40;    // seconds per frame that count as slow...
  const CRAWL = 1 / 18;   // ...and as a real struggle, which allows the last step
  const GAIN = 0.88;      // a lower step has to cut the frame time at least this much to be kept
  let q = 0;
  let sizeKey = "", heldResize = false;
  function resize(force) {
    const w = Math.max(1, el.clientWidth), h = Math.max(1, el.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, QUALITY[q].density);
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
    composer.setPixelRatio(dpr);
    composer.setSize(w, h);
    const aspect = w / h;
    camera.aspect = aspect;
    // keep at least ~50 degrees across so the whole name fits on tall screens
    const minH = THREE.MathUtils.degToRad(52);
    const vFromH = 2 * Math.atan(Math.tan(minH / 2) / aspect);
    camera.fov = THREE.MathUtils.radToDeg(Math.min(THREE.MathUtils.degToRad(72), Math.max(THREE.MathUtils.degToRad(33), vFromH)));
    const hfov = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * aspect);
    baseDist = Math.max(10.4, 5.6 / Math.tan(hfov / 2));
    frame(w, h);
    pointMat.uniforms.uPixel.value = h * dpr / 900;
    floor.getRenderTarget().setSize(Math.round(w * dpr * mirror), Math.round(h * dpr * mirror));
    if (!running) renderOnce();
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
    const was = sizeKey;
    resize();
    if (running && sizeKey !== was) composer.render(); // a resize wipes the canvas, so refill it before it is shown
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
    if (!running) renderOnce();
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

  // ------------------------------------------------------------ timeline
  let T = o.autostart ? 0 : -1e9;      // intro clock (s)
  let scanT = -10;                     // scan clock (s)
  const FLY = 1.5; // seconds for each letter to fly in
  const INTRO_END = 0.25 + (letters.length - 1) * 0.14 + FLY;
  let nextScan = INTRO_END + 0.35;
  if (reduced) T = 999;

  api.replay = () => { if (!lettersPlaced) { placeLetters(); aimCamera(camera, TARGET, CAM_DIR, UP, baseDist, 0, 0, 0, 0, tmpV); } T = 0; nextScan = INTRO_END + 0.35; letters.forEach((L) => (L.activeTarget = 0)); wake(); };
  api.toggle = (n) => { const L = letters.find((x) => x.name === n); if (L) { L.activeTarget = L.activeTarget ? 0 : 1; wake(); } };

  const tmpQ = new THREE.Quaternion(), idQ = new THREE.Quaternion();
  let time = 0;

  function update(dt) {
    time += dt;
    T += dt;
    pSmooth.x = damp(pSmooth.x, pointer.x, 3.5, dt);
    pSmooth.y = damp(pSmooth.y, pointer.y, 3.5, dt);
    const ex = easeInOut(scrollP);

    // camera: orbit a little with the pointer, rise and pull back with scroll
    aimCamera(camera, TARGET, CAM_DIR, UP, baseDist * (1 + ex * 0.35),
      pSmooth.x * 0.22 + ex * 0.25, pSmooth.y * -0.08 + ex * 0.22, pSmooth.x * 0.25, ex * 0.6, tmpV);
    // the scene sinks into darkness as the page scrolls on to the introduction
    renderer.toneMappingExposure = EXPOSURE * (1 - 0.75 * ex);

    // hover pick
    hovered = null;
    if (pointerIn && T > INTRO_END * 0.7) {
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
      const bob = reduced ? 0 : Math.sin(time * 1.1 + L.i * 0.7) * 0.012;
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
      if (L.edge) L.edge.emissiveIntensity = L.edgeBase * easeInOut(clamp((k - 0.3) / 0.6)) * (1 + flash * 1.2 + L.hover * 0.5);
      if (L.face) {
        L.face.emissiveIntensity = flash * 0.25 + L.active * 1.4 + L.hover * 0.05;
      }
    }

    // plinth light + HUD
    const on = clamp(T / 1.4);
    if (stripMat) stripMat.emissiveIntensity = stripBase * easeInOut(on) * (0.92 + 0.08 * Math.sin(time * 2.2));
    const hudOn = easeInOut(clamp((T - 0.5) / 1.6));
    hudMats.forEach((m) => (m.opacity = hudOn));
    // drawing grid comes up with the plinth and fades as you scroll away
    wallMat.uniforms.uOn.value = hudOn * (1 - clamp(ex * 1.6));
    horizonMat.uniforms.uOn.value = easeInOut(clamp((T - 0.9) / 1.2)) * (1 - clamp(ex * 1.6));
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
    sheetLine.material.opacity = sOn;
  }

  function renderOnce() {
    update(reduced ? 1 : 0); // reduced motion: jump straight to each state
    composer.render();
  }

  // ------------------------------------------------------------ loop (paused off-screen and in background tabs)
  let running = false, visible = true, live = false, last = 0, raf = 0, ema = 1 / 60;
  const introPlaying = () => T > -1 && T < INTRO_END + 0.3;
  // (named tick, not frame: a second function called frame here replaced the framing function
  // above, so the name was never centered or lifted and every resize started an extra loop)
  function tick(now) {
    raf = 0;
    if (!running) return;
    // Follow the real clock (a late frame catches up instead of freezing the motion); only a long
    // stall, such as a tab coming back, is cut short.
    const gap = (now - last) / 1000 || 0.016;
    const dt = Math.min(1 / 15, gap);
    last = now;
    // anything that resizes comes before drawing, because a resize wipes the canvas
    if (heldResize && !introPlaying()) resize();
    if (!introPlaying()) adapt(gap); // never while the letters fly in: new buffers cost a frame or two
    if (Math.abs(liftGoal - liftNow) > 0.05) setLift(damp(liftNow, liftGoal, 5, dt));
    update(dt);
    composer.render();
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
  if (document.fonts && document.fonts.ready) {
    await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))]);
  }
  resize(true);
  if (renderer.compileAsync) await renderer.compileAsync(scene, camera);
  else renderer.compile(scene, camera);
  renderOnce();
  const measure = async (n) => {
    if (n !== q) { q = n; resize(true); composer.render(); await nextFrame(); }
    const times = [];
    let prev = await nextFrame();
    for (let i = 0; i < 6; i++) {
      composer.render();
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
      if (low > LOWEST) retried = true; // this machine truly struggles: do not try sharpening up later
      for (let n = top + 1; n < low; n++) {
        const t = await measure(n);
        if (t <= Math.max(SLOW, atLow * 1.1)) { chosen = n; took = t; break; }
      }
    }
    if (q !== chosen) { q = chosen; resize(true); composer.render(); }
  }
  api.warmup = { density: QUALITY[q].density, medianMs: Math.round(took * 10000) / 10 };
  live = true;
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
