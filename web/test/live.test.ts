import { afterAll, beforeAll, expect, it } from 'vitest';
import { LiveMatch } from '../src/live.ts';
import { startServer, until } from './server.ts';

/** The phone's live client against the real Go server. */

let server: Awaited<ReturnType<typeof startServer>>;
beforeAll(async () => {
  server = await startServer();
}, 60_000);
afterAll(() => server?.stop());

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
  const seqs = balls.filter((b) => b.seq > joined).map((b) => b.seq).toReversed();
  expect(seqs).toEqual(Array.from({ length: state!.seq - joined }, (_, i) => joined + 1 + i));
  expect(state!.innings.at(-1)).toMatchObject({ runs: balls[0]!.score.runs, wickets: balls[0]!.score.wickets });
}, 30_000);
