/**
 * Link to the control hub, so a light designer's panel (password-locked on
 * the hub side) can run the show. Listens for commands and reports what's live.
 */
import { S, clock, crowd, live } from './sim';
import { params } from './params';
import { applyCommand, joinedCount, HELP_SECONDS } from './viewers';
import { drone } from './drone';
import { worldState } from './worlds';

export interface HubStatus { state: string }

/** Bump when the desk needs something new from the crowd; the desk asks for a refresh of older ones. */
export const CROWD_VERSION = 10;

/** The desk's camera monitor: while a desk is watching this crowd, send it small snapshots of the live picture. */
const monitor = { until: 0, last: 0, busy: false, send: null as null | ((data: string) => void) };
let shot: HTMLCanvasElement | null = null;

/** Call right after the frame is drawn: copies the picture while it's still on the canvas. */
let drawnAt = 0;
export function monitorFrame(canvas: HTMLCanvasElement): void {
  const now = performance.now();
  drawnAt = now; // called every frame: tells the desk whether OBS is actually drawing us
  if (now > monitor.until || monitor.busy || !monitor.send) return;
  if (now - monitor.last < (drone.on ? 100 : 180)) return; // ~10 a second while flying, ~5 otherwise
  monitor.last = now;
  const long = 400, w = canvas.width, h = canvas.height, k = long / Math.max(w, h);
  shot ??= document.createElement('canvas');
  shot.width = Math.round(w * k); shot.height = Math.round(h * k);
  shot.getContext('2d')!.drawImage(canvas, 0, 0, shot.width, shot.height);
  monitor.busy = true;
  shot.toBlob((b) => {
    if (!b) { monitor.busy = false; return; }
    const r = new FileReader();
    r.onload = () => { monitor.busy = false; monitor.send?.(String(r.result)); };
    r.onerror = () => { monitor.busy = false; };
    r.readAsDataURL(b);
  }, 'image/jpeg', 0.6);
}

/**
 * Live video for the desk's monitor: a direct WebRTC link from this crowd to each watching desk,
 * carrying the canvas as smooth video. The hub only passes the one-off setup messages along.
 */
export const ICE: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];
/** Wait (briefly) until the connection knows its network addresses, so one message carries everything. */
export function gathered(pc: RTCPeerConnection): Promise<void> {
  return new Promise((res) => {
    if (pc.iceGatheringState === 'complete') return res();
    const t = setTimeout(res, 2500);
    pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } });
  });
}
const peers = new Map<string, RTCPeerConnection>();
let canvasStream: MediaStream | null = null;
async function answerDesk(from: string, sdp: RTCSessionDescriptionInit, reply: (m: object) => void): Promise<void> {
  peers.get(from)?.close();
  if (peers.size >= 3) { const [k, old] = peers.entries().next().value!; old.close(); peers.delete(k); } // at most 3 desks at once
  const canvas = document.getElementById('scene') as HTMLCanvasElement | null;
  if (!canvas || !('captureStream' in canvas)) return;
  canvasStream ??= canvas.captureStream(30);
  const track = canvasStream.getVideoTracks()[0];
  try { track.contentHint = 'motion'; } catch { /* ignore */ }
  const pc = new RTCPeerConnection({ iceServers: ICE });
  peers.set(from, pc);
  const drop = () => { pc.close(); if (peers.get(from) === pc) peers.delete(from); };
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') drop(); };
  try {
    await pc.setRemoteDescription(sdp);
    const sender = pc.addTrack(track, canvasStream);
    await pc.setLocalDescription(await pc.createAnswer());
    // Keep it light for the streaming PC: about 960 wide, 30 a second.
    const prm = sender.getParameters();
    if (prm.encodings?.[0]) {
      Object.assign(prm.encodings[0], { maxBitrate: 2_500_000, maxFramerate: 30, scaleResolutionDownBy: Math.max(1, Math.max(canvas.width, canvas.height) / 960) });
      await sender.setParameters(prm).catch(() => {});
    }
    await gathered(pc);
    if (peers.get(from) === pc) reply({ sdp: pc.localDescription });
  } catch { drop(); }
}

export function connectHub(): HubStatus {
  const status: HubStatus = { state: 'off' };
  if (!params.hub || !params.channel) return status;
  let ws: WebSocket | null = null, retry = 1000, pingT = 0;

  // Each crowd (e.g. a widescreen and a vertical OBS source) reports separately; the desk
  // follows one of them so its buttons don't flicker between the two.
  const id = Math.random().toString(36).slice(2, 10);
  const report = () => {
    if (ws?.readyState !== 1) return;
    const L = S.ld;
    ws.send(JSON.stringify({
      type: 'state', v: CROWD_VERSION, id, layout: innerHeight > innerWidth ? 'vertical' : 'wide', look: S.look, chase: S.chase, colors: L.colors, intensity: L.intensity, glow: L.glow, speed: L.speed, lasers: L.lasers, laserLook: L.laserLook,
      strobe: L.strobe, strobeRate: L.strobeRate, blackout: L.blackout, blinder: L.blinder, lights: S.lights, bpm: clock.bpm, shot: S.shot, auto: S.auto, drawing: performance.now() - drawnAt < 2000, drone: drone.on, world: worldState.target,
      zoom: S.zoom, pan: S.cam.panX, height: S.cam.panY, pace: S.cam.pace, screens: S.screens.mode, helpUp: S.t - S.helpAt < HELP_SECONDS, helpEvery: S.helpEvery, screenText: S.screens.text,
      viewers: live ? joinedCount() : crowd.length, demoFill: S.demo.fill, demoChat: S.demo.chat,
    }));
  };

  monitor.send = (data) => {
    if (ws?.readyState === 1 && ws.bufferedAmount < 150000) ws.send(JSON.stringify({ type: 'frame', id, data })); // slow link: skip frames rather than pile up
  };

  const connect = () => {
    status.state = 'connecting';
    const sock = new WebSocket(`${params.hub}/ws?room=${encodeURIComponent(params.channel)}&role=scene`);
    ws = sock;
    sock.onopen = () => {
      status.state = 'connected'; retry = 1000; report();
      clearInterval(pingT);
      pingT = window.setInterval(() => sock.readyState === 1 && sock.send('ping'), 25000);
    };
    sock.onmessage = (ev) => {
      if (ev.data === 'pong') return;
      try {
        const m = JSON.parse(ev.data);
        if (m.type === 'rtc' && m.to === id && typeof m.from === 'string') {
          const reply = (r: object) => ws?.readyState === 1 && ws.send(JSON.stringify({ type: 'rtc', to: m.from, from: id, ...r }));
          if (m.bye) { peers.get(m.from)?.close(); peers.delete(m.from); } else if (m.sdp) void answerDesk(m.from, m.sdp, reply);
          return;
        }
        if (m.type === 'cmd' && m.what === 'monitor') { if (!m.arg || m.arg === id) monitor.until = performance.now() + 5000; return; } // desk is watching (re-sent every 2s)
        if (m.type === 'cmd') { applyCommand(String(m.what), String(m.arg ?? ''), 0.08); if (m.what !== 'fly') report(); } // stick moves arrive ~15 times a second: no need to answer each
      } catch { /* ignore junk */ }
    };
    sock.onclose = () => {
      clearInterval(pingT);
      status.state = `offline, retrying in ${Math.round(retry / 1000)}s`;
      setTimeout(connect, retry);
      retry = Math.min(30000, retry * 2);
    };
  };
  connect();
  setInterval(report, 1000);
  return status;
}
