/**
 * Underwater: the festival lands on the sea floor. The stage sits inside a sunken pirate
 * ship (stern castle on one side, bow and bowsprit on the other, broken masts with torn
 * sails above the roof), with an anchor, a glowing treasure chest and coral at its feet.
 * Out past the crowd: a kelp forest, a reef, schools of fish, glowing jellyfish and a
 * whale cruising by. Bubbles rise everywhere and the whole picture gets a soft blue
 * tint with shimmering light.
 *
 * Paper-cutout style like the rest of the world: flat shapes, no lighting.
 */
import * as THREE from 'three';
import { glows } from './bloom';
import { fireHooks } from './pyro';
import { LightWhale } from './lightwhale';

const mat = (color: string, opts: Partial<THREE.MeshBasicMaterialParameters> = {}) =>
  new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide, fog: false, ...opts });

/** A flat shape from [x, y] points (optionally with holes), at depth z. */
function poly(pts: number[][], z: number, m: THREE.Material, holes: number[][][] = []): THREE.Mesh {
  const s = new THREE.Shape();
  s.moveTo(pts[0][0], pts[0][1]);
  for (const [x, y] of pts.slice(1)) s.lineTo(x, y);
  for (const h of holes) {
    const p = new THREE.Path();
    p.moveTo(h[0][0], h[0][1]);
    for (const [x, y] of h.slice(1)) p.lineTo(x, y);
    s.holes.push(p);
  }
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(s), m);
  mesh.position.z = z;
  return mesh;
}
function box(x0: number, y0: number, x1: number, y1: number, z: number, m: THREE.Material): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), m);
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
  return mesh;
}
/** A straight beam or rope from one point to another. */
function beam(x0: number, y0: number, x1: number, y1: number, w: number, z: number, m: THREE.Material): THREE.Mesh {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(len, w), m);
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
  mesh.rotation.z = Math.atan2(y1 - y0, x1 - x0);
  return mesh;
}
function disc(x: number, y: number, z: number, r: number, m: THREE.Material, seg = 24): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(r, seg), m);
  mesh.position.set(x, y, z);
  return mesh;
}

const WOOD = '#6b4433', WOOD_DARK = '#4a2c20', WOOD_LINE = '#3a2219', GOLD = '#e0b04a', SAIL = '#d9ccaa', HOLE = '#1c110c';

/* ---------- the sunken ship, built around the stage ---------- */
/** Where the cannons sit, in the ship's own coordinates (filled in by buildShip). */
const CANNONS: THREE.Vector3[] = [];

