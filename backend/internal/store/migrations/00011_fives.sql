-- +goose Up
-- My Five: the five players a fan picked for one match, and the five of the computer they
-- play against. Points are worked out from the balls. They are only written here when the
-- match ends, because the next one then takes its place on the scoreboard.
create table fives (
  match_id   text not null references matches(id),
  loop       int  not null,
  user_id    uuid not null references users(id),
  -- The first over that counts.
  innings    smallint not null check (innings in (1, 2)),
  over       smallint not null check (over > 0),
  players    text[] not null check (cardinality(players) = 5),
  captain    text not null,
  vice       text not null,
  rival         text[] not null check (cardinality(rival) = 5),
  rival_captain text not null,
  rival_vice    text not null,
  -- Halves are possible: a vice-captain earns one and a half times the points.
  points       double precision,
  rival_points double precision,
  created_at timestamptz not null default clock_timestamp(),
  -- One five per fan per match, however many arrive at once.
  primary key (match_id, loop, user_id)
);

-- +goose Down
drop table fives;
