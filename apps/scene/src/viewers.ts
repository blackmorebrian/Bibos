/**
 * Real viewers from Twitch chat: !bibo joins (replacing an NPC in the front
 * rows), action commands, emotes floating from the sender's head, chat heat,
 * and bans/timeouts removing the Bibo. Joined viewers survive a page reload.
 */
import { goWorld } from './worlds';
import {
  ACTIONS, BODY_COLORS, BODY_COLOR_NAMES, EXTRAS, HATS, HEADS, PATTERNS, SHIRT_COLORS, SHIRT_COLOR_NAMES,
  mulberry, type ActionId, type BiboLook,
} from '@bibos/shared';
import {
  S, crowd, emote, jetpack, addFloat, liveChat, joins, makeBot, rnd, SEA, clock, drop, toggleLights, appendBibo, removeBibo, pyro,
  type Bibo, type ShotName, setFiller, HOLD_SECONDS, toBooth, toCrowd } from './sim';
import { autoCut, cutTo, SHOT_NAMES } from './camera';
import { drone, droneOn, droneOff, droneHome, droneFly } from './drone';
import { SCREEN_MODES } from './screens';
import { MOTIONS, CHASES, STROBE_RATES } from './looks';
import { LASER_LOOKS } from './lasers';
import { params } from './params';
import type { ChatMessage } from './twitch';
import { LINK, split, type Piece } from './chatwall';

/** Bots never join and never count toward hype. */
const BOTS = new Set([
  'nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'wizebot', 'soundalerts', 'sery_bot',
  'commanderroot', 'botisimo', 'deepbot', 'coebot', 'ankhbot', 'phantombot', 'pretzelrocks', 'kofistreambot',
  'streamstickers', 'own3d', 'blerp', 'tangiabot', 'frostytoolsdotcom', 'lumiastream', 'creatisbot',
]);
export const isBot = (login: string) => BOTS.has(login) || login.endsWith('bot');

const COMMANDS: Record<string, ActionId> = {
  '!clap': 'clap', '!phone': 'phone', '!lighter': 'lighter', '!jump': 'jump', '!dance': 'dance', '!flag': 'flag', '!wave': 'flag', '!hands': 'hands', '!handsup': 'hands',
};

const byLogin = new Map<string, Bibo>();
const STORE = `bibos.viewers.${params.channel}`;
const KEEP_MS = 12 * 3600 * 1000;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/* ---------- customizing by chat ---------- */
type Part = 'head' | 'hat' | 'extra' | 'pattern' | 'color' | 'shirt';
const ALIASES: Record<string, string> = {
  headphones: 'phones', flower: 'flowers', flowercrown: 'flowers', buckethat: 'bucket', partyhat: 'party', emo: 'swoop',
  horn: 'horns', sunglasses: 'shades', glasses: 'shades', facepaint: 'paint', heart: 'hearts', spike: 'spikes',
  stripes: 'stripe', striped: 'stripe', lightning: 'bolt', cyan: 'teal', violet: 'purple', gold: 'yellow',
  kitty: 'cat', puppy: 'dog', toast: 'toaster', gremlins: 'gremlin', nothing: 'none', off: 'none',
};
const OPTIONS: Record<Part, readonly string[]> = {
  head: HEADS, hat: HATS, extra: EXTRAS, pattern: PATTERNS, color: BODY_COLOR_NAMES, shirt: SHIRT_COLOR_NAMES,
};
const word = (w: string) => { const x = w.toLowerCase().replace(/[^a-z]/g, ''); return ALIASES[x] ?? x; };

