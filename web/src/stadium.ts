import { chance, clamp, lit, mix, overshoot, part, slowDown, speedUp, TAU, type Look, type Pen } from './drawing.ts';
import type { Moment } from './moments.ts';

/**
 * The night match behind a four, a six or a wicket. Every picture is worked out from the
 * time alone, so nothing has to be remembered between two pictures, and any moment can be
 * looked at on its own. Lengths are parts of the width W and the height H; `u` is one pixel
 * on a phone of the usual size. Times are in seconds.
 */

export type Scene = Pick<Moment, 'kind' | 'mood'>;

/** When the ball is hit, reaches the rope or breaks the stumps: the sound and the crowd wait for it. */
export const IMPACT = { six: 0.5, four: 0.95, wicket: 0.42 };
/** The picture to show when nothing may move. */
export const STILL = 1.45;

export function drawStadium(pen: Pen, W: number, H: number, t: number, scene: Scene, look: Look) {
  const u = Math.min(W / 390, H / 260);
  const happy = scene.mood === 'happy';
  const hit = IMPACT[scene.kind];
  const since = t - hit;

  pen.save();
  pen.fillStyle = look.ink;
  pen.fillRect(0, 0, W, H);
  // The blow shakes the camera.
  const force = since > 0 ? (happy ? 9 : 5) * u * Math.exp(-7 * since) : 0;
  pen.translate(Math.sin(t * 90) * force, Math.cos(t * 73) * force);

  const lights = floodlights(t, scene);
  sky(pen, W, H, look, happy, lights);
  if (happy) rays(pen, W, H, t, since, look);
  if (scene.kind === 'six') flight(pen, W, H, u, t, happy, look);
  word(pen, W, H, u, t, scene, look);
  crowd(pen, W, H, u, t, scene, look, lights);
  boards(pen, W, H, u, t, scene, look, lights);
  turf(pen, W, H, look, happy, lights);
  if (scene.kind === 'four') race(pen, W, H, u, t, happy, look);
  if (scene.kind === 'wicket') stumps(pen, W, H, u, t, happy, look);
  if (!happy && scene.kind === 'wicket') rain(pen, W, H, u, t, look);
  if (happy && since > 0 && since < 0.14) {
    pen.globalAlpha = 0.75 * (1 - since / 0.14);
    pen.fillStyle = look.paper;
    pen.fillRect(-20 * u, -20 * u, W + 40 * u, H + 40 * u);
  }
  pen.restore();
}

/**
 * The same place between the big moments: the lamps are low, the crowd sits at the foot of the
 * scoreboard, and `stir` (0 to 1) is how much the last ball moves them.
 */
export function drawStands(pen: Pen, W: number, H: number, t: number, stir: number, look: Look) {
  const u = Math.min(W / 390, H / 350);
  pen.fillStyle = look.ink;
  pen.fillRect(0, 0, W, H);
  pen.save();
  sky(pen, W, H, look, false, [0.5, 0.5], false); // no lamps behind the text
  pen.restore();
  const s = 15 * u;
  for (let row = 0; row < 2; row++) {
    const y = H - (36 - row * 15) * u;
    const gap = s * 1.32;
    for (let i = -1; i * gap < W + gap; i++) {
      const id = 300 + row * 100 + i;
      const keen = stir * (chance(id + 5) > 0.45 ? 1 : 0.35);
      const jump = Math.abs(Math.sin(t * 9 + chance(id) * TAU)) * s * 0.4 * keen;
      pen.fillStyle = pen.strokeStyle = lit(chance(id + 11) > 0.78 ? look.accent : look.slate, 0.55 + row * 0.35, look);
      fan(pen, (i + row / 2) * gap + (chance(id) - 0.5) * 5 * u, y - jump, s, keen > 0.5 ? clamp(stir * 1.6 - 0.4) : 0, 0);
    }
  }
}

