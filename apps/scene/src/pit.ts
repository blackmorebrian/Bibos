/**
 * The fenced festival pit for the 3D crowd (test switch: ?crowd3d=1).
 * Crowd barriers wrap the crowd closely and slide out as more viewers join,
 * so 8 Bibos look packed and 200 get a bigger pit. String lights run along the
 * fences between corner posts, and two stalls (T-Yar's Tickle Hut, Succ Zone) sit outside the back corners.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { crowd } from './sim';
import { sign } from './venue';
import { glows } from './bloom';

export const FRONT_Z = 3.5;
const SECTION = 2, MIN_W = 5, MIN_D = 8.8, MARGIN = 1.5;

/** One crowd-barrier section, 2 long, built along +x from 0. */
function barrierGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z = 0) => parts.push(new THREE.BoxGeometry(w, h, d).translate(x, y, z));
  box(0.06, 1.05, 0.06, 0.04, 0.55); box(0.06, 1.05, 0.06, SECTION - 0.04, 0.55);
  box(SECTION, 0.06, 0.06, SECTION / 2, 1.06); box(SECTION, 0.05, 0.05, SECTION / 2, 0.2);
  for (let i = 1; i < 9; i++) box(0.025, 0.86, 0.025, (i / 9) * SECTION, 0.63);
  for (const x of [0.04, SECTION - 0.04]) box(0.08, 0.04, 0.7, x, 0.02);
  return mergeGeometries(parts)!;
}
const toon = (c: string) => new THREE.MeshToonMaterial({ color: c });

export class Pit {
  readonly group = new THREE.Group();
  private barriers: THREE.InstancedMesh;
  private bulbs: THREE.InstancedMesh;
  private posts: THREE.InstancedMesh;
  private stalls: THREE.Group[] = [];
  /** Current half-width and back edge of the pit (the venue props keep clear of it). */
  w = MIN_W; d = MIN_D;
  private laidW = -1; private laidD = -1;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private v = new THREE.Vector3(); private s = new THREE.Vector3(1, 1, 1);
  private bulbCols: THREE.Color[] = ['#ffd27a', '#ff7eb6', '#5ee6d8', '#ffffff'].map((c) => new THREE.Color(c));

