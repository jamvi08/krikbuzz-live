-- +goose Up
-- What the AI wrote about the match: a line for every ball, a summary of every innings.
create table stories (
  id         bigint generated always as identity primary key,
  match_id   text not null,
  seq        int  not null, -- the ball it is about; for a summary, the last of the innings
  kind       text not null check (kind in ('commentary', 'summary')),
  body       jsonb not null, -- exactly what fans are sent
  created_at timestamptz not null default clock_timestamp(),
  foreign key (match_id, seq) references balls (match_id, seq),
  unique (match_id, seq, kind)
);

create index stories_by_match on stories (match_id, id);

-- +goose Down
drop table stories;
