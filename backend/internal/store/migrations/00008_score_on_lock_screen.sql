-- +goose Up
-- Some fans want the score on their lock screen after every over, and not only the wickets.
alter table push_subscriptions add column overs boolean not null default false;

-- +goose Down
alter table push_subscriptions drop column overs;
