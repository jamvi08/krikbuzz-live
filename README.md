# Krikbuzz Live

**Live: https://hyperfluid.live** (the API and the WebSocket are on the same address, and also on https://krik.hyperfluid.live)

A live cricket match centre for phones. There can be many matches at once: some play by themselves, others are scored by hand, ball by ball, from the admin portal. A demo match plays forever, one ball every 2.5 seconds. Every fan sees each ball as it is bowled, and a phone that loses signal gets the balls it missed, in order, when it comes back.

Built so far: the match engine, the live feed, many matches with an admin portal and moderators, teams with owners who look after them, a page for every team and every player with photos and history, accounts with roles, two games with live tables (predict the runs of the next over, and My Five: pick five players and play against the other fans), a moderated fan chat, AI commentary for every ball, AI innings summaries, voice commentary in ten languages, "Ask the match" by typing or by voice, the score on your lock screen, a night stadium with a cheer squad that celebrates (or suffers) with your team, and a scorecard that opens without a network.

## Get the app

| Phone | Where | Good to know |
|---|---|---|
| Android 8 or newer | [Download the APK](https://github.com/jamvi08/krikbuzz-live/releases/latest/download/krikbuzz-live.apk), always the newest one from the [Releases page](https://github.com/jamvi08/krikbuzz-live/releases) | Open the file on the phone. Android asks once if your browser may install apps |
| iPhone | [Join on TestFlight](https://testflight.apple.com/join/cwrucZWC) | It needs Apple's free TestFlight app. New testers can join as soon as Apple has approved the build for them |
| Any phone | https://hyperfluid.live, then **Add to Home Screen** | Nothing to download: the website, with an icon of its own |

## Test logins

| Where | Who | Email | Password |
|---|---|---|---|
| https://hyperfluid.live | Fan | `judge@example.com` | `howzat-2026` |
| On your own computer | Admin | `ADMIN_EMAIL` in `.env` | `ADMIN_PASSWORD` in `.env` |

- An account of your own takes ten seconds: a name, an email and a password. Nothing has to be confirmed, and any address that ends in `@example.com` will do.
- Whoever shares the login above also shares its picks: there is one prediction per over and one five per match for each account.
- The admin login of the live site is not written here. This repository is public, and that login can stop the match everybody watches.

## Feature status

Everything in the brief is built and runs on the live site.

| | Asked for | Status | Where to see it |
|---|---|---|---|
| M1 | Sign up, log in, roles checked on the server | Done | Account. Roles: fan, team owner, moderator and admin |
| M2 | Every ball stored with a number, a scoreboard that is right to the ball | Done | Live |
| M3 | Every ball to every fan within a second, and missed balls in order | Done | `npm run check:live -- https://hyperfluid.live`. On 27 December: 50 fans, half of the balls within 41 ms, the slowest after 576 ms |
| M4 | Predict the runs of the next over, with a live leaderboard | Done | Predict, Next over. A game of our own is next to it, My Five |
| M5 | Fan chat with a rate limit and AI moderation | Done | Chat |
| M6 | A line of AI commentary for every ball, and Ask the match | Done | Live and Ask |
| M7 | Phone first, loading, empty and error states, keyboard and screen reader | Done | Everywhere |
| G1 | Two servers connected through Redis | Done | `deploy/compose.yaml` |
| G2 | AI summary with three highlights after an innings | Done | Live, when an innings ends |
| Bonus | Wicket alerts, an offline scorecard, and asking by voice | Done | Settings on the Account page, the installed page without a network, and the microphone in Ask |
| Extra | Many matches with an admin portal, pages for teams and players, voice commentary in ten languages, a night stadium | Done | Matches, the scorecard, and Settings |
| Extra | A phone app for Android and iPhone | Built, not in a store yet | [Get the app](#get-the-app), and how it is built in [app/README.md](app/README.md) |

What we know is not perfect: nobody who speaks each of the ten languages has checked the commentary yet, and opening the live connection takes one to three seconds on the live site (the score itself comes sooner).

## Run it on a Mac

You need Go 1.27, Node 22 or newer, Postgres and Redis:

```sh
brew install go node postgresql@16 redis
brew services start postgresql@16
npm run setup   # creates two databases and installs packages; run once
npm run dev     # starts Redis, the Go server (port 8080) and the web page
```

Open the address Vite prints, usually http://localhost:5173. To try it on a phone, run `npm run dev:phone` instead and open the "Network" address it prints, with the phone on the same Wi-Fi.

`npm run dev` is for working on the code. To use the app the way fans get it, with the offline scorecard, run `npm start` instead and open http://localhost:4173.

The first run writes a private `.env` file with random secrets and the admin login (`ADMIN_EMAIL` and `ADMIN_PASSWORD`). Every setting there is, with what it is for, is in [.env.example](.env.example). Everyone who signs up in the app is a fan. To run the matches, sign in as the admin and tap **Manage matches** on the Account page.

For the AI, add two free keys to `.env` and restart: `GROQ_API_KEY` from https://console.groq.com and `GEMINI_API_KEY` from https://aistudio.google.com/apikey. Everything runs without them, but then commentary comes from a ready-made collection, chat is checked by a word list only, and "Ask the match" understands only the most common questions.

## Check it

```sh
npm test             # Go and web tests, against real Postgres and Redis
npm run check:live   # 50 fans watch a running server and report any missed or late ball
npm run check:moderation   # sample messages against the real AI; uses some of the day's free requests
npm run check:ai     # the same for commentary, summaries and tricky questions; takes a few minutes
```

## Emails: confirming an address, and a forgotten password

Mailgun sends two kinds of email, both with a six-digit code: one to confirm the address after signing up, and one to choose a new password.

- **Signing up never waits for an email.** The fan is signed in at once, and nothing depends on confirming. An address can always be confirmed later, on the Account page.
- **A code cannot be guessed.** It works for 10 minutes, once, and for five tries. The try is counted in the database before anyone looks at the code, so sending many at once does not help. The database only has a keyed hash of it.
- **Nobody learns who has an account.** "Forgot your password?" gives the same answer, just as fast, for every address.
- **A new password signs everyone else out**, by the same rule that ends old tokens.
- **Nobody can be flooded.** One email per address every 30 seconds and 10 a day, 20 an hour from one place, and 100 a day in all, which is what the free plan allows. Without Redis to count with, nothing is sent. The email contains nothing a stranger typed, not even the name of the account.
- **No empty promises.** While Mailgun refuses our emails, the app says so instead of asking for a code that never comes. It keeps trying, and is back to normal with the first email that gets out.
- **Addresses made for tests**, such as `fan@example.com`, never get an email.

The calls are `POST /api/auth/confirm {code}`, `/api/auth/confirm/send`, `/api/auth/forgot {email}` and `/api/auth/reset {email, code, password}`.

## Many matches, and who runs them

A fan picks a match on the Matches screen. Its address (`?match=...`) can be shared. The score, chat, predictions, Ask and alerts all belong to that match. If there is only one match, nothing asks.

| Who | What they can do |
|---|---|
| Admin (one, from `ADMIN_EMAIL`) | Everything: add, copy, delete and switch matches on and off, the demo match too, look after the teams and players, choose the owners of teams, and add moderators |
| Moderator | Change, start, pause, end and score the matches the admin ticked for them. They do not see the others |
| Team owner | Fill the page of their own team, add and change its players, and say who of them plays. Not the score, and no other team |
| Fan | Watch, predict, chat and ask |

The server checks this in the database for every request, so taking a match away from a moderator, or a team away from an owner, works at once. One person can be both. The page only hides what would be refused.

- **What can be set:** both teams with their players and batting order, name, venue, 1 to 50 overs, a start time, and a message to fans. A match that plays by itself also has the seconds between balls, a pitch that helps batters or bowlers, a stronger team, and whether it starts again when it ends.
- **By hand:** one tap for a run, two for an extra, a few for a wicket, and Undo. The rules of the game are checked on the server: who may bowl, what counts on a free hit, who can be out how. Nobody says what the shot was, so the commentary does not make one up.
- **The life of a match** is coming up, live, paused (with a reason, such as rain) and finished. One with a start time starts by itself. Fans see every change within a second.
- **A ball never meets old settings.** Every change by staff counts up a version of the match, and a ball is only saved if whoever bowled it knew the latest one. Two people who edit the same match do not overwrite each other: the second one is told.
- **What has been played stays.** After the first ball, a change is only accepted if every ball so far still fits it. A player who has batted keeps their name, but the overs that are still to come can become fewer.
- **Undo, and fans who were away.** A ball that is taken back leaves a gap in `seq`, and so does a new name for a team. Phones that had not seen that number get the whole scoreboard first, so everyone ends up with the same one. In a match that staff leave alone `seq` never has a gap.
- **The demo match** always plays by itself and cannot be slower than a ball every 2.8 seconds. It can be switched off, and carries on when it is switched on again.
- **Quiet matches.** While nothing is bowled the server sends a small sign of life every few seconds. A page takes ten seconds of silence for a dead connection.

The calls are under `/api/admin` (`backend/internal/api/staff.go`).

## Teams and players

Every player has a page: tap a name on the scorecard. It has their photo, details, career numbers, and what they did match by match. Every team has one too: a text, home ground, city, coach, captain, matches won and lost, what is coming up, the last results, and who plays and who does not.

The admin changes all of it under **Teams** in the portal, and can give a team to an **owner** by email address. Whoever has no account yet gets one, with a password that is shown to the admin once, and an email to choose their own. The owner finds their team on the account page.

- **Who plays.** Up to eleven of a team play, in the order they bat, and the others are on the bench. A new match starts with those who play. In a match that is coming up, the owner can put in the players of now until it starts. The server refuses a side that breaks the rules, such as one without a wicket-keeper.
- **Only the admin** adds and deletes teams, moves a player to another team, uploads files and sets up matches.
- **What can be set:** for a team its names, logo, players and batting order, and its details. For a player their name, team, photo, role, shirt number, birthday, home town, batting and bowling style, a text, and up to 12 details with any name, such as a nickname.
- **History comes from the balls.** When a match ends, what each player did is saved in the same database transaction as the last ball. If staff take that ball back, it goes away again. A match that is deleted takes its lines with it.
- **A new name shows everywhere**, also in a match that is being played. Fans keep the same player and the same page, because a player is known by an id and not by the name.
- **CSV files.** Many players, or scores from before this app, can be uploaded at once. The page first shows what would change, or which lines have a problem and why. Then all of the file is saved, or nothing. It reads what Excel, Google Sheets and Numbers write, and a file with what is there now can be downloaded as a start. Unknown columns in a file of players become details on their pages.
- **Photos** are cut to a square and made small in the browser. The server checks each one, draws it anew as a JPEG (so nothing hidden in the file survives, such as where it was taken) and keeps it in Postgres, so both servers have it. Only use photos that you have the right to use.

Everybody can read `GET /api/teams`, `/api/teams/:id`, `/api/players/:id` and `/api/photos/:id.jpg`. Only the admin and the owner of the team can change anything (`backend/internal/api/roster.go` and `owners.go`).

## How predictions work

This is the game Next over on the Predict screen, with `POST /api/matches/:id/predictions` and `GET /api/matches/:id/leaderboard` behind it.

- Before an over, a fan picks a range of runs for it: 0-5, 6-10 or 11+. The right range earns 10 points, the one beside it 3.
- An over closes the moment its first ball is saved. Saving a ball and saving a prediction take turns on one database lock, so nothing can slip in between.
- The database allows one prediction per fan per over.
- Points are saved in the same step as the last ball of the over, so they cannot be lost or given twice.
- If an innings ends early, picks for the overs that never came get 0 points.
- While the over is bowled, a fan sees how close the runs are to the range they picked, and afterwards how many they have got right in a row.
- The leaderboard adds up every repeat of the match.

## How My Five works

A fan picks five players, three at most from one team, with a captain (double points) and a vice-captain (one and a half times). Every run, wicket and catch of theirs earns points, ball by ball. The page shows your points, your place among the fans, and how far the leader is ahead.

- **It is free.** No fee, no money, no prizes, nothing to buy. Only points and a table.
- **Somebody answers.** The address for questions and complaints is under the rules and on the account page (`web/src/Contact.tsx`).
- **It starts with the next over.** The server decides which over that is, under the same database lock as the balls. So nobody can pick a player for something that has already happened. Late in a match that repeats, a five starts with the next match.
- **One five per fan per match.** The database allows no second one, and a five cannot be changed.
- **Points come from the balls.** They are part of the scoreboard, worked out from each ball by one function in Go (`backend/internal/cricket/fives.go`) with a copy in the page (`web/src/scoring.ts`). A test plays 400 matches and checks that both agree. If staff take a ball back, its points go too.
- **What a five has** is what its players have now, minus what they had when it started. So a ball does not have to update a row for every fan. The totals are saved once, when the match ends.
- **Fans play against fans.** There was a computer player called Krikbot. It is gone from the website since 27 December, but the server still picks a five for it (`rival` in the answers), because the phone app shows it.

## How chat works

- Anyone can read. Signed-in fans can write, up to 280 characters and 5 messages every 10 seconds (then HTTP 429).
- A list of abusive words in English and Hindi refuses the obvious cases at once (HTTP 422). It sees through tricks like `b1tch`.
- What passes goes to an AI on Groq, which understands abuse without a bad word in it. It gets only the text, never who wrote it.
- The free Groq plan allows few requests, so messages that arrive together share one, answers are remembered for a day, and there are two backup models.
- If no AI answers within 1.5 seconds, the word list decides alone. Chat never waits longer, and balls never wait for chat.
- A message is saved before anyone sees it. A phone that comes back gets the latest 50.

## How the AI is kept from making things up

The AI never writes a number or a name. It writes blanks, and code fills them in from the balls in the database.

- **Commentary.** The AI writes `{batter} has to go, for {runs} from {balls}.` A checker then looks at every word. A digit, a number in words that is not true, a name, or something that did not happen (a catch when nobody was out) throws the line away.
- **Every ball gets a line, and no ball waits for one.** A ball is saved and sent first. Ordinary balls take a line from a collection of over 600 that an AI wrote for each kind of ball, checked by the same rules. Wickets, fours, sixes, fifties and hundreds get a fresh line, usually within a second or two. If the AI is slow, wrong or out of free requests, the collection steps in. When nobody is watching, the AI is not asked.
- **Innings summaries.** When an innings ends, the AI writes two sentences and three highlights, again with blanks. If it breaks a rule twice, code writes a plain summary from the same facts, and the page does not say that an AI wrote it.
- **Ask the match.** The AI only works out what is being asked, and picks it from a fixed list such as `top_scorer` or `wicket`. Code looks up the answer and writes the sentence. A question that nothing on the list fits is refused, so no trick in a question can put a number into an answer. The most common questions need no AI at all. A fan can ask 10 questions a minute.

## Your team, and the stadium

On the first visit the page asks which team the fan is with, and keeps the answer on the phone. In another match it only asks again if that team is not playing. It can be changed under Settings on the Account page, with or without an account. Every four, six and wicket then plays on the scoreboard as good or bad news for that team: a six by the other side is not a celebration. The rule for what is good news is in `web/src/moments.ts`.

- **The stadium.** `web/src/stadium.ts` draws a night match on a canvas behind the score: stands that stir with every ball, and at the big moments floodlights, flags, ball and stumps.
- **The show.** `web/src/squad.ts` puts you in the stands: a cheer squad dances over the whole screen, in front of the scoreboard and behind the fans in the next row, with paper in the air. When your team suffers they stand in the rain with their pom-poms down. One looks and taps through all of it.
- Every picture is worked out from the time alone, so there is nothing to load and nothing to get out of step. The squad dances to the beat of the drums. Phones set to reduce motion get one still picture and no show.
- **The sound.** A quiet hum while you watch, a roar and drums for good news, a groan for bad news, at the moment the ball is hit or the stumps break. The crowd is real, from football stadiums. Browsers allow sound only after a first touch, click or key, and scrolling with a mouse does not count, so until then a button asks for it. The speaker on the scoreboard turns it off, and the phone remembers that. On the screens without a scoreboard it is in the bar at the top.
- **It goes on in every tab.** The crowd and the commentator belong to the app, not to the Live tab, so a fan can chat, pick a five or read a player's page and still hear the match. Only an open microphone, or an answer that is read out, makes the stadium go quiet for a moment (`hold` in `web/src/crowd.ts`).
- The scoreboard stays bright behind the squad, and they are gone after about four seconds. Balls that were missed, or fell while the app was hidden, are not played.

## Commentary in Indian languages

A commentator calls every ball. Liam speaks ten languages: English, Hindi, Marathi, Tamil, Telugu, Bengali, Gujarati, Kannada, Malayalam and Punjabi. Sarah speaks English, Hindi and Marathi. A fan picks the language and the voice under Settings on the Account page. Before that it is the language of the phone, or English.

- **Recorded once, played forever.** Live AI speech for a ball every 2.5 seconds would cost money for every minute of the match. Instead ElevenLabs records a phrase book: 91 short lines for each voice and language, about 1,700 characters. After that a million fans cost nothing, there is no waiting, and no key is needed on any server.
- **It cannot say what did not happen.** `web/src/calls.ts` picks the recordings from the ball itself: what it was, and which player. No AI decides anything while the match runs.
- **It behaves like a commentator.** Big moments interrupt, and the crowd gets quieter meanwhile. An ordinary ball is left out if the commentator is still talking.
- **To add a voice:** put `ELEVENLABS_API_KEY` in `.env`, add the voice to `voices/voices.json`, and run `npm run record` to see the price, then `npm run record -- --go`. It never records the same line twice, and the app only offers a language once it is complete. The words are in `voices/lines`.
- **Credit:** the AI voices are by [elevenlabs.io](https://elevenlabs.io), recorded on its free plan, so they are not for commercial use.

## Offline, lock screen and voice

- **An open app updates itself.** It asks for a new version every five minutes and whenever the fan comes back to it, and loads it while nobody is looking, or after a tap on Update (`web/src/fresh.ts`).
- **Offline scorecard.** `web/sw.js` is a service worker: a small program the browser keeps even when no page is open. On the first visit it stores the app itself. The page saves the last scorecard, balls and commentary every 10 seconds and whenever it leaves the screen. Without a network the app opens as usual, and a label says from when the score is. A new version of the app is used at once, and the old one is thrown away.
- **The score on the lock screen.** A signed-in fan chooses under Settings on the Account page: every wicket, or also the score after every over. iPhones offer only the wickets: they pop up every notification as a new one, and a card that stays and changes (a Live Activity) is only for native apps. The browser gives us an address at its maker (Google, Apple, Mozilla or Microsoft), and the server that bowls sends the news there, so it works with the app closed. Messages are locked with a key only that phone has (RFC 8291) and signed with ours, so nobody else can send alerts to our fans.
  - Each match has a setting of its own, and a tap on a notification opens its match.
  - There is always one notification for a match, not a pile: each score takes the place of the last. iPhones cannot replace a notification by themselves, so the service worker removes the older one.
  - Wickets make a sound, scores after an over do not.
  - They pause an hour after the fan last opened the app. The demo match never ends, so anything else would be a nuisance.
  - Phones tell us where to send alerts, so the server only accepts addresses of the four makers. Otherwise anyone could make it call any address.
  - Alerts are sent beside the match: a slow phone or a slow Google never delays a ball.
  - On an iPhone the page has to be on the Home Screen first. That is Apple's rule, and the page says so.
  - A box that changes with every ball, like the ones of delivery apps, is only open to apps from the App Store, not to web pages.
- **Voice Ask.** The browser turns speech into text and reads the answer out. Our server only sees the text, so the same rules against made-up numbers apply. In browsers that cannot listen, such as Firefox, there is no microphone button. Chrome and Safari may send the sound to Google or Apple to understand it.
- Browsers allow the offline scorecard, alerts and voice only over HTTPS, and on `localhost`.

## Where things are

How the parts work together, the data model and the trade-offs are in [ARCHITECTURE.md](ARCHITECTURE.md).

| Folder | What is in it |
|---|---|
| `backend/internal/cricket` | Scoring rules and the ball simulator |
| `backend/internal/auth` | Passwords, login tokens and emailed codes |
| `backend/internal/limit` | Limits on wrong passwords, chat messages, questions and emails |
| `backend/internal/ai` | Talks to the AI models and switches when one is busy |
| `backend/internal/mail` | The emails and how they are sent |
| `backend/internal/moderation` | Decides whether a chat message is abusive |
| `backend/internal/story` | Commentary and innings summaries, with the rules that keep them true |
| `backend/internal/ask` | Reads a question and looks up the answer |
| `backend/cmd/lines` | Asks an AI for more lines for the collection (`npm run write:lines`) |
| `backend/internal/alerts` | Sends wickets and scores to lock screens |
| `backend/internal/roster` | Teams, players and their history, and reading CSV files |
| `backend/internal/store` | Everything that talks to Postgres |
| `backend/internal/live` | The live feed: bowling, WebSockets, catching up after a drop |
| `backend/internal/rooms` | Keeps everything that one match needs, for as many matches as there are |
| `backend/internal/api` | Which URL does what |
| `deploy` | Docker, nginx and the scripts that put it online |
| `.github/workflows` | Tests every push, then puts it online |
| `web/src` | The React page |
| `web/src/admin` | The admin portal. Only the people who use it download it |
| `web/public/crowd` | The sounds of the crowd |
| `web/public/voice` | The recordings of the commentators |
| `voices` | What the commentators say in each language, and who they are |
| `scripts/record-voices.ts` | Records them with ElevenLabs (`npm run record`) |
| `web/sw.js` | The service worker: opens the app offline and shows alerts |

## Putting it online

Everything runs on one Linux server with Docker: nginx takes the visitors, and shares them between two Go servers that are connected through Redis.

1. Point two names at the server, one for the website and one for the backend, and get a certificate: `sudo certbot certonly --webroot -w /var/www/html -d SITE -d BACKEND`.
2. Copy `deploy/nginx.conf` to `/etc/nginx/sites-available/krikbuzz` with your names in the place of `SITE` and `BACKEND`, link it in `sites-enabled`, and run `sudo nginx -t && sudo systemctl reload nginx`. Make `/var/www/krikbuzz` and give it to your user.
3. Clone this repository to `~/krikbuzz` on the server, and write `~/krikbuzz/deploy/.env` there with the settings below that have no default, and a `POSTGRES_PASSWORD`. Then `chmod 600` it.
4. `npm run deploy -- user@server` puts it online, and `npm run check:live -- https://SITE` checks it with 50 fans.

### After every push

GitHub runs all tests for every pull request and every push. What reaches `main`, by a push or by merging a pull request, then goes online by itself, one Go server after the other, and 50 fans check the live match (`.github/workflows/main.yml`).

It logs in with a key of its own that can do nothing on the server except run `deploy/server.sh`, and that only takes commits that are on `main`. To set it up, or to replace the key:

```sh
ssh-keygen -q -t ed25519 -N '' -C krikbuzz-github -f deploy_key
gh secret set DEPLOY_KEY < deploy_key
gh secret set DEPLOY_SERVER            # the address of the server
gh secret set DEPLOY_KNOWN_HOSTS       # its line from ~/.ssh/known_hosts
echo "restrict,command=\"/home/ubuntu/krikbuzz/deploy/server.sh\" $(cat deploy_key.pub)" | ssh user@server 'cat >> ~/.ssh/authorized_keys'
rm deploy_key deploy_key.pub
```

## Settings

Environment variables for the Go server.

| Name | Default |
|---|---|
| `JWT_SECRET` | None: the server will not start without one |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | None: no admin account |
| `GROQ_API_KEY` | None: chat is checked by the word list only |
| `GEMINI_API_KEY` | None: no live commentary lines |
| `VAPID_PRIVATE_KEY` | None: nothing on the lock screen. `npm run dev` makes one. If it changes, phones get a new one the next time a signed-in fan opens the app |
| `MAILGUN_API_KEY`, `MAILGUN_DOMAIN` | None: no emails, so nobody can reset a forgotten password. The domain is the one that is set up at Mailgun; the emails come from `noreply@` there. For a domain in the EU also set `MAILGUN_URL=https://api.eu.mailgun.net` |
| `VAPID_CONTACT` | `alerts@example.com`. Use a real email or an https link once the app is online, so that the browser makers can reach you |
| `CLIENT_IP_HEADER` | None. Behind a proxy: the header in which it writes a fan's own address |
| `ADDR` | `localhost:8080` |
| `DATABASE_URL` | `postgres://localhost:5432/krikbuzz` |
| `REDIS_URL` | `redis://localhost:6379/0` |
| `BALL_INTERVAL_MS` | `2500` |

## AI usage log

### To build it

Nearly all of the code, the tests and the documents were written by an AI, [Claude Code](https://claude.com/claude-code) by Anthropic, with the models Claude Opus 5.6 and, for the plan and the first designs, Claude Fable 5.2. The author decided what to build, in which order and with which tools, chose between proposals, tried the app on a phone and sent back what was not good enough.

| Day | Asked of the AI | Decided by the author |
|---|---|---|
| 24 Dec | Go through the brief, propose an architecture, build the match engine and the live updates | To work alone, without spending money, and to finish everything mandatory first |
| 25 Dec | A plan in simple words, three designs to choose from, the engine and the live feed again in Go, the Live screen, accounts and roles | Go, Vite, Postgres and Redis in place of the first version in TypeScript. The design called Sport |
| 26 Dec | Predictions, chat with moderation, commentary, summaries, Ask, and the bonus features | The order, one feature at a time |
| 27 Dec | A better lock screen, the stadium with its sound, recorded voices, putting it online, emails, the admin portal, My Five, pages for teams and players, commentary in every tab, and the phone app | Tried it on an iPhone and asked for each of these. Took the prediction of the next over off the website for My Five, and brought it back next to it the same evening. Took the computer player off. Tried a wider layout for big screens, and went back to the first one |

How we kept it right: tests with a real Postgres and Redis on every push, a test that compares the two versions of the scoring rules over hundreds of matches, and 50 fans on the live site after every deploy. The AI wrote those tests too, so trying it by hand mattered.

### Inside the app

| Job | Model | If it does not answer |
|---|---|---|
| Lines for big moments | Gemini 3.1 Flash-Lite, then 3.5 Flash-Lite | A line from the collection |
| The collection of over 600 lines | Gemini 3.6 Flash, written once with `npm run write:lines` | It is in the repository |
| Innings summaries | Gemini 3.5 Flash-Lite, then 3.1 Flash-Lite, then gpt-oss-120b on Groq | Code writes a plain summary |
| Understanding a question | gpt-oss-120b on Groq, then the two Gemini models | The most common questions need no AI |
| Chat moderation | gpt-oss-safeguard-20b, then Qwen 3.8 27B, then gpt-oss-20b, all on Groq | A list of words |
| The commentators' voices | ElevenLabs, recorded once | They are files in the repository |

What the models may and may not do is under [How the AI is kept from making things up](#how-the-ai-is-kept-from-making-things-up).

## Credits

The drums (`drums.mp3`) are our own: a bhangra beat made in code. The crowd is cut from two recordings on Wikimedia Commons. We shortened them, faded them in and out, evened out the volume and, for the groans, took away the highest tones.

- [Football Austria vs. Sweden](https://commons.wikimedia.org/wiki/File:WWS_FootballAustriavs.Sweden.ogg) by Torsten Nilsson, Work With Sounds, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): `hum.mp3`, `lost.mp3`, `groan.mp3` and part of `wicket.mp3`.
- [Arrowhead Stadium crowd noise](https://commons.wikimedia.org/wiki/File:Arrowhead_Stadium_crowd_noise.wav) by Kj1595, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/): `six.mp3`, `four.mp3` and part of `wicket.mp3`. These three files are under the same licence.
