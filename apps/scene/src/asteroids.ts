/**
 * Space, with the 3D crowd: no moon floor. The stage sits on one big asteroid and the
 * crowd on a smaller one in front of it (it grows with the crowd, like the pit), with
 * chunks of rock drifting around them. Flat-topped so everyone stands at y = 0.
 */
import * as THREE from 'three';

const CRUST = new THREE.Color('#c2b8ff'), ROCK = new THREE.Color('#8a7cd6'), DEEP = new THREE.Color('#5a4c9e');

function hash(i: number, seed: number): number { const s = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return s - Math.floor(s); }

/**
 * A unit asteroid: flat top inside |x|^p + |z|^p = 1 (a rounded rectangle for big p),
 * rocky sides tapering to a jagged underside about `depth` deep. Scale x and z to size it.
 */
function asteroid(p: number, depth: number, seed: number): THREE.BufferGeometry {
  const N = 72, K = 7;
  const pos: number[] = [], col: number[] = [];
  const ring: THREE.Vector3[][] = [];
  for (let k = 0; k <= K; k++) {
    const v = k / K, row: THREE.Vector3[] = [];
    // Shrinks fast just under the rim, then tapers to a point
    const shrink = k === 0 ? 1 : (1 - Math.pow(v, 0.8)) * 0.92 + 0.02;
    const y = k === 0 ? 0 : -depth * Math.pow(v, 0.9) - 0.03;
    for (let i = 0; i < N; i++) {
      const q = (i / N) * Math.PI * 2, c = Math.cos(q), s = Math.sin(q);
      const r = Math.pow(Math.pow(Math.abs(c), p) + Math.pow(Math.abs(s), p), -1 / p);
      const bump = k === 0 ? 1 - hash(i, seed) * 0.03 : 0.85 + hash(i + k * 97, seed) * 0.3;
      row.push(new THREE.Vector3(c * r * shrink * bump, y + (k > 0 && k < K ? (hash(i * 3 + k, seed + 5) - 0.5) * depth * 0.12 : 0), s * r * shrink * bump));
    }
    ring.push(row);
  }
  const push = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color) => {
    for (const v of [a, b, c]) { pos.push(v.x, v.y, v.z); col.push(color.r, color.g, color.b); }
  };
  // Top: a flat fan in the crust colour
  const mid = new THREE.Vector3(0, 0, 0);
  for (let i = 0; i < N; i++) push(mid, ring[0][(i + 1) % N], ring[0][i], CRUST);
  // Sides, banded darker toward the bottom
  const c = new THREE.Color();
  for (let k = 0; k < K; k++) for (let i = 0; i < N; i++) {
    const a = ring[k][i], b = ring[k][(i + 1) % N], d = ring[k + 1][i], e = ring[k + 1][(i + 1) % N];
    c.copy(ROCK).lerp(DEEP, k / K);
    if (k === 0) c.lerp(CRUST, 0.35);
    if (hash(i + k * 31, seed + 9) > 0.8) c.multiplyScalar(0.85);
    push(a, b, d, c); push(b, e, d, c);
  }
  // Underside: close it off at a jagged point
  const tip = new THREE.Vector3((hash(1, seed) - 0.5) * 0.3, -depth * 1.15, (hash(2, seed) - 0.5) * 0.3);
  for (let i = 0; i < N; i++) push(ring[K][i], ring[K][(i + 1) % N], tip, DEEP);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export class Asteroids {
  readonly group = new THREE.Group();
  private crowdRock: THREE.Mesh;
  private chunks: { m: THREE.Mesh; home: THREE.Vector3; spin: THREE.Vector3; ph: number }[] = [];
  private w = 6; private d = 10;

  constructor() {
    const mat = new THREE.MeshToonMaterial({ vertexColors: true }) // unshared vertices, so every face is flat-shaded;
    // The stage's rock: wide and squarish so the speaker stacks and towers have ground under them.
    const stage = new THREE.Mesh(asteroid(4, 1, 3), mat);
    stage.scale.set(57, 26, 15);
    stage.position.set(0, 0, -12.5);
    // The crowd's rock, sized each frame to the crowd
    this.crowdRock = new THREE.Mesh(asteroid(2.6, 1, 7), mat);
    this.group.add(stage, this.crowdRock);
    // Drifting chunks
    const geo = new THREE.DodecahedronGeometry(1, 0), chunkMat = new THREE.MeshToonMaterial({ color: '#8a7cd6' });
    const spots = [[-30, -8, 12, 2.2], [34, -5, 16, 2.8], [-20, -14, 26, 1.6], [24, -12, 30, 2], [-44, 6, 4, 1.4], [46, 9, 8, 1.8], [-12, -20, 14, 3.2], [14, -18, 4, 2.4], [-56, -10, -10, 2.6], [58, -14, -18, 3], [0, -26, -12, 4], [-38, 14, 22, 1.2]];
    spots.forEach(([x, y, z, s], i) => {
      const m = new THREE.Mesh(geo, chunkMat);
      m.scale.set(s, s * 0.8, s * 1.1);
      this.group.add(m);
      this.chunks.push({ m, home: new THREE.Vector3(x, y, z), spin: new THREE.Vector3(0.1 + hash(i, 1) * 0.2, 0.1 + hash(i, 2) * 0.2, 0.05), ph: i * 1.7 });
    });
    this.group.visible = false;
  }

  /** w = the crowd's half-width, d = its back edge (from the pit). */
  update(w: number, d: number, t: number): void {
    if (!this.group.visible) return;
    this.w = w; this.d = d;
    const front = 1.2, back = this.d + 2.2;
    this.crowdRock.scale.set(this.w + 2.5, 9 + this.w * 0.5, (back - front) / 2);
    this.crowdRock.position.set(0, 0, (front + back) / 2);
    for (const c of this.chunks) {
      c.m.position.set(c.home.x + Math.sin(t * 0.13 + c.ph) * 1.5, c.home.y + Math.sin(t * 0.21 + c.ph) * 1.2, c.home.z + Math.cos(t * 0.11 + c.ph) * 1.5);
      c.m.rotation.set(t * c.spin.x, t * c.spin.y, t * c.spin.z);
    }
  }
}