/** Apply one option to one part; false if the word isn't an option for it. */
function setPart(look: BiboLook, part: Part, w: string): boolean {
  const i = (OPTIONS[part] as readonly string[]).indexOf(word(w));
  if (i < 0) return false;
  if (part === 'head') look.head = i;
  else if (part === 'hat') look.hat = i;
  else if (part === 'extra') look.extra = i;
  else if (part === 'pattern') look.pattern = i;
  else if (part === 'color') look.color = i;
  else look.shirt = i;
  return true;
}
/** "!bibo frog crown pink": any words, any order. Colors go to the body (use !shirt for the shirt). */
function applyWords(look: BiboLook, words: string[]): boolean {
  let any = false;
  for (const w of words) {
    for (const part of ['head', 'hat', 'extra', 'pattern', 'color'] as Part[]) {
      if (setPart(look, part, w)) { any = true; break; }
    }
  }
  return any;
}

const LOOKS = 'bibos.looks';
let saved: Record<string, BiboLook> = {};
try { saved = JSON.parse(localStorage.getItem(LOOKS) ?? '{}'); } catch { /* ignore */ }
function saveLook(login: string, look: BiboLook): void {
  saved[login] = { ...look };
  try { localStorage.setItem(LOOKS, JSON.stringify(saved)); } catch { /* ignore */ }
}

/** A viewer's saved look, or the same random one every stream until they customize. */
export function lookFor(login: string): BiboLook {
  if (saved[login]) return { ...saved[login] };
  return randomLook(hash(login));
}
function randomLook(seed: number): BiboLook {
  const r = mulberry(seed);
  const i = (n: number) => Math.floor(r() * n);
  return {
    head: i(HEADS.length), hat: i(HATS.length), extra: r() < 0.35 ? 0 : i(EXTRAS.length),
    color: i(BODY_COLORS.length), shirt: i(SHIRT_COLORS.length), pattern: i(PATTERNS.length),
  };
}

const NAMECOL = ['#d81b60', '#1d4ed8', '#047857', '#7c3aed', '#c2410c', '#0e7490'];
/** Twitch chat color if it reads on the white name tag, else a safe one. */
function nameColor(login: string, c: string): string {
  const m = /^#([0-9a-f]{6})$/i.exec(c);
  if (m) {
    const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    if (0.299 * r + 0.587 * g + 0.114 * b < 150) return c;
  }
  return NAMECOL[hash(login) % NAMECOL.length];
}

export function joinViewer(login: string, display: string, color: string, quiet = false): Bibo | null {
  const have = byLogin.get(login);
  if (have) return have;
  // Take over the front-most filler Bibo if there are any, else step into the next free spot.
  const a = crowd.find((b) => !b.viewer) ?? appendBibo();
  a.viewer = login;
  a.name = display;
  a.nameColor = nameColor(login, color);
  a.look = lookFor(login);
  a.lastChat = -9;
  a.dirty = true;
  byLogin.set(login, a);
  if (!quiet) {
    a.born = S.t;
    emote(a, 'jump');
    joins.push({ name: display, color: a.nameColor, at: S.t });
    if (joins.length > 6) joins.shift();
    save();
  }
  return a;
}

export function removeViewer(login: string): void {
  const a = byLogin.get(login);
  if (!a) return;
  byLogin.delete(login);
  if (crowd.some((b) => !b.viewer)) {
    // Filler crowd present: turn back into an anonymous filler Bibo in the same spot.
    const npc = makeBot(a.id, { x: a.x, z: a.z, k: 0 }, S.t);
    Object.assign(a, npc, { viewer: undefined, dirty: true });
  } else removeBibo(a);
  save();
}

export function joinedCount(): number { return byLogin.size; }

const PART_CMDS: Record<string, Part> = {
  '!head': 'head', '!hat': 'hat', '!extra': 'extra', '!pattern': 'pattern', '!color': 'color', '!colour': 'color', '!shirt': 'shirt',
};
let helpAsked = -99;

/* ---------- DJ controls: "!dj <command>" from you or your mods (Stream Deck "Chat Message" keys) ---------- */
function djCommand(args: string[]): void {
  const [what = '', ...rest] = args.map((a) => a.toLowerCase());
  applyCommand(what, rest.join(' '), params.beatlag);
}

const HEX = /^#?[0-9a-f]{6}$/i;
const onOff = (arg: string, cur: boolean) => (['on', '1', 'true'].includes(arg) ? true : ['off', '0', 'false'].includes(arg) ? false : !cur);