/** How bright the left and the right mast are. When it goes wrong they give up one after the other. */
function floodlights(t: number, { kind, mood }: Scene): [number, number] {
  if (mood === 'happy') {
    const on = part(t, 0, 0.2);
    return [on, on];
  }
  if (kind !== 'wicket') return [0.45, 0.45];
  // One dip, back for a moment, then out. Quick flashes are dangerous for some people.
  const fail = (at: number) => mix(0.8, 0.15, part(t, at, at + 0.08)) + 0.45 * part(t, at + 0.12, at + 0.2) - 0.56 * part(t, at + 0.28, at + 0.45);
  return [fail(0.85), fail(1.2)];
}

function sky(pen: Pen, W: number, H: number, look: Look, happy: boolean, lights: [number, number], masts = true) {
  const glow = pen.createLinearGradient(0, 0, 0, H * 0.75);
  glow.addColorStop(0, look.ink);
  glow.addColorStop(1, look.slate);
  pen.globalAlpha = happy ? 1 : 0.35 + 0.4 * (lights[0] + lights[1]);
  pen.fillStyle = glow;
  pen.fillRect(-20, -20, W + 40, H + 40);

  lights.forEach((level, side) => {
    const x = side ? W * 0.8 : W * 0.2;
    const y = H * 0.1;
    // The beam
    const beam = pen.createLinearGradient(x, y, W / 2, H * 0.9);
    beam.addColorStop(0, look.paper);
    beam.addColorStop(1, 'black');
    pen.globalCompositeOperation = 'lighter'; // light adds up, so black adds nothing
    pen.globalAlpha = 0.2 * level;
    pen.fillStyle = beam;
    pen.beginPath();
    pen.moveTo(x, y);
    pen.lineTo(side ? W * 0.02 : W * 0.4, H * 0.95);
    pen.lineTo(side ? W * 0.6 : W * 0.98, H * 0.95);
    pen.fill();
    pen.globalCompositeOperation = 'source-over';
    if (!masts) return;
    // The mast and its lamps
    pen.globalAlpha = 1;
    pen.fillStyle = look.slate;
    pen.fillRect(x - W * 0.004, y, W * 0.008, H * 0.6);
    for (let i = 0; i < 8; i++) {
      const lx = x + ((i % 4) - 1.5) * W * 0.026;
      const ly = y + (i < 4 ? -1 : 1) * H * 0.018;
      pen.globalAlpha = 0.2 + 0.8 * level;
      pen.fillStyle = level > 0.1 ? look.paper : look.slate;
      pen.beginPath();
      pen.arc(lx, ly, W * 0.0095, 0, TAU);
      pen.fill();
    }
    const halo = pen.createRadialGradient(x, y, 0, x, y, W * 0.2);
    halo.addColorStop(0, look.paper);
    halo.addColorStop(1, 'black');
    pen.globalCompositeOperation = 'lighter';
    pen.globalAlpha = 0.45 * level;
    pen.fillStyle = halo;
    pen.fillRect(x - W * 0.2, y - W * 0.2, W * 0.4, W * 0.4);
    pen.globalCompositeOperation = 'source-over';
  });
  pen.globalAlpha = 1;
}

function rays(pen: Pen, W: number, H: number, t: number, since: number, look: Look) {
  const grow = slowDown(part(since, 0, 0.35));
  if (!grow) return;
  pen.save();
  pen.translate(W / 2, H * 0.38);
  pen.rotate(t * 0.35);
  pen.fillStyle = look.accent;
  pen.globalAlpha = 0.17;
  for (let i = 0; i < 12; i++) {
    pen.rotate(TAU / 12);
    pen.beginPath();
    pen.moveTo(0, 0);
    pen.arc(0, 0, W * grow, -0.13, 0.13);
    pen.fill();
  }
  pen.restore();
  // One ring runs out from the blow.
  const ring = part(since, 0, 0.55);
  if (ring < 1) {
    pen.globalAlpha = 1 - ring;
    pen.strokeStyle = look.accent;
    pen.lineWidth = mix(H * 0.07, 1, ring);
    pen.beginPath();
    pen.ellipse(W / 2, H * 0.38, W * 0.75 * slowDown(ring), H * 0.55 * slowDown(ring), 0, 0, TAU);
    pen.stroke();
  }
  pen.globalAlpha = 1;
}

