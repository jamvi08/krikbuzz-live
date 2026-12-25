import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { createApp } from '../server/app.ts';
import type { Db } from '../server/db.ts';
import { seeded } from './helpers.ts';
import { boot, fan, freshDb, run, seqs, until } from './live-helpers.ts';

describe.concurrent('awkward moments', () => {
  it('never loses a ball bowled while a replay is still reading the database', async () => {
    const db = await freshDb();
    // Reads come back 50ms late, so about five balls are bowled during every replay.
    const slowReads: Db = {
      ...db,
      async query(sql, params) {
        const rows = await db.query(sql, params);
        if (sql.includes('from balls')) await sleep(50);
        return rows as any;
      },
    };
    const server = await boot(slowReads, { ringSize: 20, ballIntervalMs: 10 });
    await until(() => server.feed.state.seq >= 60);
    const fans: ({ since: number } & ReturnType<typeof fan>)[] = [];
    for (let i = 0; i < 20; i++) {
      // Always further back than memory reaches.
      const since = server.feed.state.seq - 30 - i;
      fans.push({ since, ...fan(`${server.ws}&since=${since}`) });
      await sleep(7);
    }
    await until(() => fans.every((f) => f.balls.length >= 80));
    for (const f of fans) expect(seqs(f.balls)).toEqual(run(f.since + 1, f.balls.length));
    await server.app.close();
    await db.close();
  });

  it('carries on after a restart with the same score and the next seq', async () => {
    const db = await freshDb();
    const one = await boot(db);
    await until(() => one.feed.state.seq >= 30);
    await one.app.close();
    const before = one.feed.state;

    const two = await createApp({ db, ballIntervalMs: 40, rng: seeded(8) });
    expect(two.feeds.get('demo')!.state).toEqual(before);
    const http = await two.listen(0, '127.0.0.1');
    const f = fan(`${http.replace('http', 'ws')}/ws?matchId=demo&since=${before.seq - 5}`);
    await until(() => f.balls.length >= 15);
    expect(seqs(f.balls)).toEqual(run(before.seq - 4, f.balls.length));
    await two.close();
    await db.close();
  });

  it('lets a second instance follow along and take over without a gap', async () => {
    const db = await freshDb();
    const a = await boot(db);
    await until(() => a.feed.state.seq >= 5);
    const b = await boot(db);
    const from = b.feed.state.seq;
    const f = fan(`${b.ws}&since=${from}`);
    await until(() => f.balls.length >= 20);
    const handover = a.feed.state.seq;
    await a.app.close();
    await until(() => b.feed.state.seq >= handover + 20);
    await until(() => f.balls.length >= 40);
    expect(seqs(f.balls)).toEqual(run(from + 1, f.balls.length));
    await b.app.close();
    await db.close();
  });
});
