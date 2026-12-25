import { setTimeout as sleep } from 'node:timers/promises';
import type { Bus } from './bus.ts';
import type { MatchFeed } from './feed.ts';
import { secureRng, simulateBall, type Rng } from './simulator.ts';
import type { Store } from './store.ts';

const FOLLOW_MS = 500;

/**
 * Bowls the match forever. Every instance has a runner but only the lease holder
 * bowls; the others follow along from the database, ready to take over.
 */
export class Runner {
  private abort = new AbortController();
  private finished: Promise<void> = Promise.resolve();
  leading = false;

  constructor(
    private feed: MatchFeed,
    private store: Store,
    private bus: Bus,
    private opts: { id: string; intervalMs: number; rng?: Rng },
  ) {}

  start() {
    this.finished = this.run();
  }

  /** Hands the match over at once so a deploy does not cause a gap in play. */
  async stop() {
    this.abort.abort();
    await this.finished;
    if (this.leading) await this.store.releaseLease(this.feed.match.id, this.opts.id);
    this.leading = false;
  }

  private async run() {
    const { signal } = this.abort;
    let due = performance.now();
    while (!signal.aborted) {
      try {
        if (!this.leading) {
          this.leading = await this.store.acquireLease(this.feed.match.id, this.opts.id);
          await this.feed.sync();
          if (!this.leading) {
            await this.pause(FOLLOW_MS);
            continue;
          }
          due = performance.now();
        }
        await this.bowl();
        // Aim at a fixed schedule so database time does not stretch the gap between balls.
        due = Math.max(due + this.opts.intervalMs, performance.now());
        await this.pause(due - performance.now());
      } catch (err) {
        if (signal.aborted) break;
        // The commit may or may not have landed. Step down, re-read the truth, try again.
        this.leading = false;
        console.error(`runner ${this.opts.id}: ${(err as Error).message}`);
        await this.pause(250);
      }
    }
  }

  private async bowl() {
    const { ball } = simulateBall(this.feed.match, this.feed.state, this.opts.rng ?? secureRng);
    await this.store.commitBall(ball, this.opts.id);
    // Saved first, shown second: a fan can never see a ball that a restart would lose.
    this.feed.ingest(ball);
    this.bus.publish(ball);
  }

  private pause(ms: number) {
    return sleep(Math.max(0, ms), undefined, { signal: this.abort.signal }).catch(() => {});
  }
}