/**
 * One command set for everything that runs the show: Stream Deck/chat ("!dj ...")
 * and the light designer's control panel. `lag` is how late the message probably
 * arrived, so a beat sync lands on the beat that was pressed.
 */
export function applyCommand(what: string, arg: string, lag = 0): void {
  const now = performance.now() / 1000;
  const L = S.ld;
  switch (what) {
    case 'colors': {
      if (arg === 'auto' || !arg) { L.colors = null; break; }
      const [a, b = a] = arg.split(/[,\s]+/);
      if (HEX.test(a) && HEX.test(b)) L.colors = [a.startsWith('#') ? a : '#' + a, b.startsWith('#') ? b : '#' + b];
      break;
    }
    case 'intensity': { const v = parseFloat(arg); if (v >= 0 && v <= 2) L.intensity = v; break; }
    case 'glow': { const v = parseFloat(arg); if (v >= 0 && v <= 2) L.glow = v; break; }
    case 'speed': { const v = parseFloat(arg); if (v >= 0.1 && v <= 4) L.speed = v; break; }
    case 'lasers': // on / off / auto, or a look name (which also switches them on)
      if (['auto', 'on', 'off'].includes(arg)) L.lasers = arg as 'auto' | 'on' | 'off';
      else if (LASER_LOOKS.includes(arg)) { L.laserLook = arg; L.lasers = 'on'; }
      break;
    case 'laserlook': // a look switches the lasers on; auto just goes back to the auto show's choice
      if (arg === 'auto') L.laserLook = 'auto';
      else if (LASER_LOOKS.includes(arg)) { L.laserLook = arg; L.lasers = 'on'; }
      break;
    case 'strobe': {
      // "!dj strobe 2" = on at 2 flashes per beat; on/off/toggle otherwise.
      const r = parseFloat(arg);
      if (STROBE_RATES.includes(r)) { L.strobeRate = r; L.strobe = true; } else L.strobe = onOff(arg, L.strobe);
      break;
    }
    case 'strobespeed': { const r = parseFloat(arg); if (STROBE_RATES.includes(r)) L.strobeRate = r; break; }
    case 'blackout': L.blackout = onOff(arg, L.blackout); break;
    case 'hold': { // desk hold buttons: "hold blinder" (re-sent while held), "hold blinder off"
      const [what, off] = arg.split(' ');
      if (what === 'blinder' || what === 'strobe' || what === 'blackout' || what === 'lasers') S.hold[what] = off === 'off' ? 0 : performance.now() / 1000 + HOLD_SECONDS;
      break;
    }
    case 'blinder': // on / off latch it; a number (or nothing) is a short flash in seconds
      if (['on', 'off', 'toggle'].includes(arg)) { L.blinder = onOff(arg, L.blinder); if (!L.blinder) S.hold.blinder = 0; }
      else if (arg === '0') { S.hold.blinder = 0; L.blinder = false; }
      else S.hold.blinder = performance.now() / 1000 + Math.min(5, parseFloat(arg) || 0.6);
      break;
    case 'reset': Object.assign(L, { colors: null, intensity: 1, speed: 1, glow: 1, strobeRate: 1, lasers: 'auto', laserLook: 'auto', strobe: false, blackout: false, blinder: false }); S.look = 'auto'; S.chase = 'auto'; break;
    case 'drop': drop(); break;
    case 'lights':
      if (['down', 'off', 'dark'].includes(arg)) { if (!S.lights) toggleLights(); }
      else if (['up', 'on', 'bright'].includes(arg)) { if (S.lights) toggleLights(); }
      else toggleLights();
      break;
    case 'dark': if (!S.lights) toggleLights(); break;
    case 'bright': if (S.lights) toggleLights(); break;
    case 'hype': S.hypeAt = -99; S.meter = 1; break;
    case 'bpm': {
      const b = parseFloat(arg);
      if (b >= 60 && b <= 200) { const beat = clock.beatAt(now); clock.bpm = b; clock.t0 = now - (beat * 60) / b; } // keep phase
      break;
    }
    // Press on a downbeat. Chat takes a moment to arrive, so assume it was sent a little earlier.
    case 'beat': case 'sync': clock.t0 = now - lag; break;
    case 'nudge': { const ms = parseFloat(arg); if (Math.abs(ms) <= 500) clock.nudge(ms / 1000); break; }
    case 'cam': case 'camera':
      if (arg === 'auto') { droneOff(); S.auto = true; S.nextCut = Math.floor(S.beat / 4) + 1; }
      else if (arg === 'drone') droneOn();
      else if ((SHOT_NAMES as string[]).includes(arg)) { S.auto = false; cutTo(arg as ShotName); }
      break;
    case 'drone': // on / off / home (on its own: switch on or off)
      if (arg === 'home') droneHome();
      else if (arg === 'on' || (!arg && !drone.on)) droneOn();
      else droneOff();
      break;
    case 'world': goWorld(arg.trim().toLowerCase()); break; // festival (or home) / space
    case 'fly': droneFly(arg.split(/[\s,]+/).map(Number)); break; // desk sticks: "fly forward right up turn tilt", each -1..1
    case 'cut': autoCut(Math.floor(S.beat / 4)); break; // next shot now (stays on auto if it was)
    case 'pace': if (['slow', 'normal', 'fast'].includes(arg)) S.cam.pace = arg as 'slow' | 'normal' | 'fast'; break;
    case 'zoom': { const v = parseFloat(arg); if (v >= 0.7 && v <= 2.4) S.zoom = v; break; }
    case 'pan': { const v = parseFloat(arg); if (Math.abs(v) <= 13) S.cam.panX = v; break; }
    case 'height': { const v = parseFloat(arg); if (v >= -3 && v <= 5) S.cam.panY = v; break; }
    case 'frame': S.zoom = 1; S.cam.panX = 0; S.cam.panY = 0; S.mx = 0; S.my = 0; break;
    case 'shake': S.shake = 1; break;
    case 'focus': { // close-up on one viewer's Bibo
      const b = byLogin.get(arg.replace(/^@/, '').toLowerCase());
      if (b) { S.auto = false; cutTo('close', b); }
      break;
    }
    case 'screens': {
      const [mode, ...rest] = arg.split(' ');
      if (mode === 'text') { const t = rest.join(' ').trim(); if (t) S.screens = { mode, text: t.slice(0, 40) }; }
      else if (SCREEN_MODES.includes(mode)) S.screens = { mode, text: S.screens.text };
      break;
    }
    // Picking just a movement gives it with all lights on; picking just a chase runs it on a steady fan.
    // Pick both and they run together.
    case 'look': // a movement, a chase, or auto (both back to auto)
      if (arg === 'auto') { S.look = 'auto'; S.chase = 'auto'; }
      else if (MOTIONS.includes(arg)) { S.look = arg; if (S.chase === 'auto') S.chase = 'none'; }
      else if (CHASES.includes(arg)) { S.chase = arg; if (S.look === 'auto') S.look = 'fan'; }
      break;
    case 'motion': case 'move':
      if (arg === 'auto') S.look = 'auto';
      else if (MOTIONS.includes(arg)) { S.look = arg; if (S.chase === 'auto') S.chase = 'none'; }
      break;
    case 'chase':
      if (['none', 'off', 'all'].includes(arg)) S.chase = 'none';
      else if (arg === 'auto') S.chase = 'auto';
      else if (CHASES.includes(arg)) { S.chase = arg; if (S.look === 'auto') S.look = 'fan'; }
      break;
    case 'kick': if (arg) removeViewer(arg.replace(/^@/, '')); break;
    case 'jetpack': case 'jet': { // launch someone (or everyone in the crowd who's a viewer)
      const b = byLogin.get(arg.replace(/^@/, '').toLowerCase());
      if (b) jetpack(b);
      else if (arg === 'all') { let k = 0; for (const v of byLogin.values()) if (k++ < 40) jetpack(v); }
      break;
    }
    case 'bubbles': params.bubbles = arg !== 'off'; if (!params.bubbles) clearBubbles(); break;
    case 'help':
      if (arg === 'off' || arg === 'hide') { if (S.t - S.helpAt < HELP_SECONDS - 0.5) S.helpAt = S.t - HELP_SECONDS + 0.45; } // slide it away now
      else S.helpAt = S.t;
      break;
    case 'demo': { // demo crowd size, or "demo chat 0.6" for fake chat (0 = off)
      const [what, v] = arg.split(' ');
      if (what === 'chat') { const c = parseFloat(v); if (c >= 0 && c <= 1) S.demo.chat = c; }
      else if (what === 'off') { setFiller(0); S.demo.chat = 0; }
      else { const k = parseInt(what, 10); if (k >= 0) setFiller(k); }
      break;
    }
    case 'helpevery': { const v = parseFloat(arg); if (v >= 0 && v <= 60) S.helpEvery = v; break; }
    case 'fire': case 'flames': pyro(arg === 'chase' ? 'chase' : 'fire'); break;
    case 'co2': case 'geyser': case 'smoke': pyro('co2'); break;
    case 'sparks': pyro('sparks'); break;
    case 'falls': case 'waterfall': pyro('falls'); break;
    case 'fireworks': pyro('fireworks', Math.min(20, parseInt(arg, 10) || 6)); break;
    case 'pyro': pyro('all'); break;
  }
}

