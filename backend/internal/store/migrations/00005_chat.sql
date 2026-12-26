-- +goose Up
-- Only messages that passed moderation are ever stored.
create table chat_messages (
  id         bigint generated always as identity primary key,
  match_id   text not null references matches(id),
  user_id    uuid not null references users(id),
  text       text not null check (char_length(text) between 1 and 280),
  created_at timestamptz not null default clock_timestamp()
);

create index chat_by_match on chat_messages (match_id, id);

-- +goose Down
drop table chat_messages;
