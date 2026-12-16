/**
 * Worlds: the whole festival (stage, crowd and all) gets sucked through a wormhole
 * and lands somewhere else. The desk picks the world; the trip takes about 6 seconds:
 *
 *   0.0-2.7s  a wormhole opens in the middle of the picture and swallows it, the Bibos
 *             float up off the ground spinning
 *   ~3s       white flash, everything swaps while the screen is covered
 *   3.3-6s    the wormhole spits us out in the new world, the Bibos drop back down
 *
 * Only the swap point changes anything else in the scene, so the festival looks exactly
 * as it always has until someone presses a world button.
 */
import * as THREE from 'three';
import { S, reduceMotion } from './sim';
import { params } from './params';

export const WORLDS = ['festival', 'space', 'underwater'] as const;
export type WorldName = (typeof WORLDS)[number];

export const TRIP = 6;
const SWAP = 0.5; // fraction of the trip where the world swaps (screen fully covered)

export const worldState = {
  /** The world on screen right now. */
  current: 'festival' as WorldName,
  /** The world we're heading to (same as current when not travelling). */
  target: 'festival' as WorldName,
  /** When the trip started (S.t), or -99. */
  at: -99,
  /** How far the crowd is lifted off the ground by the wormhole, 0..1. */
  lift: 0,
  /** Low gravity, 0 (normal) .. 1 (space); underwater floats a bit less. */
  grav: 0,
};

/** Start a trip to another world. Ignored while already travelling. */
export function goWorld(name: string): void {
  const w = ({ home: 'festival', water: 'underwater', ocean: 'underwater', sea: 'underwater' } as Record<string, string>)[name] ?? name;
  if (!(WORLDS as readonly string[]).includes(w)) return;
  if (S.t - worldState.at < TRIP) return;
  if (w === worldState.current) return;
  worldState.target = w as WorldName;
  worldState.at = S.t;
  S.shake = 1;
}

const smooth = (a: number, b: number, x: number) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };

/* ---------- the wormhole: drawn over everything, after the glow ---------- */
const holeFS = /* glsl */ `
uniform vec2 uRes; uniform float uTime, uOpen, uFlash, uSpin;
#define PI 3.14159265
void main(){
  vec2 p = (gl_FragCoord.xy - uRes * vec2(0.5, 0.56)) / uRes.y;
  float r = length(p), a = atan(p.y, p.x);
  float R = uOpen * 1.35; // radius of the hole (covers the screen at 1)
  if (r > R + 0.08 && uFlash < 0.001) discard;
  // Tunnel: bands rushing toward the middle, twisted into a spiral.
  float depth = 0.35 / max(r, 0.02) + uTime * 3.2;
  float tw = a + uSpin * (2.4 / max(r, 0.05)) + uTime * 1.5;
  float band = fract(depth * 0.5 + sin(tw * 3.0) * 0.12);
  float arms = 0.5 + 0.5 * sin(tw * 5.0 + depth * 1.7);
  vec3 c0 = vec3(0.10, 0.03, 0.32), c1 = vec3(0.49, 0.36, 1.0), c2 = vec3(0.10, 0.83, 0.77), c3 = vec3(1.0, 0.24, 0.51);
  vec3 col = mix(c0, c1, smoothstep(0.2, 0.8, arms));
  col = mix(col, band < 0.5 ? c2 : c3, smoothstep(0.35, 0.5, band) * (1.0 - smoothstep(0.5, 0.65, band)) * 0.8);
  col += vec3(1.0, 0.95, 0.9) * smoothstep(0.25, 0.0, r) * 1.2; // light at the end of the tunnel
  // Bright glowing rim at the edge of the hole.
  float rim = smoothstep(0.08, 0.0, abs(r - R)) * step(0.001, uOpen);
  col = mix(col, vec3(1.0, 0.9, 1.0), rim * 0.9);
  float alpha = r < R ? 1.0 : rim;
  col = mix(col, vec3(1.0), uFlash);
  gl_FragColor = vec4(col, max(alpha, uFlash));
}`;

