/**
 * Drone camera: a free camera the light desk flies with two sticks (or the keyboard).
 *
 * Feels like a real drone: it speeds up and slows down smoothly, banks into turns
 * and bobs a little while it hovers. It lives in an invisible box: above the
 * crowd's heads, in front of the stage, not through the front-of-house screens
 * or the delay truss, and not too far out or too high. "Home" flies it back to a
 * wide view of the stage. If the desk stops sending (dropped connection), the
 * sticks let go by themselves and it just hovers.
 */
import * as THREE from 'three';
import { S, reduceMotion } from './sim';
import { FOH, DELAY } from './rig';

/** Stick inputs, each -1..1: forward, right, up, turn (right +) and tilt (up +). */
export interface FlyInput { f: number; r: number; u: number; yaw: number; pitch: number }

const MAX_SPEED = 13, MAX_CLIMB = 7, TURN = 1.3, TILT = 0.9;
const MIN_Y = 4, MAX_Y = 46, MIN_Z = -8, SIDE_X = 62;
const STICK_TIMEOUT = 0.7;

export const drone = {
  on: false,
  /** Copy the current camera on the next frame so switching on never jumps. */
  pickUp: false,
  home: false,
  pos: new THREE.Vector3(0, 10, 30),
  vel: new THREE.Vector3(),
  yaw: 0, // 0 = facing the stage (-z)
  pitch: -0.15,
  yawVel: 0,
  pitchVel: 0,
  roll: 0,
  input: { f: 0, r: 0, u: 0, yaw: 0, pitch: 0 } as FlyInput,
  inputAt: 0,
};

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const maxZ = () => clamp(S.maxZ + 34, 60, 150);

export function droneOn(): void {
  if (drone.on) return;
  drone.on = true; drone.pickUp = true; drone.home = false;
  drone.vel.set(0, 0, 0); drone.yawVel = drone.pitchVel = 0;
  S.auto = false;
}
export function droneOff(): void { drone.on = false; drone.home = false; drone.input = { f: 0, r: 0, u: 0, yaw: 0, pitch: 0 }; }
export function droneHome(): void { if (!drone.on) droneOn(); drone.home = true; }
export function droneFly(v: number[]): void {
  if (!drone.on) return;
  const [f = 0, r = 0, u = 0, yaw = 0, pitch = 0] = v.map((x) => (Number.isFinite(x) ? clamp(x, -1, 1) : 0));
  drone.input = { f, r, u, yaw, pitch };
  drone.inputAt = performance.now() / 1000;
  if (f || r || u || yaw || pitch) drone.home = false; // touching the sticks takes over from Home
}

/** Where Home goes: behind the crowd, looking at the stage. */
const homePos = () => new THREE.Vector3(0, 9, clamp(S.maxZ + 16, 28, 70));
/** ...aimed at the middle of the main screen. */
const homePitch = (p: THREE.Vector3) => Math.atan2(15 - p.y, p.z + 17);

/** Keep the drone inside the box and out of the structures. Kills velocity into a wall. */
function bound(p: THREE.Vector3, v: THREE.Vector3): void {
  const lim = (k: 'x' | 'y' | 'z', lo: number, hi: number) => {
    if (p[k] < lo) { p[k] = lo; if (v[k] < 0) v[k] *= -0.2; }
    if (p[k] > hi) { p[k] = hi; if (v[k] > 0) v[k] *= -0.2; }
  };
  lim('x', -SIDE_X, SIDE_X);
  lim('y', MIN_Y, MAX_Y);
  lim('z', MIN_Z, maxZ());
  // Front-of-house poles, side screens and crossbar: a slab you can fly over, or under the bar between the screens.
  const fz0 = FOH.z - 2.5, fz1 = FOH.z + 2.5, ax = Math.abs(p.x);
  if (p.z > fz0 && p.z < fz1 && ax < FOH.x + 2 && p.y < FOH.y1 + 2 && (ax > 14.5 || p.y > FOH.y0 - 2.5)) {
    const toFront = p.z - fz0, toBack = fz1 - p.z, toTop = FOH.y1 + 2 - p.y;
    if (toTop < Math.min(toFront, toBack)) { p.y = FOH.y1 + 2; if (v.y < 0) v.y = 0; }
    else if (toFront < toBack) { p.z = fz0; if (v.z > 0) v.z = 0; } else { p.z = fz1; if (v.z < 0) v.z = 0; }
  }
  // Delay truss out in the crowd: pop up over it.
  if (Math.abs(p.z - DELAY.z) < 2.5 && Math.abs(p.x) < DELAY.x + 2 && p.y < DELAY.y1 + 2) { p.y = DELAY.y1 + 2; if (v.y < 0) v.y = 0; }
}

