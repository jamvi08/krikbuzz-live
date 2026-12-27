# Krikbuzz Live

A live cricket match centre for phones. A fictional T20 match plays forever, one ball every 2.5 seconds, and every fan sees each ball as it is bowled. A phone that loses signal gets the balls it missed, in order, when it comes back.

Built so far: the match engine, the live feed, accounts with roles, predictions with a live leaderboard, a moderated fan chat, AI commentary for every ball, AI innings summaries, "Ask the match" by typing or by voice, wicket alerts, and a scorecard that opens without a network.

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

The first run writes a private `.env` file with random secrets and the admin login (`ADMIN_EMAIL` and `ADMIN_PASSWORD`). Everyone who signs up in the app is a fan.

For the AI, add two free keys to `.env` and restart: `GROQ_API_KEY` from https://console.groq.com and `GEMINI_API_KEY` from https://aistudio.google.com/apikey. Everything runs without them, but then commentary comes from a ready-made collection, chat is checked by a word list only, and "Ask the match" understands only the most common questions.

## Check it

```sh
npm test             # Go and web tests, against real Postgres and Redis
npm run check:live   # 50 fans watch a running server and report any missed or late ball
npm run check:moderation   # sample messages against the real AI; uses some of the day's free requests
npm run check:ai     # the same for commentary, summaries and tricky questions; takes a few minutes
```

## How predictions work

- Before an over, a fan picks a range of runs for it: 0-5, 6-10 or 11+. The right range earns 10 points, the one beside it 3.
- An over closes the moment its first ball is saved. Saving a ball and saving a prediction take turns on one database lock, so nothing can slip in between.
- The database allows one prediction per fan per over.
- Points are saved in the same step as the last ball of the over, so they cannot be lost or given twice.
- If an innings ends early, picks for the overs that never came get 0 points.
- The leaderboard adds up every repeat of the match.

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

## Your team

On the first visit the page asks which team the fan is with, and keeps the answer on the phone. Every four, six and wicket then plays on the scoreboard as good or bad news for that team: a six by the other side is not a celebration. The new score stays readable all the time. Balls that were missed, or fell while the app was hidden, are not played, and phones set to reduce motion get a still version. The rule for what is good news is in `web/src/moments.ts`.

## Offline, alerts, lock screen and voice

- **Offline scorecard.** `web/sw.js` is a service worker: a small program the browser keeps even when no page is open. On the first visit it stores the app itself. The page saves the last scorecard, balls and commentary every 10 seconds and whenever it leaves the screen. Without a network the app opens as usual, and a label says from when the score is. A new version of the app is used at once, and the old one is thrown away.
- **Wicket alerts.** A signed-in fan turns them on on the Live screen. The browser gives us an address at its maker (Google, Apple, Mozilla or Microsoft), and the server that bowls sends every wicket there. Messages are locked with a key only that phone has (RFC 8291) and signed with ours, so nobody else can send alerts to our fans.
  - A new alert takes the place of the last one, and alerts pause an hour after the fan last opened the app. The demo match never ends, so anything else would be a nuisance.
  - Phones tell us where to send alerts, so the server only accepts addresses of the four makers. Otherwise anyone could make it call any address.
  - Alerts are sent beside the match: a slow phone or a slow Google never delays a ball.
  - On an iPhone the page has to be on the Home Screen first. That is Apple's rule, and the page says so.
- **Lock screen score.** Only native apps can put a box of their own on a locked phone. But any page can play sound, and phones show what is playing there. So while a fan has this on, the page plays a track nobody can hear and writes the score where the name of the song goes, after every ball. Playing sound also keeps the page awake, so the live connection stays open. If the connection drops, the card says so and gives the time of the score. It stops other music, and it ends by itself after three hours.
- **Voice Ask.** The browser turns speech into text and reads the answer out. Our server only sees the text, so the same rules against made-up numbers apply. In browsers that cannot listen, such as Firefox, there is no microphone button. Chrome and Safari may send the sound to Google or Apple to understand it.
- Browsers allow the offline scorecard, alerts and voice only over HTTPS, and on `localhost`.

## Where things are

| Folder | What is in it |
|---|---|
| `backend/internal/cricket` | Scoring rules and the ball simulator |
| `backend/internal/auth` | Passwords and login tokens |
| `backend/internal/limit` | Limits on wrong passwords, chat messages and questions |
| `backend/internal/ai` | Talks to the AI models and switches when one is busy |
| `backend/internal/moderation` | Decides whether a chat message is abusive |
| `backend/internal/story` | Commentary and innings summaries, with the rules that keep them true |
| `backend/internal/ask` | Reads a question and looks up the answer |
| `backend/cmd/lines` | Asks an AI for more lines for the collection (`npm run write:lines`) |
| `backend/internal/alerts` | Sends wicket alerts to phones |
| `backend/internal/store` | Everything that talks to Postgres |
| `backend/internal/live` | The live feed: bowling, WebSockets, catching up after a drop |
| `backend/internal/api` | Which URL does what |
| `web/src` | The React page |
| `web/sw.js` | The service worker: opens the app offline and shows alerts |

## Settings

Environment variables for the Go server.

| Name | Default |
|---|---|
| `JWT_SECRET` | None: the server will not start without one |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | None: no admin account |
| `GROQ_API_KEY` | None: chat is checked by the word list only |
| `GEMINI_API_KEY` | None: no live commentary lines |
| `VAPID_PRIVATE_KEY` | None: no wicket alerts. `npm run dev` makes one. If it changes, phones get a new one the next time a signed-in fan opens the app |
| `VAPID_CONTACT` | `alerts@example.com`. Use a real email or an https link once the app is online, so that the browser makers can reach you |
| `ADDR` | `localhost:8080` |
| `DATABASE_URL` | `postgres://localhost:5432/krikbuzz` |
| `REDIS_URL` | `redis://localhost:6379/0` |
| `BALL_INTERVAL_MS` | `2500` |