/** Where a letter is, and how it stands. The turning point is a corner, or the middle of its foot. */
interface Pose {
  x?: number;
  y?: number;
  turn?: number;
  size?: number;
  alpha?: number;
  hinge?: 'foot' | 'nail';
}

function word(pen: Pen, W: number, H: number, u: number, t: number, { kind, mood }: Scene, look: Look) {
  const text = { six: 'SIX', four: 'FOUR', wicket: 'OUT' }[kind];
  const happy = mood === 'happy';
  const hit = IMPACT[kind];
  const px = Math.min(H * 0.54, W * (kind === 'four' ? 0.46 : 0.5));
  pen.font = `800 ${px}px ${look.font}`;
  pen.textBaseline = 'alphabetic';
  const widths = [...text].map((letter) => pen.measureText(letter).width * 0.98);
  const total = widths.reduce((sum, w) => sum + w, 0);
  const left = (kind === 'wicket' ? W * 0.36 : W / 2) - total / 2;
  const base = H * 0.58;

  let x = left;
  [...text].forEach((letter, i) => {
    const w = widths[i]!;
    const pose = happy ? glad(i, x + w / 2) : sorry(i, x + w / 2);
    if (pose) {
      const [cx, cy] = pose.hinge === 'nail' ? [x + w * 0.88, base - px * 0.68] : [x + w / 2, base];
      pen.save();
      pen.globalAlpha = pose.alpha ?? 1;
      pen.translate(cx + (pose.x ?? 0), cy + (pose.y ?? 0));
      pen.rotate(pose.turn ?? 0);
      pen.scale(pose.size ?? 1, pose.size ?? 1);
      const [dx, dy] = [x - cx, base - cy];
      // A thick edge gives the letters weight.
      pen.lineJoin = 'round';
      pen.fillStyle = pen.strokeStyle = look.ink;
      pen.lineWidth = 9 * u;
      pen.strokeText(letter, dx, dy + 3 * u);
      pen.fillStyle = happy ? look.accentDeep : look.slate;
      for (let d = 6; d > 0; d -= 1.5) pen.fillText(letter, dx, dy + d * u);
      pen.fillStyle = happy ? look.accent : look.pale;
      pen.fillText(letter, dx, dy);
      pen.restore();
    }
    x += w;
  });

  /** Six and out come down on the picture all at once; four is kicked up letter by letter as the ball runs past. */
  function glad(i: number, middle: number): Pose | null {
    if (kind === 'four') {
      const k = part(t, ballAt(middle / W), ballAt(middle / W) + 0.32);
      if (!k) return null;
      const dance = t > 1.3 ? Math.abs(Math.sin((t - 1.3) * 7 - i * 0.7)) * 7 * u : 0;
      return { y: mix(px * 0.5, 0, overshoot(k)) - dance, size: mix(0.2, 1, overshoot(k)), turn: mix(-0.6, 0, k) };
    }
    const k = part(t, hit - 0.16 + i * 0.05, hit + 0.02 + i * 0.05);
    if (!k) return null;
    const beat = t > hit + 0.3 ? 1 + 0.035 * Math.sin((t - hit) * 13 - i * 0.8) : 1;
    // From in front of the camera into its place, around the middle of the word.
    const size = mix(3.4, 1, speedUp(k)) * beat;
    return { size, x: (middle - (left + total / 2)) * (size - 1), alpha: k, turn: mix(0.35, 0, k) };
  }

  function sorry(i: number, middle: number): Pose | null {
    if (kind === 'four') {
      const there = part(t, 0.16 + i * 0.05, 0.34 + i * 0.05);
      const past = part(t, ballAt(middle / W), ballAt(middle / W) + 0.5);
      const lean = [-0.16, 0.12, -0.09, 0.24][i]!;
      return there ? { alpha: there, y: Math.sin(past * Math.PI) * -16 * u + past * 9 * u, turn: lean * slowDown(past) } : null;
    }
    const from = hit + 0.12 + i * 0.13;
    const k = part(t, from, from + 0.3);
    if (!k) return null;
    const drop = mix(-H * 0.75, 0, speedUp(k));
    const landed = t - from - 0.3;
    const bump = landed > 0 ? -Math.abs(Math.sin(landed * 14)) * 9 * u * Math.exp(-6 * landed) : 0;
    if (kind === 'wicket' && i === 2) {
      // The last letter comes loose and swings from one nail.
      const loose = Math.max(0, landed - 0.15);
      return { y: drop + bump, hinge: 'nail', turn: -0.62 * (1 - Math.exp(-2.6 * loose) * Math.cos(8.5 * loose)) };
    }
    return { y: drop + bump, turn: landed > 0 ? [-0.05, 0.03, 0.09][i]! * slowDown(part(landed, 0, 0.5)) : 0 };
  }
}

