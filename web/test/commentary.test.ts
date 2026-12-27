import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { record, script, type Book, type Plan } from '../../scripts/record-voices.ts';
import { callOf } from '../src/calls.ts';
import { LANGUAGES, languages, remembered, speaker, type Commentator, type Language } from '../src/commentary.ts';
import { surname } from '../src/scoring.ts';
import { playInGo, type Step } from './matches.ts';

/** The commentators: what they say, how they are recorded, and how they are played. */

const steps: Step[] = [];
beforeAll(async () => {
  for await (const step of playInGo()) {
    steps.push(step);
    if (step.ball.loop > 9) break; // up to here there is a scoreboard after every ball
  }
}, 60_000);

const ids = Object.keys(LANGUAGES) as Language[];
const book = (id: string) => JSON.parse(readFileSync(`voices/lines/${id}.json`, 'utf8')) as Book;

it('has a phrase book for every language, with every player', () => {
  expect(readdirSync('voices/lines').sort()).toEqual(ids.map((id) => `${id}.json`).sort());
  const players = steps[0]!.match.teams.flatMap((team) => team.players.map(({ name }) => surname(name)));
  expect(new Set(players).size).toBe(22); // or two of them would share a recording
  const clips = [...script(book('en')).keys()].sort();
  for (const id of ids) {
    expect(Object.keys(book(id).names), id).toEqual(players);
    expect([...script(book(id)).keys()].sort(), id).toEqual(clips);
  }
});

// A letter of another script looks nearly the same to us, and sounds wrong or not at all.
const SCRIPTS: Record<Language, string> = {
  en: 'Latin', hi: 'Devanagari', mr: 'Devanagari', ta: 'Tamil', te: 'Telugu', bn: 'Bengali', gu: 'Gujarati', kn: 'Kannada', ml: 'Malayalam', pa: 'Gurmukhi',
};
it.each(ids)('writes %s in its own script', (id) => {
  const allowed = new RegExp(`^[\\p{Script=${SCRIPTS[id]}}\\p{Script=Inherited} ,.!।-]+$`, 'u');
  const texts = [...script(book(id)).values()];
  for (const text of texts) {
    expect(text).toMatch(allowed);
    expect(text).toMatch(/[.!।]$/);
    expect(text.length, text).toBeLessThan(50); // the next ball is only seconds away
  }
  expect(new Set(texts).size).toBe(texts.length);
});

it('calls every ball for what it is, with recordings that exist', () => {
  const clips = new Set(script(book('en')).keys());
  const said = new Set<string>();
  for (const { ball, state } of steps) {
    if (!state) continue;
    const inn = state.innings[ball.innings - 1]!;
    const call = callOf(ball, inn);
    for (const clip of call.clips) {
      expect(clips.has(clip), clip).toBe(true);
      said.add(clip);
    }
    const things = call.clips.map((clip) => clip.replace(/-\d$/, ''));
    const by = surname(ball.batter).toLowerCase();
    const boundary = !ball.wicket && { 4: 'four', 6: 'six' }[ball.runsBat];
    if (ball.wicket) expect(things.slice(0, 2)).toEqual([ball.wicket.kind, `out-${surname(ball.wicket.player).toLowerCase()}`]);
    else if (boundary) expect(things.slice(0, 2)).toEqual([boundary, `${boundary}-${by}`]);
    else if (ball.extra) expect(things[0]).toBe(ball.extra === 'legbye' ? 'bye' : ball.extra);
    else expect(things[0]).toBe(['dot', 'one', 'two', 'three'][ball.runsBat]);
    expect(things.includes('innings')).toBe(inn.done);
    expect(call.big).toBe(!!ball.wicket || !!boundary || inn.done);
    expect(things.includes('over')).toBe(!call.big && ball.legal && ball.ball === 6);
  }
  expect(said.size).toBeGreaterThan(80); // nearly all of them are really used
});

const voice = (id: string, ...spoken: Language[]): Commentator => ({ id, name: id, about: '', languages: spoken });

