-- +goose Up
-- True on the last ball of an innings, so that no prediction is taken for the overs that
-- were still to come.
alter table balls add column ends_innings boolean not null default false;

-- Predictions that got in just after such a ball were never scored. Their over never came.
update predictions p set points = 0
where points is null and exists (
  select 1 from balls b
  where b.match_id = p.match_id and (b.loop, b.innings) > (p.loop, p.innings));

-- +goose Down
alter table balls drop column ends_innings;
