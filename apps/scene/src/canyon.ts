/**
 * Canyon walls for the 3D crowd (test switch: ?crowd3d=1): layered sunset rock
 * close in on both sides of the stage and pit and close off behind the crowd,
 * so the festival feels tucked into a canyon instead of an endless field.
 * Three meshes (left, right, back), lit by the 3D crowd's lights.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Smooth 1D value noise, enough for rocky bumps. */
function noise(x: number, seed: number): number {
  const h = (i: number) => { const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); };
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}
const fbm = (x: number, seed: number) => noise(x, seed) * 0.6 + noise(x * 2.3, seed + 7) * 0.28 + noise(x * 5.1, seed + 13) * 0.12;

// Rock strata from the canyon floor up: deep plum to sunset orange.
const BANDS = ['#5b2c78', '#6e3378', '#8a3d78', '#a64a74', '#c0586f', '#d46b6c', '#e6846e', '#f2a376'].map((c) => new THREE.Color(c));

/** How far out the side walls are at depth z: wide round the stage, closing in past the crowd. */
export function canyonHalfWidth(z: number): number {
  const k = Math.min(1, Math.max(0, (z + 4) / 22));
  return 49 - (49 - 37) * (k * k * (3 - 2 * k));
}
/** From behind the stage to just behind the crowd-side screens and lighting truss (rig FOH, z 30). */
const Z0 = -40, Z1 = 37;

/**
 * A wall as a grid: u runs along it, v from the floor to its jagged top.
 * place(u, v, bump) returns the world position of each grid point.
 */
function wall(seed: number, cols: number, rows: number, len: number, top: (u: number) => number, place: (u: number, y: number, bump: number) => THREE.Vector3): THREE.Mesh {
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const c = new THREE.Color();
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const u = i / cols, v = j / rows, h = top(u);
    const y = v * h;
    // Ledges: the face steps in and out with height, plus bumps along its length.
    const bump = (fbm(u * len * 0.08, seed) - 0.5) * 8 + Math.floor(v * 5 + fbm(u * len * 0.05, seed + 3) * 1.5) * 1.6 + (fbm(y * 0.3, seed + 5) - 0.5) * 2;
    const p = place(u, y, bump);
    pos.push(p.x, p.y, p.z);
    // Strata: bands by height, gently wavy along the wall
    const b = (y / 34) * BANDS.length + (fbm(u * len * 0.03, seed + 9) - 0.5) * 1.4;
    const bi = Math.max(0, Math.min(BANDS.length - 1, Math.floor(b)));
    c.copy(BANDS[bi]).lerp(BANDS[Math.min(BANDS.length - 1, bi + 1)], Math.max(0, Math.min(1, b - bi)) * 0.35);
    col.push(c.r, c.g, c.b);
  }
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const a = j * (cols + 1) + i, b = a + 1, d = a + cols + 1, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshToonMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  m.frustumCulled = false;
  return m;
}

export class Canyon {
  readonly group = new THREE.Group();
  constructor() {
    this.scatter();
    const v = new THREE.Vector3();
    const len = Z1 - Z0;
    for (const s of [-1, 1]) {
      const seed = s < 0 ? 1 : 2;
      // Taller toward the back of the stage, with a jagged, rocky skyline
      const top = (u: number) => 26 + fbm(u * 9, seed + 20) * 16 + (u < 0.2 ? (0.2 - u) * 40 : 0);
      this.group.add(wall(seed, 120, 18, len, top, (u, y, bump) => {
        const z = Z0 + u * len;
        return v.set(s * (canyonHalfWidth(z) + bump + y * 0.12), y, z).clone();
      }));
    }
    // Back wall closing off the canyon behind the crowd, with a notch of sky in the middle
    const hw = canyonHalfWidth(Z1) + 6;
    this.group.add(wall(3, 70, 16, hw * 2, (u) => 30 + fbm(u * 7, 30) * 12 - Math.max(0, 1 - Math.abs(u - 0.5) / 0.12) * 14, (u, y, bump) =>
      v.set(-hw + u * hw * 2, y, Z1 + bump * 0.8 + y * 0.12).clone()));
  }

  /** Boulders and cacti on the canyon floor, near the walls and out of the crowd's way. */
  private scatter(): void {
    const rocks: THREE.Matrix4[] = [], cacti: THREE.Matrix4[] = [];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3(), s = new THREE.Vector3();
    let r = 11;
    const rnd = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
    for (let i = 0; i < 46; i++) {
      const z = -8 + rnd() * 44, side = rnd() < 0.5 ? -1 : 1;
      const x = side * (canyonHalfWidth(z) - 2 - rnd() * (z > 20 ? 10 : 5));
      const k = 1.2 + rnd() * 3.2;
      rocks.push(m.compose(v.set(x, k * 0.3, z), q.setFromEuler(e.set(rnd() * 3, rnd() * 3, rnd() * 3)), s.set(k, k * (0.6 + rnd() * 0.4), k)).clone());
    }
    // A few boulders along the back wall, and cacti dotted between
    for (let i = 0; i < 14; i++) {
      const x = (rnd() - 0.5) * 60, z = Z1 - 2 - rnd() * 3, k = 1.5 + rnd() * 2.5;
      rocks.push(m.compose(v.set(x, k * 0.3, z), q.setFromEuler(e.set(rnd() * 3, rnd() * 3, rnd() * 3)), s.set(k, k * 0.7, k)).clone());
    }
    for (let i = 0; i < 18; i++) {
      const z = 2 + rnd() * 30, side = rnd() < 0.5 ? -1 : 1, x = side * (18 + rnd() * (canyonHalfWidth(z) - 22));
      const k = 0.9 + rnd() * 0.9;
      cacti.push(m.compose(v.set(x, 0, z), q.setFromEuler(e.set(0, rnd() * 6, 0)), s.set(k, k, k)).clone());
    }
    const rockMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0), new THREE.MeshToonMaterial({ color: '#7a3a6e' }), rocks.length);
    rocks.forEach((mm, i) => rockMesh.setMatrixAt(i, mm));
    // Cactus: a trunk and two arms, merged into one shape
    const parts = [
      new THREE.CapsuleGeometry(0.35, 2.4, 4, 10).translate(0, 1.55, 0),
      new THREE.CapsuleGeometry(0.22, 0.6, 4, 8).rotateZ(Math.PI / 2).translate(-0.55, 1.4, 0),
      new THREE.CapsuleGeometry(0.22, 0.8, 4, 8).translate(-0.85, 1.9, 0),
      new THREE.CapsuleGeometry(0.2, 0.5, 4, 8).rotateZ(Math.PI / 2).translate(0.5, 1.9, 0),
      new THREE.CapsuleGeometry(0.2, 0.6, 4, 8).translate(0.75, 2.3, 0),
    ];
    const cactusGeo = mergeGeometries(parts)!;
    const cactusMesh = new THREE.InstancedMesh(cactusGeo, new THREE.MeshToonMaterial({ color: '#2f9e6b' }), cacti.length);
    cacti.forEach((mm, i) => cactusMesh.setMatrixAt(i, mm));
    for (const im of [rockMesh, cactusMesh]) { im.frustumCulled = false; this.group.add(im); }
  }
}