function buildShip(): THREE.Group {
  const ship = new THREE.Group();
  const wood = mat(WOOD), dark = mat(WOOD_DARK), line = mat(WOOD_LINE), gold = mat(GOLD), sail = mat(SAIL), hole = mat(HOLE);
  const Z = -26;
  // Hull: stern castle on the left, the bow sweeping up on the right. The stage hides the middle.
  ship.add(poly([[-82, 40], [-60, 40], [-60, 31], [60, 27], [80, 31], [96, 40], [88, 25], [80, 11], [64, 0], [-62, 0], [-77, 8], [-84, 24]], Z, wood));
  // Plank lines and the gold trim along the deck.
  for (const y of [7, 13, 19, 25, 31]) ship.add(box(-80 + (y < 10 ? 3 : 0), y, -46, y + 0.45, Z + 0.1, line));
  for (const y of [6, 12, 18]) ship.add(box(46, y, 78 + (y > 15 ? 4 : 0), y + 0.45, Z + 0.1, line));
  ship.add(box(-82, 38.6, -60, 40, Z + 0.15, gold));
  ship.add(beam(60, 27.6, 80, 31.6, 1.2, Z + 0.15, gold));
  ship.add(beam(80, 31.6, 95, 39.4, 1.2, Z + 0.15, gold));
  // Stern windows, still glowing.
  const lamp = mat('#ffcf6e');
  for (const x of [-78, -72, -66]) {
    ship.add(box(x - 2.3, 29.2, x + 2.3, 36.2, Z + 0.12, dark));
    const w = box(x - 1.8, 29.7, x + 1.8, 35.7, Z + 0.2, lamp);
    glows(w);
    ship.add(w);
  }
  // Cannon ports along the bow and the holes that sank her.
  // Cannons poking out of their ports, muzzles toward the crowd: three in the bow, three under the stern windows.
  const iron = mat('#2b3440'), rim = mat('#56606e');
  for (const [x, y] of [[52, 16], [60, 16], [68, 16], [-78, 22.5], [-72, 22.5], [-66, 22.5]]) {
    ship.add(box(x - 1.9, y - 1.9, x + 1.9, y + 1.9, Z + 0.12, hole));
    ship.add(disc(x, y, Z + 0.3, 1.35, rim, 20));
    ship.add(disc(x, y, Z + 0.35, 1.0, iron, 20));
    ship.add(disc(x, y, Z + 0.4, 0.55, mat('#0b0d12'), 16));
    CANNONS.push(new THREE.Vector3(x, y, Z + 0.5));
  }
  ship.add(poly([[64, 4], [69, 7], [73, 5], [75, 9], [71, 11], [67, 9.5], [63, 8]], Z + 0.2, hole));
  ship.add(poly([[-74, 12], [-70, 15], [-66, 13], [-65, 17], [-70, 19], [-74, 17]], Z + 0.2, hole));
  // Bowsprit sticking out past the bow, with a rope down to the hull.
  ship.add(beam(88, 37, 116, 50, 1.4, Z + 0.05, dark));
  ship.add(beam(116, 50, 82, 22, 0.25, Z + 0.06, line));

  // Masts (behind the hull), the right one snapped off.
  const MZ = Z - 1;
  ship.add(box(-35.1, 24, -32.9, 84, MZ, dark));
  ship.add(box(2.9, 24, 5.1, 98, MZ, dark));
  ship.add(poly([[38.9, 24], [41.1, 24], [41.1, 55], [40.5, 58.5], [40, 56], [39.4, 59.5], [38.9, 56]], MZ, dark));
  // Yards (cross beams), one hanging loose off the broken mast.
  ship.add(box(-50, 62, -18, 63.2, MZ + 0.1, dark));
  ship.add(box(-46, 77, -22, 78, MZ + 0.1, dark));
  ship.add(box(-15, 70, 23, 71.2, MZ + 0.1, dark));
  ship.add(box(-9, 87, 17, 88, MZ + 0.1, dark));
  ship.add(beam(30, 52, 52, 41, 1.1, MZ + 0.1, dark));
  // Torn sails hanging off the yards (ragged bottoms, holes).
  ship.add(poly([[-49, 62], [-19, 62], [-20, 50], [-23, 47], [-26, 50], [-30, 46], [-35, 49], [-40, 45], [-44, 49], [-48, 46]], MZ + 0.2, sail,
    [[[-38, 57], [-35, 58], [-34, 55], [-37, 54]]]));
  ship.add(poly([[-45, 77], [-23, 77], [-24, 68], [-28, 70], [-33, 66], [-38, 69], [-44, 67]], MZ + 0.2, sail));
  ship.add(poly([[-14, 70], [22, 70], [21, 57], [17, 60], [13, 55], [8, 58], [3, 54], [-3, 58], [-8, 55], [-13, 58]], MZ + 0.2, sail,
    [[[10, 66], [14, 65], [13, 62], [9, 63]], [[-6, 64], [-3, 65], [-2, 62], [-5, 61]]]));
  ship.add(poly([[-8, 87], [16, 87], [15, 79], [11, 81], [6, 77], [1, 80], [-4, 78], [-7, 80]], MZ + 0.2, sail));
  ship.add(poly([[31, 51], [50, 41.5], [47, 36], [43, 39], [38, 35], [34, 40], [30, 43]], MZ + 0.2, sail));
  // Crow's nest and a tattered pirate flag on the tallest mast.
  ship.add(poly([[-1, 89], [9, 89], [8, 93], [0, 93]], MZ + 0.3, wood));
  ship.add(poly([[5.1, 97], [14, 96], [12.5, 94.5], [14, 92.5], [5.1, 92.5]], MZ + 0.2, mat('#15121f')));
  ship.add(disc(8.6, 95, MZ + 0.3, 1.1, mat('#f2ead8'), 16));
  // Rigging ropes from the mast tops down to the ends of the ship.
  for (const [x0, y0, x1, y1] of [[-34, 84, -82, 40], [-34, 84, -10, 30], [4, 98, -60, 40], [4, 98, 60, 27], [40, 57, 80, 31], [4, 98, 96, 40]]) {
    ship.add(beam(x0, y0, x1, y1, 0.22, MZ - 0.1, line));
  }
  // Seaweed hanging off the rails.
  const weed = mat('#2f8f5e');
  for (const [x, y, l] of [[-80, 40, 7], [-62, 40, 5], [72, 30, 6], [90, 37, 4]]) ship.add(poly([[x - 0.5, y], [x + 0.5, y], [x + 1.2, y - l * 0.5], [x + 0.2, y - l], [x - 0.6, y - l * 0.55]], Z + 0.3, weed));
  // Listing a little to one side, like it settled on the sea floor.
  ship.rotation.z = -0.035;
  return ship;
}

