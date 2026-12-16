/**
 * 3D Bibo crowd (test switch: ?crowd3d=1). Replaces the flat paper crowd with
 * little 3D characters built from simple rounded shapes, with cartoon shading
 * and a white "paper cut" edge so they keep the flat art's sticker look.
 *
 * Every shape of every Bibo goes into a shared instanced batch keyed by
 * (shape, material), so the whole crowd is ~30 draw calls however big it is.
 * Each frame the CPU poses every Bibo (same moves and timing as the flat
 * crowd's shader, see crowd.ts) and writes one matrix + colour per shape.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { BODY_COLORS, SHIRT_COLORS, HEADS, HATS, EXTRAS, HEAD_TOP, EYE_X, EYE_Y, WHITE_SHIRT, type HeadId } from '@bibos/shared';
import { S, crowd, jetLift, type Bibo } from './sim';
import { worldState } from './worlds';
import { glows } from './bloom';

const PAPER = '#fffdf6', INK = '#1a1358';
const TAU = Math.PI * 2;

/* ---------- shapes (unit sized; each part scales them) ---------- */
function bolt(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0.06, 0.9); s.lineTo(-0.13, 0.63); s.lineTo(-0.01, 0.63); s.lineTo(-0.07, 0.42); s.lineTo(0.14, 0.7); s.lineTo(0.02, 0.7); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: false });
  g.translate(0, -0.66, 0);
  return g;
}
function cloth(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1, 10, 1);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i) + 0.5; p.setX(i, x); p.setZ(i, Math.sin(x * Math.PI * 1.5) * 0.08 * x); p.setY(i, p.getY(i) - x * x * 0.08); }
  g.computeVertexNormals();
  return g;
}
const GEO = {
  sph: new THREE.SphereGeometry(1, 20, 14),
  cap: new THREE.CapsuleGeometry(0.5, 1, 4, 12),
  cone: new THREE.ConeGeometry(0.5, 1, 20),
  cone4: new THREE.ConeGeometry(0.5, 1, 4),
  cyl: new THREE.CylinderGeometry(0.5, 0.5, 1, 22),
  taper: new THREE.CylinderGeometry(0.375, 0.5, 1, 22),
  band: new THREE.CylinderGeometry(0.5, 0.5, 1, 22, 1, true),
  rbox: new RoundedBoxGeometry(1, 1, 1, 3, 0.26),
  box: new THREE.BoxGeometry(1, 1, 1),
  mouth: new THREE.TorusGeometry(1, 0.12, 6, 18, Math.PI * 0.8),
  ring: new THREE.TorusGeometry(1, 0.3, 6, 16),
  bolt: bolt(),
  plane: new THREE.PlaneGeometry(1, 1),
  cloth: cloth(),
  disc: new THREE.CircleGeometry(0.5, 20).rotateX(-Math.PI / 2),
};
type Geo = keyof typeof GEO;

/* ---------- materials ---------- */
const ramp = (() => { // 3-step cartoon shading
  const t = new THREE.DataTexture(new Uint8Array([120, 120, 120, 255, 195, 195, 195, 255, 255, 255, 255, 255]), 3, 1);
  t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t;
})();
const MAT = {
  toon: new THREE.MeshToonMaterial({ color: '#ffffff', gradientMap: ramp }),
  toon2: new THREE.MeshToonMaterial({ color: '#ffffff', gradientMap: ramp, side: THREE.DoubleSide }),
  flat: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  fire: new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
  screen: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
  shadow: new THREE.MeshBasicMaterial({ color: '#0a0632', transparent: true, opacity: 0.32, depthWrite: false }),
  /** Soft light around lighter flames and phone screens; brightens when the lights go down. */
  halo: new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false }),
};
type Mat = keyof typeof MAT;
/** White paper edge: each shape drawn again, pushed out along its normals, back faces only.
    A little thicker far away so it doesn't vanish in wide shots. */
const edgeMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  uniforms: { w: { value: 0.026 }, c: { value: new THREE.Color(PAPER) } },
  vertexShader: /* glsl */ `uniform float w;
    void main() {
      vec4 p = vec4(position, 1.0); vec3 n = normal;
      #ifdef USE_INSTANCING
        p = instanceMatrix * p; n = mat3(instanceMatrix) * n;
      #endif
      vec4 mv = modelViewMatrix * p;
      mv.xyz += normalize(normalMatrix * n) * w * clamp(-mv.z / 14.0, 1.0, 2.2);
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `uniform vec3 c; void main() { gl_FragColor = vec4(c, 1.0); }`,
});

/* ---------- parts ---------- */
/** Which moving piece a shape rides on. */
const enum Bone { Root, Body, Head, ArmL, ArmR, LegL, LegR, Prop, Jet }
type Col = string | 'skin' | 'shirt' | 'sleeve';
interface Part { geo: Geo; mat: Mat; edge: boolean; bone: Bone; m: THREE.Matrix4; col: Col }
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _v = new THREE.Vector3(), _s = new THREE.Vector3();
type V3 = [number, number, number];
function P(list: Part[], geo: Geo, mat: Mat, col: Col, bone: Bone, pos: V3, scale: V3 = [1, 1, 1], rot: V3 = [0, 0, 0], edge = mat === 'toon'): void {
  const m = new THREE.Matrix4().compose(_v.set(...pos), _q.setFromEuler(_e.set(...rot)), _s.set(...scale));
  list.push({ geo, mat, edge, bone, m, col });
}

/** Legs, torso, arms: the same on every Bibo. */
function bodyParts(): Part[] {
  const L: Part[] = [];
  for (const s of [-1, 1]) {
    const leg = s < 0 ? Bone.LegL : Bone.LegR;
    P(L, 'cap', 'toon', '#2a2277', leg, [0, -0.17, 0], [0.19, 0.2, 0.19]);
    P(L, 'sph', 'toon', PAPER, leg, [s * 0.03, -0.32, 0.06], [0.15, 0.08, 0.2]);
    const arm = s < 0 ? Bone.ArmL : Bone.ArmR;
    P(L, 'sph', 'toon', 'sleeve', arm, [0, 0, 0], [0.11, 0.11, 0.11]);
    P(L, 'cap', 'toon', 'skin', arm, [0, -0.2, 0], [0.14, 0.3, 0.14]);
    P(L, 'sph', 'toon', 'skin', arm, [0, -0.42, 0], [0.085, 0.085, 0.085]);
  }
  P(L, 'rbox', 'toon', 'shirt', Bone.Body, [0, 0.31, 0], [0.64, 0.66, 0.46]);
  return L;
}
function patternParts(p: number): Part[] {
  const L: Part[] = [];
  if (p === 1) for (const y of [0.47, 0.3, 0.13]) P(L, 'box', 'toon', PAPER, Bone.Body, [0, y, 0], [0.62, 0.07, 0.47], [0, 0, 0], false);
  if (p === 2) P(L, 'bolt', 'flat', PAPER, Bone.Body, [0, 0.31, 0.232], [0.9, 0.9, 1]);
  return L;
}
function eyes(L: Part[], dx: number, y: number, r: number, z: number): void {
  for (const s of [-1, 1]) {
    P(L, 'sph', 'flat', '#ffffff', Bone.Head, [s * dx, y, z], [r, r, r * 0.55], [0, 0, 0], true);
    P(L, 'sph', 'flat', INK, Bone.Head, [s * (dx - r * 0.15), y - r * 0.1, z + r * 0.42], [r * 0.55, r * 0.55, r * 0.28]);
    P(L, 'sph', 'flat', '#ffffff', Bone.Head, [s * (dx - r * 0.3) + r * 0.12, y + r * 0.18, z + r * 0.6], [r * 0.17, r * 0.17, r * 0.17]);
  }
}
/** A smile: an arc of radius r centred at (0, y, z). */
const smile = (L: Part[], y: number, z: number, r: number, squash = 0.7) =>
  P(L, 'mouth', 'flat', INK, Bone.Head, [0, y, z], [r, r * squash, r], [0, 0, -Math.PI / 2 - Math.PI * 0.4]);

const HEAD_PARTS: Record<HeadId, () => Part[]> = {
  dog() {
    const L: Part[] = [];
    P(L, 'sph', 'toon', 'skin', Bone.Head, [0, 0, 0], [0.47, 0.44, 0.42]);
    for (const s of [-1, 1]) P(L, 'sph', 'toon', '#6b3f2a', Bone.Head, [s * 0.47, -0.05, -0.02], [0.13, 0.3, 0.2], [0, 0, s * 0.3]);
    eyes(L, 0.19, 0.1, 0.11, 0.33);
    P(L, 'sph', 'toon', '#fff6d8', Bone.Head, [0, -0.19, 0.3], [0.25, 0.17, 0.17]);
    P(L, 'sph', 'flat', INK, Bone.Head, [0, -0.1, 0.45], [0.1, 0.07, 0.07]);
    P(L, 'rbox', 'toon', '#ff7aa8', Bone.Head, [0, -0.34, 0.37], [0.11, 0.14, 0.05], [0.3, 0, 0], false);
    return L;
  },
  cat() {
    const L: Part[] = [];
    P(L, 'sph', 'toon', 'skin', Bone.Head, [0, -0.03, 0], [0.5, 0.42, 0.42]);
    for (const s of [-1, 1]) {
      P(L, 'cone4', 'toon', 'skin', Bone.Head, [s * 0.3, 0.36, 0], [0.34, 0.36, 0.2], [0, Math.PI / 4, -s * 0.35]);
      P(L, 'cone4', 'toon', '#ffb3cf', Bone.Head, [s * 0.3, 0.34, 0.07], [0.2, 0.22, 0.06], [0, Math.PI / 4, -s * 0.35], false);
      P(L, 'sph', 'flat', '#ffffff', Bone.Head, [s * 0.2, 0.02, 0.34], [0.12, 0.13, 0.07], [0, 0, 0], true);
      P(L, 'sph', 'flat', INK, Bone.Head, [s * 0.2, 0.02, 0.4], [0.05, 0.11, 0.03]);
      for (const w of [0.05, -0.05]) P(L, 'box', 'flat', INK, Bone.Head, [s * 0.5, -0.13 + w, 0.28], [0.3, 0.012, 0.012], [0, -s * 0.5, s * w * 3]);
    }
    P(L, 'cone', 'toon', '#ff7aa8', Bone.Head, [0, -0.13, 0.42], [0.1, 0.06, 0.06], [Math.PI, 0, 0], false);
    smile(L, -0.17, 0.4, 0.07, 0.6);
    return L;
  },
  frog() {
    const L: Part[] = [];
    P(L, 'sph', 'toon', 'skin', Bone.Head, [0, -0.03, 0], [0.58, 0.4, 0.44]);
    for (const s of [-1, 1]) P(L, 'sph', 'toon', 'skin', Bone.Head, [s * 0.28, 0.32, 0.12], [0.19, 0.19, 0.19]);
    eyes(L, 0.28, 0.34, 0.13, 0.26);
    smile(L, -0.02, 0.38, 0.3);
    for (const s of [-1, 1]) P(L, 'sph', 'flat', '#ff9ec4', Bone.Head, [s * 0.4, -0.11, 0.3], [0.08, 0.05, 0.03]);
    return L;
  },
  moth() {
    const L: Part[] = [];
    P(L, 'sph', 'toon', '#fff6d8', Bone.Head, [0, -0.3, 0.02], [0.52, 0.2, 0.42]); // fluffy collar
    P(L, 'sph', 'toon', 'skin', Bone.Head, [0, 0.02, 0], [0.43, 0.43, 0.4]);
    for (const s of [-1, 1]) {
      P(L, 'sph', 'flat', INK, Bone.Head, [s * 0.2, 0.05, 0.3], [0.15, 0.19, 0.1]);
      P(L, 'sph', 'flat', '#ffffff', Bone.Head, [s * 0.2 - 0.04, 0.12, 0.39], [0.05, 0.05, 0.03]);
      P(L, 'cap', 'flat', INK, Bone.Head, [s * 0.28, 0.55, 0], [0.04, 0.24, 0.04], [0, 0, -s * 0.75]);
      P(L, 'sph', 'toon', 'skin', Bone.Head, [s * 0.5, 0.72, 0], [0.09, 0.06, 0.06], [0, 0, -s * 0.4]);
    }
    smile(L, -0.18, 0.37, 0.07, 0.6);
    return L;
  },
  cactus() {
    const L: Part[] = [];
    P(L, 'cap', 'toon', 'skin', Bone.Head, [0, 0, 0], [0.66, 0.34, 0.6]);
    P(L, 'cap', 'toon', 'skin', Bone.Head, [-0.42, -0.14, 0], [0.18, 0.15, 0.18], [0, 0, Math.PI / 2]);
    P(L, 'cap', 'toon', 'skin', Bone.Head, [-0.56, 0.04, 0], [0.18, 0.22, 0.18]);
    P(L, 'cap', 'toon', 'skin', Bone.Head, [0.42, -0.02, 0], [0.18, 0.15, 0.18], [0, 0, Math.PI / 2]);
    P(L, 'cap', 'toon', 'skin', Bone.Head, [0.56, 0.2, 0], [0.18, 0.26, 0.18]);
    for (const [x, y] of [[-0.2, 0.28], [0.2, 0.3], [-0.22, -0.32], [0.22, -0.34], [0, -0.42], [0, 0.4]]) P(L, 'cone', 'flat', PAPER, Bone.Head, [x, y, 0.3], [0.04, 0.09, 0.04], [Math.PI / 2, 0, 0]);
    eyes(L, 0.14, 0.1, 0.1, 0.27);
    smile(L, -0.1, 0.32, 0.1, 0.6);
    P(L, 'sph', 'toon', '#ff5fa8', Bone.Head, [0.08, 0.5, 0.05], [0.1, 0.06, 0.1]); // flower on top
    return L;
  },
  ghost() {
    const L: Part[] = [];
    P(L, 'sph', 'toon', 'skin', Bone.Head, [0, 0.04, 0], [0.46, 0.46, 0.42]);
    P(L, 'cyl', 'toon', 'skin', Bone.Head, [0, -0.2, 0], [0.92, 0.5, 0.84]);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; P(L, 'sph', 'toon', 'skin', Bone.Head, [Math.sin(a) * 0.36, -0.45, Math.cos(a) * 0.33], [0.13, 0.11, 0.13], [0, 0, 0], false); }
    for (const s of [-1, 1]) {
      P(L, 'sph', 'flat', INK, Bone.Head, [s * 0.17, 0.08, 0.38], [0.09, 0.14, 0.05]);
      P(L, 'sph', 'flat', '#ffffff', Bone.Head, [s * 0.32, -0.08, 0.34], [0.08, 0.05, 0.03]);
    }
    P(L, 'sph', 'flat', INK, Bone.Head, [0, -0.14, 0.4], [0.07, 0.09, 0.04]);
    return L;
  },
  toaster() {
    const L: Part[] = [];
    P(L, 'rbox', 'toon', '#f0b76a', Bone.Head, [-0.17, 0.3, 0], [0.26, 0.42, 0.12]);
    P(L, 'rbox', 'toon', '#f0b76a', Bone.Head, [0.17, 0.26, 0], [0.26, 0.36, 0.12]);
    P(L, 'rbox', 'toon', 'skin', Bone.Head, [0, -0.1, 0], [1.08, 0.72, 0.6]);
    P(L, 'box', 'toon', PAPER, Bone.Head, [0, -0.36, 0], [1.06, 0.07, 0.6], [0, 0, 0], false);
    P(L, 'rbox', 'flat', INK, Bone.Head, [0.58, 0.0, 0], [0.1, 0.26, 0.12]);
    eyes(L, 0.2, 0.04, 0.12, 0.29);
    P(L, 'box', 'flat', INK, Bone.Head, [0, -0.13, 0.31], [0.24, 0.04, 0.02]);
    return L;
  },
  gremlin() {
    const L: Part[] = [];
    P(L, 'sph', 'toon', 'skin', Bone.Head, [0, -0.02, 0], [0.48, 0.4, 0.42]);
    for (const s of [-1, 1]) {
      P(L, 'cone4', 'toon', 'skin', Bone.Head, [s * 0.6, 0.2, -0.02], [0.3, 0.62, 0.12], [0, 0, -s * 1.15]);
      P(L, 'sph', 'flat', '#ffe66b', Bone.Head, [s * 0.2, 0.05, 0.34], [0.13, 0.1, 0.07], [0, 0, 0], true);
      P(L, 'sph', 'flat', INK, Bone.Head, [s * 0.2, 0.05, 0.4], [0.035, 0.09, 0.03]);
    }
    smile(L, -0.08, 0.36, 0.2, 0.5);
    P(L, 'cone', 'flat', '#ffffff', Bone.Head, [0.12, -0.26, 0.39], [0.06, 0.1, 0.03], [0, 0, Math.PI]);
    return L;
  },
};

/** Hats sit on the head's hat anchor (HEAD_TOP), like the flat art. */
const HAT_PARTS: Record<string, (top: number) => Part[]> = {
  none: () => [],
  flowers(top) {
    const L: Part[] = [], c = ['#ff5fa8', '#ffd23f', '#35c8ff', '#fffdf6', '#b983ff'];
    for (let i = 0; i < 5; i++) {
      const a = -0.9 + i * 0.45;
      const x = Math.sin(a) * 0.36, z = Math.cos(a) * 0.2, y = top - 0.02 + Math.cos(a) * 0.08;
      P(L, 'sph', 'toon', c[i], Bone.Head, [x, y, z], [0.1, 0.1, 0.06], [-0.4, a, 0]);
      P(L, 'sph', 'flat', '#ff7a2f', Bone.Head, [x, y, z + 0.05], [0.04, 0.04, 0.03]);
    }
    return L;
  },
  bow(top) {
    const L: Part[] = [];
    for (const s of [-1, 1]) P(L, 'cone4', 'toon', '#ff5fa8', Bone.Head, [s * 0.17, top + 0.06, 0.1], [0.3, 0.36, 0.14], [0, 0, s * Math.PI / 2]);
    P(L, 'sph', 'toon', '#ffd23f', Bone.Head, [0, top + 0.06, 0.12], [0.09, 0.09, 0.09]);
    return L;
  },
  party(top) {
    const L: Part[] = [];
    P(L, 'cone', 'toon', '#ff3d81', Bone.Head, [0.04, top + 0.28, 0], [0.48, 0.62, 0.48], [0, 0, -0.12]);
    P(L, 'cyl', 'toon', '#ffc21a', Bone.Head, [0.03, top + 0.2, 0], [0.32, 0.1, 0.32], [0, 0, -0.12], false);
    P(L, 'sph', 'toon', '#19d3c5', Bone.Head, [0.08, top + 0.61, 0], [0.09, 0.09, 0.09]);
    return L;
  },
  bucket(top) {
    const L: Part[] = [];
    P(L, 'taper', 'toon', '#ffc21a', Bone.Head, [0, top + 0.1, 0], [0.8, 0.3, 0.8]);
    P(L, 'cyl', 'toon', '#ff3d81', Bone.Head, [0, top + 0.05, 0], [0.8, 0.08, 0.8], [0, 0, 0], false);
    P(L, 'cyl', 'toon', '#ffc21a', Bone.Head, [0, top - 0.04, 0], [1.22, 0.07, 1.22], [-0.08, 0, 0]);
    return L;
  },
  crown(top) {
    const L: Part[] = [];
    P(L, 'band', 'toon2', '#ffc21a', Bone.Head, [0, top + 0.12, 0], [0.64, 0.16, 0.64], [0, 0, 0], false);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * TAU; P(L, 'cone', 'toon', '#ffc21a', Bone.Head, [Math.sin(a) * 0.31, top + 0.29, Math.cos(a) * 0.31], [0.14, 0.2, 0.14], [0, 0, 0], false); }
    P(L, 'sph', 'toon', '#ff3d81', Bone.Head, [0, top + 0.13, 0.33], [0.055, 0.055, 0.035], [0, 0, 0], false);
    return L;
  },
  phones(top) {
    const L: Part[] = [];
    P(L, 'band', 'toon2', INK, Bone.Head, [0, top - 0.06, 0], [1.04, 0.07, 1.04], [Math.PI / 2, 0, Math.PI / 2], false);
    for (const s of [-1, 1]) P(L, 'rbox', 'toon', '#ff3d81', Bone.Head, [s * 0.5, -0.05, 0], [0.12, 0.34, 0.3]);
    return L;
  },
  mohawk(top) {
    const L: Part[] = [];
    for (let i = 0; i < 5; i++) P(L, 'cone4', 'toon', '#ff2f6b', Bone.Head, [0, top + 0.12 + (2 - Math.abs(i - 2)) * 0.04, -0.3 + i * 0.15], [0.1, 0.36 + (2 - Math.abs(i - 2)) * 0.08, 0.16], [(i - 2) * 0.25, 0, 0]);
    return L;
  },
  swoop(top) {
    const L: Part[] = [];
    P(L, 'sph', 'toon', '#241a5e', Bone.Head, [0, top - 0.1, -0.05], [0.47, 0.22, 0.44]);
    P(L, 'sph', 'toon', '#241a5e', Bone.Head, [-0.12, top - 0.12, 0.22], [0.36, 0.13, 0.22], [0.3, 0, 0.35]);
    return L;
  },
  horns(top) {
    const L: Part[] = [];
    for (const s of [-1, 1]) P(L, 'cone', 'toon', INK, Bone.Head, [s * 0.26, top + 0.1, 0.02], [0.14, 0.42, 0.14], [0, 0, -s * 0.55]);
    return L;
  },
};
function extraParts(extra: string, head: HeadId): Part[] {
  const L: Part[] = [];
  const ex = EYE_X[head], ey = -EYE_Y[head], z = 0.42;
  if (extra === 'shades') {
    for (const s of [-1, 1]) P(L, 'rbox', 'flat', INK, Bone.Head, [s * ex, ey, z], [0.3, 0.2, 0.04], [0, s * 0.18, 0], true);
    P(L, 'box', 'flat', INK, Bone.Head, [0, ey + 0.03, z + 0.02], [0.12, 0.04, 0.03]);
  } else if (extra === 'hearts') {
    for (const s of [-1, 1]) P(L, 'sph', 'flat', '#ff3d81', Bone.Head, [s * (ex + 0.12), ey - 0.24, 0.36], [0.07, 0.06, 0.03]);
  } else if (extra === 'paint') {
    for (const s of [-1, 1]) for (const d of [-0.06, 0.06]) P(L, 'box', 'flat', INK, Bone.Head, [s * ex + d, ey - 0.25, 0.38], [0.04, 0.2, 0.02]);
  } else if (extra === 'kandi') {
    for (const [bone, c] of [[Bone.ArmL, '#ff3d81'], [Bone.ArmR, '#19d3c5']] as const) P(L, 'ring', 'toon', c, bone, [0, -0.34, 0], [0.085, 0.085, 0.085], [Math.PI / 2, 0, 0], false);
  } else if (extra === 'spikes') {
    P(L, 'cyl', 'toon', INK, Bone.Body, [0, 0.66, 0], [0.5, 0.08, 0.4], [0, 0, 0], false);
    for (let i = 0; i < 7; i++) { const a = -1.2 + i * 0.4; P(L, 'cone', 'flat', '#e6e4ff', Bone.Body, [Math.sin(a) * 0.26, 0.66, Math.cos(a) * 0.21], [0.05, 0.12, 0.05], [Math.cos(a) * 1.4, 0, -Math.sin(a) * 1.4]); }
  }
  return L;
}

/** Props in the right hand (and the jetpack on the back), one list per move code. */
const PROPS: Record<number, Part[]> = (() => {
  const lighter: Part[] = [], phone: Part[] = [], flag: Part[] = [], jet: Part[] = [];
  const flame = (L: Part[], bone: Bone, pos: V3, size: number, down = false) => {
    const r: V3 = down ? [Math.PI, 0, 0] : [0, 0, 0], k = down ? -1 : 1;
    P(L, 'cone', 'fire', '#ff7a2f', bone, [pos[0], pos[1] + k * size * 1.4, pos[2]], [size * 2, size * 3.2, size * 2], r, false);
    P(L, 'sph', 'fire', '#ff7a2f', bone, pos, [size, size, size], r, false);
    P(L, 'cone', 'fire', '#ffe27a', bone, [pos[0], pos[1] + k * size * 0.9, pos[2]], [size * 1.1, size * 2, size * 1.1], r, false);
  };
  P(lighter, 'rbox', 'toon', '#ef4545', Bone.Prop, [0, 0.02, 0], [0.08, 0.15, 0.045]);
  P(lighter, 'box', 'toon', '#c9c9d6', Bone.Prop, [0, 0.11, 0], [0.075, 0.04, 0.04], [0, 0, 0], false);
  flame(lighter, Bone.Prop, [0, 0.16, 0], 0.035);
  P(lighter, 'sph', 'halo', '#ffb446', Bone.Prop, [0, 0.22, 0], [0.3, 0.3, 0.3], [0, 0, 0], false);

  P(phone, 'rbox', 'toon', '#1c1640', Bone.Prop, [0, 0.1, 0], [0.17, 0.3, 0.03]);
  P(phone, 'plane', 'screen', '#8fe1ff', Bone.Prop, [0, 0.1, -0.017], [0.14, 0.26, 1], [0, Math.PI, 0]);
  P(phone, 'sph', 'screen', '#fffbe0', Bone.Prop, [0, 0.2, 0.02], [0.02, 0.02, 0.008]);
  P(phone, 'sph', 'halo', '#aad7ff', Bone.Prop, [0, 0.12, 0], [0.24, 0.24, 0.24], [0, 0, 0], false);

  P(flag, 'cyl', 'toon', '#e6e4ff', Bone.Prop, [0, 0.75, 0], [0.044, 1.9, 0.044]);
  P(flag, 'sph', 'toon', '#ffc21a', Bone.Prop, [0, 1.71, 0], [0.045, 0.045, 0.045]);
  P(flag, 'cloth', 'toon2', 'skin', Bone.Prop, [0.02, 1.35, 0], [0.95, 0.6, 1], [0, 0, 0], false);
  P(flag, 'sph', 'flat', 'shirt', Bone.Prop, [0.5, 1.33, 0.035], [0.1, 0.1, 0.02]);

  for (const s of [-1, 1]) {
    P(jet, 'cap', 'toon', '#c9c9d6', Bone.Jet, [s * 0.13, 0, 0], [0.2, 0.26, 0.2]);
    P(jet, 'cyl', 'toon', '#ff3d81', Bone.Jet, [s * 0.13, 0.08, 0], [0.21, 0.05, 0.21], [0, 0, 0], false);
    P(jet, 'cyl', 'toon', '#4a4a63', Bone.Jet, [s * 0.13, -0.27, 0], [0.16, 0.08, 0.16], [0, 0, 0], false);
    flame(jet, Bone.Jet, [s * 0.13, -0.33, 0], 0.095, true);
  }
  return { 2: phone, 3: lighter, 6: flag, 8: jet };
})();

/* ---------- batches: one instanced mesh per (shape, material), plus its paper edge ---------- */
class Batch {
  mesh!: THREE.InstancedMesh;
  edge: THREE.InstancedMesh | null = null;
  mats = new Float32Array(0);
  cols = new Float32Array(0);
  n = 0;
  private cap = 0;
  constructor(private group: THREE.Group, readonly geo: Geo, readonly mat: Mat, readonly hasEdge: boolean) { this.grow(64); }
  private grow(cap: number): void {
    const old = this.mats, oldC = this.cols;
    this.mats = new Float32Array(cap * 16); this.mats.set(old);
    this.cols = new Float32Array(cap * 3); this.cols.set(oldC);
    if (this.mesh) { this.group.remove(this.mesh); this.mesh.dispose(); }
    if (this.edge) { this.group.remove(this.edge); this.edge.dispose(); }
    this.mesh = new THREE.InstancedMesh(GEO[this.geo], MAT[this.mat], cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    if (this.mat === 'fire' || this.mat === 'screen') glows(this.mesh);
    if (this.mat === 'shadow') this.mesh.renderOrder = 1;
    this.group.add(this.mesh);
    if (this.hasEdge) {
      this.edge = new THREE.InstancedMesh(GEO[this.geo], edgeMat, cap);
      this.edge.instanceMatrix = this.mesh.instanceMatrix;
      this.edge.frustumCulled = false;
      this.group.add(this.edge);
    }
    this.cap = cap;
  }
  push(m: THREE.Matrix4, c: THREE.Color): void {
    if (this.n >= this.cap) this.grow(this.cap * 2);
    m.toArray(this.mats, this.n * 16);
    const o = this.n * 3; this.cols[o] = c.r; this.cols[o + 1] = c.g; this.cols[o + 2] = c.b;
    this.n++;
  }
  flush(): void {
    const im = this.mesh.instanceMatrix, ic = this.mesh.instanceColor!;
    (im.array as Float32Array).set(this.mats.subarray(0, this.n * 16));
    (ic.array as Float32Array).set(this.cols.subarray(0, this.n * 3));
    im.clearUpdateRanges(); im.addUpdateRange(0, this.n * 16); im.needsUpdate = true;
    ic.clearUpdateRanges(); ic.addUpdateRange(0, this.n * 3); ic.needsUpdate = true;
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (this.edge) { this.edge.count = this.n; this.edge.visible = this.n > 0; }
    this.n = 0;
  }
}

/* ---------- posing ---------- */
const DOWN = new THREE.Vector3(0, -1, 0);
const SHOULDER_Y = 0.56, SHOULDER_X = 0.34, ARM = 0.42;
interface Pose { hop: number; sq: number; lean: number; spin: number; nod: number; em: number; legL: number; legR: number; dl: THREE.Vector3; dr: THREE.Vector3; tilt: number }
const pose: Pose = { hop: 0, sq: 1, lean: 0, spin: 0, nod: 0, em: 0, legL: 0, legR: 0, dl: new THREE.Vector3(), dr: new THREE.Vector3(), tilt: 0 };

/** Arm direction from the flat crowd's hand target (paper units: x right, y up from the feet).
    Raised arms are kept out to the side and a bit forward so they clear the big heads and hats. */
function aim(out: THREE.Vector3, side: number, tx: number, ty: number): void {
  out.set(tx - side * SHOULDER_X, ty - 0.36 - SHOULDER_Y, 0.12);
  out.normalize();
  if (out.y > 0.15) {
    out.x = side * Math.max(side * out.x, 0.55); out.z = Math.max(out.z, 0.25);
    out.normalize();
  }
}

/** Same moves and timing as the flat crowd's vertex shader (crowd.ts). */
function computePose(a: Bibo, t: number, beat: number): Pose {
  const b = beat + a.off, ph = ((b % 1) + 1) % 1;
  let amp = (0.35 + 0.85 * S.E) * a.amp;
  let em = t < a.emEnd ? a.em : 0;
  if (!em && S.lights && t - S.lightsAt > a.holdAt) em = a.hold ? 2 : 3;
  if (!em && S.E > a.hype) em = 7;
  if (S.dim > 0.5 && em !== 4 && em !== 5) amp *= 0.35;
  const s1 = Math.sin(ph * Math.PI);
  let hop = s1 * 0.14 * amp;
  let sq = 1 - 0.14 * amp * Math.pow(1 - ph, 5) + 0.05 * amp * s1;
  let lean = Math.sin(b * Math.PI * 0.5 + a.seed) * 0.04 * amp;
  if (S.dim > 0.5) lean = Math.sin(t * 1.15 + a.seed * 0.5) * 0.1;
  let spin = 0, legL = 0, legR = 0, tilt = 0;
  let L: [number, number] = [-0.44, 0.5 - 0.05 * s1], R: [number, number] = [0.44, L[1]];
  let special = false;
  if (em === 7) R = [0.46, 1.95 + 0.2 * s1];
  else if (em === 9) { const sw = Math.sin(b * Math.PI) * 0.14; L = [-0.5 + sw, 2.2 + 0.12 * s1]; R = [0.5 + sw, L[1]]; lean += sw * 0.3; }
  else if (em === 1 || em === 2 || em === 3 || em === 6) special = true;
  else if (em === 4) {
    const q = (((b % 1.5) + 1.5) % 1.5) / 1.5;
    hop = Math.sin(q * Math.PI) * 1.15;
    sq = 1 + 0.1 * Math.sin(q * Math.PI) - 0.14 * Math.pow(1 - q, 8);
    L = [-0.6, 2.05]; R = [0.6, 2.05];
    legL = legR = -Math.sin(q * Math.PI) * 0.5;
  } else if (em === 8) {
    const up = jetLift(a, t);
    hop = up * 4.4 + (up > 0.99 ? Math.sin(t * 8 + a.seed) * 0.1 : 0);
    sq = 1; lean = Math.sin(t * 3.1 + a.seed) * 0.09 * up;
    L = [-0.78, 1.15 + 0.5 * up]; R = [0.78, L[1]];
  } else if (em === 5) {
    const s = Math.sin(b * Math.PI);
    lean = s * 0.26;
    L = [-0.62, 1.1 + 0.8 * Math.max(s, 0)]; R = [0.62, 1.1 + 0.8 * Math.max(-s, 0)];
    legL = -Math.max(0, s) * 0.6; legR = -Math.max(0, -s) * 0.6;
    const bar = ((b % 4) + 4) % 4;
    if (bar > 3) spin = (bar - 3) * TAU;
  }
  const wd = t - S.waveAt - a.z / 11;
  if (wd > 0 && wd < 0.6) { const w = Math.sin((wd / 0.6) * Math.PI); hop += w * 0.85; L = [-0.6, 1.2 + 0.9 * w]; R = [0.6, L[1]]; special = false; }
  const age = t - a.born;
  if (age < 0.8) { const k = 1 - age / 0.8; spin = k * TAU; hop += k * k * 2.4; }
  const g = worldState.grav, lift = worldState.lift, fr = (x: number) => x - Math.floor(x);
  hop = hop * (1 + g * 1.3) + g * (0.3 + 0.2 * Math.sin(t * 1.3 + a.seed * 6));
  if (lift > 0.001) {
    hop += lift * (2.5 + 5 * fr(a.seed * 7.13));
    lean += lift * Math.sin(t * 5 + a.seed * 3) * 0.35;
    if (lift > 0.15) spin = t * (4 + 3 * fr(a.seed * 3.1)) + a.seed * 6;
    L = [-0.7, 1.6]; R = [0.7, 1.6]; special = false;
  }

  aim(pose.dl, -1, L[0], L[1]);
  aim(pose.dr, 1, R[0], R[1]);
  if (special) {
    if (em === 1) { // clap in front of the chest, hands meeting on the beat
      const gap = ph < 0.12 ? 0 : Math.min(1, (ph - 0.12) / 0.25) * (ph > 0.75 ? (1 - ph) / 0.25 : 1);
      pose.dl.set(-(-0.02 + gap * 0.25) + SHOULDER_X, 0.1, 0.38).normalize();
      pose.dr.set((-0.02 + gap * 0.25) - SHOULDER_X, 0.1, 0.38).normalize();
    } else if (em === 3) pose.dr.set(0.75, 0.6, 0.45).normalize(); // lighter: out to the side, clear of the head
    else if (em === 2) pose.dr.set(0.15, 0.75, 0.75).normalize(); // phone: up by the face, filming
    else if (em === 6) { pose.dr.set(0.75, 0.6 + Math.sin(t * 2.4 + a.seed) * 0.15, 0.45).normalize(); tilt = -0.3 - (1 + Math.sin(t * 2.4 + a.seed)) * 0.15; }
  }
  if (em === 3 || em === 2) lean = Math.sin(t * 1.2 + a.seed) * 0.1;
  if (a.booth && a.y && !(t < a.emEnd) && lift < 0.001 && age >= 0.8) {
    // Working the desk: hands down on the faders, nodding along to the beat.
    const f = t * 2.2 + a.seed * 5;
    pose.dl.set(-0.05 + Math.sin(f) * 0.12, -0.45 + Math.sin(f * 1.7) * 0.08, 0.9).normalize();
    pose.dr.set(0.05 + Math.sin(f * 1.3 + 2) * 0.12, -0.45 + Math.sin(f * 2.1 + 1) * 0.08, 0.9).normalize();
    hop = s1 * 0.04; sq = 1 - 0.04 * Math.pow(1 - ph, 5); lean = Math.sin(t * 0.8 + a.seed) * 0.05; spin = 0; legL = legR = 0; tilt = 0; em = 0;
    Object.assign(pose, { hop, sq, lean, spin, nod: 0.09 * Math.pow(1 - ph, 3) * 1.6, em, legL, legR, tilt });
    return pose;
  }
  Object.assign(pose, { hop, sq, lean, spin, nod: 0.05 * amp * Math.pow(1 - ph, 3) * 1.6, em, legL, legR, tilt });
  return pose;
}

/* ---------- the crowd ---------- */
const STAGE_Z = -14;
export class Crowd3D {
  readonly group = new THREE.Group();
  private batches = new Map<string, Batch>();
  private lookCache = new Map<string, Part[]>();
  private body = bodyParts();
  private hemi = new THREE.HemisphereLight('#ffffff', '#5a4aa8', 1.6);
  private key = new THREE.DirectionalLight('#ffffff', 2.4);
  private bones = Array.from({ length: 9 }, () => new THREE.Matrix4());
  private m = new THREE.Matrix4();
  private tmp = new THREE.Matrix4();
  private col = new THREE.Color();
  private shadowM = new THREE.Matrix4();
  private c = { skin: new THREE.Color(), shirt: new THREE.Color(), sleeve: new THREE.Color() };
  private colors = new Map<string, THREE.Color>();

  constructor() {
    this.key.position.set(-6, 14, -10); // from the stage, over the DJ's shoulder
    this.key.target.position.set(0, 0, 10);
    this.group.add(this.hemi, this.key, this.key.target);
  }

  private batch(p: Part): Batch {
    const k = `${p.geo}|${p.mat}|${p.edge ? 1 : 0}`;
    let b = this.batches.get(k);
    if (!b) { b = new Batch(this.group, p.geo, p.mat, p.edge); this.batches.set(k, b); }
    return b;
  }
  private lookParts(a: Bibo): Part[] {
    const L = a.look, k = `${L.head}|${L.hat}|${L.extra}|${L.pattern}`;
    let parts = this.lookCache.get(k);
    if (!parts) {
      const head = HEADS[L.head] ?? 'dog';
      parts = [...patternParts(L.pattern), ...HEAD_PARTS[head](), ...(HAT_PARTS[HATS[L.hat] ?? 'none'] ?? HAT_PARTS.none)(-HEAD_TOP[head]), ...extraParts(EXTRAS[L.extra] ?? 'none', head)];
      this.lookCache.set(k, parts);
    }
    return parts;
  }
  private color(c: Col): THREE.Color {
    if (c === 'skin' || c === 'shirt' || c === 'sleeve') return this.c[c];
    let v = this.colors.get(c);
    if (!v) { v = new THREE.Color(c); this.colors.set(c, v); }
    return v;
  }

  update(camera: THREE.PerspectiveCamera, t: number, beat: number, list: Bibo[] = crowd): void {
    // Lights down: the crowd goes dim too, lit mostly by lighters and phones.
    const lit = 1 - S.dim * 0.72;
    this.hemi.intensity = 1.6 * lit; this.key.intensity = 2.4 * lit;
    (edgeMat.uniforms.c.value as THREE.Color).set(PAPER).multiplyScalar(0.35 + 0.65 * lit);
    MAT.halo.opacity = 0.05 + S.dim * 0.13;

    const fwd = _v.set(0, 0, -1).applyQuaternion(camera.quaternion);
    let hide = 0;
    if (S.shot === 'close' && S.target && list === crowd) {
      const d = (S.target.x - camera.position.x) * fwd.x + (S.target.z - camera.position.z) * fwd.z - camera.position.y * fwd.y;
      hide = Math.max(0.01, d - 0.7);
    }
    const [mR, mB, mH, mAL, mAR, mLL, mLR, mP, mJ] = this.bones, m = this.m;
    const shadow = this.batch({ geo: 'disc', mat: 'shadow', edge: false } as Part);
    const flick = 0.8 + Math.random() * 0.45;

    for (const a of list) {
      if (hide > 0 && a !== S.target && (a.x - camera.position.x) * fwd.x + (a.z - camera.position.z) * fwd.z - camera.position.y * fwd.y < hide) continue;
      const p = computePose(a, t, beat);
      const yaw = a.booth && a.y ? Math.PI + Math.sin(t * 0.4 + a.seed) * 0.08 + p.spin : Math.atan2(-a.x, STAGE_Z - a.z) + Math.sin(a.seed * 3) * 0.2 + Math.sin(t * 0.3 + a.seed) * 0.12 + p.spin;
      const qs = 1 / Math.sqrt(p.sq);
      mR.compose(_v.set(a.x, p.hop + (a.y ?? 0), a.z), _q.setFromEuler(_e.set(0, yaw, 0)), _s.set(qs, p.sq, qs));
      mB.multiplyMatrices(mR, this.tmp.compose(_v.set(0, 0.36, 0), _q.setFromEuler(_e.set(0, 0, -p.lean)), _s.set(1, 1, 1)));
      mH.multiplyMatrices(mB, this.tmp.compose(_v.set(0, 1.06, 0), _q.setFromEuler(_e.set(-p.nod + 0.04, Math.sin(t * 0.7 + a.seed) * 0.15, p.lean * 0.6)), _s.set(0.92, 0.92, 0.92)));
      mAL.multiplyMatrices(mB, this.tmp.compose(_v.set(-SHOULDER_X, SHOULDER_Y, 0), _q.setFromUnitVectors(DOWN, p.dl), _s.set(1, 1, 1)));
      mAR.multiplyMatrices(mB, this.tmp.compose(_v.set(SHOULDER_X, SHOULDER_Y, 0), _q.setFromUnitVectors(DOWN, p.dr), _s.set(1, 1, 1)));
      mLL.multiplyMatrices(mR, this.tmp.compose(_v.set(-0.14, 0.36, 0), _q.setFromEuler(_e.set(p.legL, 0, 0)), _s.set(1, 1, 1)));
      mLR.multiplyMatrices(mR, this.tmp.compose(_v.set(0.14, 0.36, 0), _q.setFromEuler(_e.set(p.legR, 0, 0)), _s.set(1, 1, 1)));

      // Colours for this Bibo
      const L = a.look;
      this.c.skin.set(BODY_COLORS[L.color] ?? BODY_COLORS[0]);
      this.c.shirt.set(SHIRT_COLORS[L.shirt] ?? SHIRT_COLORS[0]);
      this.c.sleeve.set(L.shirt === WHITE_SHIRT ? '#dcd8ff' : SHIRT_COLORS[L.shirt] ?? SHIRT_COLORS[0]);

      const put = (parts: Part[]) => {
        for (const part of parts) {
          m.multiplyMatrices(this.bones[part.bone], part.m);
          if (part.mat === 'fire') m.scale(_s.set(1, flick, 1));
          this.batch(part).push(m, this.color(part.col));
        }
      };
      put(this.body);
      put(this.lookParts(a));
      const props = PROPS[p.em];
      if (props) {
        if (p.em === 8) mJ.multiplyMatrices(mB, this.tmp.makeTranslation(0, 0.32, -0.3));
        else {
          // In the right hand: hand position in the body's frame, kept upright
          const hx = SHOULDER_X + p.dr.x * ARM, hy = SHOULDER_Y + p.dr.y * ARM + (p.em === 3 ? 0.07 : 0), hz = p.dr.z * ARM + (p.em === 2 ? 0.08 : 0);
          mP.multiplyMatrices(mB, this.tmp.compose(_v.set(hx, hy, hz), _q.setFromEuler(_e.set(p.em === 6 ? 0.15 : 0, 0, p.em === 6 ? p.tilt : p.lean * 0.5)), _s.set(1, 1, 1)));
        }
        put(props);
      }
      const sh = 1 - Math.min(0.6, p.hop) * 0.6;
      shadow.push(this.shadowM.compose(_v.set(a.x, 0.02 + (a.y ?? 0), a.z), _q.identity(), _s.set(0.9 * sh, 1, 0.9 * sh)), this.col.set('#ffffff'));
    }
    for (const b of this.batches.values()) b.flush();
  }

  /** How many draw calls the crowd costs right now (for the stats line). */
  get drawCalls(): number { let n = 0; for (const b of this.batches.values()) if (b.mesh.visible) n += b.edge ? 2 : 1; return n; }
}

/* ---------- portraits: one Bibo rendered on its own, for the wormhole (sucked.ts) ---------- */
let studio: { r: THREE.WebGLRenderer; crowd: Crowd3D; scene: THREE.Scene; cam: THREE.PerspectiveCamera; rt: THREE.WebGLRenderTarget; px: Uint8Array } | null = null;
let studioRenderer: THREE.WebGLRenderer | null = null;
export function setPortraitRenderer(r: THREE.WebGLRenderer): void { studioRenderer = r; }

/** A 3D picture of this Bibo with its hands up, on a transparent canvas (null if it can't be drawn). */
export function portrait3d(a: Bibo, size: number): HTMLCanvasElement | null {
  const r = studioRenderer;
  if (!r) return null;
  if (!studio || studio.rt.width !== size) {
    const scene = new THREE.Scene(), c = new Crowd3D();
    scene.add(c.group);
    const cam = new THREE.PerspectiveCamera(34, 1, 0.1, 50);
    cam.position.set(0, 1.5, -5.2); cam.lookAt(0, 1.25, 0);
    studio = { r, crowd: c, scene, cam, rt: new THREE.WebGLRenderTarget(size, size), px: new Uint8Array(size * size * 4) };
  }
  const st = studio;
  // Hands up in a panic, facing the camera, and none of the wormhole's lift or spin
  const me: Bibo = { ...a, x: 0, z: 0, y: 0, booth: undefined, born: -99, em: 9, emEnd: Infinity, seed: 0 };
  const lift = worldState.lift, grav = worldState.grav;
  worldState.lift = 0; worldState.grav = 0;
  try { st.crowd.update(st.cam, S.t, S.beat, [me]); } finally { worldState.lift = lift; worldState.grav = grav; }
  const prev = r.getRenderTarget(), clear = r.getClearColor(new THREE.Color()), alpha = r.getClearAlpha();
  r.setRenderTarget(st.rt);
  r.setClearColor(0x000000, 0);
  r.clear();
  r.render(st.scene, st.cam);
  r.readRenderTargetPixels(st.rt, 0, 0, size, size, st.px);
  r.setRenderTarget(prev);
  r.setClearColor(clear, alpha);
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const img = cv.getContext('2d')!.createImageData(size, size);
  for (let y = 0; y < size; y++) img.data.set(st.px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4); // GL rows run bottom-up
  cv.getContext('2d')!.putImageData(img, 0, 0);
  return cv;
}
