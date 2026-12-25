-- +goose Up
create table matches (
  id          text primary key,
  title       text not null,
  venue       text not null,
  overs       int  not null check (overs > 0),
  teams       jsonb not null,
  last_seq    int  not null default 0,
  runner_id   text,
  lease_until timestamptz not null default 'epoch',
  created_at  timestamptz not null default now()
);

create table balls (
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
);

create index balls_by_loop on balls (match_id, loop, seq);

-- +goose Down
drop table balls;
drop table matches;
