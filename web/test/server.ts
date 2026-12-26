import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, vi } from 'vitest';

const database = process.env.TEST_DATABASE_URL ?? 'postgres://localhost:5432/krikbuzz_test';

export const until = (check: () => boolean) => vi.waitUntil(check, { timeout: 10_000, interval: 5 });

export const admin = { email: 'admin@example.com', password: 'admin-password-for-tests' };

/** Runs the real Go server, bowling fast, with an empty database of its own. */
export async function startServer() {
  const schema = `web_${randomUUID().replaceAll('-', '')}`;
  const sql = (statement: string) =>
    execFileSync('psql', [database, '-qc', statement], { stdio: ['ignore', 'ignore', 'pipe'] });
  const folder = mkdtempSync(join(tmpdir(), 'krikbuzz-'));
  const program = join(folder, 'server');
  execFileSync('go', ['build', '-o', program, './cmd/server'], { cwd: 'backend' });
  sql(`create schema ${schema}`);
  const url = new URL(database);
  url.searchParams.set('search_path', schema);

  const server: ChildProcess = spawn(program, {
    env: {
      ...process.env,
      ADDR: '127.0.0.1:0',
      DATABASE_URL: url.href,
      REDIS_URL: 'redis://127.0.0.1:1', // nothing listens there; one server does not need Redis
      BALL_INTERVAL_MS: '40',
      JWT_SECRET: 'a secret that is only used in tests',
      GROQ_API_KEY: '', // tests must not use up the free limits
      GEMINI_API_KEY: '',
      ADMIN_EMAIL: admin.email,
      ADMIN_PASSWORD: admin.password,
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });

  const stop = async () => {
    if (server.exitCode === null) {
      const closed = new Promise((resolve) => server.on('close', resolve));
      server.kill('SIGTERM');
      await closed;
      expect(server.exitCode).toBe(0);
    }
    sql(`drop schema if exists ${schema} cascade`);
    rmSync(folder, { recursive: true, force: true });
  };

  let log = '';
  server.stderr!.on('data', (chunk) => (log += chunk));
  await until(() => /address=http:\/\/(\S+)/.test(log) || server.exitCode !== null);
  const address = /address=http:\/\/(\S+)/.exec(log)?.[1];
  if (!address) {
    await stop().catch(() => {});
    throw new Error(`the server did not start:\n${log}`);
  }
  return { http: `http://${address}`, ws: `ws://${address}/ws?matchId=demo`, stop };
}