function crowd(pen: Pen, W: number, H: number, u: number, t: number, { kind, mood }: Scene, look: Look, lights: [number, number]) {
  const happy = mood === 'happy';
  const hit = IMPACT[kind];
  for (let row = 0; row < 3; row++) {
    const s = (15 + row * 4) * u;
    const y = H * (0.615 + row * 0.06);
    const gap = s * 1.32;
    // The stand they sit in
    pen.fillStyle = look.ink;
    pen.fillRect(-20 * u, y + s * 0.5, W + 40 * u, H * 0.3);
    for (let i = -1; i * gap < W + gap; i++) {
      const id = row * 100 + i;
      const x = (i + (row % 2) / 2) * gap + (chance(id) - 0.5) * 5 * u;
      // A few fans of the other side sit in one corner, and have their own opinion.
      const away = !happy && x > W * 0.8;
      const glad = happy || away;
      const joy = part(t, hit + (glad ? Math.abs(x / W - 0.5) * 0.3 : 0.1) + chance(id + 7) * 0.12, hit + 0.35);
      const jump = glad ? Math.abs(Math.sin(t * (7 + chance(id + 3) * 3) + chance(id) * TAU)) * s * (away ? 0.45 : 0.85) * joy : 0;
      const slump = glad ? 0 : slowDown(part(t, hit + 0.15 + chance(id) * 0.5, hit + 0.8 + chance(id) * 0.5));
      const light = (0.6 + row * 0.2) * (happy ? 1 : 0.5 + 0.6 * (x < W / 2 ? lights[0] : lights[1]));
      const shirt = glad && chance(id + 11) > (away ? 0.4 : 0.62) ? (away ? look.paper : look.accent) : row === 2 || chance(id + 13) > 0.7 ? look.pale : look.slate;
      pen.fillStyle = pen.strokeStyle = lit(shirt, light, look);
      fan(pen, x, y - jump + slump * s * 0.16, s, glad ? joy : 0, slump);
      if (happy && row === 1 && i % 4 === 1) flag(pen, x + s * 0.5, y - jump - s * 0.7, s * 1.5, t + chance(id) * 3, look, joy);
    }
  }
  // Phones and cameras in the stands
  if (happy) {
    pen.fillStyle = look.paper;
    for (let i = 0; i < 26; i++) {
      const spark = part(t, hit + chance(i) * 1.7, hit + chance(i) * 1.7 + 0.13);
      if (spark === 0 || spark === 1) continue;
      pen.globalAlpha = Math.sin(spark * Math.PI);
      star(pen, chance(i + 40) * W, H * (0.6 + chance(i + 80) * 0.18), 8 * u);
    }
  }
  pen.globalAlpha = 1;
}