/** Things at the foot of the stage: anchor, treasure chest, coral. */
function buildSeaFloorProps(): THREE.Group {
  const g = new THREE.Group();
  // Anchor leaning against the stage, right side.
  const anchor = new THREE.Group();
  const iron = mat('#3e4d5e');
  anchor.add(box(-0.45, 0, 0.45, 9, 0, iron));
  anchor.add(box(-2.8, 7.4, 2.8, 8.2, 0, iron));
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.8, 1.3, 20), iron);
  ring.position.y = 10.2;
  anchor.add(ring);
  const arc = new THREE.Mesh(new THREE.RingGeometry(3.2, 4.1, 24, 1, Math.PI, Math.PI), iron);
  arc.position.y = 3.6;
  anchor.add(arc);
  anchor.add(poly([[-4.4, 3.6], [-3.1, 3.6], [-4.8, 5.6]], 0, iron));
  anchor.add(poly([[4.4, 3.6], [3.1, 3.6], [4.8, 5.6]], 0, iron));
  anchor.position.set(53, 0.2, 5);
  anchor.rotation.z = 0.32;
  g.add(anchor);
  // Treasure chest, left side, lid open and gold glowing.
  const chest = new THREE.Group();
  chest.add(box(-3, 0, 3, 3.2, 0, mat(WOOD)));
  chest.add(box(-3, 1.4, 3, 1.9, 0.05, mat(GOLD)));
  chest.add(box(-0.5, 0.9, 0.5, 2.3, 0.08, mat('#b8892f')));
  const lid = poly([[-3, 0], [3, 0], [2.6, 1.6], [-2.6, 1.6]], -0.1, mat(WOOD_DARK));
  lid.position.set(0, 3.2, -0.1);
  lid.rotation.x = -1.1;
  chest.add(lid);
  const pile = poly([[-2.8, 3.1], [-1.8, 4.1], [-0.6, 3.7], [0.4, 4.4], [1.6, 3.8], [2.8, 3.1]], 0.02, mat('#ffd75e'));
  glows(pile);
  chest.add(pile);
  chest.position.set(-54, 0.05, 4);
  g.add(chest);
  for (const [x, z] of [[-50, 6], [-49, 7.5], [-57.5, 6.5], [-51.5, 8], [-46.5, 7]]) {
    const coin = disc(x, 0.06, z, 0.45, mat('#ffd75e'), 12);
    coin.rotation.x = -Math.PI / 2;
    g.add(coin);
  }
  // Coral clumps at both front corners of the stage.
  const coral = (x: number, z: number, color: string, s: number) => {
    const c = new THREE.Group();
    const m = mat(color);
    c.add(beam(0, 0, -1.2 * s, 3 * s, 0.6 * s, 0, m));
    c.add(beam(0, 0, 1.4 * s, 3.6 * s, 0.6 * s, 0, m));
    c.add(beam(0, 0, 0.1 * s, 4.4 * s, 0.7 * s, 0, m));
    c.add(beam(-0.7 * s, 1.8 * s, -2.2 * s, 2.6 * s, 0.45 * s, 0, m));
    c.add(beam(0.9 * s, 2.4 * s, 2.3 * s, 3.1 * s, 0.45 * s, 0, m));
    for (const [px, py] of [[-1.2, 3], [1.4, 3.6], [0.1, 4.4], [-2.2, 2.6], [2.3, 3.1]]) c.add(disc(px * s, py * s, 0.01, 0.45 * s, m, 12));
    c.position.set(x, 0, z);
    return c;
  };
  for (const [x, z, col, s] of [[-60, 3, '#ff6f91', 1.2], [-63, 6, '#ffb347', 0.8], [-47, 9, '#c77dff', 0.7], [61, 2, '#ff6f91', 1], [65, 5, '#4fd1c5', 1.3], [47, 10, '#ffb347', 0.7]] as const) {
    g.add(coral(x, z, col, s));
  }
  return g;
}

