/**
 * 3D Bibo test page (/panel/bibo3d.html). Not used by the stream.
 * One Bibo built entirely from simple rounded shapes, with cartoon shading and
 * the same white "paper cut" edge as the flat art, so the look can be judged
 * before anything is rebuilt. The flat Bibo with the same look sits beside it.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BODY_COLORS, BODY_COLOR_NAMES, SHIRT_COLORS, SHIRT_COLOR_NAMES, HEAD_TOP, type HeadId } from '@bibos/shared';
import { HEAD_ART, HAT_ART, EXTRA_ART, bodyArt, shadowArt, PAPER, INK } from '@bibos/bibo-art';

type Head = 'dog' | 'cat' | 'frog';
type Hat = 'none' | 'bucket' | 'party' | 'crown';
type Extra = 'none' | 'shades' | 'kandi';
type Move = 'groove' | 'dance' | 'jump' | 'hands' | 'clap' | 'lighter' | 'phone' | 'flag' | 'jetpack';
const look = { head: 'dog' as Head, hat: 'bucket' as Hat, extra: 'none' as Extra, body: 1, shirt: 2, pattern: 1, edge: true, lights: true };
let move: Move = 'groove', moveAt = 0;

/* ---------- renderer, camera, stage ---------- */
const host = document.getElementById('stage')!;
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
host.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
camera.position.set(2.2, 1.9, 5.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.15, 0);
controls.enableDamping = true;
controls.minDistance = 2.2; controls.maxDistance = 14;
controls.maxPolarAngle = Math.PI * 0.53;

// Festival-ish sky: purple to pink, like the show.
const sky = document.createElement('canvas'); sky.width = 4; sky.height = 256;
{ const g = sky.getContext('2d')!, gr = g.createLinearGradient(0, 0, 0, 256);
  gr.addColorStop(0, '#1b0f5c'); gr.addColorStop(0.6, '#6a2bb8'); gr.addColorStop(1, '#ff6aa8');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 256); }
const skyTex = new THREE.CanvasTexture(sky); skyTex.colorSpace = THREE.SRGBColorSpace;
scene.background = skyTex;

const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshToonMaterial({ color: '#2a1c7a' }));
ground.rotation.x = -Math.PI / 2;
scene.add(ground);

const hemi = new THREE.HemisphereLight('#c9b8ff', '#2a1c7a', 1.3);
const key = new THREE.DirectionalLight('#fff4e6', 2.2); key.position.set(3, 6, 5);
scene.add(hemi, key);
// Stage lights: two colored lights sweeping round, so you can see how they'd light a 3D Bibo.
const pinkL = new THREE.PointLight('#ff3d81', 14, 9, 1.4), cyanL = new THREE.PointLight('#19d3c5', 14, 9, 1.4);
scene.add(pinkL, cyanL);

/* ---------- materials ---------- */
const ramp = (() => { // 3-step cartoon shading
  const t = new THREE.DataTexture(new Uint8Array([110, 110, 110, 255, 190, 190, 190, 255, 255, 255, 255, 255]), 3, 1);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();
const toon = (c: string, map?: THREE.Texture) => new THREE.MeshToonMaterial({ color: map ? '#ffffff' : c, gradientMap: ramp, map });
const flat = (c: string) => new THREE.MeshBasicMaterial({ color: c });
// White paper edge: each shape drawn again, pushed out along its normals, back faces only.
const edgeMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  uniforms: { w: { value: 0.028 }, c: { value: new THREE.Color(PAPER) } },
  vertexShader: `uniform float w; void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec3 n = normalize(normalMatrix * normal);
    mv.xyz += n * w;
    gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform vec3 c; void main() { gl_FragColor = vec4(c, 1.0); }`,
});

const S = (r = 1) => new THREE.SphereGeometry(r, 32, 20);
const edges: THREE.Mesh[] = [];
function part(geo: THREE.BufferGeometry, mat: THREE.Material, parent: THREE.Object3D, pos: [number, number, number], scale: [number, number, number] = [1, 1, 1], rot: [number, number, number] = [0, 0, 0], edge = true): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(...pos); m.scale.set(...scale); m.rotation.set(...rot);
  parent.add(m);
  if (edge) { const e = new THREE.Mesh(geo, edgeMat); m.add(e); e.visible = look.edge; edges.push(e); }
  return m;
}

