import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { MomentBand } from '../src/Moment.tsx';
import { momentOf } from '../src/moments.ts';
import { drawShow, showLasts } from '../src/squad.ts';
import { drawStadium, drawStands, IMPACT, type Scene } from '../src/stadium.ts';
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
  const look = { ink: 'ink', paper: 'paper', accent: 'accent', accentDeep: 'deep', slate: 'slate', pale: 'pale', font: 'sans-serif', skins: ['a', 'b', 'c'], hairs: ['d', 'e', 'f'] };
  // A small phone, a phone, a phone on its side, a computer; at the top of the page and scrolled down.
  for (const [width, height, bottom] of [[320, 568, 400], [390, 844, 406], [390, 844, -300], [844, 390, 406], [1280, 800, 408], [0, 0, 0]] as const) {
    const board = { left: 0, right: width / 2, top: bottom - 350, bottom };
    for (const scene of SCENES) {
      for (let t = 0; t < showLasts(scene) + 0.1; t += 0.07) {
        const pen = strictPen();
        drawStadium(pen.context, Math.min(width, 544), 298, t, scene, look);
        drawStands(pen.context, Math.min(width, 544), 350, t, Math.sin(t) ** 2, look);
        drawShow(pen.context, width, height, t, scene, board, look);
        expect(pen.open()).toBe(0);
      }
    }
  }
});

it('lets the squad dance in front of the scoreboard, and keeps the night off it', () => {
  const look = { ink: 'ink', paper: 'paper', accent: 'accent', accentDeep: 'deep', slate: 'slate', pale: 'pale', font: 'sans-serif', skins: ['a', 'b', 'c'], hairs: ['d', 'e', 'f'] };
  const board = { left: 0, right: 390, top: 56, bottom: 406 };
  for (const scene of SCENES) {
    for (const t of [1, 2.6]) {
      const pen = strictPen();
      drawShow(pen.context, 390, 844, t, scene, board, look);
      // The scoreboard is wiped clean before the first of them is drawn, and never after that.
      expect(pen.wiped()).toEqual([[0, 0, 390, 844, 'before'], [0, 56, 390, 350, 'before']]);
    }
  }
});

/** Refuses what a real canvas refuses, or would silently not draw. It is asked a million times, so it checks by hand. */
function strictPen() {
  let open = 0;
  let squad = false;
  const wiped: unknown[][] = [];
  const need = (ok: boolean, name: string, value: unknown) => {
    if (!ok) throw new Error(`${name}: ${String(value)}`);
  };
  const methods: Record<string, (...args: number[]) => unknown> = {
    save: () => open++,
    restore: () => open--,
    measureText: () => ({ width: 60 }),
    createLinearGradient: () => ({ addColorStop() {} }),
    createRadialGradient: () => ({ addColorStop() {} }),
    arc: (_x, _y, radius) => need(radius! >= 0, 'radius', radius),
    ellipse: (_x, _y, rx, ry) => {
      squad = true; // the shadow under the first of them
      need(rx! >= 0 && ry! >= 0, 'radius', [rx, ry]);
    },
    clearRect: (...where) => wiped.push([...where, squad ? 'after' : 'before']),
  };
  const context = new Proxy({} as Record<string, unknown>, {
    get:
      (_, name: string) =>
      (...args: number[]) => {
        for (const arg of args) need(typeof arg !== 'number' || Number.isFinite(arg), name, args);
        return methods[name]?.(...args);
      },
    set: (_, name: string, value) => {
      if (name === 'globalAlpha') need(value >= 0 && value <= 1, name, value);
      if (name === 'lineWidth') need(value > 0 || value === 0, name, value);
      if (typeof value === 'string') need(!/undefined|NaN/.test(value), name, value);
      return true;
    },
  });
  return { context: context as unknown as CanvasRenderingContext2D, open: () => open, wiped: () => wiped };
}

afterEach(() => vi.unstubAllGlobals());

