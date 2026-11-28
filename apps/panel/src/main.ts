/**
 * Bibos Light Desk: a password-locked control panel for a light designer.
 * Talks to the crowd scene through the hub (Cloudflare Worker); the hub
 * checks the password before passing any command on.
 */

import { IMAGES } from '../../scene/src/screens';

const HUB = new URLSearchParams(location.search).get('hub') ?? 'wss://bibos-hub.bibos-hub.workers.dev';
const DEFAULT_ROOM = 'itsbrianblackmore';
const STORE = 'bibos.panel';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const loginEl = $('login'), deskEl = $('desk');
const roomIn = $<HTMLInputElement>('room'), passIn = $<HTMLInputElement>('password'), rememberIn = $<HTMLInputElement>('remember');
const loginMsg = $('loginMsg'), dot = $('dot'), statusText = $('statusText');

/** The crowd version this desk expects (CROWD_VERSION in the scene's control.ts). */
const CROWD_VERSION = 11;

interface SceneState {
  v?: number; id?: string; layout?: string;
  look: string; chase?: string; colors: [string, string] | null; intensity: number; speed: number; lasers: string; laserLook?: string;
  strobe: boolean; blackout: boolean; blinder?: boolean; drone?: boolean; drawing?: boolean; world?: string; lights: boolean; bpm: number; shot: string; auto: boolean; viewers: number;
  helpUp?: boolean; demoFill?: number; demoChat?: number; strobeRate?: number; glow?: number; helpEvery?: number; zoom?: number; pan?: number; height?: number; pace?: string; screens?: string; screenText?: string;
}
let state: SceneState | null = null;
/** Every crowd that has reported lately (widescreen and vertical OBS sources). */
const crowds = new Map<string, { state: SceneState; at: number }>();
/** The crowd the desk shows: an up-to-date one first, then widescreen over vertical, then the oldest-named. */
function primary(): string | undefined {
  const now = Date.now();
  for (const [k, v] of crowds) if (now - v.at > 4000) crowds.delete(k);
  const all = [...crowds.values()].map((v) => v.state);
  all.sort((a, b) => Number((a.v ?? 0) < CROWD_VERSION) - Number((b.v ?? 0) < CROWD_VERSION) || Number(a.layout === 'vertical') - Number(b.layout === 'vertical') || String(a.id).localeCompare(String(b.id)));
  return all[0]?.id ?? 'one';
}
let ws: WebSocket | null = null;
/** Button groups just pressed: keep the new pick lit until the crowd reports it. */
const held = new Map<string, number>();
let creds: { room: string; password: string } | null = null;
let scenes = 0;
let retry = 1000;
let ping = 0;

/* ---------- saved login ---------- */
try {
  const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null');
  roomIn.value = saved?.room ?? DEFAULT_ROOM;
  if (saved?.password) { creds = saved; connect(); }
} catch { roomIn.value = DEFAULT_ROOM; }

$('loginForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const room = roomIn.value.trim().toLowerCase(), password = passIn.value;
  if (!room || !password) { loginMsg.textContent = 'Enter the channel and password.'; return; }
  creds = { room, password };
  loginMsg.textContent = 'Checking…';
  connect();
});
$('logout').addEventListener('click', () => {
  try { localStorage.removeItem(STORE); } catch { /* ignore */ }
  creds = null;
  ws?.close();
  showLogin('Locked.');
});

/** The command list lives on whichever screen is showing: under the sign-in form, or at the top of the desk. */
const cmdsEl = document.querySelector<HTMLElement>('.cmds')!;

function showLogin(msg = ''): void {
  loginEl.appendChild(cmdsEl);
  deskEl.hidden = true;
  loginEl.hidden = false;
  passIn.value = '';
  loginMsg.textContent = msg;
}

