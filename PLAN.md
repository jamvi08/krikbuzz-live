# Krikbuzz Live: project plan

Last updated: 27 Dec 2026. Deadline: about 27 Dec (confirm the exact time).

New to a word like "seq" or "WebSocket"? See the glossary in section 12.

## 1. What we are building

A live cricket app for phones. A fake match plays forever, one ball every 2.5 seconds. Fans watch the score, predict runs, chat, and ask an AI about the match.

We make five promises:

1. Every fan sees each ball in under 1 second.
2. A fan who loses network gets every missed ball, in order, when they come back.
3. Fans can predict, chat and ask questions.
4. The AI never makes up a number.
5. It works well on a phone.

## 2. Where the points are

| Area | Points | What the judges check | How we prove it |
|---|---|---|---|
| Realtime | 20 | 50 fans on our live link, every ball within 1 s, reconnect replay | Our own 50-fan test, run against the real server |
| AI features | 18 | Answers come from data, guardrails | Code computes every number; a checker rejects invented ones |
| Predictions | 15 | Locking, scoring, no double predictions | Database rules, plus tests that try to cheat |
| Engineering | 15 | Tests, docs, commits, UX | Tests on every push, README, a commit per step |
| Live feed | 12 | Numbered balls, replay, correct scorecard | 200 simulated matches where every scorecard must add up |
| Auth and roles | 10 | Secure login, roles checked on the server | Tests for fan, admin and logged-out users |
| Fan chat | 10 | Realtime, rate limit, AI moderation | Tests for the 6th message and for abuse |
| Bonus | +30 | Any bonus feature working live | Offline scorecard, wicket alerts, voice Ask |

Order of work: all mandatory items first, then bonus, then extras.

## 3. Tech stack

| Part | Tool | What it does |
|---|---|---|
| Frontend | React + TypeScript, built with Vite | The screens the fan sees |
| Frontend hosting | nginx on our server, behind Cloudflare | Serves the frontend files |
| Backend | Go | The server: API, live updates, simulator |
| API routes | chi | Maps a web address like `/api/health` to Go code |
| Live updates | coder/websocket | Keeps an open line to each phone |
| Database | Postgres (with pgx and goose) | Keeps users, balls, predictions and chat for good |
| Fast temporary store | Redis (with go-redis) | Passes messages between servers; counts chat messages for the rate limit |
| Login | JWT + bcrypt | Login tokens; safe password storage |
| AI | Groq, with Gemini as backup | Commentary, questions, chat moderation |
| Backend hosting | One Ubuntu server with Docker Compose | Runs everything on one machine |
| HTTPS | nginx + Let's Encrypt | Secure address for the page and the backend |
| Deploy | GitHub Actions | Tests every push to main, then puts it online |
| Tests | Go's test tool, Vitest, GitHub Actions | Catch mistakes on every push |
| Bonus | A hand-written service worker, webpush-go, Web Speech API | Offline mode, wicket alerts, voice |

