-- +goose Up
-- What there is to say about a team, and who plays in it.
alter table teams
  add column about   text not null default '',
  add column ground  text not null default '',
  add column city    text not null default '',
  add column coach   text not null default '',
  add column founded smallint check (founded between 1700 and 2200),
  add column captain text references players(id) on delete set null,
  add column facts   jsonb not null default '[]'; -- whatever else there is to say: [{"label", "value"}]

-- Whether they are in the eleven, or on the bench. A new match starts with the eleven.
alter table players add column playing boolean not null default true;
-- Until somebody chooses, it is the first wicket-keeper and the first ten others.
with ranked as (
  select id, role, row_number() over (partition by team_id, role = 'wk' order by position) as n,
         bool_or(role = 'wk') over (partition by team_id) as keeper
  from players
)
update players p set playing = false from ranked r
where r.id = p.id and case r.role when 'wk' then r.n > 1 else r.n > 11 - r.keeper::int end;

alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('fan', 'owner', 'moderator', 'admin'));

-- Who looks after a team. A moderator can do that too, and then stays a moderator.
create table team_owners (
  team_id text not null references teams(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  primary key (user_id, team_id)
);

-- +goose Down
drop table team_owners;
update users set role = 'fan' where role = 'owner';
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check check (role in ('fan', 'moderator', 'admin'));
alter table players drop column playing;
alter table teams drop column about, drop column ground, drop column city, drop column coach, drop column founded, drop column captain, drop column facts;
