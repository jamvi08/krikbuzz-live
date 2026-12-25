-- +goose Up
create table users (
  id                  uuid primary key default gen_random_uuid(),
  email               text not null unique check (email = lower(email)),
  name                text not null,
  password_hash       text not null,
  -- Tokens issued before this moment no longer work.
  password_changed_at timestamptz not null,
  role                text not null default 'fan' check (role in ('fan', 'admin')),
  created_at          timestamptz not null default now()
);

-- +goose Down
drop table users;