it('starts in the language of the phone, and remembers what the fan chose', () => {
  const stored = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => stored.get(key) ?? null });
  const all = [voice('asha', 'en', 'hi'), voice('ravi', 'hi', 'ta')];
  expect(languages(all)).toEqual(['en', 'hi', 'ta']);
  expect(remembered(all, ['fr-FR', 'ta-IN', 'en'])).toEqual({ language: 'ta', voice: 'ravi' });
  expect(remembered(all, ['fr-FR'])).toEqual({ language: 'en', voice: 'asha' });
  expect(remembered([voice('ravi', 'hi')], ['fr-FR'])).toEqual({ language: 'hi', voice: 'ravi' });
  expect(remembered([], ['hi'])).toBeNull();

  stored.set('krikbuzz.commentary', 'hi ravi');
  expect(remembered(all, ['en'])).toEqual({ language: 'hi', voice: 'ravi' });
  stored.set('krikbuzz.commentary', 'hi gone');
  expect(remembered(all, ['en'])).toEqual({ language: 'hi', voice: 'asha' });
  stored.set('krikbuzz.commentary', 'kn asha'); // nobody speaks it any more
  expect(remembered(all, ['en'])).toEqual({ language: 'en', voice: 'asha' });
  stored.set('krikbuzz.commentary', 'off');
  expect(remembered(all, ['en'])).toBeNull();
  expect(speaker('hi', 'ravi', all)).toEqual({ language: 'hi', voice: 'ravi' });
});

let server: Server | undefined;
let root: string | undefined;
afterEach(() => {
  vi.unstubAllGlobals();
  server?.close();
  if (root) rmSync(root, { recursive: true });
  server = root = undefined;
});

/** A project with these voices, and an ElevenLabs that answers as told. */
async function studio(voices: Plan['voices'], answer: (n: number) => number = () => 200) {
  const asked: { text: string; model_id: string; language_code: string; url: string }[] = [];
  server = createServer(async (request, response) => {
    expect(request.headers['xi-api-key']).toBe('secret-key');
    if (request.method === 'GET') {
      const reply = request.url === '/v1/models' ? [{ model_id: 'm', model_rates: { character_cost_multiplier: 0.5 } }] : { tier: 'free', character_count: 100, character_limit: 10_000 };
      return response.setHeader('Content-Type', 'application/json').end(JSON.stringify(reply));
    }
    let body = '';
    for await (const chunk of request) body += chunk;
    asked.push({ ...JSON.parse(body), url: request.url });
    const status = answer(asked.length);
    if (status !== 200) return response.writeHead(status, { 'Content-Type': 'application/json' }).end('{"detail":{"message":"no"}}');
    response.setHeader('Content-Type', 'audio/mpeg').end(`sound ${JSON.parse(body).text}`);
  });
  await new Promise<void>((ready) => server!.listen(0, '127.0.0.1', ready));
  root = mkdtempSync(join(tmpdir(), 'voices-'));
  mkdirSync(join(root, 'voices/lines'), { recursive: true });
  mkdirSync(join(root, 'web/src'), { recursive: true });
  for (const id of ids) writeFileSync(join(root, `voices/lines/${id}.json`), readFileSync(`voices/lines/${id}.json`));
  writeFileSync(join(root, 'voices/voices.json'), JSON.stringify({ model: 'm', voices }));
  writeFileSync(join(root, 'voices/recorded.json'), '{}');
  const log: string[] = [];
  const api = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const run = (more: Partial<Parameters<typeof record>[0]> = {}) => record({ root: root!, key: 'secret-key', api, patience: 1, log: (line) => log.push(line), ...more });
  return { asked, log, run, root, offered: () => JSON.parse(readFileSync(join(root!, 'web/src/commentators.json'), 'utf8')) as Commentator[] };
}
const asha = { ...voice('asha', 'hi', 'en'), elevenlabs: 'id-1' };

it('records what is missing, once, and says the price first', async () => {
  const { asked, log, run, root, offered } = await studio([asha]);
  await run();
  expect(asked).toEqual([]); // only looking
  expect(log.join('\n')).toMatch(/Missing: 182, with (\d+) characters[^]*costs at most \d+ credits[^]*9900 credits left/);

  await run({ go: true, only: 'asha/hi' });
  expect(asked).toHaveLength(91);
  expect(asked[0]).toMatchObject({ model_id: 'm', language_code: 'hi', url: '/v1/text-to-speech/id-1?output_format=mp3_24000_48' });
  expect(readFileSync(join(root, 'web/public/voice/asha/hi/six-1.mp3'), 'utf8')).toBe('sound छक्का!');
  expect(offered()).toEqual([voice('asha', 'hi')]); // English is not complete
  await run({ go: true });
  expect(asked).toHaveLength(182);
  await run({ go: true });
  expect(asked).toHaveLength(182);
  expect(offered()).toEqual([voice('asha', 'hi', 'en')]);

  const path = join(root, 'voices/lines/hi.json');
  writeFileSync(path, readFileSync(path, 'utf8').replace('"छक्का!"', '"छक्का मारा!"'));
  expect(await run()).toMatchObject({ missing: 1, commentators: [voice('asha', 'en')] });
  await run({ go: true });
  expect(asked.at(-1)!.text).toBe('छक्का मारा!');
  expect(log.join()).not.toContain('secret-key');
});

