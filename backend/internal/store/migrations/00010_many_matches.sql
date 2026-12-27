-- +goose Up
-- What staff can set about a match. Until now there was only the demo, which is always live.
alter table matches
  add column phase       text not null default 'live' check (phase in ('upcoming', 'live', 'paused', 'finished')),
  add column shown       boolean not null default true, -- switched off, only staff see it and nothing is played
  add column scoring     text not null default 'auto' check (scoring in ('auto', 'manual')),
  add column repeats     boolean not null default false, -- a new match starts when one ends
  add column interval_ms int check (interval_ms between 1000 and 60000), -- between balls; empty is the server's own
  add column pitch       text not null default '' check (pitch in ('', 'batting', 'bowling')),
  add column favourite   text not null default '', -- the id of the stronger team
  add column starts_at   timestamptz,
  add column note        text not null default '',
  -- Goes up with every change to the match itself, but not with its balls. A ball is only
  -- saved if whoever bowled it knew the latest version.
  add column version     int not null default 1,
  -- A fan who last saw a ball before this one needs the whole scoreboard again.
  add column reset_seq   int not null default 0;
update matches set repeats = true where id = 'demo';

alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('fan', 'moderator', 'admin'));

-- Which matches a moderator may change.
create table match_moderators (
  match_id text not null references matches(id) on delete cascade,
  user_id  uuid not null references users(id) on delete cascade,
  primary key (user_id, match_id)
);

-- +goose Down
drop table match_moderators;
update users set role = 'fan' where role = 'moderator';
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('fan', 'admin'));
alter table matches
  drop column phase, drop column shown, drop column scoring, drop column repeats, drop column interval_ms, drop column pitch,
  drop column favourite, drop column starts_at, drop column note, drop column version, drop column reset_seq;