export function handleChat(m: ChatMessage): void {
  if (isBot(m.login)) return;
  const [first = '', ...args] = m.text.trim().split(/\s+/);
  const cmd = first.toLowerCase();
  if (cmd === '!dj') { if (m.broadcaster || m.mod) djCommand(args); return; }
  let a = byLogin.get(m.login) ?? null;

  const restyle = (change: (look: BiboLook) => boolean) => {
    a = a ?? joinViewer(m.login, m.display, m.color);
    if (!a) return;
    const look = { ...a.look };
    if (!change(look)) return;
    a.look = look;
    a.born = S.t; // flip-and-hop so they can spot the change
    a.dirty = true;
    saveLook(m.login, look);
  };

  if (cmd === '!bibo' || cmd === '!join') {
    const fresh = !a;
    a = a ?? joinViewer(m.login, m.display, m.color);
    if (args.length) restyle((l) => applyWords(l, args));
    else if (a && !fresh) emote(a, 'jump');
  } else if (PART_CMDS[cmd] && args.length) {
    restyle((l) => setPart(l, PART_CMDS[cmd], args[0]));
  } else if (cmd === '!jetpack' || cmd === '!jet') {
    // Subscriber perk (you can always use it, to show it off).
    if (m.sub || m.broadcaster) { a = a ?? joinViewer(m.login, m.display, m.color); if (a) jetpack(a); }
  } else if ((cmd === '!booth' || cmd === '!foh') && params.crowd3d) {
    // Mods (and you) can work the sound desk in the FOH booth: 3 spots, first come first served.
    if (m.mod || m.broadcaster) { a = a ?? joinViewer(m.login, m.display, m.color); if (a) toBooth(a); }
  } else if (cmd === '!crowd' && params.crowd3d) {
    if (a) toCrowd(a);
  } else if (cmd === '!random' || cmd === '!reroll') {
    restyle((l) => { Object.assign(l, randomLook((Math.random() * 2 ** 32) >>> 0)); return true; });
  } else if (COMMANDS[cmd]) {
    a = a ?? joinViewer(m.login, m.display, m.color);
    if (a) emote(a, COMMANDS[cmd]);
  } else if (cmd === '!bibohelp' || cmd === '!bibos') {
    // Anyone can ask; mods and you skip the cooldown. Never re-shows while it's still up.
    const up = S.t - S.helpAt < HELP_SECONDS;
    if (!up && (m.mod || m.broadcaster || S.t - helpAsked > 90)) { S.helpAt = S.t; helpAsked = S.t; }
  }

  const keys = m.emotes.slice(0, 3).map((id) => `tw:${id}`);
  for (const k of keys) {
    S.recentEmotes = S.recentEmotes.filter((e) => e !== k);
    S.recentEmotes.push(k);
    if (S.recentEmotes.length > 12) S.recentEmotes.shift();
  }
  liveChat(m.login, keys[0] ?? null);

  if (a) showBubble(a, m);
  if (a) {
    a.lastEmote = S.t; // pops their name tag
    for (const k of keys) addFloat(a.x, a.z, k, false);
  } else if (keys.length) {
    // Not in the crowd yet: float from a random spot so every emote still shows.
    const b = crowd[Math.floor(rnd() * Math.min(crowd.length, 300))];
    if (rnd() < 0.7 && b) for (const k of keys) addFloat(b.x, b.z, k, false);
    else { const sp = SEA[Math.floor(rnd() * SEA.length)]; addFloat(sp[0], sp[1], keys[0], true); }
  }
}