it('stops at the limit, at a refusal and without a key, and carries on later', async () => {
  let status = 200;
  const { asked, run, root, offered } = await studio([{ ...asha, languages: ['en'] }], (n) => (n % 10 === 0 ? 429 : status));
  expect(await run({ go: true, key: '' })).toMatchObject({ used: 0, problem: expect.stringContaining('ELEVENLABS_API_KEY') });

  const first = await run({ go: true, max: 300 });
  expect(first.used).toBeLessThanOrEqual(300);
  expect(first.used).toBeGreaterThan(200);
  expect(first.problem).toContain('300');
  expect(offered()).toEqual([]);

  status = 402;
  const before = asked.length;
  expect((await run({ go: true })).problem).toMatch(/402.*credits.*They say: no/);
  expect(asked.length - before).toBeLessThanOrEqual(4); // it does not keep on asking
  status = 200;
  expect(await run({ go: true })).toMatchObject({ problem: '', commentators: [voice('asha', 'en')] });
  expect(readdirSync(join(root, 'web/public/voice/asha/en'))).toHaveLength(91);
  expect(existsSync(join(root, 'web/public/voice/asha/en/six-1.mp3.part'))).toBe(false);
});

it('plays the calls in a row, lets big news interrupt, and never talks over itself', async () => {
  const started: { sound: string; at: number; from: number; long: number }[] = [];
  let clock = 100;
  let stopped = 0;
  const page = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal('document', page);
  vi.stubGlobal('Element', class {});
  vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} });
  let slow = 0;
  vi.stubGlobal('fetch', async (path: string) => {
    if (path.includes('broken')) return { ok: false, status: 404 };
    clock += slow;
    return { ok: true, arrayBuffer: async () => path };
  });
  const gains: number[] = [];
  const node = () => ({ gain: { value: 1, setTargetAtTime: (value: number) => gains.push(value), cancelScheduledValues() {} }, connect() {} });
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'suspended';
      destination = {};
      onstatechange = () => {};
      get currentTime() { return clock; }
      resume = async () => { this.state = 'running'; this.onstatechange(); };
      // Half a second of nothing, one second of words, half a second of nothing.
      decodeAudioData = async (path: string) => ({ path, sampleRate: 100, getChannelData: () => Float32Array.from({ length: 200 }, (_, i) => (i >= 50 && i < 150 ? 0.1 : 0)) });
      createGain = node;
      createBufferSource = () => ({
        buffer: { path: '' },
        connect() {},
        start(at: number, from = 0, long = 0) { started.push({ sound: this.buffer.path, at, from, long }); },
        stop() { stopped++; },
      });
    },
  );
  vi.resetModules();
  const { audition, say, toggle } = await import('../src/crowd.ts');
  const heard = () => started.splice(0).filter(({ sound }) => sound.includes('voice'));

  await say(['voice/a'], 0, true);
  expect(heard()).toEqual([]); // the browser has not allowed sound yet
  await audition(['voice/a', 'voice/b']);
  const both = heard();
  expect(both).toMatchObject([{ sound: '/voice/a.mp3', at: 100, from: 0.5, long: 1 }, { sound: '/voice/b.mp3', from: 0.5, long: 1 }]);
  expect(both[1]!.at).toBeCloseTo(101.06);
  expect(gains.slice(-2)).toEqual([0.4, 1]); // the crowd makes room, and comes back

  clock = 101.5;
  await say(['voice/c'], 0, false);
  expect(heard()).toEqual([]); // still talking about the last one
  stopped = 0;
  await say(['voice/six'], 0.8, true);
  expect(stopped).toBe(2);
  expect(heard()).toMatchObject([{ sound: '/voice/six.mp3', at: 102.3 }]);
  clock = 110;
  await say(['voice/c'], 0, false);
  expect(heard()).toMatchObject([{ sound: '/voice/c.mp3', at: 110 }]);

  clock = 120;
  slow = 1.5; // a bad connection
  await say(['voice/d'], 0, false);
  expect(heard()).toEqual([]); // old news
  await say(['voice/e'], 0.5, true);
  expect(heard()).toMatchObject([{ sound: '/voice/e.mp3', at: 123 }]); // late, but worth it
  slow = 0;
  clock = 130;
  await say(['voice/broken'], 0, true);
  expect(heard()).toEqual([]);
  await say(['voice/d'], 0, false); // and nobody stays silent because of that
  expect(heard()).toHaveLength(1);

  toggle();
  clock = 140;
  await say(['voice/six'], 0, true);
  expect(heard()).toEqual([]);
  await audition(['voice/six']); // who asks to hear a voice wants sound
  expect(heard()).toHaveLength(1);
});