/* ---------- the Bibo ---------- */
const root = new THREE.Group(); scene.add(root);
const shadow = new THREE.Mesh(new THREE.CircleGeometry(0.5, 32), new THREE.MeshBasicMaterial({ color: '#0a0632', transparent: true, opacity: 0.35 }));
shadow.rotation.x = -Math.PI / 2; shadow.position.y = 0.005; scene.add(shadow);
let props: Record<'lighter' | 'phone' | 'flag' | 'jetpack', THREE.Group> = { lighter: new THREE.Group(), phone: new THREE.Group(), flag: new THREE.Group(), jetpack: new THREE.Group() };
let flames: THREE.Mesh[] = [], flagCloth: THREE.Mesh | null = null, lighterGlow: THREE.PointLight | null = null;
let body = new THREE.Group(), head = new THREE.Group(), armL = new THREE.Group(), armR = new THREE.Group(), legL = new THREE.Group(), legR = new THREE.Group();

function shirtTexture(): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = SHIRT_COLORS[look.shirt]; g.fillRect(0, 0, 128, 128);
  g.fillStyle = 'rgba(255,253,246,.8)';
  if (look.pattern === 1) for (const y of [22, 50, 78]) g.fillRect(0, y, 128, 13);
  if (look.pattern === 2) { g.beginPath(); g.moveTo(74, 14); g.lineTo(44, 66); g.lineTo(62, 66); g.lineTo(52, 112); g.lineTo(86, 54); g.lineTo(68, 54); g.closePath(); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

function build(): void {
  root.clear(); edges.length = 0;
  const skin = toon(BODY_COLORS[look.body]);
  const shirt = SHIRT_COLORS[look.shirt];
  const pants = toon('#2a2277'), paper = toon(PAPER), ink = flat(INK), white = flat('#ffffff');

  // Legs and feet
  for (const s of [-1, 1]) {
    const leg = new THREE.Group(); leg.position.set(s * 0.14, 0.36, 0); root.add(leg);
    part(new THREE.CapsuleGeometry(0.095, 0.2, 6, 16), pants, leg, [0, -0.17, 0]);
    part(S(), paper, leg, [s * 0.03, -0.32, 0.06], [0.15, 0.08, 0.2]);
    if (s < 0) legL = leg; else legR = leg;
  }

  // Torso: a soft rounded block in the shirt color (front face carries the pattern)
  body = new THREE.Group(); body.position.y = 0.36; root.add(body);
  const front = toon(shirt, shirtTexture()), side = toon(shirt);
  part(new RoundedBoxGeometry(0.64, 0.66, 0.46, 5, 0.17), [side, side, side, side, front, front] as unknown as THREE.Material, body, [0, 0.31, 0]);

  // Arms: pivot at the shoulder, sleeve in the shirt color, round hand
  for (const s of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(s * 0.34, 0.56, 0); body.add(arm);
    part(S(0.11), toon(look.shirt === 3 ? '#dcd8ff' : shirt), arm, [0, 0, 0]);
    part(new THREE.CapsuleGeometry(0.07, 0.3, 6, 12), skin, arm, [0, -0.2, 0]);
    part(S(0.085), skin, arm, [0, -0.42, 0]);
    arm.rotation.z = s * 0.35;
    if (s < 0) armL = arm; else armR = arm;
  }
  if (look.extra === 'kandi') for (const s of [-1, 1]) { // bead bracelets
    const arm = s < 0 ? armL : armR;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; part(S(0.025), flat(['#ff3d81', '#ffc21a', '#19d3c5', '#7c5cff'][i % 4]), arm, [Math.cos(a) * 0.08, -0.33, Math.sin(a) * 0.08], [1, 1, 1], [0, 0, 0], false); }
  }

  // Head (same placement as the flat art: 1.42 up, scaled 0.92)
  head = new THREE.Group(); head.position.y = 1.42 - 0.36; head.scale.setScalar(0.92); body.add(head);
  const eyes = (dx: number, y: number, r: number, z: number) => {
    for (const s of [-1, 1]) {
      part(S(r), white, head, [s * dx, y, z], [1, 1, 0.55]);
      part(S(r * 0.55), ink, head, [s * (dx - r * 0.15), y - r * 0.1, z + r * 0.42], [1, 1, 0.5], [0, 0, 0], false);
      part(S(r * 0.17), white, head, [s * (dx - r * 0.3) + r * 0.12, y + r * 0.18, z + r * 0.6], [1, 1, 1], [0, 0, 0], false);
    }
  };
  if (look.head === 'dog') {
    part(S(), skin, head, [0, 0, 0], [0.47, 0.44, 0.42]);
    for (const s of [-1, 1]) part(S(), toon('#6b3f2a'), head, [s * 0.47, -0.05, -0.02], [0.13, 0.3, 0.2], [0, 0, s * 0.3]);
    eyes(0.19, 0.1, 0.11, 0.33);
    part(S(), toon('#fff6d8'), head, [0, -0.19, 0.3], [0.25, 0.17, 0.17]);
    part(S(), ink, head, [0, -0.1, 0.45], [0.1, 0.07, 0.07], [0, 0, 0], false);
    part(new RoundedBoxGeometry(0.11, 0.14, 0.05, 3, 0.025), toon('#ff7aa8'), head, [0, -0.34, 0.37], [1, 1, 1], [0.3, 0, 0], false);
  } else if (look.head === 'cat') {
    part(S(), skin, head, [0, -0.03, 0], [0.5, 0.42, 0.42]);
    for (const s of [-1, 1]) {
      part(new THREE.ConeGeometry(0.17, 0.36, 4), skin, head, [s * 0.3, 0.36, 0], [1, 1, 0.6], [0, Math.PI / 4, -s * 0.35]);
      part(new THREE.ConeGeometry(0.1, 0.22, 4), toon('#ffb3cf'), head, [s * 0.3, 0.34, 0.07], [1, 1, 0.3], [0, Math.PI / 4, -s * 0.35], false);
    }
    for (const s of [-1, 1]) {
      part(S(), white, head, [s * 0.2, 0.02, 0.34], [0.12, 0.13, 0.07]);
      part(S(), ink, head, [s * 0.2, 0.02, 0.4], [0.05, 0.11, 0.03], [0, 0, 0], false);
    }
    part(new THREE.ConeGeometry(0.05, 0.06, 3), toon('#ff7aa8'), head, [0, -0.13, 0.42], [1, 1, 1], [Math.PI, 0, 0], false);
  } else {
    part(S(), skin, head, [0, -0.03, 0], [0.58, 0.4, 0.44]);
    for (const s of [-1, 1]) part(S(0.19), skin, head, [s * 0.28, 0.32, 0.12]);
    eyes(0.28, 0.34, 0.13, 0.26);
    part(new THREE.TorusGeometry(0.3, 0.025, 8, 24, Math.PI * 0.8), ink, head, [0, -0.02, 0.38], [1, 0.7, 1], [0, 0, Math.PI * 1.1], false);
    for (const s of [-1, 1]) part(S(), toon('#ff9ec4'), head, [s * 0.4, -0.11, 0.3], [0.08, 0.05, 0.03], [0, 0, 0], false);
  }
  if (look.extra === 'shades') {
    const ex = look.head === 'frog' ? 0.28 : look.head === 'cat' ? 0.21 : 0.19, ey = look.head === 'frog' ? 0.34 : look.head === 'cat' ? 0.02 : 0.1;
    const z = look.head === 'frog' ? 0.4 : 0.44;
    for (const s of [-1, 1]) part(new RoundedBoxGeometry(0.3, 0.2, 0.04, 3, 0.05), flat(INK), head, [s * ex, ey, z], [1, 1, 1], [0, s * 0.18, 0]);
    part(new THREE.BoxGeometry(0.12, 0.04, 0.03), flat(INK), head, [0, ey + 0.03, z + 0.02], [1, 1, 1], [0, 0, 0], false);
  }

  // Hat sits on the head top, like the flat art's anchor
  const top = -HEAD_TOP[look.head as HeadId];
  if (look.hat === 'bucket') {
    part(new THREE.CylinderGeometry(0.3, 0.4, 0.3, 32), toon('#ffc21a'), head, [0, top + 0.1, 0]);
    part(new THREE.CylinderGeometry(0.405, 0.38, 0.08, 32), toon('#ff3d81'), head, [0, top + 0.05, 0], [1, 1, 1], [0, 0, 0], false);
    part(new THREE.CylinderGeometry(0.6, 0.62, 0.07, 40), toon('#ffc21a'), head, [0, top - 0.04, 0], [1, 1, 1], [-0.08, 0, 0]);
  } else if (look.hat === 'party') {
    const cone = part(new THREE.ConeGeometry(0.24, 0.62, 32), toon('#ff3d81'), head, [0.04, top + 0.28, 0], [1, 1, 1], [0, 0, -0.12]);
    part(new THREE.CylinderGeometry(0.15, 0.17, 0.1, 32), toon('#ffc21a'), cone, [0, -0.08, 0], [1, 1, 1], [0, 0, 0], false);
    part(S(0.09), toon('#19d3c5'), cone, [0, 0.33, 0]);
  } else if (look.hat === 'crown') {
    const crown = new THREE.Group(); crown.position.y = top + 0.12; head.add(crown);
    part(new THREE.CylinderGeometry(0.33, 0.31, 0.16, 32, 1, true), toon('#ffc21a'), crown, [0, 0, 0]);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; part(new THREE.ConeGeometry(0.07, 0.2, 8), toon('#ffc21a'), crown, [Math.sin(a) * 0.31, 0.17, Math.cos(a) * 0.31], [1, 1, 1], [0, 0, 0], false); }
    part(S(0.055), toon('#ff3d81'), crown, [0, 0.01, 0.33], [1, 1, 0.6], [0, 0, 0], false);
  }
  buildProps(skin, shirt);
  drawFlat();
}