export class Worlds {
  /** Drawn after the main picture (and its glow) so the wormhole covers everything. */
  readonly overlay = new THREE.Scene();
  readonly overlayCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private u = { uRes: { value: new THREE.Vector2(1920, 1080) }, uTime: { value: 0 }, uOpen: { value: 0 }, uFlash: { value: 0 }, uSpin: { value: 1 } };
  /** Called at the swap point with the new world. */
  onSwap: (w: WorldName) => void = () => {};

  constructor() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
    const mat = new THREE.ShaderMaterial({
      uniforms: this.u, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: holeFS,
      transparent: true, depthTest: false, depthWrite: false,
    });
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    this.overlay.add(m);
  }

  /** True while the wormhole needs drawing. */
  get active(): boolean { return this.u.uOpen.value > 0.001 || this.u.uFlash.value > 0.001; }

  update(t: number, W: number, H: number): void {
    const w = worldState;
    const p = (t - w.at) / TRIP;
    // Swap once we're past the middle (even if frames were skipped, e.g. OBS paused the source).
    if (w.current !== w.target && p >= SWAP) {
      w.current = w.target;
      this.onSwap(w.current);
      if (p < 1) S.shake = 1;
    }
    if (p < 1) {
      const open = smooth(0.05, 0.45, p) * (1 - smooth(0.55, 0.92, p));
      const flash = smooth(0.4, 0.5, p) * (1 - smooth(0.5, 0.62, p));
      this.u.uOpen.value = reduceMotion ? 0 : open;
      this.u.uFlash.value = reduceMotion ? Math.max(flash, smooth(0.3, 0.5, p) * (1 - smooth(0.5, 0.7, p))) : flash;
      this.u.uSpin.value = p < SWAP ? 1 : -1; // swallowed one way, spat out the other
      w.lift = reduceMotion ? 0 : smooth(0.08, 0.42, p) * (1 - smooth(0.55, 0.78, p));
    } else {
      this.u.uOpen.value = 0; this.u.uFlash.value = 0; w.lift = 0;
    }
    // Gravity eases in and out with the world (it's covered by the flash anyway).
    const g = w.current === 'space' ? 1 : w.current === 'underwater' ? 0.7 : 0; // space floats most, water a bit
    w.grav += (g - w.grav) * Math.min(1, 0.1);
    if (Math.abs(g - w.grav) < 0.001) w.grav = g;
    this.u.uTime.value = t;
    this.u.uRes.value.set(W, H);
  }
}

/* ---------- Space: planets, a moon surface and drifting rocks ---------- */
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace; // colors are used as-is (color management is off)
  return t;
}
const flat = (color: string, map?: THREE.Texture) => new THREE.MeshBasicMaterial({ color, map: map ?? null, transparent: !!map, depthWrite: !map, side: THREE.DoubleSide, fog: false });