/* ---------- connection ---------- */
function connect(): void {
  if (!creds) return;
  ws?.close();
  const sock = new WebSocket(`${HUB}/ws?room=${encodeURIComponent(creds.room)}&role=panel`);
  ws = sock;
  setStatus('warn', 'Connecting…');
  sock.onopen = () => sock.send(JSON.stringify({ type: 'auth', password: creds!.password }));
  sock.onmessage = (ev) => {
    if (ev.data === 'pong') return;
    const msg = JSON.parse(ev.data);
    if (msg.type === 'auth') {
      if (!msg.ok) {
        creds = null;
        try { localStorage.removeItem(STORE); } catch { /* ignore */ }
        showLogin('Wrong password.');
        return;
      }
      retry = 1000;
      if (rememberIn.checked) try { localStorage.setItem(STORE, JSON.stringify(creds)); } catch { /* ignore */ }
      deskEl.querySelector('header')!.after(cmdsEl);
      loginEl.hidden = true;
      deskEl.hidden = false;
      clearInterval(ping);
      ping = window.setInterval(() => sock.readyState === 1 && sock.send('ping'), 25000);
    } else if (msg.type === 'presence') {
      scenes = msg.scenes;
      refreshStatus();
    } else if (msg.type === 'rtc') {
      if (msg.to === PANEL_ID && pc && msg.from === pcScene && msg.sdp) pc.setRemoteDescription(msg.sdp).catch(() => stopVideo());
    } else if (msg.type === 'frame') {
      if (msg.id === primary()) showFrame(msg.data);
    } else if (msg.type === 'state') {
      const st = msg as SceneState;
      crowds.set(st.id ?? 'one', { state: st, at: Date.now() });
      if (st.id === primary()) { state = st; render(); }
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    clearInterval(ping);
    if (!creds) return;
    setStatus('bad', `Disconnected, retrying…`);
    setTimeout(connect, retry);
    retry = Math.min(15000, retry * 2);
  };
}

function setStatus(kind: 'ok' | 'warn' | 'bad', text: string): void {
  dot.className = `dot ${kind}`;
  statusText.textContent = text;
}
function refreshStatus(): void {
  const n = crowds.size, kinds = [...crowds.values()].map((v) => v.state.layout);
  const which = n > 1 ? `${n} crowds connected (${kinds.includes('wide') ? 'widescreen' : ''}${kinds.includes('wide') && kinds.includes('vertical') ? ' + ' : ''}${kinds.includes('vertical') ? 'vertical' : ''})` : 'crowd connected';
  const old = [...crowds.values()].filter((c) => (c.state.v ?? 0) < CROWD_VERSION).map((c) => c.state.layout === 'vertical' ? 'vertical' : 'widescreen');
  if (scenes > 0 && old.length) setStatus('warn', `A ${[...new Set(old)].join(' and ')} crowd is out of date: in OBS, click that Bibos source and press Refresh`);
  else if (scenes > 0) setStatus('ok', `Live: ${which}${state ? ` · ${state.viewers} Bibo${state.viewers === 1 ? '' : 's'}` : ''}`);
  else setStatus('warn', 'Signed in, but the crowd isn’t open in OBS');
}

function send(what: string, arg = ''): void {
  if (ws?.readyState === 1) ws.send(JSON.stringify({ type: 'cmd', what, arg }));
}

/* ---------- camera monitor ---------- */
// Live video of what the crowd camera shows, sent straight from the crowd in OBS over WebRTC
// (the hub only passes the setup along). It runs while the monitor is on screen or the drone
// is up. If the video can't get through (some networks block it), the desk falls back to
// small snapshots a few times a second.
const monEl = $('monitor'), monImg = $<HTMLImageElement>('monitorImg'), monVideo = $<HTMLVideoElement>('monitorVideo'), monNote = $('monitorNote');
const PANEL_ID = Math.random().toString(36).slice(2, 10);
const ICE: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];
let monVisible = false, monAt = 0, wantedAt = 0, wantSince = 0;
let pc: RTCPeerConnection | null = null, pcScene = '', pcStart = 0, videoOk = false, videoBlockedUntil = 0;
new IntersectionObserver((e) => { monVisible = e[0].isIntersecting; monitorTick(); }).observe(monEl);