/** Things they hold (lighter, phone, flag) follow the right hand; the jetpack sits on the back. */
function buildProps(skin: THREE.Material, shirt: string): void {
  flames = [];
  const fire = (c: string) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const flame = (parent: THREE.Object3D, pos: [number, number, number], size: number, down = false) => {
    const g = new THREE.Group(); g.position.set(...pos); if (down) g.rotation.x = Math.PI; parent.add(g);
    const outer = part(new THREE.ConeGeometry(size, size * 3.2, 16), fire('#ff7a2f'), g, [0, size * 1.4, 0], [1, 1, 1], [0, 0, 0], false);
    part(S(size), fire('#ff7a2f'), g, [0, 0, 0], [1, 1, 1], [0, 0, 0], false);
    part(new THREE.ConeGeometry(size * 0.55, size * 2, 16), fire('#ffe27a'), g, [0, size * 0.9, 0], [1, 1, 1], [0, 0, 0], false);
    flames.push(outer.parent as THREE.Mesh);
  };

  // Lighter: little red lighter, flickering flame, warm glow on their face
  const L = props.lighter = new THREE.Group(); body.add(L);
  part(new RoundedBoxGeometry(0.08, 0.15, 0.045, 3, 0.015), toon('#ef4545'), L, [0, 0.02, 0]);
  part(new THREE.BoxGeometry(0.075, 0.04, 0.04), toon('#c9c9d6'), L, [0, 0.11, 0], [1, 1, 1], [0, 0, 0], false);
  flame(L, [0, 0.16, 0], 0.035);
  lighterGlow = new THREE.PointLight('#ffb35a', 2.5, 2.2, 1.5); lighterGlow.position.set(0, 0.25, 0.05); L.add(lighterGlow);

  // Phone: filming the stage, flash on, screen facing them
  const P = props.phone = new THREE.Group(); body.add(P);
  part(new RoundedBoxGeometry(0.17, 0.3, 0.03, 3, 0.025), toon('#1c1640'), P, [0, 0.1, 0]);
  part(new THREE.PlaneGeometry(0.14, 0.26), new THREE.MeshBasicMaterial({ color: '#8fe1ff', toneMapped: false }), P, [0, 0.1, -0.017], [1, 1, 1], [0, Math.PI, 0], false);
  part(S(0.028), toon('#3a3466'), P, [-0.045, 0.2, 0.018], [1, 1, 0.4], [0, 0, 0], false);
  part(S(0.02), new THREE.MeshBasicMaterial({ color: '#fffbe0', toneMapped: false }), P, [0.0, 0.2, 0.02], [1, 1, 0.4], [0, 0, 0], false);

  // Flag: pole in hand, cloth in their body color with a badge in their shirt color
  const F = props.flag = new THREE.Group(); body.add(F);
  part(new THREE.CylinderGeometry(0.022, 0.022, 1.9, 10), toon('#e6e4ff'), F, [0, 0.75, 0]);
  part(S(0.045), toon('#ffc21a'), F, [0, 1.71, 0]);
  const fc = document.createElement('canvas'); fc.width = 128; fc.height = 80;
  { const g = fc.getContext('2d')!; g.fillStyle = BODY_COLORS[look.body]; g.fillRect(0, 0, 128, 80);
    g.fillStyle = PAPER; g.beginPath(); g.arc(64, 40, 24, 0, Math.PI * 2); g.fill();
    g.fillStyle = shirt; g.beginPath(); g.arc(64, 40, 17, 0, Math.PI * 2); g.fill(); }
  const ft = new THREE.CanvasTexture(fc); ft.colorSpace = THREE.SRGBColorSpace;
  const clothGeo = new THREE.PlaneGeometry(0.95, 0.6, 16, 6); clothGeo.translate(0.475, 0, 0);
  flagCloth = part(clothGeo, new THREE.MeshToonMaterial({ map: ft, gradientMap: ramp, side: THREE.DoubleSide }), F, [0.02, 1.35, 0], [1, 1, 1], [0, 0, 0], false);
  flagCloth.userData.base = Float32Array.from(clothGeo.attributes.position.array);

  // Jetpack (subscriber perk): twin tanks on the back, flames out the bottom
  const J = props.jetpack = new THREE.Group(); J.position.set(0, 0.32, -0.3); body.add(J);
  for (const s of [-1, 1]) {
    part(new THREE.CapsuleGeometry(0.1, 0.32, 6, 16), toon('#c9c9d6'), J, [s * 0.13, 0, 0]);
    part(new THREE.CylinderGeometry(0.07, 0.09, 0.08, 16), toon('#4a4a63'), J, [s * 0.13, -0.27, 0], [1, 1, 1], [0, 0, 0], false);
    part(new THREE.CylinderGeometry(0.105, 0.105, 0.05, 16), toon('#ff3d81'), J, [s * 0.13, 0.08, 0], [1, 1, 1], [0, 0, 0], false);
    flame(J, [s * 0.13, -0.33, 0], 0.095, true);
  }
  void skin;
}

