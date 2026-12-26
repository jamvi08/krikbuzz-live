-- +goose Up
-- The phones that asked for wicket alerts. The address and keys come from the browser.
create table push_subscriptions (
  match_id text not null references matches(id),
  endpoint text not null, -- where the browser's maker takes messages for this phone
  user_id  uuid not null references users(id),
  p256dh   text not null, -- the phone's public key: only that phone can read what we send
  auth     text not null,
  until    timestamptz not null, -- alerts pause after this, unless the app is opened again
  primary key (match_id, endpoint)
);

create index push_by_user on push_subscriptions (match_id, user_id);

-- +goose Down
drop table push_subscriptions;
