import { chance, clamp, lit, mix, overshoot, part, slowDown, TAU, thin, type Look, type Pen } from './drawing.ts';
import { drawPaper, IMPACT, type Scene } from './stadium.ts';

/**
 * The view from a seat in the stands, over the whole screen: fans in the row in front, and the
 * cheer squad behind them. One can look through all of it. As in stadium.ts, every picture is
 * worked out from the time alone.
 */

/** How long the stadium covers the scoreboard, in seconds: shorter than the wait for the next ball. */
export const BAND = 2.45;

/** One count of the dance, which is one beat of public/crowd/drums.mp3 (140 a minute). */
const COUNT = 60 / 140;
const COUNTS = 8;

/** How long the view stays, in seconds. */
export const showLasts = ({ kind, mood }: Scene) => IMPACT[kind] + (mood === 'happy' ? COUNTS * COUNT + 0.35 : 2.6);

/** What stays free: the scoreboard, and while the stadium covers that, only the strip with the news and the score. */
export interface Board {
  left: number;
  right: number;
  top: number;
  bottom: number;
  strip: number;
}

export function drawShow(pen: Pen, W: number, H: number, t: number, scene: Scene, board: Board, look: Look) {
  if (!W || !H) return; // a window without a size
  const happy = scene.mood === 'happy';
  const hit = IMPACT[scene.kind];
  const lasts = showLasts(scene);

  pen.clearRect(0, 0, W, H);
  // Night falls over the page.
  const night = pen.createLinearGradient(0, 0, 0, H);
  night.addColorStop(0, thin(look.ink, happy ? 0.74 : 0.78));
  night.addColorStop(1, thin(look.ink, happy ? 0.94 : 0.95));
  pen.fillStyle = night;
  pen.fillRect(0, 0, W, H);
  if (happy) beams(pen, W, H, t, look);

  // The scoreboard has its own lights.
  pen.clearRect(board.left, board.top, board.right - board.left, board.bottom - board.top);

  const places = formation(W, H, board.bottom);
  places.forEach((place, i) => {
    const late = 0.05 + Math.abs(place.x / W - 0.5) * 0.25;
    const come = overshoot(part(t, hit + late - 0.12, hit + late + 0.22));
    const beat = (t - hit - Math.abs(place.x / W - 0.5) * 0.12) / COUNT;
    const pose = happy ? dance(beat, i % 2 === 1) : gloom(t, i);
    cheerleader(pen, place.x, mix(H + place.size * 0.4, place.y, happy ? come : slowDown(part(t, 0.1 + i * 0.06, 0.6 + i * 0.06))), place.size, pose, t, i, look);
  });
  frontRow(pen, W, H, t, hit, happy, look);
  if (!happy) rain(pen, W, H, t, look);

  if (happy) drawPaper(pen, W, H, Math.max(H * 0.3, board.bottom), t - hit, lasts - hit, look);
  const free = mix(board.strip, board.top, part(t, BAND - 0.25, BAND));
  pen.clearRect(board.left, free, board.right - board.left, board.bottom - free);
}

interface Place {
  x: number;
  y: number;
  size: number;
}

/** Who stands where, the furthest first. On a phone one girl leads and fills the screen; a wide screen has a line. */
function formation(W: number, H: number, under: number): Place[] {
  const ground = H - Math.min(H * 0.05, 46);
  // Their faces stay under the scoreboard, and only the pom-poms fly over it. Once it is scrolled away they take all the room.
  const room = Math.min(ground - Math.min(under, H * 0.5), H * 0.8);
  if (W < 700) {
    const size = Math.min(room * 0.96, W * 1.14);
    const back = [-1, 1].map((side): Place => ({ x: W * (0.5 + side * 0.34), y: ground - size * 0.09, size: size * 0.8 }));
    return [...back, { x: W / 2, y: ground, size }];
  }
  const size = Math.min(room * 0.96, 460);
  const many = Math.max(3, Math.floor(W / (size * 0.62))) | 1;
  return Array.from({ length: many }, (_, i): Place => {
    const front = i % 2 === 0;
    return { x: ((i + 0.5) / many) * W, y: ground - (front ? 0 : size * 0.09), size: front ? size : size * 0.86 };
  }).sort((a, b) => a.size - b.size);
}

