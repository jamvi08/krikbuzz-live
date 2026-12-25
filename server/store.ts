import type { Ball, MatchInfo } from '../shared/types.ts';
import type { Db } from './db.ts';

/** The match advanced without us, or another instance is running it now. */
export class LostLease extends Error {}

/** Replay covers this many loops (about an hour), so ?since=0 stays a sane size on a match that never ends. */
export const REPLAY_LOOPS = 5;

const LEASE = `interval '8 seconds'`;

function toBall(r: any): Ball {
  return {
    type: 'ball',
    matchId: r.match_id,
    seq: r.seq,
    loop: r.loop,
    innings: r.innings,
    over: r.over,
    ball: r.ball,
    batter: r.batter,
    nonStriker: r.non_striker,
    bowler: r.bowler,
    runsBat: r.runs_bat,
    extras: r.extras,
    extra: r.extra,
    runs: r.runs,
    legal: r.legal,
    wicket: r.wicket_kind ? { kind: r.wicket_kind, player: r.wicket_player, fielder: r.wicket_fielder } : null,
    shot: r.shot,
    zone: r.zone,
    length: r.length,
    speed: r.speed,
    score: { runs: r.score_runs, wickets: r.score_wickets, overs: r.score_overs },
    ts: new Date(r.ts).toISOString(),
  };
}

export class Store {
  constructor(private db: Db) {}

  async saveMatch(m: MatchInfo) {
    await this.db.query(
      `insert into matches (id, title, venue, overs, teams) values ($1, $2, $3, $4, $5)
       on conflict (id) do nothing`,
      [m.id, m.title, m.venue, m.overs, JSON.stringify(m.teams)],
    );
  }

  async matches(): Promise<MatchInfo[]> {
    return this.db.query<MatchInfo>('select id, title, venue, overs, teams from matches order by created_at, id');
  }

  /** Every ball after `since`, oldest first, reaching back at most REPLAY_LOOPS loops. */
  async ballsSince(matchId: string, since: number): Promise<Ball[]> {
    const rows = await this.db.query(
      `select * from balls
       where match_id = $1 and seq > $2
         and loop > (select coalesce(max(loop), 0) from balls where match_id = $1) - $3
       order by seq`,
      [matchId, since, REPLAY_LOOPS],
    );
    return rows.map(toBall);
  }

  /** The current loop from its first ball: everything needed to rebuild the scoreboard. */
  async currentLoop(matchId: string): Promise<Ball[]> {
    const rows = await this.db.query(
      `select * from balls
       where match_id = $1 and loop = (select max(loop) from balls where match_id = $1)
       order by seq`,
      [matchId],
    );
    return rows.map(toBall);
  }

  /** Only one instance may bowl. The holder renews with every ball; if it dies, another takes over in 8s. */
  async acquireLease(matchId: string, runnerId: string): Promise<boolean> {
    const rows = await this.db.query(
      `update matches set runner_id = $2, lease_until = now() + ${LEASE}
       where id = $1 and (runner_id = $2 or lease_until < now())
       returning id`,
      [matchId, runnerId],
    );
    return rows.length === 1;
  }

  async releaseLease(matchId: string, runnerId: string) {
    await this.db.query(`update matches set lease_until = 'epoch' where id = $1 and runner_id = $2`, [matchId, runnerId]);
  }

  /**
   * Stores a ball and moves the match forward in one transaction. The update only
   * matches if we still hold the match and it is exactly one ball behind, which is
   * what guarantees seq has no gaps and no duplicates.
   */
  async commitBall(b: Ball, runnerId: string) {
    await this.db.tx(async (q) => {
      const moved = await q(
        `update matches set last_seq = $2, lease_until = now() + ${LEASE}
         where id = $1 and last_seq = $2 - 1 and runner_id = $3
         returning id`,
        [b.matchId, b.seq, runnerId],
      );
      if (moved.length !== 1) throw new LostLease(`match ${b.matchId} is no longer at seq ${b.seq - 1} under this runner`);
      await q(
        `insert into balls (match_id, seq, loop, innings, over, ball, batter, non_striker, bowler,
           runs_bat, extras, extra, runs, legal, wicket_kind, wicket_player, wicket_fielder,
           shot, zone, length, speed, score_runs, score_wickets, score_overs, ts)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)`,
        [
          b.matchId, b.seq, b.loop, b.innings, b.over, b.ball, b.batter, b.nonStriker, b.bowler,
          b.runsBat, b.extras, b.extra, b.runs, b.legal,
          b.wicket?.kind ?? null, b.wicket?.player ?? null, b.wicket?.fielder ?? null,
          b.shot, b.zone, b.length, b.speed, b.score.runs, b.score.wickets, b.score.overs, b.ts,
        ],
      );
    });
  }
}