/* ---------- moving sea life ---------- */
function fishGeo(): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  s.moveTo(1.2, 0);
  s.quadraticCurveTo(0.6, 0.6, -0.4, 0.35);
  s.lineTo(-1.2, 0.6);
  s.lineTo(-0.95, 0);
  s.lineTo(-1.2, -0.6);
  s.lineTo(-0.4, -0.35);
  s.quadraticCurveTo(0.6, -0.6, 1.2, 0);
  return new THREE.ShapeGeometry(s);
}
interface School { fish: THREE.Mesh[]; offs: THREE.Vector3[]; y: number; z: number; speed: number; span: number; phase: number }
interface Kelp { m: THREE.Mesh; phase: number }
interface Jelly { g: THREE.Group; home: THREE.Vector3; phase: number }

function kelpGeo(h: number): THREE.ShapeGeometry {
  const s = new THREE.Shape();
  const n = 8, w = 0.9;
  const left: number[][] = [], right: number[][] = [];
  for (let i = 0; i <= n; i++) {
    const y = (i / n) * h, wob = Math.sin(i * 1.3) * 0.8, ww = w * (1 - i / n * 0.6);
    left.push([wob - ww, y]); right.push([wob + ww, y]);
  }
  s.moveTo(left[0][0], left[0][1]);
  for (const p of left.slice(1)) s.lineTo(p[0], p[1]);
  for (const p of right.reverse()) s.lineTo(p[0], p[1]);
  return new THREE.ShapeGeometry(s);
}

function bubbleTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.strokeStyle = 'rgba(255,255,255,0.9)'; g.lineWidth = 5;
  g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.25)'; g.beginPath(); g.arc(32, 32, 24, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.95)'; g.beginPath(); g.arc(23, 22, 6, 0, Math.PI * 2); g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

/** Soft blue tint and shimmering light over the whole picture (lasers and lit screens draw on top). */
const tintFS = /* glsl */ `
uniform vec2 uRes; uniform float uTime;
void main(){
  vec2 q = gl_FragCoord.xy / uRes.y;
  float top = gl_FragCoord.y / uRes.y;
  float c = sin(q.x * 14.0 + uTime * 0.9 + sin(q.y * 9.0 + uTime * 0.7) * 1.4) * sin(q.y * 12.0 - uTime * 0.8 + sin(q.x * 7.0 - uTime * 0.6) * 1.6);
  float caustic = smoothstep(0.55, 0.95, c) * (0.25 + 0.75 * smoothstep(0.2, 1.0, top));
  vec3 col = mix(vec3(0.02, 0.24, 0.42), vec3(0.75, 0.98, 1.0), caustic);
  gl_FragColor = vec4(col, 0.16 + caustic * 0.12);
}`;

/** One cannon's blast: a fireball punching out toward the crowd, then a cloud of smoke and bubbles. */
interface Blast { at: number; fire: THREE.Mesh[]; smoke: THREE.Mesh[]; drift: number[] }

