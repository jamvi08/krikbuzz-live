import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';

type Row = Record<string, any>;
export type Query = <T = Row>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface Db {
  query: Query;
  /** Runs several statements atomically: all of them happen or none do. */
  tx<T>(fn: (query: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** Real Postgres when a URL is given; otherwise PGlite, which is Postgres running inside this process. */
export async function openDb(opts: { url?: string; dataDir?: string }): Promise<Db> {
  const db = opts.url ? openPostgres(opts.url) : await openPglite(opts.dataDir);
  await migrate(db);
  return db;
}

function openPostgres(url: string): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: 8,
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
  });
  // An idle connection dropping must not crash the server; the next query opens a new one.
  pool.on('error', (err) => console.error('postgres idle connection error:', err.message));
  return {
    query: async (sql, params) => (await pool.query(sql, params)).rows as any,
    async tx(fn) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('begin');
        const result = await fn(async (sql, params) => (await client.query(sql, params)).rows as any);
        await client.query('commit');
        return result;
      } catch (err) {
        await client.query('rollback').catch((e: Error) => (broken = e));
        throw err;
      } finally {
        client.release(broken);
      }
    },
    close: () => pool.end(),
  };
}

async function openPglite(dataDir?: string): Promise<Db> {
  if (dataDir) mkdirSync(dirname(dataDir), { recursive: true });
  const lite = await PGlite.create(dataDir);
  return {
    query: async (sql, params) => (await lite.query(sql, params)).rows as any,
    tx: (fn) => lite.transaction((t) => fn(async (sql, params) => (await t.query(sql, params)).rows as any)) as any,
    close: () => lite.close(),
  };
}

/** Append only: never edit a migration that has already run somewhere. */
const MIGRATIONS: string[][] = [
  [
    `create table matches (
      id          text primary key,
      title       text not null,
      venue       text not null,
      overs       int  not null check (overs > 0),
      teams       jsonb not null,
      last_seq    int  not null default 0,
      runner_id   text,
      lease_until timestamptz not null default 'epoch',
      created_at  timestamptz not null default now()
    )`,
    `create table balls (
      match_id       text not null references matches(id),
      seq            int  not null check (seq > 0),
      loop           int  not null,
      innings        smallint not null check (innings in (1, 2)),
      over           smallint not null check (over > 0),
      ball           smallint not null check (ball between 1 and 6),
      batter         text not null,
      non_striker    text not null,
      bowler         text not null,
      runs_bat       smallint not null,
      extras         smallint not null,
      extra          text check (extra in ('wide', 'noball', 'bye', 'legbye')),
      runs           smallint not null check (runs = runs_bat + extras),
      legal          boolean not null check (legal = (extra is null or extra in ('bye', 'legbye'))),
      wicket_kind    text check (wicket_kind in ('bowled', 'caught', 'lbw', 'runout', 'stumped')),
      wicket_player  text,
      wicket_fielder text,
      shot           text,
      zone           text,
      length         text not null,
      speed          smallint not null,
      score_runs     smallint not null,
      score_wickets  smallint not null,
      score_overs    text not null,
      ts             timestamptz not null,
      primary key (match_id, seq)
    )`,
    `create index balls_by_loop on balls (match_id, loop, seq)`,
  ],
];

async function migrate(db: Db) {
  await db.tx(async (q) => {
    // Two instances starting together must not both run the same migration.
    await q('select pg_advisory_xact_lock(727001)');
    await q('create table if not exists schema_migrations (version int primary key, applied_at timestamptz not null default now())');
    const [row] = await q<{ v: number }>('select coalesce(max(version), 0)::int as v from schema_migrations');
    for (let v = row!.v; v < MIGRATIONS.length; v++) {
      for (const statement of MIGRATIONS[v]!) await q(statement);
      await q('insert into schema_migrations (version) values ($1)', [v + 1]);
    }
  });
}
