-- +goose Up
create table predictions (
  match_id   text not null references matches(id),
  loop       int  not null,
  innings    smallint not null check (innings in (1, 2)),
  over       smallint not null check (over > 0),
  user_id    uuid not null references users(id),
  bucket     text not null check (bucket in ('0-5', '6-10', '11+')),
  -- Both are empty until the over ends. An over that never comes, because the innings
  -- ended first, gets 0 points and keeps runs empty.
  runs       smallint,
  points     smallint check (points in (0, 3, 10)),
  -- The moment it was written, not the moment its transaction began.
  created_at timestamptz not null default clock_timestamp(),
  -- One prediction per fan per over, however many arrive at once.
  primary key (match_id, loop, innings, over, user_id)
);

create index predictions_by_fan on predictions (match_id, user_id);

-- +goose Down
drop table predictions;
