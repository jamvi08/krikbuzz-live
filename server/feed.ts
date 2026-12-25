import { applyBall, newLoop } from '../shared/scoring.ts';
import type { Ball, MatchInfo, MatchState } from '../shared/types.ts';
import type { Store } from './store.ts';

/**
 * This instance's live view of one match: the current scoreboard plus the last
 * few hundred balls. Whatever arrives and in whatever order, listeners only ever
 * see balls in seq order with nothing missing, because any gap is filled from the
 * database first.
 */
export class MatchFeed {
  state: MatchState;
  private ring: Ball[] = [];
  private listeners = new Set<(ball: Ball) => void>();
  private syncing: Promise<void> | null = null;

  constructor(
    readonly match: MatchInfo,
    private store: Store,
    /** How many recent balls to keep in memory. */
    private ringSize = 500,
  ) {
    this.state = newLoop(match, 1);
  }

  /** Rebuilds the scoreboard by replaying the current loop's stored balls. */
  async load() {
    const balls = await this.store.currentLoop(this.match.id);
    const first = balls[0];
    this.state = first ? newLoop(this.match, first.loop, first.seq - 1) : newLoop(this.match, 1);
    this.ring = [];
    for (const ball of balls) this.apply(ball);
  }

  onBall(listener: (ball: Ball) => void) {
    this.listeners.add(listener);
  }

  /** Safe to call twice with the same ball. */
  ingest(ball: Ball) {
    if (ball.seq === this.state.seq + 1) {
      this.apply(ball);
      for (const listener of this.listeners) listener(ball);
    } else if (ball.seq > this.state.seq) {
      this.sync().catch((err) => console.error(`feed ${this.match.id}: gap fill failed:`, err.message));
    }
  }

  /** Pulls anything we missed from the database. Concurrent calls share one query. */
  sync(): Promise<void> {
    return (this.syncing ??= this.pull().finally(() => (this.syncing = null)));
  }

  private async pull() {
    const missed = await this.store.ballsSince(this.match.id, this.state.seq);
    const next = missed.find((b) => b.seq > this.state.seq);
    // Away for longer than the replay window: start again from the current loop.
    if (next && next.seq !== this.state.seq + 1) return this.load();
    for (const ball of missed) this.ingest(ball);
  }

  private apply(ball: Ball) {
    this.state = applyBall(this.match, this.state, ball);
    this.ring.push(ball);
    if (this.ring.length > this.ringSize) this.ring.shift();
  }

  /** Balls after `since` from memory, or null if memory does not reach back that far. */
  recentSince(since: number): Ball[] | null {
    if (since >= this.state.seq) return [];
    const oldest = this.ring[0];
    if (!oldest || since < oldest.seq - 1) return null;
    return this.ring.slice(since - oldest.seq + 1);
  }

  async since(since: number): Promise<Ball[]> {
    return this.recentSince(since) ?? (await this.store.ballsSince(this.match.id, since));
  }

  recent(count: number): Ball[] {
    return this.ring.slice(-count);
  }
}
