-- +goose Up
-- Teams and players that last longer than one match. Each player has a page with who they are
-- and what they did in every match.
create table photos (
  id         text primary key, -- a hash of the picture, so an address never comes to mean another one
  jpeg       bytea not null,
  created_at timestamptz not null default now()
);

create table teams (
  id         text primary key,
  name       text not null,
  short      text not null,
  photo      text references photos(id),
  created_at timestamptz not null default now()
);
create unique index teams_by_name on teams (lower(name));

create table players (
  id       text primary key,
  team_id  text not null references teams(id) on delete cascade,
  position int  not null, -- in the batting order
  name     text not null,
  role     text not null check (role in ('bat', 'wk', 'all', 'bowl')),
  bowls    text not null default '' check (bowls in ('', 'pace', 'spin')),
  photo    text references photos(id),
  shirt    smallint check (shirt between 0 and 999),
  born     date,
  home     text not null default '',
  bats     text not null default '' check (bats in ('', 'right', 'left')),
  style    text not null default '', -- of bowling, in words
  about    text not null default '',
  facts    jsonb not null default '[]' -- whatever else there is to say: [{"label", "value"}]
);
create unique index players_by_name on players (team_id, lower(name));

-- What a player did in one match: worked out from the balls when the match ended or, without a
-- match_id, from a file that the admin uploaded.
create table scores (
  id        bigint generated always as identity primary key,
  player_id text not null references players(id) on delete cascade,
  match_id  text references matches(id) on delete cascade,
  loop      int,
  played_at timestamptz not null,
  title     text not null,
  against   text not null default '',
  result    text not null default '',
  runs      int, -- empty if they did not bat
  balls     int, -- empty if they did not bat or nobody counted
  fours     int not null default 0,
  sixes     int not null default 0,
  how_out   text not null default '', -- empty is not out
  bowled    int, -- legal balls, empty if they did not bowl
  maidens   int not null default 0,
  conceded  int not null default 0,
  wickets   int not null default 0,
  catches   int not null default 0,
  stumpings int not null default 0,
  run_outs  int not null default 0,
  check ((match_id is null) = (loop is null))
);
create unique index scores_by_match on scores (match_id, loop, player_id);
create unique index scores_uploaded on scores (player_id, played_at, lower(title)) where match_id is null;
create index scores_by_player on scores (player_id, played_at desc, id desc);

-- The teams to start from. They are made up on purpose: about real players an AI knows things
-- that nobody told it here.
insert into teams (id, name, short) values
  ('kok', 'Konkan Kraits', 'KOK'), ('dec', 'Deccan Dynamos', 'DEC'), ('kav', 'Kaveri Cranes', 'KAV'),
  ('tha', 'Thar Falcons', 'THA'), ('gan', 'Ganga Gliders', 'GAN'), ('bra', 'Brahmaputra Rhinos', 'BRA');