/** Longest chat bubble, in characters (emotes count as 2). Longer messages get cut with "…". */
export const BUBBLE_CHARS = 60;
const BUBBLE_EMOTES = 6;

/** Their message, in a bubble over their head. Commands and links never show. */
function showBubble(a: Bibo, m: ChatMessage): void {
  const text = m.text.trim();
  if (!params.bubbles || !text || text.startsWith('!') || LINK.test(text)) return;
  const pieces: Piece[] = [];
  let left = BUBBLE_CHARS, emotes = 0, cut = false;
  for (const p of split(text, m.emoteAt ?? [])) {
    if ('emote' in p) {
      if (emotes >= BUBBLE_EMOTES || left < 2) { cut = true; break; }
      pieces.push(p); emotes++; left -= 2;
      continue;
    }
    const chars = Array.from(p.text);
    if (chars.length > left) {
      // Cut at a word if there's one nearby.
      let s = chars.slice(0, left).join('');
      const sp = s.lastIndexOf(' ');
      if (sp > left * 0.6) s = s.slice(0, sp);
      if (s.trim()) pieces.push({ text: s.trimEnd() });
      cut = true; break;
    }
    pieces.push(p); left -= chars.length;
  }
  if (cut) pieces.push({ text: '…' });
  if (!pieces.length) return;
  const len = BUBBLE_CHARS - left;
  a.bubble = { pieces, at: S.t, until: S.t + Math.min(7, 3.5 + len * 0.06), id: m.id };
}
/** A mod deleted a message: take its bubble down. */
export function removeBubble(id: string): void {
  for (const b of byLogin.values()) if (b.bubble?.id === id) b.bubble = undefined;
}
export function clearBubbles(): void {
  for (const b of byLogin.values()) b.bubble = undefined;
}

function save(): void {
  try {
    const list = [...byLogin.values()].map((b) => ({ l: b.viewer, d: b.name, c: b.nameColor, t: Date.now() }));
    localStorage.setItem(STORE, JSON.stringify(list));
  } catch { /* storage unavailable: viewers just don't survive a reload */ }
}

/** Bring back viewers who joined in the last 12 hours (OBS source refresh, PC restart). */
export function restoreViewers(): void {
  try {
    const list = JSON.parse(localStorage.getItem(STORE) ?? '[]') as { l: string; d: string; c: string; t: number }[];
    for (const v of list) if (Date.now() - v.t < KEEP_MS) joinViewer(v.l, v.d, v.c, true);
  } catch { /* ignore */ }
}

/** How long the commands card stays up. */
export const HELP_SECONDS = 20;
export { ACTIONS };

/** New sub or gifted sub: they're in the crowd with a jetpack entrance. */
export function handleSub(login: string, display: string, color: string): void {
  if (!login || isBot(login)) return;
  const a = byLogin.get(login) ?? joinViewer(login, display || login, color);
  if (a) setTimeout(() => jetpack(a), 300);
}