/** One person from the waist up. `up`: arms from the sides into the air. `head`: hands on the head instead. */
function fan(pen: Pen, x: number, y: number, s: number, up: number, head: number) {
  pen.beginPath();
  pen.arc(x, y + head * s * 0.08, s * 0.27, 0, TAU);
  pen.fill();
  pen.beginPath();
  pen.roundRect(x - s * 0.4, y + s * 0.32, s * 0.8, s * 1.2, s * 0.24);
  pen.fill();
  pen.lineWidth = s * 0.19;
  pen.lineCap = pen.lineJoin = 'round';
  for (const side of [-1, 1]) {
    pen.beginPath();
    pen.moveTo(x + side * s * 0.32, y + s * 0.45);
    if (head > 0.05) {
      pen.lineTo(x + side * s * mix(0.5, 0.58, head), y + s * mix(0.8, 0.02, head));
      pen.lineTo(x + side * s * mix(0.5, 0.13, head), y + s * mix(1.1, -0.24, head));
    } else {
      pen.lineTo(x + side * s * mix(0.52, 0.62, up), y + s * mix(0.8, 0.0, up));
      pen.lineTo(x + side * s * mix(0.5, 0.5, up), y + s * mix(1.1, -0.62, up));
    }
    pen.stroke();
  }
}

function flag(pen: Pen, x: number, y: number, s: number, t: number, look: Look, up: number) {
  if (up < 0.2) return;
  pen.save();
  pen.globalAlpha = 1;
  pen.translate(x, y);
  pen.rotate(Math.sin(t * 6) * 0.3);
  pen.fillStyle = look.pale;
  pen.fillRect(-s * 0.03, -s * 1.1, s * 0.06, s * 1.3);
  pen.fillStyle = look.accent;
  pen.beginPath();
  pen.moveTo(0, -s * 1.1);
  for (let i = 0; i <= 8; i++) pen.lineTo((s * i) / 8, -s * 1.1 + Math.sin(i * 0.9 - t * 12) * s * 0.07 * (i / 8));
  for (let i = 8; i >= 0; i--) pen.lineTo((s * i) / 8, -s * 0.5 + Math.sin(i * 0.9 - t * 12) * s * 0.07 * (i / 8));
  pen.fill();
  pen.restore();
}

function star(pen: Pen, x: number, y: number, r: number) {
  pen.beginPath();
  for (let i = 0; i < 8; i++) {
    const far = i % 2 ? r * 0.16 : r;
    pen.lineTo(x + Math.cos((i * TAU) / 8) * far, y + Math.sin((i * TAU) / 8) * far);
  }
  pen.fill();
}

/** The lit advertising boards along the rope. */
function boards(pen: Pen, W: number, H: number, u: number, t: number, { kind, mood }: Scene, look: Look, lights: [number, number]) {
  const happy = mood === 'happy';
  const [top, tall] = [H * 0.795, H * 0.07];
  pen.fillStyle = look.ink;
  pen.fillRect(-20 * u, top, W + 40 * u, tall);
  const since = t - IMPACT[kind];
  const text = { six: '6', four: '4', wicket: 'W' }[kind];
  pen.font = `800 ${tall * 0.86}px ${look.font}`;
  pen.textBaseline = 'middle';
  const step = 26 * u;
  const slide = happy ? (t * 70 * u) % step : 0;
  for (let x = -step; x < W + step; x += step) {
    const at = x + slide;
    // After a four the light runs along the boards from where the ball hit them.
    const wave = kind === 'four' && happy && since > 0 ? clamp(1 - Math.abs(W * 0.94 - at - since * W * 1.5) / (W * 0.16)) : 0;
    if (wave) {
      pen.globalAlpha = wave;
      pen.fillStyle = look.accent;
      pen.fillRect(at - step * 0.25, top, step, tall);
    }
    pen.globalAlpha = happy ? 0.95 : 0.12 + 0.5 * (x < W / 2 ? lights[0] : lights[1]);
    pen.fillStyle = wave > 0.5 ? look.ink : happy ? look.accent : look.pale;
    pen.fillText(text, at, top + tall * 0.54);
  }
  pen.globalAlpha = 1;
}