/** Angles in turns of a half circle: 0 hangs down, 0.5 points to the side, 1 points up. The second joint adds to the first. */
interface Pose {
  arms: [Arm, Arm];
  /** Legs: how far out, and how much the knee gives. */
  legs: [Arm, Arm];
  /** Feet above the ground, in parts of the height. */
  air: number;
  lean: number;
  tilt: number;
  /** 1 smiles, 0 does not. */
  smile: number;
}
type Arm = [number, number];

const pose = (left: Arm, right: Arm, legs: [Arm, Arm], lean = 0, air = 0): Pose => ({ arms: [left, right], legs, air, lean, tilt: lean * -0.6, smile: 1 });
const STAND: [Arm, Arm] = [[0.05, 0], [0.05, 0]];
const WIDE: [Arm, Arm] = [[0.13, -0.05], [0.13, -0.05]];
const DEEP: [Arm, Arm] = [[0.2, -0.24], [0.2, -0.24]];
const STEP: [Arm, Arm] = [[0.06, 0], [0.24, -0.1]];
const HIP: Arm = [0.3, -0.62];
const CHEST: Arm = [0.16, -0.86];

/** Eight counts: V, clap, punch, punch, wings, clap, star jump, V. */
const ROUTINE: Pose[] = [
  pose([0.8, 0.02], [0.8, 0.02], WIDE),
  pose(CHEST, CHEST, DEEP),
  pose(HIP, [0.94, 0.03], STEP, 0.05),
  pose([0.94, 0.03], HIP, [STEP[1], STEP[0]], -0.05),
  pose([0.52, 0], [0.52, 0], WIDE),
  pose(CHEST, CHEST, DEEP),
  pose([0.78, 0], [0.78, 0], [[0.27, -0.04], [0.27, -0.04]], 0, 0.17),
  pose([0.86, 0.02], [0.86, 0.02], WIDE),
];

const blend = (a: Pose, b: Pose, k: number): Pose => {
  const two = (p: Arm, q: Arm): Arm => [mix(p[0], q[0], k), mix(p[1], q[1], k)];
  return {
    arms: [two(a.arms[0], b.arms[0]), two(a.arms[1], b.arms[1])],
    legs: [two(a.legs[0], b.legs[0]), two(a.legs[1], b.legs[1])],
    air: Math.max(0, mix(a.air, b.air, k)),
    lean: mix(a.lean, b.lean, k),
    tilt: mix(a.tilt, b.tilt, k),
    smile: 1,
  };
};

const turned = (p: Pose): Pose => ({ ...p, arms: [p.arms[1], p.arms[0]], legs: [p.legs[1], p.legs[0]], lean: -p.lean, tilt: -p.tilt });

function dance(beat: number, mirrored: boolean): Pose {
  const count = Math.max(0, beat);
  const step = Math.floor(count);
  const from = step === 0 ? pose(CHEST, CHEST, DEEP) : ROUTINE[(step - 1) % COUNTS]!;
  // Quickly into the next figure, and then hold it: that is what makes it look sharp.
  const now = blend(from, ROUTINE[step % COUNTS]!, overshoot(part(count - step, 0, 0.55)));
  now.tilt += Math.sin(count * Math.PI) * 0.04;
  return mirrored ? turned(now) : now;
}

/** Bad news: pom-poms down, heads down. */
function gloom(t: number, i: number): Pose {
  const sag = slowDown(part(t, 0.5 + i * 0.08, 1.3 + i * 0.08));
  const sway = Math.sin(t * 1.6 + i) * 0.012;
  return { arms: [[mix(0.3, 0.09, sag), mix(-0.5, 0.02, sag)], [mix(0.3, 0.09, sag), mix(-0.5, 0.02, sag)]], legs: STAND, air: 0, lean: sway, tilt: sag * (i % 2 ? -0.16 : 0.16) + sway, smile: 1 - sag };
}

