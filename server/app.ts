import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import compress from '@fastify/compress';
import fastifyStatic from '@fastify/static';
import Fastify from 'fastify';
import { currentInnings, runRate } from '../shared/scoring.ts';
import { memoryBus } from './bus.ts';
import type { Db } from './db.ts';
import { demoMatch } from './demo-match.ts';
import { MatchFeed } from './feed.ts';
import { Hub } from './hub.ts';
import { Runner } from './runner.ts';
import { parseSince } from './since.ts';
import type { Rng } from './simulator.ts';
import { Store } from './store.ts';

export interface AppOptions {
  /** Opened and closed by the caller. */
  db: Db;
  ballIntervalMs: number;
  rng?: Rng;
  /** Recent balls kept in memory per match. */
  ringSize?: number;
  /** Built web app to serve, if it exists. */
  webDir?: string;
}

export async function createApp(opts: AppOptions) {
  const store = new Store(opts.db);
  await store.saveMatch(demoMatch);

  const bus = memoryBus();
  const feeds = new Map<string, MatchFeed>();
  for (const match of await store.matches()) {
    const feed = new MatchFeed(match, store, opts.ringSize);
    await feed.load();
    feeds.set(match.id, feed);
  }
  bus.subscribe((ball) => feeds.get(ball.matchId)?.ingest(ball));

  const hub = new Hub(feeds);
  const runner = new Runner(feeds.get(demoMatch.id)!, store, bus, {
    id: randomUUID(),
    intervalMs: opts.ballIntervalMs,
    rng: opts.rng,
  });

  const app = Fastify({ trustProxy: true });
  await app.register(compress);
  app.addHook('onRequest', async (req, reply) => {
    if (req.url.startsWith('/api')) reply.header('cache-control', 'no-store');
  });
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    const status = err.statusCode ?? 500;
    if (status >= 500) console.error(`${req.method} ${req.url}:`, err);
    reply.code(status).send({ error: status >= 500 ? 'Something went wrong on our side.' : err.message });
  });

  app.get('/api/health', async () => ({ status: 'ok' }));

  app.get('/api/matches', async () => ({
    matches: [...feeds.values()].map(({ match, state }) => {
      const inn = currentInnings(state);
      return {
        id: match.id,
        title: match.title,
        venue: match.venue,
        overs: match.overs,
        status: 'live',
        teams: match.teams.map(({ id, name, short }) => ({ id, name, short })),
        score: { batting: inn.batting, innings: inn.number, runs: inn.runs, wickets: inn.wickets, balls: inn.balls },
        lastSeq: state.seq,
      };
    }),
  }));

  app.get<{ Params: { id: string } }>('/api/matches/:id', async (req, reply) => {
    const feed = feeds.get(req.params.id);
    if (!feed) return reply.code(404).send({ error: 'No match with that id.' });
    const inn = currentInnings(feed.state);
    return { match: feed.match, state: feed.state, runRate: runRate(inn.runs, inn.balls), fans: hub.fans(feed.match.id) };
  });

  app.get<{ Params: { id: string }; Querystring: { since?: string } }>('/api/matches/:id/balls', async (req, reply) => {
    const feed = feeds.get(req.params.id);
    if (!feed) return reply.code(404).send({ error: 'No match with that id.' });
    const since = parseSince(req.query.since);
    if (since === 'invalid') return reply.code(400).send({ error: 'since must be a whole number, 0 or more.' });
    return { balls: await feed.since(since ?? 0) };
  });

  const webDir = opts.webDir && resolve(opts.webDir);
  const hasWeb = !!webDir && existsSync(webDir);
  if (hasWeb) await app.register(fastifyStatic, { root: webDir });
  app.setNotFoundHandler((req, reply) => {
    if (hasWeb && req.method === 'GET' && !req.url.startsWith('/api')) return reply.sendFile('index.html');
    return reply.code(404).send({ error: 'Not found.' });
  });

  hub.attach(app.server);

  return {
    feeds,
    async listen(port: number, host = '0.0.0.0') {
      const address = await app.listen({ port, host });
      runner.start();
      return address;
    },
    async close() {
      await runner.stop();
      await hub.close();
      await app.close();
    },
  };
}
