/**
 * Records the commentators with ElevenLabs, once: the app then plays the recordings for free,
 * to any number of fans. What they say is in voices/lines, who says it in voices/voices.json.
 *
 *   npm run record                       what is missing, and what it would cost
 *   npm run record -- --voices           the voices in your ElevenLabs account
 *   npm run record -- --go               records what is missing
 *   npm run record -- --go --only asha/hi --max 2000
 *
 * It can be stopped at any time and carries on where it was. A line that is changed in
 * voices/lines is recorded again.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { named, WAYS, WHO } from '../web/src/calls.ts';
import type { Commentator, Language } from '../web/src/commentary.ts';

const API = 'https://api.elevenlabs.io';
const FORMAT = 'mp3_24000_48';
const AT_ONCE = 2; // what the smallest plan allows

export interface Voice extends Commentator {
  /** Its id at ElevenLabs. */
  elevenlabs: string;
}
export interface Plan {
  model: string;
  voices: Voice[];
}
/** What a language says for each thing in WAYS, and with {name} for each thing in WHO. */
export type Book = { names: Record<string, string> } & Record<keyof typeof WAYS | `${(typeof WHO)[number]}By`, string[]>;

/** Every recording of a language, by name, with its words. */
export function script(book: Book): Map<string, string> {
  const clips = new Map<string, string>();
  for (const thing of Object.keys(WAYS) as (keyof typeof WAYS)[]) book[thing].forEach((text, i) => clips.set(`${thing}-${i + 1}`, text));
  for (const what of WHO) {
    const ways = book[`${what}By`];
    Object.entries(book.names).forEach(([player, name], i) => clips.set(named(what, player), ways[i % ways.length]!.replace('{name}', name)));
  }
  return clips;
}

interface Options {
  /** The project. */
  root: string;
  key: string;
  go?: boolean;
  /** Only recordings whose path starts with this, such as asha/hi. */
  only?: string;
  /** Characters to use at most. */
  max?: number;
  api?: string;
  /** Before trying again, in ms. */
  patience?: number;
  log?: (line: string) => void;
}