insert into players (id, team_id, position, name, role, bowls)
select replace(lower(name), ' ', '-'), team, position, name, split_part(kind, ' ', 1), split_part(kind, ' ', 2)
from (values
  ('kok', 1, 'Ishaan Velkar', 'bat'),
  ('kok', 2, 'Rohan Naik', 'bat'),
  ('kok', 3, 'Advait Sawant', 'bat'),
  ('kok', 4, 'Yash Gokhale', 'wk'),
  ('kok', 5, 'Tanmay Parab', 'bat'),
  ('kok', 6, 'Neel Kadam', 'all pace'),
  ('kok', 7, 'Omkar Rane', 'all spin'),
  ('kok', 8, 'Sahil Mhatre', 'bowl pace'),
  ('kok', 9, 'Farhan Kazi', 'bowl spin'),
  ('kok', 10, 'Jai Tandel', 'bowl pace'),
  ('kok', 11, 'Kabir Dalvi', 'bowl pace'),
  ('dec', 1, 'Aarush Bodhan', 'bat'),
  ('dec', 2, 'Manav Rathi', 'bat'),
  ('dec', 3, 'Nikhil Vemula', 'wk'),
  ('dec', 4, 'Devansh Kolli', 'bat'),
  ('dec', 5, 'Pranav Goud', 'bat'),
  ('dec', 6, 'Tariq Ansari', 'all spin'),
  ('dec', 7, 'Vikram Sagar', 'all pace'),
  ('dec', 8, 'Zubin Shaikh', 'bowl spin'),
  ('dec', 9, 'Harsha Mudigonda', 'bowl pace'),
  ('dec', 10, 'Ritvik Alluri', 'bowl pace'),
  ('dec', 11, 'Kiran Palnati', 'bowl pace'),
  ('kav', 1, 'Arvind Selvam', 'bat'),
  ('kav', 2, 'Surya Manickam', 'bat'),
  ('kav', 3, 'Dinesh Pillai', 'bat'),
  ('kav', 4, 'Karthik Thevan', 'wk'),
  ('kav', 5, 'Joel Fernando', 'bat'),
  ('kav', 6, 'Bala Murugesan', 'all spin'),
  ('kav', 7, 'Gokul Anandan', 'all pace'),
  ('kav', 8, 'Imran Sharief', 'bowl pace'),
  ('kav', 9, 'Prakash Vaidyan', 'bowl spin'),
  ('kav', 10, 'Naveen Kumaran', 'bowl pace'),
  ('kav', 11, 'Sathya Ilango', 'bowl pace'),
  ('tha', 1, 'Udai Rathore', 'bat'),
  ('tha', 2, 'Lakshya Bhati', 'bat'),
  ('tha', 3, 'Mohit Solanki', 'wk'),
  ('tha', 4, 'Veer Shekhawat', 'bat'),
  ('tha', 5, 'Jatin Purohit', 'bat'),
  ('tha', 6, 'Hemant Godara', 'all pace'),
  ('tha', 7, 'Salman Khokhar', 'all spin'),
  ('tha', 8, 'Bhanu Deora', 'bowl pace'),
  ('tha', 9, 'Rajan Vyas', 'bowl spin'),
  ('tha', 10, 'Dhruv Bishnoi', 'bowl pace'),
  ('tha', 11, 'Moti Meghwal', 'bowl pace'),
  ('gan', 1, 'Anirban Tripathi', 'bat'),
  ('gan', 2, 'Samar Mishra', 'bat'),
  ('gan', 3, 'Rehan Siddiqui', 'bat'),
  ('gan', 4, 'Alok Dubey', 'wk'),
  ('gan', 5, 'Prateek Awasthi', 'bat'),
  ('gan', 6, 'Vivek Nishad', 'all spin'),
  ('gan', 7, 'Chandan Yadav', 'all pace'),
  ('gan', 8, 'Faiz Qureshi', 'bowl pace'),
  ('gan', 9, 'Mukul Pandit', 'bowl spin'),
  ('gan', 10, 'Tarun Kashyap', 'bowl pace'),
  ('gan', 11, 'Golu Maurya', 'bowl pace'),
  ('bra', 1, 'Bikram Gogoi', 'bat'),
  ('bra', 2, 'Partha Hazarika', 'bat'),
  ('bra', 3, 'Rituraj Kalita', 'wk'),
  ('bra', 4, 'Abhro Sengupta', 'bat'),
  ('bra', 5, 'Daniel Lyngdoh', 'bat'),
  ('bra', 6, 'Mriganka Deka', 'all pace'),
  ('bra', 7, 'Sourin Bagchi', 'all spin'),
  ('bra', 8, 'Tenzin Bhutia', 'bowl pace'),
  ('bra', 9, 'Nabin Chetia', 'bowl spin'),
  ('bra', 10, 'Kaushik Phukan', 'bowl pace'),
  ('bra', 11, 'Rubul Saikia', 'bowl pace')
) as ready(team, position, name, kind);

-- +goose Down
drop table scores;
drop table players;
drop table teams;
drop table photos;