/** Fly one frame and place the camera. Returns the drone's field of view factor (like a shot's f). */
export function updateDrone(cam: THREE.PerspectiveCamera, dt: number, t: number): void {
  const d = drone;
  if (d.pickUp) {
    d.pickUp = false;
    d.pos.copy(cam.position);
    const f = new THREE.Vector3();
    cam.getWorldDirection(f);
    d.yaw = Math.atan2(-f.x, -f.z);
    d.pitch = clamp(Math.asin(clamp(f.y, -1, 1)), -1.1, 0.7);
    bound(d.pos, d.vel);
  }
  const now = performance.now() / 1000;
  const inp = now - d.inputAt < STICK_TIMEOUT ? d.input : { f: 0, r: 0, u: 0, yaw: 0, pitch: 0 };
  // Smooth, slightly curved stick response: small moves are gentle, full stick is fast.
  const curve = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 1.6);
  const ease = Math.min(1, dt * 2.4);

  if (d.home) {
    const h = homePos(), to = h.clone().sub(d.pos);
    const want = to.clone().multiplyScalar(1.1);
    if (want.length() > MAX_SPEED) want.setLength(MAX_SPEED);
    d.vel.lerp(want, ease);
    let dy = -d.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    d.yawVel += (dy * 1.5 - d.yawVel) * ease;
    d.pitchVel += ((homePitch(h) - d.pitch) * 1.5 - d.pitchVel) * ease;
    if (to.length() < 0.4 && Math.abs(dy) < 0.02) d.home = false;
  } else {
    // Sticks move relative to where the drone faces (level flight: forward stays horizontal).
    const sy = Math.sin(d.yaw), cy = Math.cos(d.yaw);
    const f = curve(inp.f) * MAX_SPEED, r = curve(inp.r) * MAX_SPEED;
    const want = new THREE.Vector3(-sy * f + cy * r, curve(inp.u) * MAX_CLIMB, -cy * f - sy * r);
    d.vel.lerp(want, ease);
    d.yawVel += (-curve(inp.yaw) * TURN - d.yawVel) * Math.min(1, dt * 4);
    d.pitchVel += (curve(inp.pitch) * TILT - d.pitchVel) * Math.min(1, dt * 4);
  }
  d.pos.addScaledVector(d.vel, dt);
  d.yaw += d.yawVel * dt;
  d.pitch = clamp(d.pitch + d.pitchVel * dt, -1.1, 0.7);
  bound(d.pos, d.vel);

  // Bank into sideways moves and turns, like a real drone.
  const side = d.vel.x * Math.cos(d.yaw) - d.vel.z * Math.sin(d.yaw);
  d.roll += (clamp(-side * 0.012 + d.yawVel * 0.06, -0.22, 0.22) - d.roll) * Math.min(1, dt * 3);
  // A gentle hover bob.
  const bob = reduceMotion ? 0 : 1;
  const p = d.pos;
  cam.position.set(p.x + Math.sin(t * 0.7) * 0.08 * bob, p.y + Math.sin(t * 1.1) * 0.12 * bob, p.z + Math.cos(t * 0.6) * 0.08 * bob);
  const cp = Math.cos(d.pitch);
  const look = new THREE.Vector3(-Math.sin(d.yaw) * cp, Math.sin(d.pitch), -Math.cos(d.yaw) * cp);
  cam.up.set(0, 1, 0);
  cam.lookAt(cam.position.clone().add(look));
  cam.rotateZ(d.roll * bob);
}