export class UnderwaterProps {
  readonly group = new THREE.Group();
  private ship!: THREE.Group;
  private blasts: Blast[] = [];
  private queue: { at: number; i: number }[] = [];
  private schools: School[] = [];
  private kelp: Kelp[] = [];
  private jellies: Jelly[] = [];
  private whale!: THREE.Group;
  private lightWhale = new LightWhale();
  private bubbles!: THREE.Points;
  private bubbleV: Float32Array;
  private tintU = { uRes: { value: new THREE.Vector2(1920, 1080) }, uTime: { value: 0 } };
  private last = 0;

  constructor() {
    const g = this.group;
    g.visible = false;
    this.ship = buildShip();
    g.add(this.ship, buildSeaFloorProps());
    // Cannon blasts live inside the ship (so they tilt with it), hidden until fired.
    const fireCols = ['#ff6a1a', '#ffb52e', '#fff2c2'];
    for (const c of CANNONS) {
      const fire = fireCols.map((col, k) => {
        const m = new THREE.Mesh(new THREE.CircleGeometry(1, 24), mat(col, { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
        m.position.copy(c); m.position.z += 0.1 + k * 0.05; m.visible = false; m.renderOrder = 31;
        glows(m);
        this.ship.add(m);
        return m;
      });
      const smoke = [0, 1, 2, 3, 4].map(() => {
        const m = new THREE.Mesh(new THREE.CircleGeometry(1, 20), mat('#a9cbd8', { transparent: true, depthWrite: false }));
        m.position.copy(c); m.visible = false; m.renderOrder = 29;
        this.ship.add(m);
        return m;
      });
      this.blasts.push({ at: -99, fire, smoke, drift: smoke.map(() => (Math.random() - 0.5) * 3) });
    }
    // Fire with the flames: all at once, or rippling along the ship for a flame chase.
    fireHooks.push((now, chase) => {
      if (!this.group.visible) return;
      const order = [3, 4, 5, 0, 1, 2]; // stern to bow, left to right
      order.forEach((i, k) => this.queue.push({ at: now + (chase ? k * 0.14 : Math.random() * 0.12), i }));
    });

    // Out past the crowd: reef ridges and a kelp forest rising above the far crowd.
    g.add(poly([[-400, 0], [-320, 30], [-260, 18], [-200, 44], [-150, 26], [-80, 38], [-20, 20], [60, 42], [130, 24], [200, 50], [280, 22], [400, 0]], 330, mat('#0f3a55')));
    g.add(poly([[-300, 0], [-240, 16], [-190, 8], [-130, 22], [-90, 10], [-40, 18], [20, 6], [80, 20], [150, 10], [220, 24], [300, 0]], 240, mat('#15506a')));
    const greens = ['#2f9e6b', '#3fbf7f', '#22805a', '#4fb36f'];
    for (let i = 0; i < 26; i++) {
      const side = i % 2 ? 1 : -1, x = side * (35 + ((i * 37) % 140)), z = 165 + ((i * 23) % 70), h = 22 + ((i * 13) % 26);
      const m = new THREE.Mesh(kelpGeo(h), mat(greens[i % greens.length]));
      m.position.set(x, 0, z);
      g.add(m);
      this.kelp.push({ m, phase: i * 0.9 });
    }
    // Kelp behind the stage too, and along its sides.
    for (let i = 0; i < 10; i++) {
      const side = i % 2 ? 1 : -1, x = side * (64 + ((i * 11) % 40)), z = -30 - ((i * 17) % 40), h = 26 + ((i * 7) % 20);
      const m = new THREE.Mesh(kelpGeo(h), mat(greens[(i + 1) % greens.length]));
      m.position.set(x, 0, z);
      g.add(m);
      this.kelp.push({ m, phase: i * 1.3 });
    }

    // Schools of fish: three out past the crowd, two above the ship.
    const geo = fishGeo();
    const cols = ['#ffb347', '#ffd166', '#4fd1c5', '#ff6f91', '#f2f2f2'];
    const schoolAt: [number, number, number, number][] = [[42, 110, 6, 90], [58, 200, 4, 120], [30, 70, 7, 70], [48, -45, 5, 90], [60, -70, 4, 110]];
    schoolAt.forEach(([y, z, speed, span], si) => {
      const fish: THREE.Mesh[] = [], offs: THREE.Vector3[] = [];
      const m = mat(cols[si % cols.length]);
      const n = 9 + (si % 3) * 3;
      for (let i = 0; i < n; i++) {
        const f = new THREE.Mesh(geo, m);
        f.scale.setScalar(z > 0 ? 1.4 + (z / 200) : 1.6);
        g.add(f);
        fish.push(f);
        offs.push(new THREE.Vector3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 6));
      }
      this.schools.push({ fish, offs, y, z, speed: speed * (si % 2 ? -1 : 1), span, phase: si * 2.1 });
    });

    // Glowing jellyfish drifting above the crowd's edges and behind the stage.
    const jcols = ['#ff7ad9', '#7af0ff', '#c38bff'];
    const jellyAt = [[-48, 30, 40], [52, 34, 70], [-60, 40, 120], [66, 26, 25], [-30, 50, -40], [36, 56, -55], [0, 44, 150], [-80, 30, 90]];
    jellyAt.forEach(([x, y, z], i) => {
      const jg = new THREE.Group();
      const m = mat(jcols[i % jcols.length], { transparent: true, opacity: 0.85 });
      const dome = new THREE.Mesh(new THREE.CircleGeometry(2, 20, 0, Math.PI), m);
      jg.add(dome);
      for (let k = 0; k < 4; k++) jg.add(beam(-1.3 + k * 0.85, 0, -1.3 + k * 0.85 + Math.sin(k) * 0.6, -5 - (k % 2) * 1.5, 0.22, 0, m));
      glows(...jg.children);
      jg.position.set(x, y, z);
      if (z > 0) jg.rotation.y = Math.PI;
      g.add(jg);
      this.jellies.push({ g: jg, home: new THREE.Vector3(x, y, z), phase: i * 1.7 });
    });

    // A whale cruising past, far out past the crowd.
    const whale = new THREE.Group();
    const body = mat('#1f5f8c'), belly = mat('#7fc0d8');
    whale.add(poly([[-40, 0], [-30, 9], [-5, 12], [25, 9], [42, 3], [45, -2], [30, -7], [5, -9], [-25, -7], [-40, -2]], 0, body));
    whale.add(poly([[-30, -5], [0, -8.5], [30, -6], [42, -1], [25, -3], [0, -5], [-25, -3]], 0.1, belly));
    whale.add(poly([[-40, 0], [-52, 10], [-49, 1], [-56, -7], [-40, -2]], 0, body));
    whale.add(poly([[4, -6], [12, -16], [14, -15], [12, -7]], 0.15, body));
    whale.add(disc(34, 2, 0.2, 0.9, mat('#0b2236'), 12));
    whale.rotation.y = Math.PI; // faces the crowd camera
    whale.position.set(0, 72, 420);
    g.add(whale);
    this.whale = whale;
    g.add(this.lightWhale.group);

    // Bubbles rising everywhere.
    const N = 240;
    const pos = new Float32Array(N * 3);
    this.bubbleV = new Float32Array(N * 2); // rise speed, wobble phase
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 150;
      pos[i * 3 + 1] = Math.random() * 60;
      pos[i * 3 + 2] = -20 + Math.random() * 170;
      this.bubbleV[i * 2] = 2 + Math.random() * 4;
      this.bubbleV[i * 2 + 1] = Math.random() * 6.28;
    }
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.bubbles = new THREE.Points(bg, new THREE.PointsMaterial({ map: bubbleTex(), size: 0.9, sizeAttenuation: true, transparent: true, depthWrite: false, opacity: 0.8 }));
    this.bubbles.frustumCulled = false;
    this.bubbles.renderOrder = 27;
    g.add(this.bubbles);

    // The blue tint over everything.
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const tint = new THREE.Mesh(tg, new THREE.ShaderMaterial({
      uniforms: this.tintU, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: tintFS,
      transparent: true, depthTest: false, depthWrite: false,
    }));
    tint.frustumCulled = false;
    tint.renderOrder = 28; // under the lights-down tint (30) and the lasers (32+)
    g.add(tint);
  }

  update(t: number, W: number, H: number): void {
    if (!this.group.visible) { this.last = t; return; }
    const dt = Math.min(0.1, Math.max(0, t - this.last));
    this.last = t;
    this.tintU.uTime.value = t;
    this.tintU.uRes.value.set(W, H);
    for (const k of this.kelp) k.m.rotation.z = Math.sin(t * 0.6 + k.phase) * 0.08;
    // Cannons: start any shots that are due, then animate every blast.
    for (let q = this.queue.length - 1; q >= 0; q--) if (this.queue[q].at <= t) { this.blasts[this.queue[q].i].at = t; this.queue.splice(q, 1); }
    this.blasts.forEach((b, i) => {
      const a = t - b.at, c = CANNONS[i];
      b.fire.forEach((m, k) => {
        const life = 0.75 - k * 0.15, q = a / life;
        m.visible = q >= 0 && q < 1;
        if (!m.visible) return;
        const grow = 1 - Math.pow(1 - q, 3);
        m.scale.setScalar((a < 0.08 ? 4.5 : 1.2 + grow * 5) * (1 - k * 0.25));
        m.position.set(c.x, c.y + grow * 1.5, c.z + 0.1 + k * 0.05 + grow * 9);
        (m.material as THREE.MeshBasicMaterial).opacity = Math.pow(1 - q, 1.5);
      });
      b.smoke.forEach((m, k) => {
        const q = (a - 0.15 - k * 0.06) / 3;
        m.visible = q >= 0 && q < 1;
        if (!m.visible) return;
        m.scale.setScalar(1.5 + q * 5 + k * 0.3);
        m.position.set(c.x + b.drift[k] * (0.5 + q * 2), c.y + q * 10 + k * 0.8, c.z + 6 + q * 3 + k * 0.4);
        (m.material as THREE.MeshBasicMaterial).opacity = 0.55 * (1 - q);
      });
    });
    for (const s of this.schools) {
      // The school swims back and forth across, turning at each end.
      const u = Math.sin(t * s.speed / s.span + s.phase);
      const cx = u * s.span, dir = Math.cos(t * s.speed / s.span + s.phase) * Math.sign(s.speed);
      s.fish.forEach((f, i) => {
        const o = s.offs[i];
        f.position.set(cx + o.x + Math.sin(t * 2 + i) * 0.5, s.y + o.y + Math.sin(t * 1.5 + i * 1.7) * 0.6, s.z + o.z);
        f.scale.x = Math.abs(f.scale.x) * (dir >= 0 ? 1 : -1); // head (+x) always points the way the school swims
      });
    }
    for (const j of this.jellies) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 1.6 + j.phase);
      j.g.position.set(j.home.x + Math.sin(t * 0.2 + j.phase) * 3, j.home.y + Math.sin(t * 0.5 + j.phase) * 2.5, j.home.z);
      j.g.scale.set(1 + pulse * 0.12, 1 - pulse * 0.1, 1);
    }
    this.lightWhale.update(t);
    // Whale: one slow pass across every ~90 seconds.
    const w = ((t / 90) % 1) * 2 - 1;
    this.whale.position.x = -w * 260;
    this.whale.position.y = 72 + Math.sin(t * 0.3) * 4;
    this.whale.rotation.z = Math.sin(t * 0.3 + 1) * 0.04;
    // Bubbles: rise, wobble, start again at the bottom.
    const pos = this.bubbles.geometry.attributes.position as THREE.BufferAttribute;
    const a = pos.array as Float32Array;
    for (let i = 0; i < a.length / 3; i++) {
      a[i * 3 + 1] += this.bubbleV[i * 2] * dt;
      a[i * 3] += Math.sin(t * 2 + this.bubbleV[i * 2 + 1]) * dt * 0.6;
      if (a[i * 3 + 1] > 60) { a[i * 3 + 1] = 0; a[i * 3] = (Math.random() - 0.5) * 150; }
    }
    pos.needsUpdate = true;
  }
}