function sendRaw(m: object): void { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); }
function gathered(p: RTCPeerConnection): Promise<void> {
  return new Promise((res) => {
    if (p.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, 2500);
    p.addEventListener('icegatheringstatechange', () => { if (p.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
}
function stopVideo(): void {
  if (!pc) return;
  pc.close();
  sendRaw({ type: 'rtc', to: pcScene, from: PANEL_ID, bye: true });
  pc = null; videoOk = false;
  monVideo.srcObject = null;
  monEl.classList.remove('video');
}
async function startVideo(sceneId: string): Promise<void> {
  stopVideo();
  const p = new RTCPeerConnection({ iceServers: ICE });
  pc = p; pcScene = sceneId; pcStart = Date.now();
  p.addTransceiver('video', { direction: 'recvonly' });
  p.ontrack = (e) => { monVideo.srcObject = e.streams[0] ?? new MediaStream([e.track]); monVideo.play().catch(() => {}); };
  p.onconnectionstatechange = () => {
    if (p !== pc) return;
    if (p.connectionState === 'failed') { stopVideo(); videoBlockedUntil = Date.now() + 30000; } // try again in a bit, snapshots meanwhile
  };
  try {
    await p.setLocalDescription(await p.createOffer());
    await gathered(p);
    if (p === pc) sendRaw({ type: 'rtc', to: sceneId, from: PANEL_ID, sdp: p.localDescription });
  } catch { if (p === pc) stopVideo(); }
}
monVideo.addEventListener('playing', () => { videoOk = true; monEl.classList.add('video'); monEl.classList.remove('waiting'); });

function monitorTick(): void {
  const want = !deskEl.hidden && !document.hidden && (monVisible || droneActive());
  const now = Date.now();
  if (want) { if (!wantSince) wantSince = now; wantedAt = now; } else wantSince = 0;
  const id = primary();
  const crowd = id ? crowds.get(id) : undefined;
  const canVideo = !!crowd && (crowd.state.v ?? 0) >= 7 && 'RTCPeerConnection' in window;
  if (want && canVideo && now > videoBlockedUntil) {
    if (!pc || pcScene !== id) void startVideo(id!);
    else if (!videoOk && now - pcStart > 12000) { stopVideo(); videoBlockedUntil = now + 30000; } // never got through
  }
  if (pc && now - wantedAt > 20000) stopVideo(); // nobody's looking: hang up
  // Snapshots while there's no video.
  if (want && !videoOk) send('monitor', id === 'one' ? '' : id);
  // No picture: say why, as plainly as we can.
  if (!videoOk && (!monAt || now - monAt > 4000)) {
    monEl.classList.add('waiting');
    const v = crowd?.state.v ?? 0;
    monNote.textContent = !crowd || scenes === 0 ? 'The crowd isn’t open in OBS'
      : v < 6 ? 'The crowd in OBS is out of date: in OBS, click the Bibos source and press Refresh'
      : crowd.state.drawing === false ? 'OBS isn’t drawing the crowd right now: make sure the Bibos source is showing in your live scene'
      : !monAt && now - wantSince < 8000 ? 'Waiting for the picture…'
      : 'No picture is arriving from OBS. Try Refresh on the Bibos source in OBS';
  }
}
function showFrame(data: unknown): void {
  if (videoOk || typeof data !== 'string' || !data.startsWith('data:image/jpeg')) return;
  monImg.src = data;
  monAt = Date.now();
  snapCount++;
  monEl.classList.remove('waiting');
}
setInterval(monitorTick, 2000);

// A small readout in the monitor's corner: live video or snapshots, and how many pictures a second
// are actually arriving. Tells us whether a choppy picture is the network or the streaming PC.
let snapCount = 0, lastVideoFrames = 0, lastInfoAt = Date.now();
const monInfo = $('monInfo');
setInterval(() => {
  const now = Date.now(), secs = (now - lastInfoAt) / 1000;
  lastInfoAt = now;
  if (videoOk) {
    const total = monVideo.getVideoPlaybackQuality?.().totalVideoFrames ?? 0;
    const fps = Math.max(0, Math.round((total - lastVideoFrames) / secs));
    lastVideoFrames = total;
    monInfo.textContent = `VIDEO · ${fps} fps`;
  } else if (monAt && now - monAt < 4000) {
    monInfo.textContent = `SNAPSHOTS · ${Math.round(snapCount / secs)} fps (video link blocked)`;
  } else monInfo.textContent = pc ? 'CONNECTING VIDEO…' : '';
  snapCount = 0;
}, 1000);
document.addEventListener('visibilitychange', monitorTick);

/* ---------- buttons ---------- */
document.querySelectorAll<HTMLButtonElement>('button[data-cmd]').forEach((b) => {
  b.addEventListener('click', () => {
    const what = b.dataset.cmd!;
    let arg = b.dataset.arg ?? '';
    // Toggles send an explicit state so two people pressing can't get out of sync.
    if (b.dataset.state && state) {
      const on = !!state[b.dataset.state as 'lights' | 'strobe' | 'blackout'];
      arg = what === 'lights' ? (on ? 'up' : 'down') : on ? 'off' : 'on';
    }
    send(what, arg);
    // Light the pick straight away (the crowd confirms a moment later).
    const group = b.closest<HTMLElement>('[data-group]')?.dataset.group;
    if (group) {
      document.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] button`).forEach((x) => x.classList.toggle('on', x === b));
      held.set(group, Date.now() + 1500);
    }
    b.classList.remove('flash'); void b.offsetWidth; b.classList.add('flash');
  });
});

const SWATCHES: [string, string, string][] = [
  ['Pink / Teal', '#ff3d81', '#19d3c5'], ['Gold / Violet', '#ffc21a', '#7c5cff'], ['Teal / Orange', '#19d3c5', '#ff7a2f'],
  ['Magenta / Lemon', '#ff4fd8', '#ffe066'], ['Red', '#ff2a2a', '#ff7a2f'], ['Ice', '#9fe8ff', '#ffffff'],
  ['Deep blue', '#2b5bff', '#7c5cff'], ['Acid', '#7dff3a', '#19d3c5'], ['Warm white', '#fff1c9', '#ffc21a'],
];
const sw = $('swatches');
const autoBtn = document.createElement('button');
autoBtn.className = 'swatch auto';
autoBtn.innerHTML = '<b>Auto</b>';
autoBtn.dataset.colors = 'auto';
autoBtn.addEventListener('click', () => send('colors', 'auto'));
sw.appendChild(autoBtn);
for (const [name, a, b] of SWATCHES) {
  const btn = document.createElement('button');
  btn.className = 'swatch';
  btn.innerHTML = `<i style="background:${a}"></i><i style="background:${b}"></i><b>${name}</b>`;
  btn.dataset.colors = `${a},${b}`;
  btn.setAttribute('aria-label', `Colors ${name}`);
  btn.addEventListener('click', () => send('colors', `${a},${b}`));
  sw.appendChild(btn);
}
$('sendColors').addEventListener('click', () => send('colors', `${$<HTMLInputElement>('colA').value},${$<HTMLInputElement>('colB').value}`));

// Sliders: send while dragging, at most ~12 times a second.
function slider(id: string, out: string, what: string, fmt: (v: number) => string): void {
  const el = $<HTMLInputElement>(id), o = $(out);
  let last = 0, timer = 0;
  el.addEventListener('input', () => {
    o.textContent = fmt(+el.value);
    const fire = () => { last = performance.now(); send(what, el.value); };
    clearTimeout(timer);
    if (performance.now() - last > 80) fire(); else timer = window.setTimeout(fire, 80);
  });
}
slider('intensity', 'intOut', 'intensity', (v) => `${Math.round(v * 100)}%`);
slider('glow', 'glowOut', 'glow', (v) => `${Math.round(v * 100)}%`);
slider('speed', 'spdOut', 'speed', (v) => `${v.toFixed(1)}×`);
slider('zoom', 'zoomOut', 'zoom', (v) => `${v.toFixed(1)}×`);
slider('pan', 'panOut', 'pan', (v) => String(v));
slider('height', 'heightOut', 'height', (v) => String(v));
slider('demoFill', 'demoOut', 'demo', (v) => v.toLocaleString());

$('focusForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = $<HTMLInputElement>('focusName').value.trim().replace(/^@/, '');
  if (name) send('focus', name.toLowerCase());
});
$('textForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $<HTMLInputElement>('screenText').value.trim();
  if (text) send('screens', `text ${text}`);
});

// Little previews of the pixel pictures on their buttons.
document.querySelectorAll<HTMLElement>('.pix').forEach((el) => {
  for (const row of IMAGES[el.dataset.img!] ?? []) for (const ch of row) {
    const i = document.createElement('i');
    if (ch !== '.') i.className = ch === '#' ? 'a' : 'b';
    el.appendChild(i);
  }
});

// Tap tempo: average the last taps, then lock the downbeat to the last tap.
let taps: number[] = [];
$('tap').addEventListener('click', () => {
  const now = performance.now();
  if (taps.length && now - taps[taps.length - 1] > 2000) taps = [];
  taps.push(now);
  if (taps.length > 8) taps.shift();
  if (taps.length >= 3) {
    const bpm = Math.round((60000 * (taps.length - 1)) / (now - taps[0]) * 10) / 10;
    if (bpm >= 60 && bpm <= 200) { send('bpm', String(bpm)); send('beat'); $('bpm').textContent = String(Math.round(bpm)); }
  }
});

/* ---------- show what's live ---------- */
function render(): void {
  if (!state) return;
  refreshStatus();
  const s = state;
  const mark = (group: string, value: string) =>
    (held.get(group) ?? 0) < Date.now() &&
    document.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] button`).forEach((b) => b.classList.toggle('on', b.dataset.arg === value));
  mark('look', s.look);
  mark('chase', s.chase ?? 'auto');
  mark('lasers', s.lasers);
  mark('laserLook', s.laserLook ?? 'auto');
  mark('shot', s.drone ? 'drone' : s.auto ? 'auto' : s.shot);
  mark('pace', s.pace ?? 'normal');
  mark('world', s.world ?? 'festival');
  mark('strobeRate', String(s.strobeRate ?? 1));
  mark('helpEvery', String(s.helpEvery ?? 10));
  $('helpShow').classList.toggle('on', !!s.helpUp);
  paintHolds();
  paintDrone();
  mark('screens', s.screens ?? 'auto');
  mark('demoFill', String(s.demoFill ?? 0));
  mark('demoChat', `chat ${s.demoChat ?? 0}`);
  const cur = s.colors ? s.colors.join(',').toLowerCase() : 'auto';
  sw.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.classList.toggle('on', b.dataset.colors === cur));
  document.querySelectorAll<HTMLButtonElement>('button[data-state]').forEach((b) => {
    const on = b.dataset.state === 'drone' ? droneActive() : !!s[b.dataset.state as 'lights' | 'strobe' | 'blackout'];
    b.setAttribute('aria-pressed', String(on));
    if (b.dataset.state === 'lights') {
      const kb = b.querySelector('kbd.key'); // keep the key badge when the label changes
      b.textContent = on ? '☀️ Lights up' : '🌙 Lights down';
      if (kb) b.append(kb);
    }
  });
  const setIf = (id: string, out: string, v: number, fmt: (v: number) => string) => {
    const el = $<HTMLInputElement>(id);
    if (document.activeElement !== el) { el.value = String(v); $(out).textContent = fmt(v); }
  };
  setIf('intensity', 'intOut', s.intensity, (v) => `${Math.round(v * 100)}%`);
  setIf('glow', 'glowOut', s.glow ?? 1, (v) => `${Math.round(v * 100)}%`);
  setIf('speed', 'spdOut', s.speed, (v) => `${v.toFixed(1)}×`);
  setIf('zoom', 'zoomOut', s.zoom ?? 1, (v) => `${v.toFixed(1)}×`);
  setIf('pan', 'panOut', s.pan ?? 0, (v) => String(v));
  setIf('height', 'heightOut', s.height ?? 0, (v) => String(v));
  setIf('demoFill', 'demoOut', s.demoFill ?? 0, (v) => v.toLocaleString());
  $('bpm').textContent = String(Math.round(s.bpm));
}

/* ---------- hold (flash) buttons: on while held, off when you let go ---------- */
// The desk re-sends "hold" every 400 ms while held; the crowd lets go by itself
// 1.2 s after the last one, so a dropped connection can't leave a flash stuck on.
const holding = new Map<string, number>();
function holdStart(what: string): void {
  if (holding.has(what)) return;
  send('hold', what);
  holding.set(what, window.setInterval(() => send('hold', what), 400));
  document.querySelectorAll(`[data-hold="${what}"]`).forEach((b) => b.classList.add('held'));
}
function holdEnd(what: string): void {
  const iv = holding.get(what);
  if (iv === undefined) return;
  clearInterval(iv);
  holding.delete(what);
  send('hold', `${what} off`);
  document.querySelectorAll(`[data-hold="${what}"]`).forEach((b) => b.classList.remove('held'));
}

/* Latch: with it on, a tap switches a flash button on and the next tap switches it off.
   Either way, a button that's latched on shows it, and pressing it switches it off. */
type Flash = 'blinder' | 'strobe' | 'blackout' | 'lasers';
const LATCH_STORE = 'bibos-desk-latch';
let latchMode = false;
try { latchMode = localStorage.getItem(LATCH_STORE) === '1'; } catch { /* private window */ }
const latchPending = new Map<string, { on: boolean; until: number }>();
function isLatched(what: string): boolean {
  const p = latchPending.get(what);
  if (p && p.until > Date.now()) return p.on;
  if (!state) return false;
  return what === 'lasers' ? state.lasers === 'on' : !!state[what as 'blinder' | 'strobe' | 'blackout'];
}
function latchToggle(what: string): void {
  const on = !isLatched(what);
  send(what, what === 'lasers' ? (on ? 'on' : 'auto') : on ? 'on' : 'off');
  latchPending.set(what, { on, until: Date.now() + 1500 });
  paintHolds();
}
function paintHolds(): void {
  document.querySelectorAll<HTMLButtonElement>('button[data-hold]').forEach((b) => {
    const on = isLatched(b.dataset.hold as Flash);
    b.classList.toggle('latched', on);
    b.setAttribute('aria-pressed', String(on));
  });
  const lb = $('latchBtn');
  lb.setAttribute('aria-pressed', String(latchMode));
  lb.classList.toggle('on', latchMode);
  $('holdTitle').innerHTML = latchMode ? 'Latch <small>· tap to switch on, tap again to switch off</small>' : 'Hold to flash <small>· on while held, off when you let go</small>';
}
$('latchBtn').addEventListener('click', () => {
  latchMode = !latchMode;
  try { localStorage.setItem(LATCH_STORE, latchMode ? '1' : '0'); } catch { /* ignore */ }
  paintHolds();
});
/** A flash button or key went down: latch it, unlatch it, or hold it. */
function flashDown(what: string): void {
  if (latchMode || isLatched(what)) latchToggle(what);
  else holdStart(what);
}
paintHolds();
const releaseAll = () => { for (const w of [...holding.keys()]) holdEnd(w); };
addEventListener('blur', releaseAll);
document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });

document.querySelectorAll<HTMLButtonElement>('button[data-hold]').forEach((b) => {
  const what = b.dataset.hold!;
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); flashDown(what); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => holdEnd(what));
  b.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press on phones
});

/* ---------- drone camera ---------- */
// Two sticks (and the keyboard) fly the crowd's drone camera. While anything is pushed, the desk
// sends "fly forward right up turn tilt" about 12 times a second; the crowd lets go by itself
// if those stop, so a dropped connection just leaves the drone hovering.
let dronePending: { on: boolean; until: number } | null = null;
function droneActive(): boolean {
  if (dronePending && dronePending.until > Date.now()) return dronePending.on;
  return !!state?.drone;
}
function paintDrone(): void {
  const on = droneActive();
  $('dronePad').hidden = !on;
  document.querySelectorAll<HTMLButtonElement>('button[data-state="drone"]').forEach((b) => b.setAttribute('aria-pressed', String(on)));
  if (!on) resetFly();
}
document.querySelectorAll<HTMLButtonElement>('button[data-cmd="drone"]').forEach((b) => b.addEventListener('click', () => {
  dronePending = { on: b.dataset.arg === 'home' ? true : !droneActive(), until: Date.now() + 1500 };
  paintDrone();
}));
// Picking any shot lands the drone.
document.querySelectorAll<HTMLButtonElement>('button[data-cmd="cam"]').forEach((b) => b.addEventListener('click', () => {
  dronePending = { on: false, until: Date.now() + 1500 };
  paintDrone();
}));

const sticks: Record<string, [number, number]> = { move: [0, 0], look: [0, 0] };
const flyKeys = new Set<string>();
let flyFast = false, flyLift = 0;
const FLY_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
function resetFly(): void {
  sticks.move = [0, 0]; sticks.look = [0, 0]; flyKeys.clear(); flyLift = 0;
  document.querySelectorAll<HTMLElement>('.stick i').forEach((k) => { k.style.transform = ''; });
  document.querySelectorAll('.stick.active, [data-fly].held').forEach((el) => el.classList.remove('active', 'held'));
}
function flyVector(): string {
  const key = (a: string, b: string) => ((flyKeys.has(a) ? 1 : 0) - (flyKeys.has(b) ? 1 : 0)) * (flyFast ? 1 : 0.6);
  const c = (v: number) => Math.round(Math.max(-1, Math.min(1, v)) * 100) / 100;
  return [
    c(sticks.move[1] + key('KeyW', 'KeyS') + pad.f),
    c(sticks.move[0] + key('KeyD', 'KeyA') + pad.r),
    c(flyLift + key('KeyE', 'KeyQ') + pad.u),
    c(sticks.look[0] + key('ArrowRight', 'ArrowLeft') + pad.yaw),
    c(sticks.look[1] + key('ArrowUp', 'ArrowDown') + pad.pitch),
  ].join(' ');
}

// Game controller (Xbox, PlayStation, most USB/Bluetooth pads): left stick flies, right stick
// turns and tilts, the triggers go up and down, Y / triangle returns home and the Menu / Options
// button switches the drone on and off. Browsers only reveal a controller once a button is pressed.
const pad = { f: 0, r: 0, u: 0, yaw: 0, pitch: 0 };
const padWas: boolean[] = [];
/** Ignore the small wobble of a stick at rest, then use the full range beyond it. */
function deadzone(x: number, y: number): [number, number] {
  const len = Math.hypot(x, y), dz = 0.15;
  if (len < dz) return [0, 0];
  const k = Math.min(1, (len - dz) / (1 - dz)) / len;
  return [x * k, y * k];
}
function readPad(): void {
  const gp = [...(navigator.getGamepads?.() ?? [])].find((g) => g && g.connected && g.axes.length >= 4);
  $('padNote').hidden = !gp;
  if (!gp) { Object.assign(pad, { f: 0, r: 0, u: 0, yaw: 0, pitch: 0 }); return; }
  const [lx, ly] = deadzone(gp.axes[0], gp.axes[1]), [rx, ry] = deadzone(gp.axes[2], gp.axes[3]);
  const val = (i: number) => { const b = gp.buttons[i]; return b ? (b.value || (b.pressed ? 1 : 0)) : 0; };
  const trig = (i: number) => { const v = val(i); return v < 0.08 ? 0 : v; };
  Object.assign(pad, { f: -ly, r: lx, u: trig(7) - trig(6), yaw: rx, pitch: -ry });
  // Buttons: act once per press.
  const press = (i: number, sel: string) => {
    const down = !!gp.buttons[i]?.pressed;
    if (down && !padWas[i]) document.querySelector<HTMLButtonElement>(sel)?.click();
    padWas[i] = down;
  };
  press(9, 'button[data-state="drone"]');
  press(3, 'button[data-cmd="drone"][data-arg="home"]');
}
setInterval(readPad, 40);
const STILL = '0 0 0 0 0';
let lastFly = STILL;
setInterval(() => {
  if (!droneActive()) return;
  const v = flyVector();
  if (v === STILL && lastFly === STILL) return; // hovering: nothing to send
  send('fly', v);
  lastFly = v;
}, 80);

document.querySelectorAll<HTMLElement>('.stick').forEach((el) => {
  const which = el.dataset.stick!, knob = el.querySelector('i')!;
  const move = (e: PointerEvent) => {
    const r = el.getBoundingClientRect(), rad = r.width / 2 - 20;
    let x = (e.clientX - r.left - r.width / 2) / rad, y = (e.clientY - r.top - r.height / 2) / rad;
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    sticks[which] = [x, -y];
    knob.style.transform = `translate(${x * rad}px, ${y * rad}px)`;
  };
  const end = () => { sticks[which] = [0, 0]; knob.style.transform = ''; el.classList.remove('active'); };
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('active'); move(e); });
  el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) move(e); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, end);
});
document.querySelectorAll<HTMLButtonElement>('[data-fly]').forEach((b) => {
  const dir = Number(b.dataset.fly);
  b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); flyLift = dir; b.classList.add('held'); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(ev, () => { if (flyLift === dir) flyLift = 0; b.classList.remove('held'); });
  b.addEventListener('contextmenu', (e) => e.preventDefault());
});
addEventListener('blur', resetFly);

