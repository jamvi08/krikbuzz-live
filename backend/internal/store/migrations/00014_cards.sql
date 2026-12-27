-- +goose Up
-- The score on the lock screens of iPhones: where Apple takes the news of each match.
create table cards (
  match_id text primary key references matches(id) on delete cascade,
  channel  text not null,
  asked    timestamptz not null default now() -- when a phone last wanted a card
);

-- +goose Down
drop table cards;
