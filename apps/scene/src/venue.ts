/**
 * Festival fill behind the 3D crowd (test switch: ?crowd3d=1): the FOH (sound
 * desk) booth, a row of silly vendor tents, and delay line arrays flown on poles.
 * Each prop is merged into one vertex-coloured mesh (plus a glowing one for
 * signs and lamps), so the whole lot is only a handful of draw calls.
 * They keep clear of the pit as it grows.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { glows } from './bloom';

const DISPLAY = '"Bowlby One","Arial Black",Impact,sans-serif';

/** Collects coloured shapes and merges them into one mesh. */
class Kit {
  private lit: THREE.BufferGeometry[] = [];
  private glow: THREE.BufferGeometry[] = [];
  add(geo: THREE.BufferGeometry, color: string, pos: [number, number, number], rot: [number, number, number] = [0, 0, 0], glowing = false): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    g.deleteAttribute('uv');
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(1, 1, 1)));
    const c = new THREE.Color(color), n = g.attributes.position.count, col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    (glowing ? this.glow : this.lit).push(g);
    return this;
  }
  box(w: number, h: number, d: number, color: string, pos: [number, number, number], rot?: [number, number, number], glowing = false): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, pos, rot, glowing);
  }
  pole(h: number, r: number, color: string, x: number, z: number, y0 = 0): this {
    return this.add(new THREE.CylinderGeometry(r, r, h, 8), color, [x, y0 + h / 2, z]);
  }
  build(): THREE.Group {
    const g = new THREE.Group();
    if (this.lit.length) g.add(new THREE.Mesh(mergeGeometries(this.lit)!, new THREE.MeshToonMaterial({ vertexColors: true })));
    if (this.glow.length) { const m = new THREE.Mesh(mergeGeometries(this.glow)!, new THREE.MeshBasicMaterial({ vertexColors: true })); glows(m); g.add(m); }
    return g;
  }
}

/** A sign board with big text, as a texture (redrawn once the festival font has loaded). */
export function sign(text: string, bg: string, fg: string, w: number, h: number): THREE.Mesh {
  const c = document.createElement('canvas'); c.width = 512; c.height = Math.round(512 * h / w);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace; tex.anisotropy = 4;
  const draw = () => {
    const g = c.getContext('2d')!;
    g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
    g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(10, 10, c.width - 20, c.height - 20);
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    const lines = text.split('\n');
    let fs = c.height * (lines.length > 1 ? 0.36 : 0.56);
    g.font = `400 ${fs}px ${DISPLAY}`;
    const widest = Math.max(...lines.map((l) => g.measureText(l).width));
    if (widest > c.width * 0.88) { fs *= (c.width * 0.88) / widest; g.font = `400 ${fs}px ${DISPLAY}`; }
    lines.forEach((l, i) => g.fillText(l, c.width / 2, c.height / 2 + (i - (lines.length - 1) / 2) * fs * 1.05 + fs * 0.05));
    tex.needsUpdate = true;
  };
  draw();
  document.fonts?.ready.then(draw).catch(() => {});
  // Not on the bloom layer: bloom washes the lettering out.
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
}