/** `s` is her height, (x, y) where she stands. Drawn twice: first a dark edge around all of it, then the colours. */
function cheerleader(pen: Pen, x: number, y: number, s: number, p: Pose, t: number, i: number, look: Look) {
  const skin = look.skins[[1, 0, 2, 1, 2, 0, 1][i % 7]!]!;
  const hair = look.hairs[[0, 1, 2, 2, 0, 1, 0][i % 7]!]!;
  const at = (from: readonly [number, number], angle: number, long: number, side: number): [number, number] => [
    from[0] + Math.sin(angle * Math.PI) * long * side,
    from[1] + Math.cos(angle * Math.PI) * long,
  ];
  // Legs first: the hips hang where the lower foot touches the ground.
  const legs = [-1, 1].map((side, n) => {
    const [out, bend] = p.legs[n]!;
    const hip = [side * 0.042, 0] as const;
    const knee = at(hip, out, 0.235, side);
    return { side, hip, knee, foot: at(knee, out + bend, 0.235, side) };
  });
  const hips = -Math.max(...legs.map(({ foot }) => foot[1])) - 0.025 - p.air;

  pen.save();
  pen.translate(x, y);
  pen.scale(s, s);
  // The shadow stays on the ground and shrinks when she jumps.
  pen.fillStyle = thin(look.ink, 0.4);
  pen.beginPath();
  pen.ellipse(0, 0, 0.2 - p.air * 0.5, 0.022, 0, 0, TAU);
  pen.fill();
  pen.translate(0, hips);
  pen.lineCap = pen.lineJoin = 'round';

  for (const edge of [0.016, 0]) {
    const colour = (own: string) => (pen.fillStyle = pen.strokeStyle = edge ? look.ink : own);
    const line = (width: number, own: string, ...points: (readonly [number, number])[]) => {
      colour(own);
      pen.lineWidth = width + edge;
      pen.beginPath();
      points.forEach(([px, py]) => pen.lineTo(px, py));
      pen.stroke();
    };
    const shape = (own: string, path: () => void) => {
      colour(own);
      pen.lineWidth = Math.max(edge, 0.002);
      pen.beginPath();
      path();
      pen.closePath();
      pen.stroke();
      pen.fill();
    };

    for (const { hip, knee, foot, side } of legs) {
      line(0.066, look.accentDeep, hip, knee);
      line(0.05, look.accentDeep, knee, foot);
      line(0.042, look.paper, foot, [foot[0] + side * 0.028, foot[1] + 0.006]);
    }

    pen.save();
    pen.rotate(p.lean * Math.PI);
    ponytail(edge);
    // The skirt swings after the hips, and lifts in the air.
    const flare = 0.135 + p.air * 0.16 + Math.abs(Math.sin(t * 9 + i)) * 0.008 * p.smile;
    const hem = 0.15 - p.air * 0.12;
    shape(look.accent, () => {
      pen.moveTo(-0.066, -0.05);
      pen.lineTo(0.066, -0.05);
      for (let n = 0; n <= 10; n++) pen.lineTo(mix(flare, -flare, n / 10), hem + (n % 2 ? 0.012 : 0) - ((n / 5 - 1) ** 2) * 0.02);
    });
    if (!edge) {
      // Pleats
      for (let n = 1; n < 10; n += 2) {
        pen.fillStyle = look.accentDeep;
        pen.beginPath();
        pen.moveTo(mix(0.06, -0.06, n / 10), -0.035);
        pen.lineTo(mix(flare, -flare, (n - 0.35) / 10), hem - 0.004);
        pen.lineTo(mix(flare, -flare, (n + 0.35) / 10), hem - 0.004);
        pen.fill();
      }
    }
    // The top, with long sleeves
    shape(look.paper, () => {
      pen.moveTo(-0.066, -0.04);
      pen.quadraticCurveTo(-0.058, -0.14, -0.09, -0.27);
      pen.quadraticCurveTo(-0.06, -0.3, 0, -0.3);
      pen.quadraticCurveTo(0.06, -0.3, 0.09, -0.27);
      pen.quadraticCurveTo(0.058, -0.14, 0.066, -0.04);
    });
    if (!edge) {
      line(0.03, look.accent, [-0.074, -0.225], [0, -0.155], [0.074, -0.225]);
      line(0.022, look.accent, [-0.058, -0.05], [0.058, -0.05]);
    }

    // Head
    pen.save();
    pen.translate(0, -0.3);
    pen.rotate(p.tilt * Math.PI * 0.6);
    line(0.042, skin, [0, 0.01], [0, -0.04]);
    shape(hair, () => pen.ellipse(0, -0.1, 0.074, 0.078, 0, 0, TAU));
    shape(skin, () => pen.ellipse(0, -0.088, 0.058, 0.066, 0, 0, TAU));
    if (!edge) face();
    pen.restore();

    // Arms, and what they are here for
    p.arms.forEach(([out, bend], n) => {
      const side = n ? 1 : -1;
      const shoulder = [side * 0.082, -0.262] as const;
      const elbow = at(shoulder, out, 0.15, side);
      const hand = at(elbow, out + bend, 0.14, side);
      line(0.05, look.paper, shoulder, elbow, hand);
      pompom(hand, n, edge);
    });
    pen.restore();
  }
  pen.restore();

  function ponytail(edge: number) {
    const swing = Math.sin(t * 7.3 + i * 2) * 0.05 * (0.3 + p.smile);
    pen.strokeStyle = edge ? look.ink : hair;
    for (const side of i % 3 === 1 ? [-1, 1] : [i % 2 ? -1 : 1]) {
      pen.lineWidth = 0.046 + edge;
      pen.beginPath();
      pen.moveTo(side * 0.045, -0.43);
      pen.quadraticCurveTo(side * 0.14 + swing, -0.42 - p.air * 0.3, side * 0.125 + swing * 1.8, -0.27 - p.air * 0.5);
      pen.stroke();
    }
  }

  function face() {
    // Hair over the forehead, and a bow
    pen.fillStyle = hair;
    pen.beginPath();
    pen.moveTo(-0.06, -0.085);
    pen.quadraticCurveTo(-0.05, -0.14, 0.012, -0.135);
    pen.quadraticCurveTo(0.052, -0.13, 0.061, -0.082);
    pen.quadraticCurveTo(0.075, -0.17, 0, -0.176);
    pen.quadraticCurveTo(-0.075, -0.17, -0.06, -0.085);
    pen.fill();
    pen.fillStyle = look.accent;
    for (const side of [-1, 1]) {
      pen.beginPath();
      pen.ellipse(side * 0.026, -0.18, 0.026, 0.014, side * -0.4, 0, TAU);
      pen.fill();
    }
    pen.fillStyle = pen.strokeStyle = look.ink;
    pen.lineWidth = 0.007;
    for (const side of [-1, 1]) {
      pen.beginPath();
      if (p.smile > 0.5) pen.arc(side * 0.023, -0.084, 0.01, Math.PI, TAU); // eyes that laugh
      else pen.arc(side * 0.023, -0.088, 0.01, 0.2, Math.PI - 0.2);
      pen.stroke();
    }
    pen.beginPath();
    if (p.smile > 0.5) {
      pen.arc(0, -0.063, 0.024, 0.15, Math.PI - 0.15);
      pen.closePath();
      pen.fillStyle = look.paper;
      pen.fill();
    } else pen.arc(0, -0.036, 0.014, Math.PI + 0.4, TAU - 0.4);
    pen.stroke();
  }

  function pompom([px, py]: [number, number], n: number, edge: number) {
    const shake = Math.floor(t * 24) * 13 * (p.smile > 0.5 ? 1 : 0);
    const size = 0.094;
    for (const layer of edge ? [0] : [0, 1, 2]) {
      pen.strokeStyle = edge ? look.ink : [look.accentDeep, look.accent, look.paper][layer]!;
      pen.lineWidth = (layer === 2 ? 0.012 : 0.022) + edge;
      pen.beginPath();
      const many = layer === 2 ? 9 : 18;
      for (let k = 0; k < many; k++) {
        const angle = ((k + layer * 0.5) / many) * TAU + chance(k + shake + n * 50) * 0.3;
        const long = size * (1 - layer * 0.2) * (0.78 + 0.3 * chance(k + shake + layer * 31 + n * 77));
        pen.moveTo(px, py);
        // Strands hang a little.
        pen.quadraticCurveTo(px + Math.cos(angle) * long * 0.6, py + Math.sin(angle) * long * 0.6 - 0.01, px + Math.cos(angle) * long, py + Math.sin(angle) * long + 0.012);
      }
      pen.stroke();
    }
  }
}