/** A banded gas giant, drawn like a paper cutout. */
function giantTex(): THREE.CanvasTexture {
  return canvasTex(512, 512, (g) => {
    g.beginPath(); g.arc(256, 256, 250, 0, Math.PI * 2); g.clip();
    const bands = ['#ff9a4d', '#ffc21a', '#ff7a8a', '#ff5fa8', '#ffb36b', '#d9487f', '#ffcf6e', '#ff8f5a'];
    for (let i = 0; i < 16; i++) {
      g.fillStyle = bands[i % bands.length];
      const y = i * 32;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x * 0.02 + i) * 6);
      g.lineTo(512, y + 40); g.lineTo(0, y + 40); g.fill();
    }
    g.fillStyle = 'rgba(200,40,90,0.85)';
    g.beginPath(); g.ellipse(330, 300, 46, 22, 0, 0, Math.PI * 2); g.fill(); // the big storm spot
    g.fillStyle = 'rgba(40,10,80,0.35)'; // shadowed side
    g.beginPath(); g.arc(380, 300, 300, 0, Math.PI * 2); g.arc(256, 256, 260, 0, Math.PI * 2, true); g.fill('evenodd');
  });
}
/** A little blue home planet, seen from the DJ's side. */
function homeTex(): THREE.CanvasTexture {
  return canvasTex(256, 256, (g) => {
    g.beginPath(); g.arc(128, 128, 124, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#2b7bff'; g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#2fd16b';
    for (const [x, y, rx, ry] of [[80, 90, 50, 30], [170, 150, 40, 55], [110, 190, 30, 18], [190, 60, 20, 14]]) { g.beginPath(); g.ellipse(x, y, rx, ry, 0.5, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = 'rgba(255,255,255,0.8)';
    for (const [x, y, rx] of [[60, 140, 40], [150, 100, 30], [200, 200, 35]]) { g.beginPath(); g.ellipse(x, y, rx, 7, -0.3, 0, Math.PI * 2); g.fill(); }
    g.fillStyle = 'rgba(10,5,50,0.4)';
    g.beginPath(); g.arc(170, 150, 170, 0, Math.PI * 2); g.arc(128, 128, 130, 0, Math.PI * 2, true); g.fill('evenodd');
  });
}

export class SpaceProps {
  readonly group = new THREE.Group();
  private rocks: { m: THREE.Mesh; spin: number; drift: THREE.Vector3; home: THREE.Vector3 }[] = [];
  private ring!: THREE.Group;
  private star!: THREE.Mesh;
  private starAt = -99;
  private starDir = new THREE.Vector3(1, -0.35, 0).normalize();

  constructor() {
    const g = this.group;
    g.visible = false;
    // Out past the crowd (what most shots look at): a ringed giant and a small moon.
    const giant = new THREE.Mesh(new THREE.PlaneGeometry(190, 190), flat('#ffffff', giantTex()));
    giant.position.set(-75, 88, 470);
    giant.rotation.y = Math.PI;
    g.add(giant);
    // The ring: its top half passes behind the planet, its bottom half in front.
    const ring = new THREE.Group();
    ring.position.set(-75, 88, 470);
    ring.scale.set(1, 0.22, 1);
    ring.rotation.set(0, Math.PI, 0.18);
    for (const [start, z] of [[0, -3], [Math.PI, 2]]) {
      const half = new THREE.Mesh(new THREE.RingGeometry(116, 134, 48, 1, start, Math.PI), flat('#ffe2a8'));
      half.position.z = z; // in the group's turned-around frame: negative = farther from the crowd camera
      ring.add(half);
    }
    g.add(ring);
    this.ring = ring;
    const moon = new THREE.Mesh(new THREE.CircleGeometry(14, 40), flat('#cfc6ff'));
    moon.position.set(120, 100, 430);
    g.add(moon);
    for (const [x, y, r] of [[116, 103, 3.2], [125, 96, 2.4], [119, 93, 1.6]]) {
      const c = new THREE.Mesh(new THREE.CircleGeometry(r, 20), flat('#a89de6'));
      c.position.set(x, y, 429.9);
      g.add(c);
    }
    // Moon surface ridges around and behind the stage (they replace the mountains), and craters.
    // The 3D crowd floats on asteroids instead, so it has no moon surface.
    const surface = new THREE.Group();
    surface.visible = !params.crowd3d;
    g.add(surface);
    const ridge = (pts: number[][], z: number, color: string) => {
      const s = new THREE.Shape();
      s.moveTo(pts[0][0], pts[0][1]);
      for (const [x, y] of pts.slice(1)) s.lineTo(x, y);
      const m = new THREE.Mesh(new THREE.ShapeGeometry(s), flat(color));
      m.position.z = z;
      surface.add(m);
    };
    ridge([[-260, 0], [-200, 18], [-170, 10], [-120, 30], [-90, 14], [-60, 22], [-40, 8], [40, 8], [70, 26], [100, 12], [140, 34], [190, 14], [260, 0]], -90, '#3b3270');
    ridge([[-200, 0], [-150, 10], [-110, 6], [-75, 16], [-50, 4], [50, 4], [80, 14], [120, 6], [160, 12], [200, 0]], -40, '#4a3f86');
    // Behind the stage: the home planet, peeking over the roof.
    const home = new THREE.Mesh(new THREE.PlaneGeometry(56, 56), flat('#ffffff', homeTex()));
    home.position.set(-62, 50, -160);
    g.add(home);
    ridge([[-400, 0], [-300, 26], [-220, 12], [-140, 36], [-60, 14], [20, 30], [110, 12], [210, 40], [310, 16], [400, 0]], 330, '#3b3270');
    // Craters on the ground at the edges of the crowd.
    const crater = (x: number, z: number, r: number) => {
      const rim = new THREE.Mesh(new THREE.CircleGeometry(r * 1.15, 32), flat('#5a4e98'));
      const pit = new THREE.Mesh(new THREE.CircleGeometry(r, 32), flat('#2e2760'));
      for (const [m, y] of [[rim, 0.02], [pit, 0.04]] as const) { m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); m.renderOrder = -89; surface.add(m); }
    };
    for (const [x, z, r] of [[-62, 8, 6], [70, 20, 8], [-85, 40, 10], [95, 60, 7], [-60, -6, 3], [58, -5, 3.5], [-120, 90, 14], [130, 110, 12]]) crater(x, z, r);
    // Rocks drifting in the sky.
    const rockShape = (seed: number) => {
      const s = new THREE.Shape();
      for (let i = 0; i < 7; i++) {
        const q = (i / 7) * Math.PI * 2, r = 1 + Math.sin(seed * 13 + i * 2.1) * 0.25;
        if (i === 0) s.moveTo(Math.cos(q) * r, Math.sin(q) * r); else s.lineTo(Math.cos(q) * r, Math.sin(q) * r);
      }
      return new THREE.ShapeGeometry(s);
    };
    const spots = [[-75, 48, -120, 5], [80, 58, -140, 7], [-40, 75, -200, 4], [55, 40, -90, 3], [-110, 30, -160, 6], [120, 75, -180, 5], [-60, 40, 200, 6], [70, 55, 240, 8]];
    spots.forEach(([x, y, z, s], i) => {
      const m = new THREE.Mesh(rockShape(i), flat(i % 2 ? '#6b5fb0' : '#7d72c4'));
      m.position.set(x, y, z);
      m.scale.setScalar(s);
      if (z > 0) m.rotation.y = Math.PI;
      g.add(m);
      this.rocks.push({ m, spin: (i % 2 ? 1 : -1) * (0.05 + i * 0.01), drift: new THREE.Vector3(Math.sin(i) * 0.6, Math.cos(i * 1.7) * 0.3, 0), home: m.position.clone() });
    });
    // A shooting star now and then.
    this.star = new THREE.Mesh(new THREE.PlaneGeometry(14, 0.35), new THREE.MeshBasicMaterial({ color: '#fffdf6', transparent: true, opacity: 0, side: THREE.DoubleSide, fog: false }));
    g.add(this.star);
  }

  update(t: number, back: boolean): void {
    if (!this.group.visible) return;
    for (const r of this.rocks) {
      r.m.rotation.z = t * r.spin;
      r.m.position.set(r.home.x + Math.sin(t * 0.07 + r.home.y) * 6 * r.drift.x, r.home.y + Math.sin(t * 0.11 + r.home.x) * 3, r.home.z);
    }
    this.ring.rotation.z = 0.18 + Math.sin(t * 0.05) * 0.01;
    // Shooting star: every ~7 seconds, a streak across the sky on whichever side the camera faces.
    const k = (t - this.starAt) / 0.9;
    const mat = this.star.material as THREE.MeshBasicMaterial;
    if (k > 8) {
      this.starAt = t;
      const z = back ? -260 : 360;
      this.star.position.set(-120 + Math.random() * 120, 70 + Math.random() * 40, z);
      this.star.rotation.set(0, back ? 0 : Math.PI, -0.35);
      this.starDir.set(back ? 1 : -1, -0.35, 0).normalize();
    }
    if (k < 1) {
      this.star.position.addScaledVector(this.starDir, 2.6);
      mat.opacity = Math.sin(k * Math.PI);
    } else mat.opacity = 0;
  }
}
