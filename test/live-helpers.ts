import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { vi } from 'vitest';
import WebSocket from 'ws';
import { createApp, type AppOptions } from '../server/app.ts';
import { openDb, type Db } from '../server/db.ts';
import type { Ball, ServerMessage } from '../shared/types.ts';
import { seeded } from './helpers.ts';

/** In-memory PGlite, or a throwaway database on a real server when TEST_PG_URL is set. */
export async function freshDb(): Promise<Db> {
  if (!process.env.TEST_PG_URL) return openDb({});
  const name = `krik_${randomUUID().replaceAll('-', '')}`;
  const admin = new pg.Client({ connectionString: process.env.TEST_PG_URL });
  await admin.connect();
  await admin.query(`create database ${name}`);
  await admin.end();
  const url = new URL(process.env.TEST_PG_URL);
  url.pathname = `/${name}`;
  return openDb({ url: url.href });
}

export async function boot(db: Db, opts: Partial<AppOptions> = {}) {
  const app = await createApp({ db, ballIntervalMs: 40, rng: seeded(7), ...opts });
  const http = await app.listen(0, '127.0.0.1');
  return { app, http, feed: app.feeds.get('demo')!, ws: `${http.replace('http', 'ws')}/ws?matchId=demo` };
}

/** A fan that records what it is sent, and how late each ball was. */
export function fan(url: string) {
  const ws = new WebSocket(url);
  const balls: Ball[] = [];
  const order: string[] = [];
  const delays: number[] = [];
  ws.on('message', (data) => {
    const message = JSON.parse(String(data)) as ServerMessage;
    order.push(message.type === 'ball' ? `ball ${message.seq}` : message.type);
    if (message.type !== 'ball') return;
    balls.push(message);
    delays.push(Date.now() - Date.parse(message.ts));
  });
  return { ws, balls, order, delays, close: () => ws.close() };
}

export const seqs = (balls: Ball[]) => balls.map((b) => b.seq);
export const run = (from: number, count: number) => Array.from({ length: count }, (_, i) => from + i);
export const until = (check: () => boolean, timeout = 8000) => vi.waitUntil(check, { timeout, interval: 5 });