/** Light from the masts sweeps over the stands. */
function beams(pen: Pen, W: number, H: number, t: number, look: Look) {
  for (let i = 0; i < 4; i++) {
    const x = W * ((i + 0.5) / 4);
    const swing = Math.sin(t * 1.7 + i * 1.9) * 0.32;
    const light = pen.createLinearGradient(x, -20, x + Math.sin(swing) * H, H);
    light.addColorStop(0, thin(i % 2 ? look.accent : look.paper, 0.42));
    light.addColorStop(1, thin(i % 2 ? look.accent : look.paper, 0));
    pen.fillStyle = light;
    pen.beginPath();
    pen.moveTo(x - 6, -20);
    pen.lineTo(x + 6, -20);
    pen.lineTo(x + Math.tan(swing + 0.13) * H, H);
    pen.lineTo(x + Math.tan(swing - 0.13) * H, H);
    pen.fill();
  }
}

/** The people in the row in front of you, from behind. */
function frontRow(pen: Pen, W: number, H: number, t: number, hit: number, happy: boolean, look: Look) {
  const s = Math.min(W / 5.2, 84);
  const gap = s * 1.12;
  const up = part(t, 0, 0.35);
  for (let i = -1; i * gap < W + gap; i++) {
    const id = 500 + i;
    const joy = happy ? part(t, hit + chance(id) * 0.15, hit + 0.2 + chance(id) * 0.2) : 0;
    const grief = happy ? 0 : slowDown(part(t, hit + 0.1 + chance(id) * 0.4, hit + 0.8 + chance(id) * 0.4));
    const x = (i + 0.35 + chance(id) * 0.3) * gap;
    const jump = Math.abs(Math.sin(t * (6.5 + chance(id + 2)) + chance(id) * TAU)) * s * 0.3 * joy;
    const y = H - s * (0.42 + chance(id + 9) * 0.16) + (1 - slowDown(up)) * s * 1.6 - jump + grief * s * 0.12;
    pen.fillStyle = pen.strokeStyle = lit(look.slate, 0.1 + chance(id + 3) * 0.25, look);
    pen.lineCap = pen.lineJoin = 'round';
    pen.beginPath();
    pen.arc(x, y, s * 0.23, 0, TAU);
    pen.fill();
    pen.beginPath();
    pen.roundRect(x - s * 0.42, y + s * 0.3, s * 0.84, s * 1.6, s * 0.24);
    pen.fill();
    pen.lineWidth = s * 0.17;
    const raised = chance(id + 6) > 0.25;
    for (const side of [-1, 1]) {
      const k = raised || side > 0 ? joy : 0;
      pen.beginPath();
      pen.moveTo(x + side * s * 0.34, y + s * 0.44);
      if (grief) {
        pen.lineTo(x + side * s * mix(0.5, 0.54, grief), y + s * mix(0.9, 0.06, grief));
        pen.lineTo(x + side * s * mix(0.5, 0.12, grief), y + s * mix(1.2, -0.16, grief));
      } else {
        pen.lineTo(x + side * s * mix(0.5, 0.56, k), y + s * mix(0.9, 0.05, k));
        pen.lineTo(x + side * s * mix(0.5, 0.42, k), y + s * mix(1.2, -0.56, k));
      }
      pen.stroke();
      // Some of them film it.
      if (side > 0 && k > 0.6 && chance(id + 8) > 0.6) {
        pen.fillStyle = look.paper;
        pen.fillRect(x + s * 0.32, y - s * 0.86, s * 0.2, s * 0.3);
        pen.fillStyle = look.accent;
        pen.fillRect(x + s * 0.345, y - s * 0.83, s * 0.15, s * 0.24);
      }
    }
  }
}

function rain(pen: Pen, W: number, H: number, t: number, look: Look) {
  const heavy = clamp((t - 0.5) / 0.6);
  pen.strokeStyle = look.pale;
  pen.lineWidth = 1.6;
  const many = Math.min(150, (W * H) / 4200) * heavy;
  for (let i = 0; i < many; i++) {
    const fall = (t * (1.1 + chance(i) * 0.5) + chance(i + 30)) % 1;
    const x = chance(i + 60) * W * 1.1 - fall * 40;
    pen.globalAlpha = 0.2 + chance(i + 90) * 0.35;
    pen.beginPath();
    pen.moveTo(x, fall * H);
    pen.lineTo(x - 6, fall * H + 26);
    pen.stroke();
  }
  pen.globalAlpha = 1;
}