/* ---------- moves, to a 124 bpm beat ---------- */
const BPM = 124;
const DOWN = new THREE.Vector3(0, -1, 0), clapDir = new THREE.Vector3();
function animate(t: number): void {
  const b = (t * BPM) / 60, ph = (b % 1), beatPulse = Math.pow(1 - ph, 3);
  const age = t - moveAt;
  let y = 0, squash = 1, lean = 0, turn = 0, aL = 0.35, aR = -0.35, fL = 0, fR = 0, nod = beatPulse * 0.08, legLift = 0;
  if (move === 'groove') {
    y = Math.abs(Math.sin(b * Math.PI)) * 0.05; squash = 1 - beatPulse * 0.05;
    lean = Math.sin(b * Math.PI) * 0.06;
    aL = 0.35 + Math.sin(b * Math.PI) * 0.15; aR = -0.35 + Math.sin(b * Math.PI) * 0.15;
  } else if (move === 'dance') {
    const s = Math.sin(b * Math.PI);
    lean = s * 0.18; turn = Math.sin(b * Math.PI * 0.5) * 0.5; y = Math.abs(s) * 0.12;
    aL = 2.2 + s * 0.6; aR = -0.6 + s * 0.6; fL = -0.3; fR = 0.3;
    legLift = s;
  } else if (move === 'jump') {
    const k = (b * 0.5) % 1, air = Math.sin(k * Math.PI);
    y = air * 0.7; squash = k < 0.08 || k > 0.92 ? 0.85 : 1 + air * 0.08;
    aL = 0.5 + air * 2.2; aR = -0.5 - air * 2.2;
  } else if (move === 'hands') {
    y = Math.abs(Math.sin(b * Math.PI)) * 0.06;
    aL = 2.45 + Math.sin(t * 7) * 0.15; aR = -2.45 + Math.sin(t * 7 + 1) * 0.15;
    lean = Math.sin(b * Math.PI) * 0.06;
  } else if (move === 'clap') {
    y = Math.abs(Math.sin(b * Math.PI)) * 0.04;
  } else if (move === 'lighter' || move === 'phone') {
    // Slow side-to-side sway, like a crowd during a breakdown
    lean = Math.sin(b * Math.PI * 0.25) * 0.1; y = Math.abs(Math.sin(b * Math.PI)) * 0.03;
  } else if (move === 'flag') {
    lean = Math.sin(b * Math.PI * 0.5) * 0.08; y = Math.abs(Math.sin(b * Math.PI)) * 0.05;
  } else if (move === 'jetpack') {
    y = 0.6 + Math.sin(t * 1.8) * 0.15; lean = Math.sin(t * 1.3) * 0.12; turn = Math.sin(t * 0.7) * 0.3;
    aL = 1.25 + Math.sin(t * 3) * 0.1; aR = -1.25 - Math.sin(t * 3) * 0.1;
  }
  void age;
  root.position.y = y;
  root.scale.set(1 / Math.sqrt(squash), squash, 1 / Math.sqrt(squash));
  body.rotation.set(0, turn, lean);
  head.rotation.set(-nod + 0.05, Math.sin(b * Math.PI * 0.5) * 0.15, -lean * 0.6);
  // Arms: z swings out/up, x swings forward (clap)
  armL.rotation.set(fL, 0, -aL); armR.rotation.set(fR, 0, -aR);
  if (move === 'clap') {
    // Point each arm from its shoulder at a spot in front of the chest; hands snap together on every beat.
    const gap = ph < 0.12 ? 0 : Math.min(1, (ph - 0.12) / 0.25) * (ph > 0.75 ? (1 - ph) / 0.25 : 1);
    for (const [arm, s] of [[armL, -1], [armR, 1]] as const) {
      clapDir.set(s * (-0.02 + gap * 0.25) - arm.position.x, 0.66 - arm.position.y, 0.38).normalize();
      arm.quaternion.setFromUnitVectors(DOWN, clapDir);
    }
  }
  // Holding something up in the right hand
  const hold = move === 'lighter' || move === 'phone' || move === 'flag';
  // Held out to the side and a little forward, so the prop clears the big head, ears and hat brims.
  if (move === 'lighter') armR.quaternion.setFromUnitVectors(DOWN, clapDir.set(0.75, 0.6, 0.45).normalize());
  if (move === 'phone') armR.quaternion.setFromUnitVectors(DOWN, clapDir.set(0.15, 0.75, 0.75).normalize());
  if (move === 'flag') armR.quaternion.setFromUnitVectors(DOWN, clapDir.set(0.75, 0.6 + Math.sin(b * Math.PI * 0.5) * 0.15, 0.45).normalize());
  for (const [k, g] of Object.entries(props)) g.visible = k === move;
  if (hold) {
    const g = props[move as 'lighter' | 'phone' | 'flag'];
    g.position.set(0, -0.42, 0).applyQuaternion(armR.quaternion).add(armR.position);
    if (move === 'phone') g.position.z += 0.08;
    if (move === 'lighter') g.position.y += 0.07; // sits up out of the fist
    // The flag waves outward only (never swings back into the head); the lighter just stays upright.
    if (move === 'flag') g.rotation.set(0.15, 0, -0.3 - (1 + Math.sin(b * Math.PI * 0.5)) * 0.15);
    else g.rotation.set(0, 0, -lean * 0.5);
  }
  for (const f of flames) f.scale.set(1, 0.8 + Math.random() * 0.45, 1);
  if (lighterGlow) lighterGlow.intensity = 2 + Math.random() * 1;
  if (flagCloth && move === 'flag') { // ripple the cloth
    const pos = flagCloth.geometry.attributes.position as THREE.BufferAttribute, base = flagCloth.userData.base as Float32Array;
    for (let i = 0; i < pos.count; i++) {
      const x = base[i * 3];
      pos.setZ(i, Math.sin(x * 7 - t * 8) * 0.07 * x);
      pos.setY(i, base[i * 3 + 1] - x * x * 0.08);
    }
    pos.needsUpdate = true; flagCloth.geometry.computeVertexNormals();
  }
  legL.rotation.x = move === 'dance' ? Math.max(0, legLift) * -0.6 : 0;
  legR.rotation.x = move === 'dance' ? Math.max(0, -legLift) * -0.6 : 0;
  const sh = 1 - Math.min(0.6, y) * 0.6;
  shadow.scale.set(sh, sh, 1);
  (shadow.material as THREE.MeshBasicMaterial).opacity = 0.35 * sh;
}

