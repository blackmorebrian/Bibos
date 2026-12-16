/**
 * Camera shots + auto-director, ported from the prototype. Coordinates match
 * the prototype exactly (three.js lookAt gives the same handedness).
 */
import * as THREE from 'three';
import { crowd, S, pick, rnd, emote, reduceMotion, type Bibo, type ShotName } from './sim';
import { drone, droneOff, updateDrone } from './drone';
import { worldState } from './worlds';
import { params } from './params';

type Shot = { p: number[]; l: number[]; f: number };
const SHOTS: Record<ShotName, (t: number) => Shot> = {
  // The 3D pit is small and tight, so its wide shot aims down at the crowd instead of over a big field.
  wide: (t) => params.crowd3d
    ? { p: [Math.sin(t * 0.13) * 5, 5.4, -4], l: [Math.sin(t * 0.13) * 2, 1.6, S.midZ + 2.5], f: 0.92 }
    : { p: [Math.sin(t * 0.13) * 6, 6.6, -5], l: [Math.sin(t * 0.13) * 2.5, 4.4, 13], f: 0.92 },
  sweep: (t) => params.crowd3d // 3D: up over the stage lip, along the small pit
    ? (() => { const x = Math.sin(t * 0.2) * 7; return { p: [x, 3.6, -1.5], l: [x * 0.7, 1.5, S.midZ + 2], f: 1 }; })()
    : (() => { const x = Math.sin(t * 0.2) * 11; return { p: [x, 2, -2.8], l: [x * 0.82, 1.6, 7], f: 1 }; })(),
  over: (t) => ({ p: [Math.cos(t * 0.14) * 5, 10 + S.maxZ * 0.2, S.midZ - 11 + Math.sin(t * 0.11) * 1.5], l: [Math.cos(t * 0.14) * 1.5, 1.5, S.midZ + 7], f: 1.02 }),
  close: (t) => { const a = S.target || crowd[0] || { x: 0, z: 4 }; return { p: [a.x + Math.sin(t * 0.35) * 0.7, 2.05, a.z - 3.7], l: [a.x, 1.55, a.z], f: 0.92 }; },
  back: (t) => ({ p: [Math.sin(t * 0.11) * 6, 8, S.maxZ + 12], l: [Math.sin(t * 0.11) * 2, 13, -17], f: 0.72 }),
  // Extra wide: far back past the crowd and up high, the whole stage (and the pirate ship's masts) in view.
  far: (t) => params.crowd3d && worldState.current !== 'underwater' // canyon and asteroids are compact; the ship needs the big view
    ? { p: [Math.sin(t * 0.07) * 4, 19, 34], l: [Math.sin(t * 0.07) * 3, 8, -6], f: 0.62 } // stays inside the canyon
    : { p: [Math.sin(t * 0.07) * 10, 28, Math.min(170, Math.max(125, S.maxZ + 70))], l: [Math.sin(t * 0.07) * 4, 36, -20], f: 0.9 },
};
/** Vertical framing: share of the 16:9 width kept, and per-shot aim tweaks (world units). */
const VERTICAL_WIDTH: Record<ShotName, number> = { wide: 0.6, sweep: 0.5, over: 0.6, close: 0.45, back: 0.6, far: 0.75 };
const VERTICAL_TILT: Record<ShotName, number> = { wide: 1.2, sweep: 2.6, over: -1, close: 0.7, back: -2, far: 0 };
export const SHOT_NAMES = Object.keys(SHOTS) as ShotName[];

function pickTarget(): Bibo | null {
  if (!crowd.length) return null;
  const rec = crowd.filter((a) => S.t - a.lastEmote < 3 && a.z < 16);
  if (rec.length) return pick(rec);
  const a = crowd[Math.floor(rnd() * Math.min(crowd.length, 70))];
  emote(a, pick(['dance', 'clap', 'jump'] as const));
  return a;
}

