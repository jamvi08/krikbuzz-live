import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { MomentBand } from '../src/Moment.tsx';
import { momentOf } from '../src/moments.ts';
import { drawPaper, drawStadium, IMPACT, type Scene } from '../src/stadium.ts';
import { TeamRow } from '../src/TeamPicker.tsx';
import { NEUTRAL } from '../src/team.ts';
import { playInGo, type Step } from './matches.ts';

/** What counts as a big moment, and for whom it is good news. */

const steps: Required<Step>[] = [];
beforeAll(async () => {
  for await (const step of playInGo()) {
    if (!step.state || step.ball.loop > 2) break;
    steps.push(step as Required<Step>);
  }
}, 60_000);

const plain = (html: string) => html.replace(/<\/span><span[^>]*>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

it('makes good news for one team bad news for the other, in both innings', () => {
  const seen = new Set<string>();
  for (const { match, ball, state } of steps) {
    const [first, second] = match.teams.map(({ id }) => momentOf(match, state, ball, id));
    const watching = momentOf(match, state, ball, NEUTRAL);
    if (!ball.wicket && ball.runsBat !== 4 && ball.runsBat !== 6) {
      expect([first, second, watching], `seq ${ball.seq}`).toEqual([null, null, null]);
      continue;
    }
    expect([first!.mood, second!.mood].sort(), `seq ${ball.seq}`).toEqual(['happy', 'sad']);
    expect(watching!.mood).toBe('happy');

    const batting = match.teams[(ball.loop + ball.innings) % 2 === 0 ? 0 : 1]; // they take turns
    const theirs = momentOf(match, state, ball, batting.id)!;
    expect(theirs.kind).toBe(ball.wicket ? 'wicket' : ball.runsBat === 6 ? 'six' : 'four');
    expect(theirs.mood).toBe(ball.wicket ? 'sad' : 'happy');
    expect(theirs.score).toBe(`${batting.short} ${ball.score.runs}/${ball.score.wickets}`);
    if (ball.wicket) {
      const { runs } = state.innings[ball.innings - 1]!.batters.find(({ name }) => name === ball.wicket!.player)!;
      expect(theirs.text).toMatch(new RegExp(`^We lose \\S+ for ${runs}$`));
    }
    for (const moment of [first!, second!]) {
      const page = plain(renderToStaticMarkup(<MomentBand moment={moment} />));
      expect(page).toContain(moment.text);
      expect(page).toContain(moment.score);
      expect(page).not.toMatch(/undefined|NaN|null/);
    }
    seen.add(`${ball.loop} ${ball.innings} ${theirs.kind}`);
  }
  expect(seen.size).toBe(12); // four, six and wicket, in both innings of two matches
});

it('enjoys everything with a fan whose team is not playing', () => {
  const { match, ball, state } = steps.find(({ ball }) => ball.wicket)!;
  for (const team of [null, 'a team from an older match']) expect(momentOf(match, state, ball, team)!.mood).toBe('happy');
});

it('says which team a fan is with', () => {
  const { match } = steps[0]!;
  const row = (team: string | null) => plain(renderToStaticMarkup(<TeamRow match={match} team={team} onChange={() => {}} />));
  expect(row(match.teams[1].id)).toContain(match.teams[1].name);
  expect(row(NEUTRAL)).toContain('Just watching');
  expect(row(null)).toContain('Pick a team');
});

const SCENES = (['four', 'six', 'wicket'] as const).flatMap((kind) => (['happy', 'sad'] as const).map((mood): Scene => ({ kind, mood })));

it('can draw every moment at any time and on any screen', () => {
  const look = { ink: 'ink', paper: 'paper', accent: 'accent', accentDeep: 'deep', slate: 'slate', pale: 'pale', font: 'sans-serif' };
  for (const scene of SCENES) {
    for (const [width, height] of [[320, 248], [390, 258], [544, 258], [0, 0]] as const) {
      for (let t = 0; t < 2.6; t += 0.05) {
        const pen = strictPen();
        drawStadium(pen.context, width, height, t, scene, look);
        drawPaper(pen.context, width, 700, 366, t - IMPACT[scene.kind], 1.9, look);
        expect(pen.open()).toBe(0);
      }
    }
  }
});

/** Refuses what a real canvas refuses, or would silently not draw. */
function strictPen() {
  let open = 0;
  const methods: Record<string, (...args: number[]) => unknown> = {
    save: () => open++,
    restore: () => open--,
    measureText: () => ({ width: 60 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    arc: (_x, _y, radius) => expect(radius).toBeGreaterThanOrEqual(0),
    ellipse: (_x, _y, rx, ry) => expect(Math.min(rx!, ry!)).toBeGreaterThanOrEqual(0),
  };
  const context = new Proxy({} as Record<string, unknown>, {
    get:
      (_, name: string) =>
      (...args: number[]) => {
        for (const arg of args) if (typeof arg === 'number') expect(arg, name).toSatisfy(Number.isFinite);
        return methods[name]?.(...args);
      },
    set: (_, name: string, value) => {
      if (name === 'globalAlpha') expect(value, name).toSatisfy((alpha: number) => alpha >= 0 && alpha <= 1);
      if (typeof value === 'string') expect(value, name).not.toMatch(/undefined|NaN/);
      return true;
    },
  });
  return { context: context as unknown as CanvasRenderingContext2D, open: () => open };
}

afterEach(() => vi.unstubAllGlobals());

it('lets the crowd roar at good news and groan at bad news, but only when it may', async () => {
  const played: { sound: string; at: number }[] = [];
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  vi.stubGlobal('fetch', async (path: string) => {
    const bytes = readFileSync(`web/public${path}`); // fails if the recording is not there
    return { ok: bytes.length > 10_000, arrayBuffer: async () => path };
  });
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      currentTime = 100;
      resume = async () => void (this.state = 'running');
      decodeAudioData = async (path: string) => path;
      createGain = () => ({ gain: { setTargetAtTime() {} } });
      createBufferSource = () => ({
        buffer: null,
        connect: (to: unknown) => ({ connect: () => to }),
        start(at: number) {
          played.push({ sound: this.buffer!, at });
        },
        stop() {},
      });
    },
  );
  const { react, toggle, wake } = await import('../src/crowd.ts');
  const heard = async (scene: Scene) => {
    react(scene);
    await new Promise((done) => setTimeout(done, 5));
    return played.splice(0);
  };

  expect(await heard({ kind: 'six', mood: 'happy' })).toEqual([]); // nobody has touched the page yet
  wake();
  const sounds = [];
  for (const scene of SCENES) {
    const [first, ...more] = await heard(scene);
    expect(more).toEqual([]);
    expect(first!.at).toBeCloseTo(100 + IMPACT[scene.kind]);
    sounds.push([scene.mood, first!.sound] as const);
  }
  const cheers = new Set(sounds.filter(([mood]) => mood === 'happy').map(([, sound]) => sound));
  const groans = new Set(sounds.filter(([mood]) => mood === 'sad').map(([, sound]) => sound));
  expect([cheers.size, groans.size]).toEqual([3, 2]);
  expect([...cheers].filter((sound) => groans.has(sound))).toEqual([]);

  toggle();
  wake(); // another touch does not undo that
  expect(await heard({ kind: 'six', mood: 'happy' })).toEqual([]);
  expect(stored.get('krikbuzz.sound')).toBe('off');
  toggle();
  expect(await heard({ kind: 'six', mood: 'happy' })).toHaveLength(1);
});