We are not using Socket.IO (the judges' plain WebSocket test would fail), a vector database or LangChain (we need exact numbers, and those come from SQL), or Kubernetes (too much for two days).

## 4. How the pieces fit

```
   Fan's phone  ----  https://hyperfluid.live
                        page, /api (normal requests), /ws (live updates)
                                          |
                                     Cloudflare
                                          |
   Our server ----------------------------v-----------------
   |  nginx (HTTPS, the page, shares fans between servers) |
   |      |                    |                           |
   |  Go server 1          Go server 2                     |
   |      |    \            /    |                         |
   |      |     Redis (passes messages between servers)    |
   |      |                      |                         |
   |      +------ Postgres ------+   (permanent storage)   |
   ---------------------------------------------------------
                         |
                    Groq / Gemini (AI, outside our machine)
```

### The life of one ball

1. **Bowl.** Only one Go server is the "bowler" at a time. Its simulator creates the next ball.
2. **Save.** One database step saves the ball with the next number (`seq`). The same step locks predictions for a new over and scores the over that just ended.
3. **Publish.** The ball is sent to Redis.
4. **Fan out.** Both Go servers hear it from Redis and send it to their connected fans.
5. **Commentary.** In the background, the AI writes one line for the ball. It arrives as a separate message, so a slow AI never delays the score.

The ball is always saved before it is shown. A fan can never see a ball that a crash would lose.

### When a fan reconnects

1. The phone remembers the last `seq` it received.
2. It reconnects with that number: `/ws?matchId=demo&since=142`.
3. The server sends every ball after 142, in order.
4. Then it switches the fan to live balls. The server tracks the last ball sent to each fan, so nothing is skipped or sent twice.

## 5. What is stored where

### Postgres (permanent)

| Table | Holds |
|---|---|
| `users` | Name, email, password hash, role (fan, moderator, team owner or admin) |
| `matches` | Teams, players, last `seq`, and how staff have set the match up |
| `match_moderators` | Which matches each moderator may change |
| `teams`, `players` | Who can play: names, details, the order they bat, and who of them plays now |
| `team_owners` | Who looks after which team |
| `scores` | What each player did in each match that is over, and older matches from CSV files |
| `photos` | Small pictures of players and teams, by a hash of what is in them |
| `balls` | Every delivery with its `seq` |
| `predictions` | One row per fan per over, with the points earned |
| `fives` | One row per fan per match for My Five: the players, the five of the computer, the over it starts with, and the final points |
| `chat_messages` | Messages that passed moderation |
| `commentary` | The AI line for each ball |
| `summaries` | The AI summary for each innings |
| `push_subscriptions` | Phones that asked for wicket alerts |

### Redis (fast and temporary)

| Used for | Why Redis |
|---|---|
| Passing balls, chat and leaderboard updates between the two Go servers | Both servers must send the same things to their fans |
| Chat rate limit counters | A fan's messages may reach different servers; the count must be shared |

If Redis restarts, no match data is lost. If Redis drops a message, the server notices the gap in `seq` and fetches the missing ball from Postgres.

## 6. The API contract

The judges' tests use these exactly, so we do not change them.

| Request | Who can call | Success | Errors |
|---|---|---|---|
| `GET /api/health` | Anyone | `{ "status": "ok" }` | |
| `POST /api/auth/signup` `{email,password,name}` | Anyone | `{ token, user }` | 400 bad input, 409 email taken |
| `POST /api/auth/login` `{email,password}` | Anyone | `{ token, user }` | 401 wrong email or password |
| `GET /api/matches` | Anyone | List of matches | |
| `GET /api/matches/:id/balls?since=<seq>` | Anyone | `{ "balls": [...] }`, every ball after `seq` | 400 bad `since`, 404 no match |
| `WS /ws?matchId=<id>&since=<seq>` | Anyone | Ball messages with `"type": "ball"` and a rising `seq` | 400, 404 |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | Logged-in fan | Saved | 401, 400 bad bucket, 409 already predicted or over started |
| `GET /api/matches/:id/leaderboard` | Anyone | Fans ranked by points | |
| `GET /api/matches/:id/five` | Logged-in fan | Their own fives, the newest two | 401 |
| `POST /api/matches/:id/five` `{players,captain,vice}` | Logged-in fan | Saved, and starts with the next over | 401, 400 not allowed, 409 already has one |
| `GET /api/matches/:id/form` | Anyone | Average points of each player in the last matches | |
| `GET /api/teams` | Anyone | Every team with its players | |
| `GET /api/teams/:id` | Anyone | One team: details, players, matches, last results, and how many it won | 404 |
| `GET /api/players/:id` | Anyone | The player, their career and their latest matches | 404 |
| `POST /api/matches/:id/chat` `{text}` | Logged-in fan | Saved and sent to all | 401, 429 too fast, 422 abusive |
| `POST /api/matches/:id/ask` `{question}` | Logged-in fan | `{ "answer": "..." }` | 401, 400 empty question |
| `POST /api/matches/:id/simulate` | Admin only | Simulator control | 401 logged out, 403 fan |

The admin portal has calls of its own under `/api/admin`, for the admin, the moderators and the owners of teams. README explains them.

Other live messages (`commentary`, `chat`, `leaderboard`, `fives`, `summary`, `status`, `beat`) use different `type` values, so they never disturb a test that counts balls.

## 7. Build phases

Each phase ends with a "done when" check. We do not start the next phase until the check passes.

### Phase 0: Setup

- **You:** a server (Ubuntu, Mumbai region, ports 22, 80 and 443 open, a fixed IP address) and a name that points to it. Get API keys from Groq and Google AI Studio.
- **Claude:** install Go, and arrange the folders: `backend/` (Go), `web/` (frontend), `deploy/` (server setup), `scripts/` (test tools).
- Keys and passwords go in a `.env` file on the server. Never in chat, never in git.
- **Done when:** you can log in to the server, and Go runs on the Mac.

### Phase 1: Match engine and live feed (M2, M3: 32 points)

Finished on 25 December. It replaced the earlier TypeScript version.

- **Scoring rules.** One function takes the score and one ball and returns the new score. Wides and no-balls add runs but do not count as balls of the over.
- **Simulator.** Bowls a realistic ball every 2.5 seconds. The rule is 3 seconds; the margin covers small delays. When a match ends, a new one starts and `seq` keeps counting.
- **Storage.** A ball is saved only if its `seq` is exactly one more than the last. This makes gaps and duplicates impossible.
- **Live hub.** Keeps a list of connected fans and sends each ball to all of them.
- **Replay.** Described in section 4.
- **Frontend.** The scoreboard and ball feed that already exist stay.
- **Done when:** 50 test fans all receive every ball; a fan who drops gets every missed ball in order; 200 simulated matches produce scorecards that add up; the Go rules and the frontend rules give the same scoreboard for all 200 matches.

### Phase 2: Go online, with two servers (G1)

Done on 27 December. We built and tested everything on the Mac first, one feature at a time.

- The server runs two Go servers, Postgres and Redis with Docker Compose, behind nginx.
- The page and the backend share one address, so the judges need only one link.
- Only one Go server bowls. If it stops, the other takes over within a few seconds.
- **Done when:** the 50-fan test passes against the live link; your phone on mobile data shows live scores; stopping one Go server does not stop the match.

### Phase 3: Login and roles (M1: 10 points)

Finished on 25 December.

- Passwords are stored as a bcrypt hash, never as plain text.
- Login returns a token that lasts 7 days. The app sends it with each request.
- Everyone signs up as a fan. Signup ignores any `role` the app sends. The one admin account is created from server settings.
- The server checks the role on every protected request. Hiding a button in the app is not security.
- Login attempts are limited, to slow down password guessing.
- **Done when:** on `/simulate`, a logged-out user gets 401, a fan gets 403 and the admin gets 200; signing up with `"role": "admin"` still creates a fan.

### Phase 4: Predictions and leaderboard (M4: 15 points)

Finished on 26 December.

- The fan picks a bucket for the next over: 0-5, 6-10 or 11+.
- **Locking.** The database step that saves the first ball of an over also closes predictions for it. No late prediction can slip in between.
- **One per fan per over.** A database rule enforces this, so two fast taps cannot both succeed.
- **Scoring.** When an over ends, the same database step gives points: 10 for the right bucket, 3 for a neighbouring bucket, 0 otherwise.
- **Leaderboard.** Total points per fan, sent live to everyone after each over.
- The demo match repeats, so each prediction also stores which repeat it belongs to.
- **Done when:** 20 copies of the same prediction sent at once save exactly one; a prediction for an over that has started is rejected; leaderboard totals match the sum of the points.

### Phase 5: Fan chat (M5: 10 points)

Finished on 26 December.

Each message goes through these checks, in order:

1. Logged in? If not, 401.
2. Between 1 and 280 characters? If not, 400.
3. Obvious abuse from a word list? If yes, 422.
4. More than 5 messages in 10 seconds? If yes, 429.
5. AI moderation says abusive? If yes, 422.
6. Save it and send it to everyone.

- The AI check knows cricket talk: "he killed that ball" is fine.
- If the AI is slow or down, the word list decision stands and chat keeps working.
- **Done when:** the 6th message in 10 seconds gets 429; an abusive message gets 422 and nobody sees it; a message appears on a second phone within a second.

### Phase 6: AI (M6 and G2: 18 points)

Finished on 26 December.

**No invented numbers.** The AI never writes a name or a number. It writes blanks, such as `{batter} has to go, for {runs} from {balls}.`, and Go code fills them in from our data. A checker throws away any line with a digit, a wrong number in words, a name, or something that did not happen.

**Commentary.** Wickets, fours, sixes, fifties and hundreds get a fresh AI line while someone is watching. All other balls get a line from a collection of over 600 that an AI wrote beforehand, checked by the same rules. The ball is always sent first; its line follows.

**Ask the match.** The AI only picks what to look up from a fixed list of about 30 things. Go code looks it up and writes the answer. If nothing on the list fits ("who will win the World Cup?"), the answer is a fixed refusal. The most common questions need no AI.

The players are fictional on purpose. The AI knows nothing about them except what we give it.

**Innings summary (G2).** When an innings ends, code collects the facts, and the AI writes two sentences and 3 highlights, with blanks again. If it breaks a rule twice, code writes a plain summary.

**AI budget.** Free AI plans cannot cover 28,800 balls a day. That is why the collection exists. When a free limit is used up, the other provider or the collection takes over.

- **Done when:** "who is the top scorer?" matches the scorecard exactly; "what is his career average?" is refused; turning the AI off does not stop balls, chat or answers to common questions.

### Phase 7: Complete frontend (M7)

- **Screens:** Live (scoreboard and ball feed), Predict (My Five, with its table), Chat, Ask, Account. The design will be chosen from demo screens first.
- **States:** a loading placeholder, a friendly empty state, an error with a retry button, and a "Reconnecting" notice.
- **Accessibility:** everything works by keyboard, buttons have labels, wickets and boundaries are announced to screen readers, text has strong contrast, tap targets are large.
- **Done when:** the app works on a 320-pixel-wide screen; every action can be done by keyboard; a screen reader can read the score.

### Phase 8: Bonus (+30 points)

Finished on 26 December, on this Mac. Still to try on a real phone, once the app is online.

1. **Offline scorecard.** The app installs like a phone app and shows the last scorecard with no network. A label says from when the score is.
2. **Wicket alerts.** A notification when a wicket falls, only for fans who turn it on.
3. **Voice Ask.** Speak a question and hear the answer. The button is hidden in browsers that do not support it.

- **Done when:** each one works on a real phone using the live link.

### Phase 8b: Your own ideas (27 December)

- [x] Fans pick a team; fours, sixes and wickets play as good or bad news for it.
- [x] Settings (team, lock screen alerts) moved from the Live screen to the Account page, so that Live only shows the match.
- [x] Score on the lock screen as one notification that replaces itself: every wicket, or also after every over. (The music player card was tried first and dropped.) iPhones offer only the wickets, because they pop up every notification. A card that stays and changes, like Swiggy's, needs a real iPhone app (Live Activity).
- [x] A drawn night stadium for fours, sixes and wickets, with paper over the whole page.
- [x] Voice commentary, recorded once with ElevenLabs: Liam in 10 languages, Sarah in English, Hindi and Marathi. Still to do: somebody who speaks each language to check the lines.
- [x] A cheer squad over the whole screen, translucent, with the fans in front of you; sad in the rain when your team suffers.
- [x] A quiet stadium hum all the time, drums with the dance, and a clear button that asks for the first click (the Mac was silent without it).
- [x] Emails through Mailgun: a code to confirm the address after signing up, and one for a forgotten password.
- [x] Crowd sound: roars for good news, groans for bad news, with a mute button on the scoreboard.

### Phase 9: Final checks and docs (Engineering: 15 points)

- README: what it is, how to run it, the architecture picture, and the walkthrough answers.
- A contract test script that checks every line of section 6 against the live link.
- Tests run on every push.
- A demo fan account and the admin account, ready for the judges.
- **Done when:** a fresh copy of the repo runs by following the README; the contract test and the 50-fan test both pass on the live link.

## 8. Schedule

The code is the quick part. Most of your time will go to setting up the server, testing on your phone, and learning the code for the walkthrough.

| When | Phases | Rough build time |
|---|---|---|
| 25 Dec | 1, 3, 4, 5 | About 3 hours |
| 26 Dec | 6, 7, 8, then 0 and 2 to go online | About 3 hours, plus the server and phone testing |
| 27 Dec | 9, then rehearse and submit | About 1 hour |

**Feature freeze:** in the last 6 hours before the deadline we only test, fix and rehearse. No new features.

## 9. Testing

| Test | What it proves |
|---|---|
| Scoring unit tests | Wides, no-balls, byes, strike changes, end of over |
| 200 simulated matches | Every scorecard adds up; `seq` has no gaps |
| Go and frontend comparison | Both give the same scoreboard for the same balls |
| 50-fan test on the live link | Every ball reaches every fan within 1 second |
| Reconnect tests | A returning fan gets every missed ball, in order, no duplicates |
| Race detector | No hidden timing bugs in the Go code |
| Prediction tests | Locking, double submits, correct points |
| Chat tests | 429 on the 6th message, 422 on abuse |
| AI tests | Invented numbers are rejected; unanswerable questions are refused |
| Contract test | Every line of section 6 works on the live link |

## 10. Risks and open questions

### Risks

| Risk | What we do |
|---|---|
| Free AI limits run out | Reuse AI lines, plain sentences as backup, Gemini as second provider |
| The server runs out of memory | Every container has a limit |
| Scoring rules exist in Go and in the frontend | A test feeds the same 200 matches to both and compares |
| A key leaks into the public repo | Keys only in `.env` on the server; scan before every push |

### Questions for the organisers

1. In predictions, is the first over number 0 or 1? We plan to use 1.
2. Does "3 for the next one" mean a neighbouring bucket? We plan to treat it that way.
3. Which success codes do the tests expect, 200 or 201?
4. What should `/simulate` do for an admin? We plan to let the admin start a match or bowl the next ball at once.

## 11. Walkthrough answers

**How does a reconnecting fan get missed balls?**
Every ball has a number, `seq`, that only goes up. The phone remembers the last one it saw and sends it when it reconnects. The server sends every ball after that number, in order, and then switches the fan to live. Recent balls come from memory, older ones from Postgres.

**How do you stop the AI from inventing stats?**
The AI never calculates. It picks a question type from a fixed list, our code fetches the real numbers, and the AI only writes the sentence. A checker rejects any sentence with a number or name that is not in the facts. Questions outside the list are refused. The players are fictional, so the AI has no outside knowledge to leak.

**What breaks first at 100,000 fans?**
1. **The single machine.** One small server cannot hold 100,000 open connections. Because servers already talk through Redis, we add more Go servers behind a load balancer.
2. **Chat.** If 1% of fans post every 10 seconds, that is about 10 million message deliveries a second. We would split chat into rooms or show a sample.
3. **Scoring an over.** Points are saved together with the last ball, which is safest but would hold that ball up for 100,000 predictions. We would score right after the ball instead, in a job that is safe to repeat. The same goes for My Five, which saves everybody's final points with the last ball of a match. We measured it on a laptop: with 20,000 fives every other ball stayed on time, and that last one came 2 seconds late.
4. **Reconnect storms.** After a network blip, everyone asks for missed balls at once. Recent balls are served from memory, and phones wait a random moment before retrying.

Sending the balls is the easy part: one small message every 2.5 seconds.

## 12. Glossary

| Word | Meaning |
|---|---|
| API | The set of web addresses the app calls to get or send data |
| Bucket | A range of runs for a prediction: 0-5, 6-10 or 11+ |
| CORS | A browser rule about which websites may call our backend |
| Hash | A scrambled form of a password that cannot be turned back |
| JWT (token) | A signed pass the app gets at login and shows with each request |
| LLM | The AI model that writes text (Groq or Gemini here) |
| Pub/sub | One side publishes a message; everyone subscribed receives it |
| PWA | A website that can be installed and work offline like an app |
| Rate limit | A cap on how often someone may do something |
| Replay | Sending a fan the balls they missed |
| `seq` | The ball's number. It goes up by 1 with every ball and never resets |
| Transaction | A group of database changes that all happen, or none do |
| WebSocket | An open line between phone and server, so the server can push updates |
