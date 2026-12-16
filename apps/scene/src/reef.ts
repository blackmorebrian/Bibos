/**
 * Underwater, with the 3D crowd: the festival's stalls and tents turn into sea life.
 * Giant clams (with glowing pearls) where the pit-side stalls stand, big glowing
 * jellyfish and spiral shells where the vendor tents are, and a ring of crabs dancing
 * to the beat where the pit fence would be. Follows the pit as it grows.
 */
import * as THREE from 'three';
import { glows } from './bloom';
import { S } from './sim';

const toon = (color: string) => new THREE.MeshToonMaterial({ color });

/** A scalloped half-disc shell, standing up in the xy plane, hinge at the origin. */
function scallopGeo(r: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  const N = 60;
  for (let i = 0; i <= N; i++) {
    const q = (i / N) * Math.PI, k = r * (1 + 0.07 * Math.abs(Math.sin(q * 7)));
    s.lineTo(Math.cos(q) * k, Math.sin(q) * k);
  }
  s.lineTo(0, 0);
  return new THREE.ExtrudeGeometry(s, { depth: 0.18, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.12, bevelSegments: 2 });
}

/** Giant clam: bottom shell flat, top shell propped open, a glowing pearl inside. Opens toward +z. */
function clam(color: string, inner: string): { g: THREE.Group; top: THREE.Object3D; pearl: THREE.Mesh } {
  const g = new THREE.Group(), geo = scallopGeo(1.8), m = toon(color);
  // Shells fan out from a hinge at the back (z -0.9) toward +z
  const bottom = new THREE.Mesh(geo, m); bottom.rotation.x = Math.PI / 2; bottom.position.set(0, 0.4, -0.9);
  const inside = new THREE.Mesh(new THREE.CircleGeometry(1.6, 30, Math.PI, Math.PI), toon(inner));
  inside.rotation.x = -Math.PI / 2; inside.position.set(0, 0.42, -0.9);
  const hinge = new THREE.Group(); hinge.position.set(0, 0.5, -0.9);
  const top = new THREE.Mesh(geo, m); top.rotation.x = Math.PI / 2; top.position.y = 0.3;
  hinge.add(top);
  hinge.rotation.x = -0.6;
  const pearl = new THREE.Mesh(new THREE.SphereGeometry(0.42, 20, 14), new THREE.MeshBasicMaterial({ color: '#fff4fb' }));
  pearl.position.set(0, 0.85, 0);
  glows(pearl);
  g.add(bottom, inside, hinge, pearl);
  return { g, top: hinge, pearl };
}

/** Spiral shell (a conch), lying on its side. */
function conch(color: string, stripe: string): THREE.Group {
  const g = new THREE.Group(), m = toon(color), sm = toon(stripe);
  for (let i = 0; i < 6; i++) {
    const r = 1.4 * Math.pow(0.78, i);
    const t = new THREE.Mesh(new THREE.TorusGeometry(r, r * 0.55, 10, 20), i % 2 ? sm : m);
    t.position.set(-i * 0.55, r * 0.9 + 0.1, 0);
    t.rotation.y = Math.PI / 2;
    g.add(t);
  }
  const lip = new THREE.Mesh(new THREE.ConeGeometry(1.5, 2.2, 16, 1, true), toon('#ffd3e0'));
  lip.rotation.z = -Math.PI / 2; lip.position.set(1.3, 1.35, 0);
  g.add(lip);
  return g;
}

/** Shared clock for the tentacles' wiggle (a vertex shader bends them, so they cost nothing per frame). */
const jellyTime = { value: 0 };

/**
 * Tentacles and frilly mouth arms for one jellyfish, merged into a single mesh. Each strand hangs
 * from the bell's rim; the shader makes it ripple, more toward the tip, like it's trailing in water.
 */
function tentacleGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const add = (geo: THREE.BufferGeometry, x: number, z: number, phase: number, kind: number) => {
    geo.translate(x, 0.15, z);
    const n = geo.attributes.position.count;
    geo.setAttribute('aPhase', new THREE.BufferAttribute(new Float32Array(n).fill(phase), 1));
    geo.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(n).fill(kind), 1));
    parts.push(geo.index ? geo.toNonIndexed() : geo);
  };
  // Long thin tentacles round the rim
  for (let i = 0; i < 12; i++) {
    const q = (i / 12) * Math.PI * 2, len = 3.2 + ((i * 7) % 5) * 0.45;
    add(new THREE.CylinderGeometry(0.045, 0.008, len, 5, 40, true).translate(0, -len / 2, 0), Math.cos(q) * 0.95, Math.sin(q) * 0.95, i * 1.37, 0);
  }
  // Four shorter, thicker frilly mouth arms in the middle
  for (let i = 0; i < 4; i++) {
    const q = (i / 4) * Math.PI * 2 + 0.4, len = 2.1;
    add(new THREE.CylinderGeometry(0.16, 0.03, len, 6, 30, true).translate(0, -len / 2, 0), Math.cos(q) * 0.25, Math.sin(q) * 0.25, i * 2.1 + 0.5, 1);
  }
  const all = parts.map((g) => { g.deleteAttribute('uv'); g.deleteAttribute('normal'); return g; });
  // mergeGeometries isn't needed for plain non-indexed parts: just concatenate the attributes
  const out = new THREE.BufferGeometry();
  for (const name of ['position', 'aPhase', 'aKind']) {
    const size = all[0].getAttribute(name).itemSize;
    const arr = new Float32Array(all.reduce((n, g) => n + g.getAttribute(name).array.length, 0));
    let o = 0;
    for (const g of all) { arr.set(g.getAttribute(name).array as Float32Array, o); o += g.getAttribute(name).array.length; }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  return out;
}