/* ---------- flat Bibo for comparison (same pieces the stream uses) ---------- */
function drawFlat(): void {
  const c = document.getElementById('flat') as HTMLCanvasElement | null;
  if (!c) return;
  const g = c.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, c.width, c.height);
  const u = 150;
  g.setTransform(u, 0, 0, u, c.width / 2, c.height - 40);
  g.save(); g.scale(0.84, 0.24); shadowArt(g); g.restore();
  const bodyC = BODY_COLORS[look.body], shirt = SHIRT_COLORS[look.shirt];
  // arms
  for (const s of [-1, 1]) {
    g.beginPath(); g.moveTo(s * 0.32, -0.86); g.lineTo(s * 0.5, -0.45);
    g.lineCap = 'round'; g.strokeStyle = PAPER; g.lineWidth = 0.23; g.stroke();
    g.strokeStyle = bodyC; g.lineWidth = 0.15; g.stroke();
  }
  bodyArt(g, look.pattern, false, shirt, PAPER);
  g.save(); g.translate(0, -1.42); g.scale(0.92, 0.92);
  HEAD_ART[look.head as HeadId](g, bodyC, false);
  EXTRA_ART[look.extra](g, look.head as HeadId, false);
  if (look.hat !== 'none') { g.translate(0, HEAD_TOP[look.head as HeadId]); HAT_ART[look.hat](g, false); }
  g.restore();
}