/* ---------- keyboard shortcuts ---------- */
// One table drives everything: the key handling, the little key badge on each
// button, and the list in the Keys window. Live controls use plain keys and
// Shift; set-and-forget sections (side screens, auto-show card, demo) use Alt
// (Option on a Mac). Alt+D, Alt+E and Alt+F are left alone: Chrome uses them.
type Mod = '' | 'shift' | 'alt';
interface Key { code: string; mod: Mod; sel: string; what: string; hold?: string; info?: boolean }
const SECTIONS: [string, Key[]][] = [];
const k = (code: string, mod: Mod, sel: string, what: string, hold?: string): Key => ({ code, mod, sel, what, hold });
const btn = (group: string, arg: string) => `[data-group="${group}"] button[data-arg="${arg}"]`;
const cmd = (c: string, arg?: string) => (arg === undefined ? `button[data-cmd="${c}"]:not([data-arg])` : `button[data-cmd="${c}"][data-arg="${arg}"]`);
const D = (n: number | string) => `Digit${n}`, K = (l: string) => `Key${l}`;

SECTIONS.push(['Hold to flash', [
  k('Space', '', '[data-hold="blinder"]', 'Blinder', 'blinder'),
  k(K('Z'), '', '[data-hold="strobe"]', 'Strobe while held', 'strobe'),
  k(K('X'), '', '[data-hold="blackout"]', 'Blackout while held', 'blackout'),
  k(K('V'), '', '[data-hold="lasers"]', 'Lasers while held', 'lasers'),
  k('Backquote', '', '#latchBtn', 'Latch on / off (tap to switch on, tap again to switch off)'),
]]);
SECTIONS.push(['Show', [
  k(K('D'), '', cmd('drop'), 'Drop'), k(K('H'), '', cmd('hype'), 'Hype finale'), k(K('L'), '', 'button[data-state="lights"]', 'Lights down / up'),
  k('Period', '', '#helpShow', 'Show commands card'), k('Slash', '', cmd('help', 'off'), 'Hide card'),
]]);
const MOVES: [string, string][] = [['fan', 'Fan'], ['cross', 'Cross'], ['wave', 'Wave'], ['sweep', 'Sweep'], ['circle', 'Circles'], ['ballyhoo', 'Ballyhoo'], ['snap', 'Snap'], ['tilt', 'Tilt hits']];
const CHASES: [string, string][] = [['none', 'All on'], ['chase', 'Left → right'], ['bounce', 'Bounce'], ['center', 'Center out'], ['random', 'Random'], ['pulse', 'Pulse']];
SECTIONS.push(['Looks', [
  ...MOVES.map(([a, w], i) => k(D(i + 1), '', btn('look', a), `Movement: ${w}`)),
  k(D(9), '', btn('look', 'auto'), 'Movement: Auto'),
  ...CHASES.map(([a, w], i) => k(D(i + 1), 'shift', btn('chase', a), `Chase: ${w}`)),
  k(D(9), 'shift', btn('chase', 'auto'), 'Chase: Auto'),
  k(D(0), '', '#allAuto', 'Movement and chase both Auto'),
]]);
const COLOR_KEYS = ['Q', 'W', 'E', 'R', 'Y', 'U', 'I', 'O', 'P'].map(K).concat('BracketLeft');
SECTIONS.push(['Colors', COLOR_KEYS.map((code, i) => k(code, '', `#swatches button:nth-child(${i + 1})`, i === 0 ? 'Colors: Auto' : `Colors: ${SWATCHES[i - 1][0]}`))]);
SECTIONS.push(['Rig', [
  k(K('S'), '', 'button[data-state="strobe"]', 'Strobe on / off'), k(K('B'), '', 'button[data-state="blackout"]', 'Blackout on / off'),
  k(D(0), 'shift', cmd('reset'), 'Reset rig'),
  ...[['0.5', 'Slow'], ['1', 'Beat'], ['2', 'Fast'], ['4', 'Faster']].map(([a, w], i) => k(K('QWER'[i]), 'shift', btn('strobeRate', a), `Strobe speed: ${w}`)),
]]);
SECTIONS.push(['Lasers', [
  k(K('N'), '', btn('lasers', 'auto'), 'Lasers: Auto'), k(K('M'), '', btn('lasers', 'on'), 'Lasers: On'), k('Comma', '', btn('lasers', 'off'), 'Lasers: Off'),
  ...[['auto', 'Auto'], ['fan', 'Fan'], ['grid', 'Grid'], ['liquid', 'Liquid sky'], ['tunnel', 'Tunnel']].map(([a, w], i) => k(K('YUIOP'[i]), 'shift', btn('laserLook', a), `Laser look: ${w}`)),
]]);
SECTIONS.push(['Pyro', [
  k(K('F'), '', cmd('fire'), 'Flames'), k(K('G'), '', cmd('fire', 'chase'), 'Flame chase'), k(K('J'), '', cmd('co2'), 'CO2'),
  k(K('K'), '', cmd('sparks'), 'Sparks'), k('Semicolon', '', cmd('falls'), 'Waterfall'), k('Quote', '', cmd('fireworks', '8'), 'Fireworks'),
  k(K('A'), '', cmd('pyro'), 'Everything'),
]]);
SECTIONS.push(['Camera', [
  k(K('C'), '', cmd('cut'), 'Next shot'),
  ...[['auto', 'Auto'], ['wide', 'Wide'], ['sweep', 'Sweep'], ['over', 'Over'], ['close', 'Close-up'], ['back', 'Stage']].map(([a, w], i) => k(K('ASDFGH'[i]), 'shift', btn('shot', a), `Shot: ${w}`)),
  ...[['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast']].map(([a, w], i) => k(K('JKL'[i]), 'shift', btn('pace', a), `Pace: ${w}`)),
  k('Semicolon', 'shift', cmd('frame'), 'Reset framing'), k('Quote', 'shift', cmd('shake'), 'Camera shake'),
  k(K('Z'), 'shift', 'button[data-state="drone"]', 'Drone on / off'), k(K('X'), 'shift', cmd('drone', 'home'), 'Drone: return home'),
]]);
const info = (code: string, what: string): Key => ({ code, mod: '', sel: '', what, info: true });
SECTIONS.push(['Drone (while flying: these keys fly instead)', [
  info(K('W'), 'Forward (S back)'), info(K('A'), 'Left (D right)'), info(K('E'), 'Up (Q down)'),
  info('ArrowLeft', 'Turn left / right (← →)'), info('ArrowUp', 'Tilt up / down (↑ ↓)'), info('ShiftLeft', 'Hold Shift to fly faster'),
  info('Gamepad', 'Controller: left stick fly, right stick look, triggers up/down, Y home, Menu on/off'),
]]);
SECTIONS.push(['Tempo', [
  k(K('T'), '', '#tap', 'Tap tempo'), k(K('T'), 'shift', cmd('beat'), 'Sync on 1'),
  k('ArrowLeft', '', cmd('nudge', '-10'), 'Nudge beat 10ms earlier'), k('ArrowRight', '', cmd('nudge', '10'), 'Nudge beat 10ms later'),
  k('ArrowLeft', 'shift', cmd('nudge', '-50'), 'Nudge beat 50ms earlier'), k('ArrowRight', 'shift', cmd('nudge', '50'), 'Nudge beat 50ms later'),
]]);
SECTIONS.push(['Side screens', [
  k(K('P'), 'alt', btn('screens', 'chat'), 'Twitch chat'),
  ...[['auto', 'Auto'], ['meter', 'Meter'], ['stripes', 'Stripes'], ['checker', 'Checker'], ['ripple', 'Ripple'], ['solid', 'Solid'], ['off', 'Off'], ['text', 'Text']]
    .map(([a, w], i) => k(K('QWRTYUIO'[i]), 'alt', btn('screens', a), `Screens: ${w}`)),
  ...[['heart', 'Heart'], ['star', 'Star'], ['smile', 'Smile'], ['note', 'Music'], ['bolt', 'Bolt'], ['fire', 'Fire'], ['arrow', 'Arrow'], ['diamond', 'Diamond']]
    .map(([a, w], i) => k(D(i + 1), 'alt', btn('screens', a), `Picture: ${w}`)),
]]);
SECTIONS.push(['Commands card', [
  ...[['0', 'Never'], ['5', '5 min'], ['10', '10 min'], ['15', '15 min']].map(([a, w], i) => k(K('GHJK'[i]), 'alt', btn('helpEvery', a), `Auto-show card: ${w}`)),
]]);
SECTIONS.push(['Demo mode', [
  ...[['0', 'None'], ['100', '100'], ['500', '500'], ['1000', '1,000'], ['2000', '2,000']].map(([a, w], i) => k(K('ZXCVB'[i]), 'alt', btn('demoFill', a), `Fake crowd: ${w}`)),
  ...[['chat 0', 'Off'], ['chat 0.3', 'Chill'], ['chat 0.6', 'Busy'], ['chat 1', 'Hype']].map(([a, w], i) => k(i < 2 ? K('NM'[i]) : ['Comma', 'Period'][i - 2], 'alt', btn('demoChat', a), `Fake chat: ${w}`)),
  k('Slash', 'alt', '.demo button.wide', 'End demo'),
]]);
const KEYS = SECTIONS.flatMap(([, ks]) => ks);

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const KEY_NAMES: Record<string, string> = {
  Space: 'Space', Gamepad: '🎮', ArrowUp: '↑', ArrowDown: '↓', ShiftLeft: 'Shift', Backquote: '`', Period: '.', Slash: '/', Comma: ',', Semicolon: ';', Quote: "'", BracketLeft: '[', ArrowLeft: '←', ArrowRight: '→',
};
const keyName = (code: string) => KEY_NAMES[code] ?? code.replace(/^Key|^Digit/, '');
const label = (x: Key) => (x.mod === 'shift' ? '⇧' : x.mod === 'alt' ? (isMac ? '⌥' : 'Alt+') : '') + keyName(x.code);