function tentacleMat(color: string): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = jellyTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', 'attribute float aPhase;\nattribute float aKind;\nuniform float uTime;\n#include <common>')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        float d = max(0.0, 0.15 - transformed.y); // how far down the strand
        float k = mix(1.0, 1.6, aKind);            // mouth arms ripple tighter
        float amp = d * mix(0.16, 0.1, aKind);
        transformed.x += sin(d * 2.1 * k - uTime * 2.6 + aPhase) * amp + sin(d * 5.3 - uTime * 4.1 + aPhase * 2.0) * amp * 0.25;
        transformed.z += cos(d * 1.8 * k - uTime * 2.2 + aPhase * 1.3) * amp;
        transformed.y += sin(uTime * 2.0 + aPhase) * 0.04 * d; // a little stretch as the bell pumps
      `);
  };
  return m;
}

/** Glowing jellyfish: a soft bell, a white rim, and long rippling tentacles. */
function jelly(color: string): { g: THREE.Group; bell: THREE.Mesh } {
  const g = new THREE.Group();
  const bell = new THREE.Mesh(new THREE.SphereGeometry(1.3, 24, 12, 0, Math.PI * 2, 0, Math.PI * 0.55), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));
  const rim = new THREE.Mesh(new THREE.TorusGeometry(1.05, 0.08, 6, 24), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  rim.rotation.x = Math.PI / 2; rim.position.y = 0.2;
  const strands = new THREE.Mesh(tentacleGeo(), tentacleMat(color));
  strands.frustumCulled = false;
  glows(bell, rim, strands);
  g.add(bell, rim, strands);
  return { g, bell };
}

/** A crab: round body, eye stalks, two big claws on arms and six legs. Faces +z. */
interface Crab { g: THREE.Group; body: THREE.Group; arms: THREE.Group[]; pinch: THREE.Mesh[]; ph: number }
function crab(color: string): Crab {
  const g = new THREE.Group(), body = new THREE.Group(), m = toon(color), white = toon('#ffffff'), black = toon('#1c1266');
  const shell = new THREE.Mesh(new THREE.SphereGeometry(0.5, 16, 10), m); shell.scale.set(1.25, 0.6, 0.9); shell.position.y = 0.45;
  body.add(shell);
  for (const s of [-1, 1]) {
    const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.3, 6), m); stalk.position.set(s * 0.18, 0.82, 0.2);
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.11, 10, 8), white); eye.position.set(s * 0.18, 1.0, 0.22);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 6), black); pupil.position.set(s * 0.18, 1.0, 0.32);
    body.add(stalk, eye, pupil);
    for (let i = 0; i < 3; i++) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.03, 0.6, 5), m);
      leg.position.set(s * 0.62, 0.25, -0.2 + i * 0.22); leg.rotation.z = s * 0.9;
      body.add(leg);
    }
  }
  g.add(body);
  g.scale.setScalar(0.8);
  const arms: THREE.Group[] = [], pinch: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const arm = new THREE.Group(); arm.position.set(s * 0.5, 0.5, 0.25);
    const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.5, 6).translate(0, 0.25, 0), m);
    upper.rotation.z = -s * 0.5;
    const claw = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 8), m); claw.scale.set(1, 1.3, 0.8); claw.position.set(s * 0.24, 0.55, 0);
    const p = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.32, 6).translate(0, 0.16, 0), m); p.position.set(s * 0.32, 0.75, 0);
    arm.add(upper, claw, p);
    body.add(arm);
    arms.push(arm); pinch.push(p);
  }
  return { g, body, arms, pinch, ph: Math.random() * 10 };
}

const MAX_CRABS = 40;
const CRAB_COLORS = ['#ff5a3c', '#ff7a2f', '#e8443a', '#ff8f5a'];
const JELLY_COLORS = ['#ff7ad9', '#7ce8ff', '#c49bff'];

export class Reef {
  readonly group = new THREE.Group();
  private clams = [clam('#ff9ec4', '#ffe1ec'), clam('#ffd27a', '#fff1d0')];
  private jellies = [0, 1, 2].map((i) => jelly(JELLY_COLORS[i]));
  private conches = [conch('#ffb38a', '#ff7aa8'), conch('#f4e3c3', '#c9a27a'), conch('#ffc9e0', '#b07cff')];
  private crabs: Crab[] = [];

  constructor() {
    for (const c of this.clams) this.group.add(c.g);
    for (const j of this.jellies) this.group.add(j.g);
    for (const c of this.conches) this.group.add(c);
    for (let i = 0; i < MAX_CRABS; i++) { const c = crab(CRAB_COLORS[i % CRAB_COLORS.length]); this.crabs.push(c); this.group.add(c.g); }
    this.group.visible = false;
  }

  /** w = pit half-width, d = pit back edge, front = pit front edge, beat for the dancing. */
  update(w: number, d: number, front: number, t: number, beat: number): void {
    if (!this.group.visible) return;
    const ph = ((beat % 1) + 1) % 1, kick = Math.pow(1 - ph, 3), hype = 0.4 + S.E * 0.6;
    // Clams where the pit-side stalls stand, opening on the beat
    this.clams.forEach((c, i) => {
      const s = i ? 1 : -1;
      c.g.position.set(s * (w + 3.2), 0, d - 2.5);
      c.g.rotation.y = -s * Math.PI / 2; // open toward the crowd
      c.top.rotation.x = -0.6 - kick * 0.25 * hype;
      c.pearl.scale.setScalar(1 + kick * 0.15);
    });
    // Behind the crowd where the tents are: jellyfish floating over spiral shells
    const back = Math.max(d + 3.5, 19);
    this.conches.forEach((c, i) => {
      const x = [-8.5, 0, 8.5][i];
      c.position.set(x, 0, back + 3 + (i === 1 ? 1.5 : 0));
      c.rotation.y = i === 1 ? -Math.PI / 2 : (i ? 2.6 : 0.5);
    });
    jellyTime.value = t;
    this.jellies.forEach((j, i) => {
      const pulse = Math.sin(t * 2 + i * 2);
      j.g.position.set([-13, 4.5, 13][i], 4.5 + i % 2 * 1.5 + Math.sin(t * 0.6 + i) * 0.8, back + 2 + i % 2 * 2);
      j.bell.scale.set(1 + pulse * 0.08, 1 - pulse * 0.1, 1 + pulse * 0.08);
    });
    // Crabs in a ring where the fence would be: front (with a gap in the middle), sides and back
    const pts: [number, number, number][] = []; // x, z, facing
    const run = (x0: number, z0: number, x1: number, z1: number, face: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 2));
      for (let i = 0; i < n; i++) { const u = (i + 0.5) / n; pts.push([x0 + (x1 - x0) * u, z0 + (z1 - z0) * u, face]); }
    };
    const fw = w + 0.4;
    // All facing out, away from the crowd, like a dancing security line
    run(-fw, front, -1.8, front, Math.PI); run(1.8, front, fw, front, Math.PI);
    run(-fw, front, -fw, d, -Math.PI / 2); run(fw, front, fw, d, Math.PI / 2);
    run(-fw, d, fw, d, 0);
    this.crabs.forEach((c, i) => {
      const p = pts[i];
      c.g.visible = !!p;
      if (!p) return;
      const b = beat + c.ph * 0.1, s = Math.sin(b * Math.PI);
      // Side-step on the beat, bob, claws up and snapping
      const step = s * 0.25 * hype;
      c.g.position.set(p[0] + Math.cos(p[2]) * step, Math.abs(s) * 0.12 * hype, p[1] - Math.sin(p[2]) * step);
      c.g.rotation.y = p[2];
      c.body.rotation.z = s * 0.12;
      c.arms[0].rotation.z = 0.4 + Math.max(0, s) * 1.1 * hype;
      c.arms[1].rotation.z = -0.4 - Math.max(0, -s) * 1.1 * hype;
      for (const pp of c.pinch) pp.rotation.x = kick * 0.6;
    });
  }
}