/** Vendor tent: peaked striped canopy on poles, counter, bunting and a sign. Opens toward -z (the crowd). */
function tent(name: string, canopy: string, stripe: string, signBg: string, signFg: string): THREE.Group {
  const k = new Kit(), W = 4, D = 3.2, H = 2.5;
  for (const x of [-W / 2, W / 2]) for (const z of [-D / 2, D / 2]) k.pole(H, 0.06, '#e6e4ff', x, z);
  // Peaked roof: a four-sided pyramid in stripes
  const roof = new THREE.ConeGeometry(Math.hypot(W, D) / 2 + 0.15, 1.3, 4, 1).rotateY(Math.PI / 4).scale(1, 1, D / W);
  k.add(roof, canopy, [0, H + 0.65, 0]);
  for (let i = 0; i < 8; i++) k.box(W / 8 - 0.02, 0.32, 0.04, i % 2 ? stripe : canopy, [-W / 2 + (i + 0.5) * (W / 8), H - 0.1, -D / 2 - 0.02]); // valance
  k.box(W - 0.3, 1.0, 0.7, '#fffdf6', [0, 0.5, -D / 2 + 0.5]); // counter
  k.box(W - 0.2, 0.08, 0.85, stripe, [0, 1.04, -D / 2 + 0.5]);
  k.box(W, 1.9, 0.06, canopy, [0, 0.95 + 0.6, D / 2 - 0.05]); // back wall
  for (const x of [-W / 2 + 0.03, W / 2 - 0.03]) k.box(0.06, 2.3, D, stripe, [x, 1.15, 0]); // side walls
  // A few silly goods on the counter
  for (let i = 0; i < 5; i++) k.add(new THREE.CylinderGeometry(0.11, 0.11, 0.24, 10), ['#ff3d81', '#ffc21a', '#19d3c5', '#7c5cff', '#ffffff'][i], [-1.2 + i * 0.6, 1.2, -D / 2 + 0.5]);
  k.box(0.5, 0.5, 0.5, '#ffd27a', [1.4, 2.0, D / 2 - 0.4], [0, 0, 0], true); // lamp inside
  const g = k.build();
  const s = sign(name, signBg, signFg, 3.6, 0.9);
  s.position.set(0, H + 0.62, -D / 2 - 0.12);
  s.rotation.y = Math.PI; // face the crowd
  g.add(s);
  return g;
}

/** The sound desk booth: riser, roof on poles, a big mixing desk with glowing faders, a rack and a sign. */
function fohBooth(): THREE.Group {
  const k = new Kit(), W = 6, D = 4;
  k.box(W, 0.6, D, '#2a2160', [0, 0.3, 0]);
  k.box(W + 0.6, 0.12, D + 0.6, '#1c1640', [0, 3.8, 0]);
  k.box(W + 0.7, 0.4, 0.08, '#1c1640', [0, 3.55, -D / 2 - 0.3]);
  for (const x of [-W / 2 + 0.2, W / 2 - 0.2]) for (const z of [-D / 2 + 0.2, D / 2 - 0.2]) k.pole(3.2, 0.08, '#8f8ab8', x, z, 0.6);
  // Railing round the riser
  k.box(W, 0.06, 0.06, '#b8b4d8', [0, 1.5, -D / 2]);
  for (let i = 0; i <= 6; i++) k.box(0.05, 0.9, 0.05, '#b8b4d8', [-W / 2 + i * (W / 6), 1.05, -D / 2]);
  // Mixing desk, angled toward the stage, with rows of glowing buttons
  k.add(new RoundedBoxGeometry(3.6, 0.5, 1.4, 2, 0.08), '#3a3170', [0, 1.1, -0.75], [-0.25, 0, 0]);
  const cols = ['#19d3c5', '#ff3d81', '#ffc21a', '#7cff6b'];
  for (let i = 0; i < 16; i++) for (let j = 0; j < 3; j++) k.box(0.1, 0.04, 0.1, cols[(i + j) % 4], [-1.5 + i * 0.2, 1.38 - j * 0.1, -1.1 + j * 0.35], [-0.25, 0, 0], true);
  k.box(0.8, 0.5, 0.05, '#8fe1ff', [1.45, 1.75, -1.35], [-0.3, Math.PI, 0], true); // laptop screen, at the front of the desk
  k.box(0.8, 1.6, 0.8, '#1c1640', [-2.2, 1.4, 1.2]); // rack
  for (let j = 0; j < 5; j++) k.box(0.6, 0.06, 0.02, j % 2 ? '#ff3d81' : '#19d3c5', [-2.2, 0.9 + j * 0.25, 0.79], [0, 0, 0], true);
  const g = k.build();
  const s = sign('FOH', '#1c1640', '#ffc21a', 1.8, 0.5);
  s.position.set(0, 3.55, -D / 2 - 0.36); s.rotation.y = Math.PI;
  g.add(s);
  return g;
}