export function cutTo(n: ShotName, target?: Bibo): void {
  droneOff();
  S.shot = n;
  S.cutAt = S.t;
  S.mx = 0;
  S.my = 0;
  if (n === 'close') S.target = target || pickTarget();
  if (n === 'close' && !S.target) S.shot = 'wide'; // nobody to close up on yet
}

export function autoCut(bar: number): void {
  const pool: ShotName[] = S.lights ? ['wide', 'back', 'close', 'wide'] : ['wide', 'sweep', 'over', 'close', 'back', 'close'];
  if (worldState.current === 'underwater') pool.push('far'); // show off the pirate ship now and then
  let n = pick(pool), g = 0;
  while ((n === S.shot || (n === 'close' && !crowd.length)) && g++ < 8) n = pick(pool);
  cutTo(n);
  const pace = S.cam.pace === 'fast' ? 0.5 : S.cam.pace === 'slow' ? 2 : 1;
  S.nextCut = bar + Math.max(1, Math.round((n === 'close' ? 2 : pick([2, 3, 4])) * (S.lights ? 2 : 1) * pace));
}

let lastT = 0;
export function updateCamera(cam: THREE.PerspectiveCamera, t: number, bar: number): void {
  const dt = Math.max(0, Math.min(0.1, t - lastT));
  lastT = t;
  if (drone.on) {
    // The desk is flying: no auto cuts, just the drone and the zoom slider.
    let half = 1 / (2.2 * 0.74 * S.zoom);
    if (cam.aspect < 1) half = Math.min((half * (16 / 9) * 0.6) / cam.aspect, Math.tan((50 * Math.PI) / 180));
    cam.fov = (2 * Math.atan(half) * 180) / Math.PI;
    updateDrone(cam, dt, t);
    cam.updateProjectionMatrix();
    cam.updateMatrixWorld();
    return;
  }
  if (S.auto && bar >= S.nextCut) autoCut(bar);
  const st = reduceMotion ? 0 : t;
  const sh = SHOTS[S.shot](st);
  const push = 1 + Math.min(t - S.cutAt, 12) * (reduceMotion ? 0 : 0.012);
  const dir = sh.p[2] < sh.l[2] ? 1 : -1;
  // Mouse drag (S.mx/my, reset on each cut) plus the operator's framing (kept across cuts).
  const mx = S.mx + S.cam.panX, my = S.my + S.cam.panY;
  sh.p[0] += mx * dir; sh.l[0] += mx * dir;
  sh.p[1] = Math.max(0.8, sh.p[1] + my); sh.l[1] += my;
  if (S.shake > 0.01 && !reduceMotion) { sh.l[0] += (rnd() - 0.5) * S.shake * 0.9; sh.l[1] += (rnd() - 0.5) * S.shake * 0.9; }
  const fm = sh.f * S.zoom * push;
  let half = 1 / (2.2 * fm); // tan of half the vertical view, as designed for 16:9
  if (cam.aspect < 1) {
    // Vertical (phones): keep a good share of the 16:9 shot's width, so the stage and crowd
    // still fit across, and let the extra height show more sky and crowd.
    const wide = half * (16 / 9) * VERTICAL_WIDTH[S.shot];
    half = Math.min(wide / cam.aspect, Math.tan((50 * Math.PI) / 180));
    // Aim a little lower: the crowd is the subject, the sky is the filler.
    sh.l[1] += VERTICAL_TILT[S.shot];
    // 3D canyon: the tall frame would show the vendor tents right under the extra-wide camera, so move it in over them.
    if (params.crowd3d && S.shot === 'far' && worldState.current === 'festival') { sh.p[2] -= 9; sh.p[1] += 1; }
  }
  cam.fov = (2 * Math.atan(half) * 180) / Math.PI;
  cam.position.set(sh.p[0], sh.p[1], sh.p[2]);
  cam.lookAt(sh.l[0], sh.l[1], sh.l[2]);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
}