function turf(pen: Pen, W: number, H: number, look: Look, happy: boolean, lights: [number, number]) {
  const top = H * 0.865;
  pen.fillStyle = look.ink;
  pen.fillRect(-20, top, W + 40, H);
  pen.fillStyle = look.accentDeep;
  const light = happy ? 1 : 0.3 + 0.35 * (lights[0] + lights[1]);
  for (let i = 0; i < 12; i++) {
    pen.globalAlpha = (i % 2 ? 0.72 : 0.56) * light;
    pen.beginPath();
    pen.moveTo(W * (i / 12), top);
    pen.lineTo(W * ((i + 1) / 12), top);
    pen.lineTo(W * (0.5 + ((i + 1) / 12 - 0.5) * 1.6), H + 20);
    pen.lineTo(W * (0.5 + (i / 12 - 0.5) * 1.6), H + 20);
    pen.fill();
  }
  pen.globalAlpha = 1;
}

function ball(pen: Pen, x: number, y: number, r: number, turn: number, look: Look) {
  pen.save();
  pen.translate(x, y);
  pen.rotate(turn);
  pen.fillStyle = look.paper;
  pen.strokeStyle = look.ink;
  pen.lineWidth = r * 0.13;
  pen.beginPath();
  pen.arc(0, 0, r, 0, TAU);
  pen.fill();
  pen.stroke();
  pen.setLineDash([r * 0.16, r * 0.13]);
  for (const side of [-1, 1]) {
    pen.beginPath();
    pen.arc(side * r * 1.75, 0, r * 1.6, side > 0 ? Math.PI - 0.58 : -0.58, side > 0 ? Math.PI + 0.58 : 0.58);
    pen.stroke();
  }
  pen.restore();
}

/** Six. For us it comes over our heads; for them it only gets smaller. */
function flight(pen: Pen, W: number, H: number, u: number, t: number, happy: boolean, look: Look) {
  const [start, end] = [0.16, happy ? 1.05 : 1.25];
  const at = (k: number) => ({
    x: W * mix(0.1, happy ? 0.95 : 0.74, k),
    y: H * (0.92 - Math.sin(k * Math.PI * (happy ? 0.62 : 0.56)) * (happy ? 1.02 : 0.86)),
    r: happy ? u * mix(6, 40, k ** 1.6) : u * mix(12, 2.5, slowDown(k)),
  });
  const k = part(t, start, end);
  if (!k || k === 1) return;
  for (let i = 16; i > 0; i--) {
    const then = k - i * 0.018;
    if (then < 0) continue;
    const { x, y, r } = at(then);
    pen.globalAlpha = (1 - i / 17) * (happy ? 0.5 : 0.25);
    pen.fillStyle = happy ? look.accent : look.pale;
    pen.beginPath();
    pen.arc(x, y, r * (1 - i / 22), 0, TAU);
    pen.fill();
  }
  pen.globalAlpha = 1;
  const { x, y, r } = at(k);
  ball(pen, x, y, r, t * 14, look);
}

/** Four: when the ball has run this part of the way to the rope. */
const ballAt = (across: number) => 0.2 + 0.75 * clamp(across / 0.93);

