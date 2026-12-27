# Architecture

How Krikbuzz Live is built, what it stores, and what we gave up for what. How to run it is in [README.md](README.md).

## The picture

```mermaid
flowchart TB
  web["Website<br/>React, works offline"]
  app["Phone app<br/>Expo, Kotlin and Swift"]
  cf["Cloudflare"]
  subgraph box["One Linux server, Docker Compose"]
    nginx["nginx<br/>HTTPS, serves the page, shares out the fans"]
    api1["Go server 1<br/>API, WebSocket hub, bowler"]
    api2["Go server 2<br/>API, WebSocket hub, bowler"]
    redis[("Redis<br/>news between servers, limits")]
    pg[("Postgres<br/>everything that must last")]
  end
  ai["Groq and Gemini<br/>commentary, questions, moderation"]
  push["Push services of Google,<br/>Apple, Mozilla, Microsoft"]
  mail["Mailgun<br/>emailed codes"]

  web -->|"/api and /ws"| cf
  app -->|"/api and /ws"| cf
  cf --> nginx
  nginx --> api1 & api2
  api1 & api2 <--> redis
  api1 & api2 --> pg
  api1 & api2 -.->|"beside the match, never before a ball"| ai
  api1 & api2 -.-> push
  api1 & api2 -.-> mail
```

Both Go servers are the same program and do everything. If one stops, nginx sends its fans to the other.

## The life of one ball

```mermaid
sequenceDiagram
  participant B as Go server that bowls
  participant P as Postgres
  participant R as Redis
  participant O as Other Go server
  participant F as Fans
  B->>P: One transaction: next seq, the ball, points if the over ended
  P-->>B: Saved
  B->>F: Ball to the fans on this server
  B->>R: Publish the ball
  R->>O: Ball
  O->>F: Ball to the fans on that server
  B-->>P: Later: the line of commentary
  P-->>F: Commentary, as a message of its own
```

1. **One bowler.** Every server could bowl, but only the one that holds the match does. The right to it is a lease in the `matches` row and runs out 0.3 seconds after a ball is late. Then the other server takes over.
2. **Saved first, shown second.** A ball gets the next number (`seq`) in the same transaction that stores it. The update only works if the match is exactly one ball behind and the server still holds the lease, so in play there is never a gap or a duplicate.
3. **Redis is only a messenger.** If it loses a ball, the other server sees the gap in `seq` and reads the ball from Postgres. Nothing is kept only in Redis, except counters for limits and answers of the AI that can be asked for again.
4. **The AI is never in the way.** Its line comes later, as another message.

## How a fan gets missed balls

The phone remembers the last `seq` it saw and reconnects with `/ws?matchId=demo&since=142`. On the server, every fan has a bookmark, and one loop does all the work: send everything after the bookmark, wait for more, repeat (`follow` in `backend/internal/live/hub.go`). Catching up and watching live are the same loop, so no ball can fall between the two.

The last 500 balls, about 20 minutes, are in memory. Older ones come from Postgres. If staff took a ball back or changed the match meanwhile, the fan gets the whole scoreboard first.

## The required contract

These are the calls of the brief, exactly as written there. The routes are in `backend/internal/api/api.go`.

