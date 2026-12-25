# Krikbuzz Live

A live cricket match centre for phones. A fictional T20 match plays forever, one ball every 2.5 seconds, and every fan sees each ball as it is bowled. A phone that loses signal gets the balls it missed, in order, when it comes back.

Built so far: the match engine, the live feed, and accounts with roles. Predictions, chat and AI come next.

## Run it on a Mac

You need Go 1.27, Node 22 or newer, Postgres and Redis:

```sh
brew install go node postgresql@16 redis
brew services start postgresql@16
npm run setup   # creates two databases and installs packages; run once
npm run dev     # starts Redis, the Go server (port 8080) and the web page
```

Open the address Vite prints, usually http://localhost:5173. To try it on a phone, run `npm run dev:phone` instead and open the "Network" address it prints, with the phone on the same Wi-Fi.

The first run writes a private `.env` file with random secrets and the admin login (`ADMIN_EMAIL` and `ADMIN_PASSWORD`). Everyone who signs up in the app is a fan.

## Check it

```sh
npm test             # Go and web tests, against real Postgres and Redis
npm run check:live   # 50 fans watch a running server and report any missed or late ball
```

## Where things are

| Folder | What is in it |
|---|---|
| `backend/internal/cricket` | Scoring rules and the ball simulator |
| `backend/internal/auth` | Passwords, login tokens and the limit on wrong passwords |
| `backend/internal/store` | Everything that talks to Postgres |
| `backend/internal/live` | The live feed: bowling, WebSockets, catching up after a drop |
| `backend/internal/api` | Which URL does what |
| `web/src` | The React page |

## Settings

Environment variables for the Go server.

| Name | Default |
|---|---|
| `JWT_SECRET` | None: the server will not start without one |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | None: no admin account |
| `ADDR` | `localhost:8080` |
| `DATABASE_URL` | `postgres://localhost:5432/krikbuzz` |
| `REDIS_URL` | `redis://localhost:6379/0` |
| `BALL_INTERVAL_MS` | `2500` |