  constructor() {
    this.barriers = new THREE.InstancedMesh(barrierGeo(), toon('#b8b4d8'), 400);
    this.bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 8, 6), new THREE.MeshBasicMaterial({ color: '#ffffff' }), 600);
    this.posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.09, 3.4, 8).translate(0, 1.7, 0), toon('#3a3170'), 8);
    for (const im of [this.barriers, this.bulbs, this.posts]) { im.frustumCulled = false; im.count = 0; this.group.add(im); }
    glows(this.bulbs);
    this.stalls.push(this.stall('#ff3d81', -1, "T-YAR'S\nTICKLE HUT"), this.stall('#19d3c5', 1, 'SUCC\nZONE'));
  }

  /** A little stall: counter, striped canopy on poles and a name sign. */
  private stall(canopy: string, side: number, name: string): THREE.Group {
    const g = new THREE.Group();
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m); return m; };
    add(new THREE.BoxGeometry(2.6, 1.0, 1.1), toon('#ffc21a'), 0, 0.5, 0);
    add(new THREE.BoxGeometry(2.7, 0.08, 1.2), toon('#fffdf6'), 0, 1.04, 0);
    for (const x of [-1.25, 1.25]) for (const z of [-0.5, 0.5]) add(new THREE.CylinderGeometry(0.04, 0.04, 2.3, 6), toon('#3a3170'), x, 1.15, z);
    for (let i = 0; i < 6; i++) add(new THREE.BoxGeometry(2.8 / 6, 0.12, 1.5), toon(i % 2 ? '#fffdf6' : canopy), -1.4 + (i + 0.5) * (2.8 / 6), 2.35, 0.08).rotation.x = -0.12;
    add(new THREE.BoxGeometry(2.5, 0.7, 0.06), toon('#3a3170'), 0, 2.95, 0.3); // sign board backing
    const board = sign(name, canopy, '#fffdf6', 2.4, 0.62);
    board.position.set(0, 2.95, 0.34);
    g.add(board);
    g.rotation.y = -side * Math.PI / 2; // face into the pit
    this.group.add(g);
    return g;
  }

  update(dt: number, t: number): void {
    // Wrap the crowd: furthest Bibo out to the side and back, plus some room.
    let w = MIN_W, d = MIN_D;
    for (const a of crowd) { if (a.booth && a.y) continue; w = Math.max(w, Math.abs(a.x) + MARGIN); d = Math.max(d, a.z + MARGIN); }
    const k = Math.min(1, dt * 1.5);
    this.w += (w - this.w) * k; this.d += (d - this.d) * k;
    if (Math.abs(this.w - this.laidW) > 0.02 || Math.abs(this.d - this.laidD) > 0.02) this.layout();
    // String lights gently chase
    const n = this.bulbs.count;
    for (let i = 0; i < n; i++) {
      const c = this.bulbCols[i % 4], on = 0.55 + 0.45 * Math.max(0, Math.sin(t * 2.2 - i * 0.35));
      this.bulbs.setColorAt(i, this.tmpCol.copy(c).multiplyScalar(on));
    }
    if (this.bulbs.instanceColor) this.bulbs.instanceColor.needsUpdate = true;
  }
  private tmpCol = new THREE.Color();

  private layout(): void {
    const W = this.w, D = this.d;
    this.laidW = W; this.laidD = D;
    let i = 0;
    // A straight run of barrier sections from a to b (the last one overlaps to fit exactly).
    const run = (ax: number, az: number, bx: number, bz: number) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(len / SECTION));
      const yaw = -Math.atan2(bz - az, bx - ax);
      this.q.setFromAxisAngle(this.v.set(0, 1, 0), yaw);
      for (let j = 0; j < n && i < 400; j++) {
        const f = Math.min(j * SECTION, len - SECTION) / len;
        this.m.compose(this.v.set(ax + (bx - ax) * f, 0, az + (bz - az) * f), this.q, this.s);
        this.barriers.setMatrixAt(i++, this.m);
      }
    };
    run(-W, FRONT_Z, -1.5, FRONT_Z); run(1.5, FRONT_Z, W, FRONT_Z); // a gap in the middle of the front for security
    run(-W, FRONT_Z, -W, D); run(W, FRONT_Z, W, D); run(-W, D, W, D);
    this.barriers.count = i;
    this.barriers.instanceMatrix.needsUpdate = true;

    // Corner posts and sagging string lights between them
    const corners: [number, number][] = [[-W - 0.3, FRONT_Z], [-W - 0.3, D + 0.3], [W + 0.3, D + 0.3], [W + 0.3, FRONT_Z]];
    corners.forEach(([x, z], j) => { this.m.makeTranslation(x, 0, z); this.posts.setMatrixAt(j, this.m); });
    this.posts.count = 4; this.posts.instanceMatrix.needsUpdate = true;
    let b = 0;
    for (let c = 0; c < 3; c++) {
      const [ax, az] = corners[c], [bx, bz] = corners[c + 1];
      const len = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.floor(len / 0.8));
      for (let j = 0; j <= n && b < 600; j++) {
        const f = j / n;
        this.m.makeTranslation(ax + (bx - ax) * f, 3.3 - Math.sin(f * Math.PI) * Math.min(1.2, len * 0.05), az + (bz - az) * f);
        this.bulbs.setMatrixAt(b++, this.m);
      }
    }
    this.bulbs.count = b; this.bulbs.instanceMatrix.needsUpdate = true;
    this.stalls[0].position.set(-W - 3.2, 0, D - 2.5);
    this.stalls[1].position.set(W + 3.2, 0, D - 2.5);
  }
}
