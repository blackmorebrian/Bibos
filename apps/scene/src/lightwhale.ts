/**
 * Underwater: a whale drawn in glowing neon line, like a light sign, that swims slowly
 * across the far background every so often: one pass out past the crowd, the next
 * behind the sunken ship, so every camera catches it now and then.
 */
import * as THREE from 'three';
import { glows } from './bloom';

// The drawing, traced as a few continuous strokes (picture pixels, y down; head on the left).
const STROKES: number[][][] = [
  // Body outline: head, back, small dorsal fin, tail stock, flukes, belly, chin
  [[250, 548], [300, 535], [390, 540], [440, 560], [520, 585], [640, 612], [760, 628], [785, 630], [800, 655], [880, 675], [955, 690], [978, 665], [995, 680], [990, 705], [1000, 712], [1095, 718], [1060, 735], [1000, 738], [960, 732], [880, 748], [780, 778], [700, 792], [620, 792], [560, 776], [470, 745], [400, 712], [330, 650], [270, 600], [245, 575], [250, 548]],
  // Mouth line, ending in the little curl of the eye
  [[255, 562], [320, 600], [400, 628], [455, 630], [478, 618], [482, 603], [470, 597], [461, 608], [470, 622], [490, 640]],
  // Front flipper
  [[410, 716], [382, 780], [376, 850], [392, 895], [418, 822], [426, 752], [410, 716]],
  // Back flipper, crossing the belly
  [[535, 708], [565, 790], [620, 880], [685, 968], [681, 898], [642, 820], [592, 770], [548, 748]],
];

const NEON = '#6ff7ea';
const LENGTH = 150; // world units, nose to tail
const PERIOD = 75; // seconds between passes

function strokeMesh(pts: number[][], r: number, mat: THREE.Material): THREE.Mesh {
  const k = LENGTH / 850;
  const curve = new THREE.CatmullRomCurve3(pts.map(([x, y]) => new THREE.Vector3((x - 670) * k, -(y - 720) * k, 0)));
  const m = new THREE.Mesh(new THREE.TubeGeometry(curve, pts.length * 10, r, 6, false), mat);
  glows(m);
  return m;
}

export class LightWhale {
  readonly group = new THREE.Group();
  private core = new THREE.MeshBasicMaterial({ color: '#e9fffc', transparent: true, fog: false });
  private halo = new THREE.MeshBasicMaterial({ color: NEON, transparent: true, opacity: 0.45, fog: false, blending: THREE.AdditiveBlending, depthWrite: false });

  constructor() {
    for (const s of STROKES) {
      this.group.add(strokeMesh(s, 0.55, this.core));
      this.group.add(strokeMesh(s, 1.8, this.halo));
    }
    this.group.visible = false;
  }

  update(t: number): void {
    // One crossing per pass, taking the first 40 seconds; then a gap.
    const n = Math.floor(t / PERIOD), q = (t - n * PERIOD) / 40;
    if (q > 1) { this.group.visible = false; return; }
    this.group.visible = true;
    const behindShip = n % 2 === 1;
    const dir = n % 4 < 2 ? 1 : -1; // which way it swims
    const x = (1 - q * 2) * 260 * dir;
    this.group.position.set(x, (behindShip ? 44 : 19) + Math.sin(t * 0.25) * 3, behindShip ? -230 : 340);
    this.group.rotation.set(0, dir > 0 ? 0 : Math.PI, Math.sin(t * 0.4) * 0.05);
    // Fade in at the start and out at the end, with a gentle neon flicker
    const fade = Math.min(1, q * 8, (1 - q) * 8) * (0.92 + 0.08 * Math.sin(t * 9) * Math.sin(t * 2.3));
    this.core.opacity = fade;
    this.halo.opacity = 0.45 * fade;
  }
}