it('lets the crowd roar at good news and groan at bad news, but only when it may', async () => {
  const started: { sound: string; at: number; loop: boolean }[] = [];
  let stopped = 0;
  const stored = new Map<string, string>();
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
  vi.stubGlobal('Element', class {});
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) });
  vi.stubGlobal('fetch', async (path: string) => {
    const bytes = readFileSync(`web/public${path}`); // fails if the recording is not there
    return { ok: bytes.length > 10_000, arrayBuffer: async () => path };
  });
  let touched = false;
  class Source {
    buffer = '';
    loop = false;
    connect() {}
    start(at: number) {
      started.push({ sound: this.buffer.replace(/^.crowd.(.*).mp3$/, '$1'), at, loop: this.loop });
    }
    stop() {
      stopped++;
    }
  }
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      currentTime = 100;
      onstatechange = () => {};
      resume = async () => {
        if (!touched) return;
        this.state = 'running';
        this.onstatechange();
      };
      decodeAudioData = async (path: string) => path;
      createGain = () => ({ gain: { value: 1, setTargetAtTime() {} }, connect() {} });
      createBufferSource = () => new Source();
    },
  );
  const { hold, react, sit, toggle } = await import('../src/crowd.ts');
  const settle = () => new Promise((done) => setTimeout(done, 5));
  const heard = async (scene?: Scene) => {
    if (scene) react(scene);
    await settle();
    return started.splice(0);
  };
  const touch = () => page.dispatchEvent(new Event('click'));
  const turn = (hidden: boolean) => {
    page.hidden = hidden;
    page.dispatchEvent(new Event('visibilitychange'));
  };
  const HUM = [{ sound: 'hum', at: 0, loop: true }];

  const leave = sit(() => {});
  expect(await heard({ kind: 'six', mood: 'happy' })).toEqual([]); // nobody has touched the page yet
  touched = true;
  touch();
  expect(await heard()).toEqual(HUM);
  touch();
  turn(false);
  expect(await heard()).toEqual([]); // one hum is enough

  const cheers = new Set<string>();
  const groans = new Set<string>();
  for (const scene of SCENES) {
    const sounds = await heard(scene);
    for (const { at } of sounds) expect(at).toBeCloseTo(100 + IMPACT[scene.kind]);
    const [crowd, ...more] = sounds.map(({ sound }) => sound);
    expect(more).toEqual(scene.mood === 'happy' ? ['drums'] : []);
    (scene.mood === 'happy' ? cheers : groans).add(crowd!);
  }
  expect([cheers.size, groans.size]).toEqual([3, 2]);
  expect([...cheers].filter((sound) => groans.has(sound))).toEqual([]);

  stopped = 0;
  turn(true);
  expect(stopped).toBeGreaterThan(0);
  expect(await heard()).toEqual([]);
  turn(false);
  expect(await heard()).toEqual(HUM);

  toggle();
  touch(); // another touch does not undo that
  expect(await heard({ kind: 'six', mood: 'happy' })).toEqual([]);
  expect(stored.get('krikbuzz.sound')).toBe('off');
  toggle();
  expect(await heard()).toEqual(HUM);
  expect(await heard({ kind: 'six', mood: 'happy' })).toHaveLength(2);

  // A fan speaks into the microphone, and then hears the answer: silence until both are done.
  stopped = 0;
  const [microphone, answer] = [hold(), hold()];
  expect(stopped).toBeGreaterThan(0);
  expect(await heard({ kind: 'six', mood: 'happy' })).toEqual([]);
  microphone();
  microphone(); // twice counts once
  expect(await heard({ kind: 'six', mood: 'happy' })).toEqual([]);
  answer();
  expect(await heard()).toEqual(HUM);
  expect(await heard({ kind: 'six', mood: 'happy' })).toHaveLength(2);

  stopped = 0;
  leave();
  expect(stopped).toBeGreaterThan(0);
});
