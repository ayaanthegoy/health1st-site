// Health1st — particle world.
// One point cloud that morphs: heart (0) → brain (1) → population network (2) → orbital target (3).
import * as THREE from 'three';

// Seeded RNG so the shapes are identical on every load.
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(20261004);
const gauss = () => {
  let u = 0, v = 0;
  while (u === 0) u = rnd();
  while (v === 0) v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
function randDir() {
  const z = rnd() * 2 - 1;
  const a = rnd() * Math.PI * 2;
  const r = Math.sqrt(1 - z * z);
  return [r * Math.cos(a), r * Math.sin(a), z];
}

/* ---------- Shapes ---------- */

// Taubin heart surface, y-up: (x² + 9/4 z² + y² − 1)³ − x² y³ − 9/80 z² y³ = 0
function heartF(x, y, z) {
  const a = x * x + 2.25 * z * z + y * y - 1;
  return a * a * a - x * x * y * y * y - 0.1125 * z * z * y * y * y;
}
function makeHeart(n) {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const [dx, dy, dz] = randDir();
    // binary-search the surface along the ray from the centre
    let lo = 0, hi = 1.8;
    for (let k = 0; k < 22; k++) {
      const mid = (lo + hi) / 2;
      if (heartF(dx * mid, dy * mid, dz * mid) < 0) lo = mid; else hi = mid;
    }
    const shell = rnd() < 0.74;
    const s = shell ? 0.965 + rnd() * 0.035 : Math.cbrt(rnd()) * 0.93;
    const r = lo * s * 1.55;
    out[i * 3] = dx * r;
    out[i * 3 + 1] = dy * r + 0.12;
    out[i * 3 + 2] = dz * r;
  }
  return out;
}

function makeBrain(n) {
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const roll = rnd();
    let x, y, z;
    if (roll < 0.82) {
      // cerebral hemispheres with gyri
      const side = i % 2 ? 1 : -1;
      let [dx, dy, dz] = randDir();
      if (dx * side < 0) dx *= -0.28; // flat medial wall → visible fissure
      const gyri = 0.09 * Math.sin(dy * 13 + Math.sin(dz * 9) * 2.2) * Math.cos(dz * 11 + dx * 6);
      const shell = rnd() < 0.93;
      const s = (shell ? 0.97 + rnd() * 0.03 : Math.cbrt(rnd()) * 0.9) * (1 + gyri);
      x = side * 0.07 + dx * 0.62 * s + side * 0.42;
      y = dy * (dy < 0 ? 0.52 : 0.74) * s + 0.12;
      z = dz * 1.0 * s;
    } else if (roll < 0.95) {
      // cerebellum with folia
      const [dx, dy, dz] = randDir();
      const s = 0.95 + rnd() * 0.05;
      x = dx * 0.62 * s;
      y = dy * 0.27 * s - 0.52 + 0.02 * Math.sin(dy * 40);
      z = dz * 0.36 * s - 0.72;
    } else {
      // brainstem
      const t = rnd();
      const a = rnd() * Math.PI * 2;
      const rr = 0.14 * (1 - t * 0.3);
      x = Math.cos(a) * rr;
      y = -0.35 - t * 0.85;
      z = Math.sin(a) * rr - 0.32 - t * 0.12;
    }
    const k = 1.42;
    out[i * 3] = x * k; out[i * 3 + 1] = y * k; out[i * 3 + 2] = z * k;
  }
  return out;
}

