import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { Db } from '../server/db.ts';
import { LiveMatch } from '../web/src/live.ts';
import { boot, fan, freshDb, run, seqs, until } from './live-helpers.ts';

describe('one server', () => {
  let db: Db;
  let server: Awaited<ReturnType<typeof boot>>;
  const get = async (path: string) => {
    const res = await fetch(server.http + path);
    return { status: res.status, body: (await res.json()) as any };
  };

  beforeAll(async () => {
    db = await freshDb();
    server = await boot(db);
    await until(() => server.feed.state.seq >= 20);
  });
  afterAll(async () => {
    await server.app.close();
    await db.close();
  });

  it('meets the REST contract', async () => {
    expect(await get('/api/health')).toEqual({ status: 200, body: { status: 'ok' } });
    expect((await get('/api/matches')).body.matches[0]).toMatchObject({ id: 'demo', status: 'live' });

    const { balls } = (await get('/api/matches/demo/balls?since=12')).body;
    expect(seqs(balls)).toEqual(run(13, balls.length));
    expect(balls.length).toBeGreaterThanOrEqual(8);
    expect((await get('/api/matches/demo/balls')).body.balls[0].seq).toBe(1);
    expect((await get('/api/matches/demo/balls?since=99999999')).body.balls).toEqual([]);
  });

  it('answers bad requests clearly', async () => {
    expect((await get('/api/matches/nope/balls')).status).toBe(404);
    for (const since of ['abc', '-1', '1.5', '1;drop table balls']) {
      expect((await get(`/api/matches/demo/balls?since=${encodeURIComponent(since)}`)).status).toBe(400);
    }
    for (const url of [server.ws.replace('demo', 'nope'), `${server.ws}&since=abc`]) {
      const ws = new WebSocket(url);
      await expect(new Promise((ok, fail) => ws.on('open', ok).on('error', fail))).rejects.toThrow(/40[04]/);
    }
  });

  it('sends every ball to 50 fans within a second', async () => {
    const from = server.feed.state.seq;
    const fans = run(0, 50).map(() => fan(`${server.ws}&since=${from}`));
    await until(() => fans.every((f) => f.balls.length >= 40));
    for (const f of fans) {
      expect(seqs(f.balls)).toEqual(run(from + 1, f.balls.length));
      expect(Math.max(...f.delays.slice(-30))).toBeLessThan(1000);
      f.close();
    }
  });

  it('replays every missed ball, in order, before going live', async () => {
    const first = fan(`${server.ws}&since=0`);
    await until(() => first.balls.length >= 25);
    first.ws.terminate();
    const last = first.balls.at(-1)!.seq;
    await until(() => server.feed.state.seq >= last + 10);

    const back = fan(`${server.ws}&since=${last}`);
    await until(() => back.balls.length >= 20);
    expect(seqs(back.balls)).toEqual(run(last + 1, back.balls.length));
    expect(back.order.indexOf('ready')).toBeGreaterThanOrEqual(10);
    back.close();
  });

  it('gives a first-time fan the scoreboard and then only live balls', async () => {
    const f = fan(server.ws);
    await until(() => f.balls.length >= 3);
    expect(f.order.slice(0, 2)).toEqual(['snapshot', 'ready']);
    f.close();
  });

  it('keeps the phone client correct through drops and dead connections', async () => {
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
      url: (since) => server.ws + (since === null ? '' : `&since=${since}`),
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
    const sinceJoin = balls.filter((b) => b.seq > joined).toReversed();
    expect(seqs(sinceJoin)).toEqual(run(joined + 1, state!.seq - joined));
    expect(state!.innings.at(-1)).toMatchObject({
      runs: balls[0]!.score.runs,
      wickets: balls[0]!.score.wickets,
    });
  });
});