// The "0" key: movement and chase both back to Auto (a hidden button so it flashes like the rest).
const allAuto = document.createElement('button');
allAuto.id = 'allAuto'; allAuto.dataset.cmd = 'look'; allAuto.dataset.arg = 'auto'; allAuto.hidden = true;
allAuto.addEventListener('click', () => send('look', 'auto'));
document.body.appendChild(allAuto);

// Key badges on the buttons (hidden on touch screens, see panel.css).
for (const x of KEYS) {
  if (x.info) continue;
  document.querySelectorAll<HTMLElement>(x.sel).forEach((b) => {
    if (b.id === 'allAuto') return;
    let kb = b.querySelector('kbd.key');
    if (!kb) { kb = document.createElement('kbd'); kb.className = 'key'; kb.setAttribute('aria-hidden', 'true'); b.appendChild(kb); }
    kb.textContent = label(x);
    b.setAttribute('aria-keyshortcuts', (x.mod === 'shift' ? 'Shift+' : x.mod === 'alt' ? 'Alt+' : '') + (x.code === 'Space' ? 'Space' : keyName(x.code)));
  });
}

// The Keys window, built from the same table.
const keysDlg = $<HTMLDialogElement>('keys');
const list = $('keysList');
for (const [name, ks] of SECTIONS) {
  const h = document.createElement('h3');
  h.textContent = name;
  const dl = document.createElement('dl');
  for (const x of ks) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label(x) + (x.hold ? ' (hold)' : '');
    dd.textContent = x.what;
    dl.append(dt, dd);
  }
  list.append(h, dl);
}
/** Open the Keys window at the top (it would otherwise scroll down to its Close button). */
const showKeys = () => { keysDlg.showModal(); keysDlg.scrollTop = 0; };
$('keysBtn').addEventListener('click', showKeys);