const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
/** Never leaves half a file behind. */
function write(path: string, content: string | Uint8Array) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.part`, content);
  renameSync(`${path}.part`, path);
}
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const REASONS: Record<number, string> = {
  401: 'ElevenLabs does not accept the key, or the key may not do this. Check its permissions.',
  402: 'ElevenLabs says that the credits are used up, or that the plan does not include this.',
  403: 'This plan may not use this voice, or the key may not do this.',
  404: 'There is no such voice in this account.',
};
async function explain(response: Response): Promise<string> {
  const { detail } = (await response.json().catch(() => ({}))) as { detail?: { message?: string } | string };
  const theirs = typeof detail === 'string' ? detail : detail?.message;
  return `${response.status}. ${REASONS[response.status] ?? ''} ${theirs ? `They say: ${theirs}` : ''}`.trim();
}

export async function record({ root, key, go = false, only = '', max = Infinity, api = API, patience = 2000, log = console.log }: Options) {
  const { model, voices } = read<Plan>(join(root, 'voices/voices.json'));
  const donePath = join(root, 'voices/recorded.json');
  const done = read<Record<string, string>>(donePath);
  const audio = (path: string) => join(root, 'web/public/voice', `${path}.mp3`);
  const get = async <T>(path: string) => {
    const response = await fetch(api + path, { headers: { 'xi-api-key': key } });
    return response.ok ? ((await response.json()) as T) : null;
  };

  const all = voices.flatMap((voice) =>
    voice.languages.flatMap((language) =>
      [...script(read<Book>(join(root, 'voices/lines', `${language}.json`)))].map(([clip, text]) => {
        const mark = createHash('sha256').update([model, voice.elevenlabs, text].join('\n')).digest('hex').slice(0, 16);
        return { path: `${voice.id}/${language}/${clip}`, voice, language, text, mark };
      }),
    ),
  );
  const has = ({ path, mark }: (typeof all)[number]) => done[path] === mark && existsSync(audio(path));
  const missing = all.filter((clip) => clip.path.startsWith(only) && !has(clip));
  const characters = missing.reduce((sum, { text }) => sum + text.length, 0);
  log(`${all.length} recordings by ${voices.length} voices. Missing: ${missing.length}, with ${characters} characters.`);

  if (missing.length && key) {
    const models = await get<{ model_id: string; model_rates?: { character_cost_multiplier: number } }[]>('/v1/models').catch(() => null);
    const account = await get<{ tier: string; character_count: number; character_limit: number }>('/v1/user/subscription').catch(() => null);
    const rate = models?.find(({ model_id }) => model_id === model)?.model_rates?.character_cost_multiplier;
    if (rate !== undefined) log(`With ${model} that costs at most ${Math.ceil(characters * rate)} credits.`);
    if (account) log(`Your plan (${account.tier}) has ${account.character_limit - account.character_count} credits left.`);
    else log('The key may not read your credits, so look at them on the ElevenLabs page.');
  }

  let used = 0;
  let problem = '';
  if (go && !key) problem = 'There is no ELEVENLABS_API_KEY in .env.';
  if (go && !problem) {
    const next = missing.values();
    const worker = async () => {
      for (const { path, voice, language, text, mark } of next) {
        if (problem) return;
        if (used + text.length > max) return void (problem = `Stopped at your limit of ${max} characters.`);
        used += text.length;
        for (let attempt = 1; ; attempt++) {
          const response = await fetch(`${api}/v1/text-to-speech/${voice.elevenlabs}?output_format=${FORMAT}`, {
            method: 'POST',
            headers: { 'xi-api-key': key, 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, model_id: model, language_code: language }),
          });
          if (response.ok && response.headers.get('Content-Type')?.startsWith('audio/')) {
            write(audio(path), new Uint8Array(await response.arrayBuffer()));
            done[path] = mark;
            write(donePath, json(done));
            log(`${path}  ${text}`);
            break;
          }
          const busy = response.status === 429 || response.status >= 500;
          if (!busy || attempt === 5) return void (problem = `${path}: ${await explain(response)}`);
          await new Promise((later) => setTimeout(later, patience * 2 ** (attempt - 1)));
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    log(`Used ${used} characters.`);
  }

  // The app only offers what is complete.
  const complete = (voice: Voice, language: Language) => all.filter((clip) => clip.voice === voice && clip.language === language).every(has);
  const commentators: Commentator[] = voices
    .map(({ id, name, about, languages }, i) => ({ id, name, about, languages: languages.filter((language) => complete(voices[i]!, language)) }))
    .filter(({ languages }) => languages.length > 0);
  write(join(root, 'web/src/commentators.json'), json(commentators));
  for (const { name, languages } of commentators) log(`Ready: ${name} in ${languages.join(', ')}`);
  if (problem) log(problem);
  return { missing: missing.length, used, problem, commentators };
}

/** What the account can use, to fill in voices/voices.json. */
async function listVoices(key: string) {
  const response = await fetch(`${API}/v2/voices?page_size=100`, { headers: { 'xi-api-key': key } });
  if (!response.ok) return console.log(await explain(response));
  const { voices } = (await response.json()) as {
    voices: { voice_id: string; name: string; category: string; labels?: Record<string, string>; verified_languages?: { language: string }[] }[];
  };
  for (const { voice_id, name, category, labels, verified_languages } of voices) {
    const spoken = [...new Set(verified_languages?.map(({ language }) => language))].join(' ');
    console.log(`${voice_id}  ${name} (${category}) ${Object.values(labels ?? {}).join(', ')}${spoken && `. Verified: ${spoken}`}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const flag = (name: string) => process.argv.includes(`--${name}`);
  const value = (name: string) => (flag(name) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
  const key = process.env.ELEVENLABS_API_KEY ?? '';
  if (flag('voices')) await listVoices(key);
  else {
    const { missing, problem } = await record({ root: '.', key, go: flag('go'), only: value('only'), max: value('max') ? Number(value('max')) : undefined });
    if (missing && !flag('go')) console.log('To record them: npm run record -- --go');
    if (problem) process.exitCode = 1;
  }
}
