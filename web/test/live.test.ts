import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { LiveMatch } from '../src/live.ts';

/** The phone's live client against the real Go server, bowling fast. */

const database = process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/krikbuzz_test';
const schema = `web_${randomUUID().replaceAll('-', '')}`;
const sql = (statement: string) =>
  execFileSync('psql', [database, '-qc', statement], { stdio: ['ignore', 'ignore', 'pipe'] });
const until = (check: () => boolean) => vi.waitUntil(check, { timeout: 10_000, interval: 5 });

let folder = '';
let server: ChildProcess;
let ws = '';

beforeAll(async () => {
  folder = mkdtempSync(join(tmpdir(), 'krikbuzz-'));
  const program = join(folder, 'server');
  execFileSync('go', ['build', '-o', program, './cmd/server'], { cwd: 'backend' });
  sql(`create schema ${schema}`);
  const url = new URL(database);
  url.searchParams.set('search_path', schema);
  server = spawn(program, {
    env: {
      ...process.env,
      ADDR: '127.0.0.1:0',
      DATABASE_URL: url.href,
      REDIS_URL: 'redis://127.0.0.1:1', // nothing listens there; one server does not need Redis
      BALL_INTERVAL_MS: '40',
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let log = '';
  server.stderr!.on('data', (chunk) => (log += chunk));
  await until(() => /address=http:\/\/(\S+)/.test(log) || server.exitCode !== null);
  const address = /address=http:\/\/(\S+)/.exec(log)?.[1];
  if (!address) throw new Error(`the server did not start:\n${log}`);
  ws = `ws://${address}/ws?matchId=demo`;
}, 60_000);

afterAll(async () => {
  if (server && server.exitCode === null) {
    const closed = new Promise((resolve) => server.on('close', resolve));
    server.kill('SIGTERM');
    await closed;
    expect(server.exitCode).toBe(0);
  }
  sql(`drop schema if exists ${schema} cascade`);
  rmSync(folder, { recursive: true, force: true });
});

it('stays correct through drops and dead connections', async () => {
  const sockets: Flaky[] = [];
  class Flaky extends globalThis.WebSocket {
    constructor(url: string | URL) {
      super(url);
      sockets.push(this);
    }
    /** Like a phone losing signal: nothing arrives and no close event fires either. */
    goSilent() {
      this.onmessage = null;
    }
  }
  const live = new LiveMatch({
    url: (since) => ws + (since === null ? '' : `&since=${since}`),
    WebSocket: Flaky,
    staleMs: 300,
    backoffMs: 50,
  });
  live.start();
  await until(() => live.getView().status === 'live');
  const joined = live.getView().state!.seq;

  for (let i = 1; i <= 3; i++) {
    if (i % 2) sockets.at(-1)!.close();
    else sockets.at(-1)!.goSilent();
    await until(() => sockets.length === i + 1 && live.getView().status === 'live');
  }
  const at = live.getView().state!.seq;
  await until(() => live.getView().state!.seq >= at + 5);
  live.stop();

  const { state, balls, caughtUp } = live.getView();
  expect(caughtUp!.count).toBeGreaterThan(0);
  const seqs = balls.filter((b) => b.seq > joined).map((b) => b.seq).toReversed();
  expect(seqs).toEqual(Array.from({ length: state!.seq - joined }, (_, i) => joined + 1 + i));
  expect(state!.innings.at(-1)).toMatchObject({ runs: balls[0]!.score.runs, wickets: balls[0]!.score.wickets });
}, 30_000);