function race(pen: Pen, W: number, H: number, u: number, t: number, happy: boolean, look: Look) {
  const k = part(t, 0.2, IMPACT.four);
  const since = t - IMPACT.four;
  const ground = H * 0.905;
  const at = (k: number) => ({ x: W * mix(-0.08, 0.93, k), y: ground - Math.abs(Math.sin(k * 11)) * 15 * u * (1 - k) });
  // Grass thrown up on the way
  pen.fillStyle = look.accentDeep;
  for (let i = 0; i < 30; i++) {
    const age = t - (0.22 + (i / 30) * 0.72);
    if (age < 0 || age > 0.5) continue;
    pen.globalAlpha = 1 - age / 0.5;
    const x = at(i / 30).x - (30 + chance(i) * 60) * u * age;
    const y = ground - (110 + chance(i + 9) * 130) * u * age + 420 * u * age * age;
    pen.fillRect(x, y, 3.5 * u, 6 * u);
  }
  pen.globalAlpha = 1;
  if (!k) return;
  if (k < 1) {
    for (let i = 1; i < 9; i++) {
      const then = at(Math.max(0, k - i * 0.022));
      pen.globalAlpha = 0.4 * (1 - i / 9);
      pen.fillStyle = happy ? look.accent : look.pale;
      pen.beginPath();
      pen.arc(then.x, then.y, (13 - i) * u, 0, TAU);
      pen.fill();
    }
    pen.globalAlpha = 1;
  }
  // It bounces back a little from the boards, and lies still.
  const back = slowDown(part(since, 0, 0.7));
  const { x, y } = at(k);
  ball(pen, x - back * 34 * u, y - Math.abs(Math.sin(back * 7)) * 12 * u * (1 - back), 13 * u, t < IMPACT.four ? t * 22 : IMPACT.four * 22 - back * 3, look);
}

function stumps(pen: Pen, W: number, H: number, u: number, t: number, happy: boolean, look: Look) {
  const hit = IMPACT.wicket;
  const [foot, tall, thick] = [H * 0.93, H * 0.46, 11 * u];
  const middle = W * 0.8;
  // Bad news happens at half speed.
  const since = Math.max(0, t - hit - (happy ? 0.05 : 0)) * (happy ? 1 : 0.5);
  const wood = happy ? look.paper : look.pale;

  const coming = part(t, 0.12, hit);
  if (coming > 0 && since < 0.5) {
    const x = since ? middle - 60 * u * since : W * mix(-0.1, 0.75, coming);
    const y = since ? H * 0.68 + 700 * u * since ** 2 : H * mix(0.5, 0.68, coming);
    for (let i = 1; i < 12 && !since; i++) {
      pen.globalAlpha = 0.4 * (1 - i / 12);
      pen.fillStyle = happy ? look.accent : look.pale;
      pen.beginPath();
      pen.arc(x - i * 13 * u, y - i * 2.4 * u, 13 * u * (1 - i / 15), 0, TAU);
      pen.fill();
    }
    pen.globalAlpha = 1;
    ball(pen, x, y, 14 * u, t * 18, look);
  }

  const stick = (x: number, y: number, long: number, turn: number, colour: string) => {
    pen.save();
    pen.translate(x, y);
    pen.rotate(turn);
    pen.fillStyle = look.ink;
    pen.beginPath();
    pen.roundRect(-thick / 2 - 2 * u, -long - 2 * u, thick + 4 * u, long + 4 * u, 4 * u);
    pen.fill();
    pen.fillStyle = colour;
    pen.beginPath();
    pen.roundRect(-thick / 2, -long, thick, long, 3 * u);
    pen.fill();
    pen.restore();
  };
  [-1, 0, 1].forEach((i) => {
    const x = middle + i * 25 * u;
    if (!since) return stick(x, foot, tall, 0, wood);
    // The foot stays in the ground and leans; the rest breaks off and flies.
    const lean = slowDown(part(since, 0, 0.35)) * (0.2 + (i + 1) * 0.16);
    stick(x, foot, tall * 0.42, lean, wood);
    const [vx, vy] = [(70 + (i + 1) * 75) * u, -(330 + (1 - Math.abs(i)) * 130) * u];
    stick(x + vx * since, foot - tall * 0.44 + vy * since + 620 * u * since ** 2, tall * 0.55, (3 + i * 2.4) * since, wood);
  });
  // The bails are lit, as in the real thing.
  [-1, 1].forEach((side) => {
    const [vx, vy] = [side * 120 * u - 20 * u, -430 * u];
    for (let echo = since ? 6 : 0; echo >= 0; echo--) {
      const then = Math.max(0, since - echo * 0.022);
      pen.save();
      pen.globalAlpha = echo ? 0.3 * (1 - echo / 7) : 1;
      pen.translate(middle + side * 12.5 * u + vx * then, foot - tall - 5 * u + vy * then + 560 * u * then ** 2);
      pen.rotate(side * 11 * then);
      pen.fillStyle = happy ? look.accent : look.pale;
      pen.beginPath();
      pen.roundRect(-12 * u, -3.5 * u, 24 * u, 7 * u, 3 * u);
      pen.fill();
      pen.restore();
    }
  });
  if (since > 0 && since < 0.7) {
    pen.fillStyle = wood;
    pen.globalAlpha = 1 - since / 0.7;
    for (let i = 0; i < 22; i++) {
      const [a, v] = [chance(i) * TAU, (120 + chance(i + 5) * 260) * u];
      pen.fillRect(middle + Math.cos(a) * v * since, H * 0.62 + Math.sin(a) * v * since + 380 * u * since ** 2, 5 * u, 2.5 * u);
    }
  }
  pen.globalAlpha = 1;
}