const press = (sel: string) => { document.querySelector<HTMLButtonElement>(sel)?.click(); };
const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) && (t as HTMLInputElement).type !== 'range');
const HOLD_CODES = new Map(KEYS.filter((x) => x.hold).map((x) => [x.code, x.hold!]));

addEventListener('keydown', (e) => {
  if (deskEl.hidden || keysDlg.open || typing(e.target) || e.metaKey || e.ctrlKey) return;
  const mod: Mod = e.altKey ? 'alt' : e.shiftKey ? 'shift' : '';
  flyFast = e.shiftKey;
  // While the drone is up, W A S D, Q E and the arrow keys fly it instead of their usual jobs.
  if (!e.altKey && FLY_CODES.has(e.code) && droneActive()) { e.preventDefault(); flyKeys.add(e.code); return; }
  if (mod === '' && HOLD_CODES.has(e.code)) { e.preventDefault(); if (!e.repeat) flashDown(HOLD_CODES.get(e.code)!); return; }
  if (e.code === 'Slash' && e.shiftKey && !e.altKey) { e.preventDefault(); showKeys(); return; } // "?"
  const x = KEYS.find((q) => q.code === e.code && q.mod === mod && !q.hold && !q.info);
  if (!x) return;
  if (e.code.startsWith('Arrow') && e.target instanceof HTMLInputElement) return; // arrows still fine-tune a focused slider
  e.preventDefault();
  if (!e.repeat) press(x.sel);
});
addEventListener('keyup', (e) => {
  flyFast = e.shiftKey;
  if (flyKeys.delete(e.code)) { e.preventDefault(); return; }
  const hold = HOLD_CODES.get(e.code);
  if (!hold) return;
  holdEnd(hold);
  if (!typing(e.target)) e.preventDefault(); // Space mustn't also "click" whatever button has focus
});