| Call | Who | Answer |
|---|---|---|
| `GET /api/health` | Anyone | `{"status":"ok"}` |
| `POST /api/auth/signup` `{email,password,name}` | Anyone | `{token, user}`, 400, 409 if the email is taken |
| `POST /api/auth/login` `{email,password}` | Anyone | `{token, user}`, 401 |
| `GET /api/matches` | Anyone | `{matches}`; one always has the id `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Anyone | `{balls}`, every ball after `seq` |
| `WS /ws?matchId=<id>&since=<seq>` | Anyone | Every ball as JSON with `"type":"ball"` and a rising `seq` |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | Signed in | 201, 400, 401, 409 if the over has started or is already predicted |
| `GET /api/matches/:id/leaderboard` | Anyone | `{leaderboard}` |
| `POST /api/matches/:id/chat` `{text}` | Signed in | 201, 401, 422 for abuse, 429 for the 6th message in 10 seconds |
| `POST /api/matches/:id/ask` `{question}` | Signed in | `{answer}` |
| `POST /api/matches/:id/simulate` | Admin | 401 without a sign-in, 403 for a fan |

Sign-in is a bearer token. Everything else on the WebSocket (`snapshot`, `status`, `ready`, `commentary`, `summary`, `chat`, `leaderboard`, `fives`, `beat` and others) has a `type` of its own, so counting balls stays simple.

## Data model

Postgres. The tables are made by the numbered files in `backend/internal/store/migrations`, which the server runs when it starts.

```mermaid
erDiagram
  matches ||--o{ balls : "has"
  matches ||--o{ predictions : "has"
  matches ||--o{ fives : "has"
  matches ||--o{ chat_messages : "has"
  matches ||--o{ push_subscriptions : "has"
  matches ||--o{ match_moderators : "is run by"
  balls ||--o{ stories : "is told in"
  users ||--o{ predictions : "makes"
  users ||--o{ fives : "picks"
  users ||--o{ chat_messages : "writes"
  users ||--o{ push_subscriptions : "asks for"
  users ||--o{ email_codes : "gets"
  users ||--o{ match_moderators : "is"
  users ||--o{ team_owners : "is"
  teams ||--o{ team_owners : "belongs to"
  teams ||--o{ players : "has"
  players ||--o{ scores : "made"
  matches ||--o{ scores : "ended with"
  photos ||--o{ players : "shows"
  photos ||--o{ teams : "shows"
  matches {
    text id PK
    jsonb teams
    int last_seq
    text runner_id "who bowls"
    timestamptz lease_until
    int version "goes up when staff change it"
  }
  balls {
    text match_id PK
    int seq PK
    int loop "which repeat of the match"
    smallint innings
    smallint over
    boolean legal
    smallint runs
  }
  predictions {
    text match_id PK
    int loop PK
    smallint innings PK
    smallint over PK
    uuid user_id PK
    text bucket "0-5, 6-10 or 11+"
    smallint points "0, 3 or 10"
  }
  fives {
    text match_id PK
    int loop PK
    uuid user_id PK
    text_array players
    text captain
    text vice
  }
  users {
    uuid id PK
    text email UK
    text password_hash "bcrypt"
    text role "fan, owner, moderator or admin"
  }
  stories {
    text match_id FK
    int seq FK
    text kind "commentary or summary"
    jsonb body
  }
```

What the database itself makes sure of, whatever the code does:

- **One ball per number:** the key of `balls` is the match and `seq`.
- **One prediction per fan per over, and one five per fan per match:** the primary keys. Twenty copies sent at once save one.
- **No prediction after the over has started:** saving a ball and saving a prediction take turns on one lock.
- **Points are neither lost nor given twice:** they are written in the same transaction as the ball that ends the over.
- **The numbers of a ball add up:** checks on `runs` and `legal`.

The scoreboard is not stored. It is worked out from the balls, by the same rules in Go and in TypeScript, and a test plays hundreds of matches and compares the two.

## How the AI is kept honest

- **It writes blanks, code writes the numbers.** `{batter} has to go, for {runs} from {balls}.` A checker throws away any line with a digit, a name, or something that did not happen.
- **For questions it only chooses what to look up**, from a fixed list. Code reads the balls and writes the answer. What is not on the list is refused.
- **It may fail at any time.** Commentary then comes from a collection, moderation from a word list, and the common questions need no AI at all.

More in [README.md](README.md#how-the-ai-is-kept-from-making-things-up). The models are in its [AI usage log](README.md#ai-usage-log).

## Trade-offs

| We chose | Instead of | What we get | What it costs |
|---|---|---|---|
| Go for the server | Node, which the first version used | One small program that serves many connections at once | The scoring rules exist twice, in Go and TypeScript. A test compares them |
| Plain WebSockets | Socket.IO | Any client can connect, also the test of the judges | We wrote reconnecting and catching up ourselves |
| Postgres as the truth, Redis as a messenger | Redis Streams or Kafka | One place to look, and a lost message heals itself | Every ball waits for one database transaction |
| A lease in Postgres for who bowls | A separate scheduler | No extra part, and another server takes over by itself | The two servers depend on one database |
| Points in the transaction of the ball | A job afterwards | Never lost, never doubled, nothing to repair | The last ball of an over waits for all its predictions |
| Every ball saved before it is shown | Showing it first | A crash cannot take back what fans have seen | A slow database slows the match |
| Fixed questions for Ask | Letting the AI write SQL or search text | It cannot invent a number | It refuses questions that somebody could answer from the data |
| Recorded voices | Live speech for every ball | Free for any number of fans, and no waiting | It says phrases and names, not free sentences |
| One server with Docker Compose | Kubernetes or a cloud database | No money, and little to learn | One machine is one point of failure |
| The website's rules imported by the phone app | A second copy | Both always agree | A change on the website can break the app, so its tests run then too |

## What breaks first at 100,000 fans

1. **The single machine.** It cannot hold 100,000 open connections. The servers already talk through Redis, so more of them behind a load balancer is the first step.
2. **Chat.** If 1% of the fans write every 10 seconds, that is 100 messages a second for 100,000 people: 10 million deliveries a second. We would split the chat into rooms or show a sample.
3. **The end of an over and of a match.** Points are saved with the ball. With 20,000 fives on a laptop, the last ball of a match came 2 seconds late. We would do it right after the ball, in a job that is safe to repeat.
4. **Everybody coming back at once** after a break in the network. Recent balls come from memory, and phones wait a random moment before they try again.

Sending the balls is the easy part: one small message every 2.5 seconds.