function rain(pen: Pen, W: number, H: number, u: number, t: number, look: Look) {
  const heavy = part(t, 0.7, 1.3);
  pen.strokeStyle = look.pale;
  pen.lineWidth = 1.4 * u;
  for (let i = 0; i < 60 * heavy; i++) {
    const fall = (t * (1.5 + chance(i) * 0.6) + chance(i + 30)) % 1;
    const x = chance(i + 60) * W * 1.15 - fall * 26 * u;
    pen.globalAlpha = 0.15 + chance(i + 90) * 0.35;
    pen.beginPath();
    pen.moveTo(x, fall * H);
    pen.lineTo(x - 4 * u, fall * H + 17 * u);
    pen.stroke();
    if (fall > 0.93) {
      pen.beginPath();
      pen.ellipse(x - 5 * u, H * (0.9 + chance(i) * 0.09), 7 * u * ((fall - 0.93) / 0.07), 2 * u, 0, 0, TAU);
      pen.stroke();
    }
  }
  pen.globalAlpha = 1;
}

/** Paper from two cannons at the foot of the scoreboard (`from`), falling over the whole page. */
export function drawPaper(pen: Pen, W: number, H: number, from: number, t: number, ends: number, look: Look) {
  const wide = Math.min(W, 1100);
  const colours = [look.accent, look.accentDeep, look.paper, look.accent, look.pale, look.accentDeep, look.accent, look.ink];
  for (let i = 0; i < 90; i++) {
    const age = t - chance(i + 4) * 0.12;
    if (age <= 0) continue;
    const side = i % 2 ? 1 : -1;
    const drag = 2.1 + chance(i) * 1.1;
    const slowed = (1 - Math.exp(-drag * age)) / drag;
    const vx = -side * wide * (0.25 + chance(i + 1) * 1.55);
    const vy = -(650 + chance(i + 2) * 900);
    const x = (side > 0 ? W : 0) + vx * slowed + Math.sin(age * 5 + i) * 9;
    const y = from + vy * slowed + (470 / drag) * (age - slowed);
    pen.save();
    pen.globalAlpha = part(t, ends, ends - 0.45);
    pen.translate(x, y);
    pen.rotate(age * (3 + chance(i + 6) * 6) * side);
    pen.scale(1, Math.cos(age * (8 + chance(i + 7) * 7))); // turning over as it falls
    pen.fillStyle = colours[i % colours.length]!;
    pen.fillRect(-4 - chance(i + 8) * 3, -7, 8 + chance(i + 8) * 5, 13);
    pen.restore();
  }
}