function makeNetwork(n) {
  const out = new Float32Array(n * 3);
  const nodes = [];
  for (let i = 0; i < 46; i++) {
    const [dx, dy, dz] = randDir();
    const r = 0.35 + Math.cbrt(rnd()) * 1.65;
    nodes.push([dx * r * 1.15, dy * r * 0.85, dz * r]);
  }
  const edges = [];
  nodes.forEach((a, i) => {
    const near = nodes
      .map((b, j) => [j, (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2])
      .filter(([j]) => j !== i)
      .sort((p, q) => p[1] - q[1])
      .slice(0, 3);
    near.forEach(([j]) => { if (i < j) edges.push([i, j]); });
  });
  for (let i = 0; i < n; i++) {
    let x, y, z;
    if (rnd() < 0.38) {
      const c = nodes[Math.floor(rnd() * nodes.length)];
      const spread = 0.05 + rnd() * 0.06;
      x = c[0] + gauss() * spread; y = c[1] + gauss() * spread; z = c[2] + gauss() * spread;
    } else {
      const [ia, ib] = edges[Math.floor(rnd() * edges.length)];
      const a = nodes[ia], b = nodes[ib];
      const t = rnd();
      x = a[0] + (b[0] - a[0]) * t + gauss() * 0.012;
      y = a[1] + (b[1] - a[1]) * t + gauss() * 0.012;
      z = a[2] + (b[2] - a[2]) * t + gauss() * 0.012;
    }
    out[i * 3] = x; out[i * 3 + 1] = y; out[i * 3 + 2] = z;
  }
  return out;
}

function makeOrbit(n) {
  const out = new Float32Array(n * 3);
  const rings = [
    { R: 1.85, tx: 1.15, tz: 0.2 },
    { R: 1.35, tx: -0.5, tz: 0.9 },
    { R: 0.9, tx: 0.2, tz: -0.7 },
  ];
  const rot = (p, ax, az) => {
    let [x, y, z] = p;
    const cy = Math.cos(ax), sy = Math.sin(ax);
    [y, z] = [y * cy - z * sy, y * sy + z * cy];
    const cz = Math.cos(az), sz = Math.sin(az);
    [x, y] = [x * cz - y * sz, x * sz + y * cz];
    return [x, y, z];
  };
  for (let i = 0; i < n; i++) {
    const roll = rnd();
    let p;
    if (roll < 0.7) {
      const ring = rings[Math.floor(rnd() * rings.length)];
      const a = rnd() * Math.PI * 2;
      const tube = 0.03 + Math.abs(gauss()) * 0.03;
      const b = rnd() * Math.PI * 2;
      const R = ring.R + Math.cos(b) * tube;
      p = rot([Math.cos(a) * R, Math.sin(b) * tube, Math.sin(a) * R], ring.tx, ring.tz);
    } else if (roll < 0.88) {
      const [dx, dy, dz] = randDir();
      const r = 0.36 * (rnd() < 0.8 ? 1 : Math.cbrt(rnd()));
      p = [dx * r, dy * r, dz * r];
    } else {
      const [dx, dy, dz] = randDir();
      const r = 2.1 + rnd() * 0.9;
      p = [dx * r, dy * r * 0.7, dz * r];
    }
    out[i * 3] = p[0]; out[i * 3 + 1] = p[1]; out[i * 3 + 2] = p[2];
  }
  return out;
}

/* ---------- Shaders ---------- */

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uMorph;
  uniform float uPR;
  uniform float uSize;
  uniform float uOpacity;
  uniform float uAspect;
  uniform float uTanHalf;
  uniform float uMouseStrength;
  uniform vec2 uMouse;
  attribute vec3 aHeart;
  attribute vec3 aBrain;
  attribute vec3 aNet;
  attribute vec3 aOrbit;
  attribute vec3 aColor;
  attribute vec3 aDir;
  attribute float aRandom;
  attribute float aScale;
  varying vec3 vColor;
  varying float vAlpha;

  float stag(float x) {
    return smoothstep(0.0, 1.0, clamp(x * 1.7 - aRandom * 0.7, 0.0, 1.0));
  }

  void main() {
    float s1 = stag(clamp(uMorph, 0.0, 1.0));
    float s2 = stag(clamp(uMorph - 1.0, 0.0, 1.0));
    float s3 = stag(clamp(uMorph - 2.0, 0.0, 1.0));
    vec3 p = mix(mix(mix(aHeart, aBrain, s1), aNet, s2), aOrbit, s3);

    // particles burst outward mid-transition, then settle into the next shape
    float burst = sin(s1 * 3.14159) + sin(s2 * 3.14159) + sin(s3 * 3.14159);
    p += aDir * burst * (0.3 + aRandom * 0.55);

    // lub-dub heartbeat while the heart is formed
    float bt = mod(uTime, 1.15);
    float beat = exp(-pow((bt - 0.05) * 13.0, 2.0)) + 0.55 * exp(-pow((bt - 0.3) * 13.0, 2.0));
    p *= 1.0 + 0.05 * beat * (1.0 - s1);

    // idle drift
    p += 0.022 * vec3(
      sin(uTime * 0.7 + aRandom * 40.0),
      cos(uTime * 0.6 + aRandom * 30.0),
      sin(uTime * 0.5 + aRandom * 20.0)
    );

    vec4 mv = modelViewMatrix * vec4(p, 1.0);

    // magnetic cursor field (screen space)
    vec4 clip = projectionMatrix * mv;
    vec2 d = clip.xy / clip.w - uMouse;
    d.x *= uAspect;
    float dist = length(d);
    float f = smoothstep(0.3, 0.0, dist) * uMouseStrength;
    vec2 push = d / (dist + 1e-4);
    mv.xy += push * f * 0.16 * (-mv.z) * uTanHalf;

    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * aScale * uPR * (1.0 / -mv.z) * (1.0 + f * 0.9);

    vColor = mix(aColor, vec3(1.0), f * 0.55);
    vAlpha = uOpacity * (0.45 + 0.55 * aRandom) * (1.0 + f * 0.8);
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float r = length(c);
    if (r > 0.5) discard;
    float a = pow(smoothstep(0.5, 0.0, r), 1.7);
    gl_FragColor = vec4(vColor, a * vAlpha);
  }
`;

/* ---------- Scene ---------- */

export function initScene(canvas, { mobile = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 100);
  camera.position.set(0, 0, 6.4);

  const N = mobile ? 4200 : 9000;
  const geo = new THREE.BufferGeometry();
  const palette = ['#4FF3D2', '#4FF3D2', '#7C6CFF', '#8FB8FF', '#4FF3D2', '#7C6CFF'].map((c) => new THREE.Color(c));
  const coral = new THREE.Color('#FF5C7A');
  const colors = new Float32Array(N * 3);
  const dirs = new Float32Array(N * 3);
  const randoms = new Float32Array(N);
  const scales = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const c = rnd() < 0.045 ? coral : palette[Math.floor(rnd() * palette.length)];
    colors.set([c.r, c.g, c.b], i * 3);
    dirs.set(randDir(), i * 3);
    randoms[i] = rnd();
    scales[i] = 0.55 + Math.pow(rnd(), 3) * 1.6;
  }
  const heart = makeHeart(N);
  geo.setAttribute('position', new THREE.BufferAttribute(heart, 3));
  geo.setAttribute('aHeart', new THREE.BufferAttribute(heart, 3));
  geo.setAttribute('aBrain', new THREE.BufferAttribute(makeBrain(N), 3));
  geo.setAttribute('aNet', new THREE.BufferAttribute(makeNetwork(N), 3));
  geo.setAttribute('aOrbit', new THREE.BufferAttribute(makeOrbit(N), 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aDir', new THREE.BufferAttribute(dirs, 3));
  geo.setAttribute('aRandom', new THREE.BufferAttribute(randoms, 1));
  geo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4);

  const uniforms = {
    uTime: { value: 0 },
    uMorph: { value: 0 },
    uPR: { value: 1 },
    uSize: { value: mobile ? 15 : 17 },
    uOpacity: { value: 0 },
    uAspect: { value: 1 },
    uTanHalf: { value: Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) },
    uMouseStrength: { value: 0 },
    uMouse: { value: new THREE.Vector2(9, 9) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const points = new THREE.Points(geo, material);
  const group = new THREE.Group();
  group.add(points);
  scene.add(group);

  // eased state: the page sets targets, the loop chases them
  const target = { morph: 0, x: 0, opacity: 1, scale: mobile ? 0.72 : 1 };
  const cur = { morph: 0, x: target.x, opacity: 0, scale: target.scale };
  const mouse = { x: 9, y: 9, tx: 9, ty: 9, active: 0, tActive: 0 };

  function resize() {
    const w = window.innerWidth, h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    uniforms.uPR.value = pr;
    uniforms.uAspect.value = w / h;
  }
  resize();
  window.addEventListener('resize', resize);

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    mouse.tx = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.ty = -(e.clientY / window.innerHeight) * 2 + 1;
    mouse.tActive = 1;
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { mouse.tActive = 0; });

  const clock = new THREE.Clock();
  let raf = 0;
  function tick() {
    const dt = Math.min(clock.getDelta(), 0.05);
    const t = clock.elapsedTime;
    const ease = (k) => 1 - Math.exp(-dt * k);

    cur.morph += (target.morph - cur.morph) * ease(1.5);
    cur.x += (target.x - cur.x) * ease(2.2);
    cur.opacity += (target.opacity - cur.opacity) * ease(2.5);
    cur.scale += (target.scale - cur.scale) * ease(2.5);
    if (mouse.x === 9) { mouse.x = mouse.tx; mouse.y = mouse.ty; }
    mouse.x += (mouse.tx - mouse.x) * ease(6);
    mouse.y += (mouse.ty - mouse.y) * ease(6);
    mouse.active += (mouse.tActive - mouse.active) * ease(3);

    uniforms.uTime.value = t;
    uniforms.uMorph.value = cur.morph;
    uniforms.uOpacity.value = cur.opacity;
    uniforms.uMouse.value.set(mouse.x, mouse.y);
    uniforms.uMouseStrength.value = mouse.active;

    group.position.x = cur.x;
    group.scale.setScalar(cur.scale);
    const px = mouse.tActive ? mouse.x : 0, py = mouse.tActive ? mouse.y : 0;
    group.rotation.y = t * 0.13 + px * 0.25;
    group.rotation.x = Math.sin(t * 0.2) * 0.08 - py * 0.15 + Math.max(0, cur.morph - 2) * 0.3;
    group.rotation.z = Math.sin(t * 0.15) * 0.04;

    renderer.render(scene, camera);
    raf = requestAnimationFrame(tick);
  }
  tick();

  return {
    set(next) { Object.assign(target, next); },
    get mobileScale() { return mobile ? 0.72 : 1; },
    destroy() { cancelAnimationFrame(raf); renderer.dispose(); },
  };
}
