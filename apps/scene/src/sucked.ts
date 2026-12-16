/**
 * The wormhole's victims: a handful of Bibos (real viewers first) get pulled off their
 * feet, circle the wormhole a few times with their names showing, and vanish into the
 * middle before the flash. Drawn on the 2D overlay, on top of the wormhole.
 */
import { BODY_COLORS, SHIRT_COLORS, HEADS, HATS, EXTRAS, HEAD_TOP, WHITE_SHIRT } from '@bibos/shared';
import { HEAD_ART, HAT_ART, EXTRA_ART, bodyArt } from '@bibos/bibo-art';
import { S, crowd, reduceMotion, type Bibo } from './sim';
import { worldState, TRIP } from './worlds';
import { params } from './params';
import { portrait3d } from './crowd3d';

const COUNT = 6;
const SIZE = 160; // portrait canvas size in px

interface Victim { name: string; img: HTMLCanvasElement; a0: number; r0: number; start: number; dur: number; turns: number; spin: number }
let tripAt = -1;
let victims: Victim[] = [];

/** Draw one Bibo, arms flailing up, onto its own little canvas. */
function portrait(a: Bibo): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = SIZE;
  const g = c.getContext('2d')!;
  const L = a.look;
  const head = HEADS[L.head] ?? 'cat';
  const body = BODY_COLORS[L.color] ?? BODY_COLORS[0];
  const shirt = SHIRT_COLORS[L.shirt] ?? SHIRT_COLORS[0];
  const white = L.shirt === WHITE_SHIRT;
  const accent = white ? '#ff3d81' : '#ffffff', sleeve = white ? '#dcd8ff' : shirt;
  // Paper units: feet at (0, 0), head top around y -3. Fit about 3.8 units into the canvas.
  const s = SIZE / 3.9;
  g.setTransform(s, 0, 0, s, SIZE / 2, SIZE * 0.86);
  // Arms up in a panic.
  g.lineCap = 'round';
  for (const side of [-1, 1]) {
    g.strokeStyle = '#1a1358'; g.lineWidth = 0.3;
    g.beginPath(); g.moveTo(side * 0.32, -0.86); g.lineTo(side * 0.72, -1.95); g.stroke();
    g.strokeStyle = sleeve; g.lineWidth = 0.2;
    g.beginPath(); g.moveTo(side * 0.32, -0.86); g.lineTo(side * 0.72, -1.95); g.stroke();
    g.fillStyle = '#1a1358'; g.beginPath(); g.arc(side * 0.72, -1.98, 0.16, 0, Math.PI * 2); g.fill();
    g.fillStyle = body; g.beginPath(); g.arc(side * 0.72, -1.98, 0.12, 0, Math.PI * 2); g.fill();
  }
  bodyArt(g, L.pattern, false, shirt, accent);
  g.save();
  g.translate(0, -1.42);
  g.scale(0.92, 0.92);
  HEAD_ART[head](g, body, false);
  EXTRA_ART[EXTRAS[L.extra] ?? 'none'](g, head, false);
  const hat = HATS[L.hat] ?? 'none';
  if (hat !== 'none') { g.translate(0, HEAD_TOP[head]); HAT_ART[hat](g, false); }
  g.restore();
  return c;
}

function pick(): Victim[] {
  const viewers = crowd.filter((a) => a.viewer);
  const npcs = crowd.filter((a) => !a.viewer);
  const shuffle = <T,>(l: T[]) => { for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; };
  const chosen = [...shuffle(viewers), ...shuffle(npcs)].slice(0, COUNT);
  return chosen.map((a, i) => ({
    name: a.name, img: (params.crowd3d && portrait3d(a, SIZE)) || portrait(a),
    a0: (i / chosen.length) * Math.PI * 2 + Math.random() * 0.6,
    r0: 0.62 + Math.random() * 0.2,
    start: 0.06 + i * 0.025 + Math.random() * 0.02,
    dur: 0.3 + Math.random() * 0.05,
    turns: 2 + Math.random() * 1.2,
    spin: (Math.random() < 0.5 ? -1 : 1) * (3 + Math.random() * 3),
  }));
}

/** Draw the victims for this frame (does nothing outside a trip). k = overlay scale (1 at 1080p). */
export function drawSucked(g: CanvasRenderingContext2D, W: number, H: number, k: number): void {
  if (reduceMotion) return;
  const w = worldState;
  const p = (S.t - w.at) / TRIP;
  if (p < 0 || p > 0.5 || w.target === w.current) { if (p > 1) victims = []; return; }
  if (tripAt !== w.at) { tripAt = w.at; try { victims = pick(); } catch { victims = []; } }
  // Same middle as the wormhole shader.
  const cx = W * 0.5, cy = H * 0.44, R = Math.min(W, H);
  for (const v of victims) {
    const q = (p - v.start) / v.dur;
    if (q <= 0 || q >= 1) continue;
    const pull = Math.pow(q, 1.4);
    const ang = v.a0 + pull * v.turns * Math.PI * 2;
    const rad = v.r0 * R * (1 - pull) * (q < 0.12 ? 0.85 + q * 1.25 : 1);
    const x = cx + Math.cos(ang) * rad * (W > H ? 1.35 : 1), y = cy + Math.sin(ang) * rad * 0.8;
    const sc = (1 - pull * 0.9) * 1.6 * k;
    const alpha = Math.min(1, q * 8) * (q > 0.85 ? (1 - q) / 0.15 : 1);
    g.save();
    g.globalAlpha = alpha;
    g.translate(x, y);
    g.save();
    g.rotate(q * v.spin * Math.PI * 2);
    g.drawImage(v.img, (-SIZE / 2) * sc, (-SIZE / 2) * sc, SIZE * sc, SIZE * sc);
    g.restore();
    // Name tag under them, until they get small.
    if (sc > 0.55 * k) {
      const fs = Math.max(12, 24 * sc / 1.6);
      g.font = `800 ${fs}px Figtree,system-ui,sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      const tw = g.measureText(v.name).width + fs, th = fs * 1.6, ty = SIZE * sc * 0.55;
      g.fillStyle = 'rgba(26,19,88,0.9)';
      g.beginPath(); g.roundRect(-tw / 2, ty - th / 2, tw, th, th / 2); g.fill();
      g.fillStyle = '#fffdf6';
      g.fillText(v.name, 0, ty + fs * 0.05);
    }
    g.restore();
  }
}