/* ---------- controls ---------- */
function buttons<T>(id: string, items: readonly T[], label: (v: T, i: number) => string, isOn: (v: T, i: number) => boolean, pick: (v: T, i: number) => void, swatch?: (i: number) => string): void {
  const box = document.getElementById(id)!;
  const render = () => {
    box.innerHTML = '';
    items.forEach((v, i) => {
      const b = document.createElement('button');
      if (swatch) { b.className = 'sw'; b.style.background = swatch(i); b.title = label(v, i); }
      else b.textContent = label(v, i);
      if (isOn(v, i)) b.classList.add('on');
      b.onclick = () => { pick(v, i); render(); };
      box.appendChild(b);
    });
  };
  render();
}
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
buttons('moves', ['groove', 'dance', 'jump', 'hands', 'clap', 'lighter', 'phone', 'flag', 'jetpack'] as Move[], cap, (v) => v === move, (v) => { move = v; moveAt = clock.getElapsedTime(); });
buttons('heads', ['dog', 'cat', 'frog'] as Head[], cap, (v) => v === look.head, (v) => { look.head = v; build(); });
buttons('hats', ['none', 'bucket', 'party', 'crown'] as Hat[], cap, (v) => v === look.hat, (v) => { look.hat = v; build(); });
buttons('extras', ['none', 'shades', 'kandi'] as Extra[], cap, (v) => v === look.extra, (v) => { look.extra = v; build(); });
buttons('bodies', BODY_COLOR_NAMES, (v) => v, (_, i) => i === look.body, (_, i) => { look.body = i; build(); }, (i) => BODY_COLORS[i]);
buttons('shirts', SHIRT_COLOR_NAMES, (v) => v, (_, i) => i === look.shirt, (_, i) => { look.shirt = i; build(); }, (i) => SHIRT_COLORS[i]);
buttons('patterns', ['plain', 'stripe', 'bolt'], cap, (_, i) => i === look.pattern, (_, i) => { look.pattern = i; build(); });
buttons('looks', ['Paper edge', 'Stage lights', 'Spin'], (v) => v, (v) => (v === 'Paper edge' ? look.edge : v === 'Stage lights' ? look.lights : controls.autoRotate), (v) => {
  if (v === 'Paper edge') { look.edge = !look.edge; for (const e of edges) e.visible = look.edge; }
  else if (v === 'Stage lights') look.lights = !look.lights;
  else controls.autoRotate = !controls.autoRotate;
});
controls.autoRotateSpeed = 1.2;

/* ---------- loop ---------- */
const clock = new THREE.Clock();
function resize(): void {
  const w = host.clientWidth, h = host.clientHeight;
  renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();
build();
renderer.setAnimationLoop(() => {
  const t = clock.getElapsedTime();
  animate(t);
  pinkL.visible = cyanL.visible = look.lights;
  pinkL.position.set(Math.sin(t * 0.9) * 2.6, 2.4, Math.cos(t * 0.9) * 2.6);
  cyanL.position.set(Math.sin(t * 0.9 + Math.PI) * 2.6, 2.0, Math.cos(t * 0.9 + Math.PI) * 2.6);
  controls.update();
  renderer.render(scene, camera);
});
(window as unknown as { __b3: unknown }).__b3 = { look, build, scene, renderer, setMove: (m: Move) => { move = m; } };
