-- +goose Up
alter table users add column email_confirmed boolean not null default false;

-- The code we last emailed to somebody, one for each purpose. A new one takes the place of the old.
create table email_codes (
  user_id    uuid not null references users (id) on delete cascade,
  purpose    text not null check (purpose in ('confirm', 'reset')),
  code_hash  bytea not null,
  expires_at timestamptz not null,
  tries      integer not null default 0,
  primary key (user_id, purpose)
);

-- +goose Down
drop table email_codes;
alter table users drop column email_confirmed;