/** A delay line array flown from a pole: 6 cabinets hung in a gentle J, facing +z (away from the stage). */
function lineArray(): THREE.Group {
  const k = new Kit(), H = 8.5;
  k.pole(H, 0.14, '#3a3170', 0, 0);
  for (const s of [-1, 1]) k.box(0.5, 0.08, 0.5, '#3a3170', [s * 0.15, 0.04, 0]); // base plate
  k.box(1.6, 0.14, 0.14, '#8f8ab8', [0, H, 0.4]); // fly bar
  k.box(0.08, 0.6, 0.6, '#8f8ab8', [0, H - 0.1, 0.2]);
  let y = H - 0.35, tilt = 0.02, z = 0.55;
  for (let i = 0; i < 6; i++) {
    k.box(1.3, 0.34, 0.7, '#1d1838', [0, y, z], [tilt, 0, 0]);
    k.box(1.18, 0.24, 0.02, '#2f2a5c', [0, y, z + 0.36], [tilt, 0, 0]); // grille
    y -= 0.34 * Math.cos(tilt); z += 0.34 * Math.sin(tilt) * 0.5; tilt += 0.06;
  }
  return k.build();
}

const TENTS: [string, string, string, string, string][] = [
  ['SHRIMP\nIN A CAN', '#ff7a2f', '#fffdf6', '#fffdf6', '#ff3d81'],
  ['BUSTBLOCKER\nVIDEO', '#2b7bff', '#ffc21a', '#ffc21a', '#1c1266'],
  ['HOT DOG\nWATER', '#ef4545', '#ffd23f', '#ffd23f', '#ef4545'],
  ['GLOWSTICK\nREPAIR', '#7c3aed', '#19d3c5', '#19d3c5', '#1c1266'],
  ['LOST\nSOCKS', '#23c9a9', '#fffdf6', '#fffdf6', '#7c3aed'],
  ['DJ\nREQUESTS\n(IGNORED)', '#ff5fa8', '#fffdf6', '#1c1266', '#ffc21a'],
];

/** Where mods stand behind the desk, relative to the booth (on the riser, facing the stage). */
export const BOOTH_SPOTS: [number, number][] = [[0, 0.4], [-1.2, 0.4], [1.2, 0.4]];
export const RISER = 0.6;

export class Venue {
  readonly group = new THREE.Group();
  readonly booth = fohBooth();
  private tents: THREE.Group[] = [];
  private arrays: THREE.Group[] = [];

  constructor() {
    this.group.add(this.booth);
    TENTS.forEach((t) => { const g = tent(...t); this.tents.push(g); this.group.add(g); });
    for (let i = 0; i < 4; i++) { const a = lineArray(); this.arrays.push(a); this.group.add(a); }
  }

  /** Keep everything just behind and beside the pit (w = half-width, d = back edge). */
  update(w: number, d: number): void {
    const back = Math.max(d + 3.5, 19);
    this.booth.position.set(0, 0, Math.min(back + 2, 25));
    // Tents in a shallow arc behind the booth, facing the crowd
    const n = this.tents.length;
    this.tents.forEach((g, i) => {
      const side = i % 2 ? 1 : -1, k = Math.floor(i / 2); // pairs out from the middle
      const x = side * (6.5 + k * 5.2), z = Math.min(back + 4.5 - k * 1.2, 28.5 - k * 1.2);
      g.position.set(x, 0, z);
      g.rotation.y = -side * (0.08 + k * 0.14); // turned a little toward the middle
      void n;
    });
    // Delay towers: two just outside the pit's sides (between the fence and the food stalls), two further out by the canyon walls
    const pos: [number, number][] = [[-(w + 1.4), d * 0.7], [w + 1.4, d * 0.7], [-(w + 9), d + 2], [w + 9, d + 2]];
    this.arrays.forEach((a, i) => a.position.set(pos[i][0], 0, pos[i][1]));
  }
}
