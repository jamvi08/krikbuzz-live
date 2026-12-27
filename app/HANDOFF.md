# Handoff: build the Krikbuzz Live Android app

You are building an Android app for a cricket match centre that is already live on the web. This file is your brief. The backend is finished and online, so your whole job is the app.

## 1. Where you may work

These rules come first, because other work is going on in this same folder.

- **Stay in this folder, the root of the repo, and create or change files only inside `./app`.** Read anything else you like, but do not change it. If the app truly needs a change outside `./app`, stop and ask the user.
- **No git worktrees, no clones, no copies of the repo, no new branches.** That also goes for subagents: never start one with an isolated worktree.
- **Android only.** Never download or install Xcode, CocoaPods or anything else for iOS, and make no `ios` folder.
- **Disk space matters to the user.** Run `df -h .` before every install and build. Everything for Android is already on this Mac (section 4), so download no SDK, NDK or emulator image. If a build asks for another version, set it to one that is here. Build output may take a few GB while you work: delete it (`android/app/build`, `.cxx`) at the end of each session.
- **Another session may be changing `backend/` and `web/` right now**, in the same git index. So:
  - Add with `git add app`, never `git add -A` or `git add .`.
  - Commit with `git commit -m "..." -- app`, so that you never take along what somebody else has staged.
  - Never use `git stash`, `reset`, `checkout`, `clean`, `rebase` or a force push. If a push is refused, run `git pull --rebase=false --no-edit` and push again; if that conflicts, ask.
- **A push to `main` deploys the website by itself.** Pushes that only touch `app/` are left out of that, one more reason to stay inside `./app`.
- **The repo is public.** No keys, personal emails, computer paths or server addresses in what you commit. The app needs no secret at all.
- Stop only processes you started, by their id. The user has their own servers running on ports 8080, 4173 and 6379.

## 2. How the user likes to work

- Short, simple language. Before each step, explain in a few plain sentences what you will do, then do it. No need to wait for approval.
- Zero budget: nothing that costs money, now or later.
- Commit and push after each finished, tested step. **Never add Claude as a co-author** or mention it in a commit.
- Report honestly: say what you tested and what you could not test.
- In the app's text: plain English, no em dashes, no emoji as icons.

## 3. What to build

The same match centre as https://hyperfluid.live, as a real Android app. Open the site first, as wide as a phone, and use every screen.

A fictional T20 match plays forever, one ball every 2.5 seconds. Build in this order; after each step the app must run and be worth showing.

| Step | What | Look at |
|---|---|---|
| 1 | Shell with five tabs (Live, Predict, Chat, Ask, Account), theme, fonts, and the live connection | `web/src/live.ts`, `styles/tokens.css` |
| 2 | Live: score, run rate, this over, batters, bowler, ball by ball with commentary, full scorecard | `LiveScreen.tsx`, `Scorecard.tsx` |
| 3 | Last scorecard shown at once on opening, also without a network, with "Score from 17:01" | `saved.ts` |
| 4 | Account: sign up, sign in, confirm the email, forgot password, sign out | `AccountScreen.tsx`, `session.ts` |
| 5 | Predict: My Five and its table. It is the only game: predicting the runs of the next over was taken off the website on 27 December, and only the server still has it. Krikbot, the computer player, was taken off the website the same day: fans play against fans, and the screen shows points, place and the gap to the leader | `MyFive.tsx`, `fives.ts` |
| 6 | Chat, and Ask the match | `ChatScreen.tsx`, `AskScreen.tsx` |
| 7 | Pick a team; fours, sixes and wickets play as good or bad news, with vibration | `Moment.tsx`, `moments.ts`, `stadium.ts`, `squad.ts` |
| 8 | Crowd sound and voice commentary: 10 languages, 2 voices. Both go on whatever tab the fan is on; the sound button is in the top bar | `crowd.ts`, `commentary.ts`, `calls.ts` |
| 9 | The score on the lock screen (see below) | |
| 10 | Measure, tune, build the release APK, and write `app/README.md` | section 6 |

**The lock screen score** is something the user has asked for many times, and the web cannot do it. They want it like Swiggy or Zomato shows an order: one card that stays on the lock screen and changes with every ball. Not a new pop-up each time.

- One ongoing notification from a foreground service, visible on the lock screen, that updates itself silently: no sound, no vibration, no pop-up. On Android 16 and newer, use the system's Live Updates for it.
- It shows the teams, score, overs, the target or run rate, and the last few balls.
- The fan switches it on in Settings, and can stop it from the card itself. It ends by itself after the match.
- Read Android's current rules for foreground service types and promoted notifications first, and pick what fits. If no library does it well, write a small Expo module in `app/modules`.

Leave out the admin portal, and push alerts from the server, which only speaks Web Push.

## 4. Tools

**Expo (React Native) with TypeScript, built as a real Android app on this Mac.** Not Expo Go: a build of our own may use any native library.

- Already installed: the Android SDK in `~/Library/Android/sdk` (platforms 35 and 36, build tools up to 37, NDK 27.1 and 30, CMake 3.22), Java 17, `adb`, Watchman, and an emulator called `Pixel_10`. The Mac has 16 GB of memory, so run one emulator and nothing else heavy.
- Take the newest stable Expo SDK that builds with those versions. Read Expo's current docs for it and for every library, rather than trusting your memory.
- `npx expo run:android` for development. The `android` folder is made by `npx expo prebuild -p android`: never edit it by hand, but use `app.json` and config plugins, and leave it out of git. Set `"platforms": ["android"]`.
- Build for `arm64-v8a` only. That is what phones and this emulator use, and it saves a lot of time and space.
- Likely choices:
  - `expo-router` for the tabs
  - `react-native-reanimated` for animation
  - Skia or `react-native-svg` for the drawings
  - `@shopify/flash-list` for long lists
  - `expo-audio` and `expo-haptics`
  - `expo-secure-store` for the login token
  - `react-native-mmkv` for everything else that is saved
- Use plain `StyleSheet` with one theme file. No UI kit, no state library, no date library.
- `./app` has its own `package.json`, lock file, `tsconfig.json` and `.gitignore` (`node_modules`, `.expo`, `android`, `dist`, `*.apk`, `*.keystore`). Do not make the root a workspace.

**Reuse the website's logic instead of copying it.** These files use no browser features beyond `WebSocket` and timers: `types.ts`, `scoring.ts`, `live.ts`, `moments.ts`, `calls.ts`. Point Metro at `../web/src` with `watchFolders` and an alias such as `@web/*`, make sure React is only resolved from `app/node_modules`, and import them. They stay correct when the website changes. Check that the phone's JavaScript engine knows what they use, such as `toReversed`. The files that use `localStorage`, `document`, `AudioContext` or relative URLs (`session.ts`, `saved.ts`, `team.ts`, `crowd.ts`, `commentary.ts`) are models to follow, not to import.

## 5. The server

Base address `https://hyperfluid.live`, changeable with `EXPO_PUBLIC_API_URL`. There can be several matches (see below); `demo` is the usual one. JSON everywhere. Errors are `{"error": "a sentence fit to show"}` with the status. Signed-in calls send `Authorization: Bearer <token>`; tokens last 7 days, and a 401 means signed out.

| Request | Answer | Errors |
|---|---|---|
| `POST /api/auth/signup` `{email, password, name}` | 201 `{token, user, codeSent?}` | 400, 409 email taken |
| `POST /api/auth/login` `{email, password}` | `{token, user}` | 401, 429 too many tries |
| `GET /api/auth/me` (signed in) | `{user}` | 401 |
| `POST /api/auth/confirm` `{code}` (signed in) | `{user}` | 400 wrong or old code |
| `POST /api/auth/confirm/send` (signed in) | 202 `{sent}` | 429, 503 |
| `POST /api/auth/forgot` `{email}` | 202 `{sent: true}`, whether or not there is an account | 400, 429, 503 |
| `POST /api/auth/reset` `{email, code, password}` | `{token, user}` | 400 |
| `GET /api/matches` | `{matches}`: see `MatchSummary` in `types.ts` | |
| `GET /api/matches/demo` | `{match, state, status, runRate, fans}` | 404 |
| `GET /api/matches/demo/balls?since=<seq>` | `{balls}` | 400, 404 |
| `GET /api/matches/demo/leaderboard` | `{leaderboard}` | |
| `GET /api/matches/demo/predictions` (signed in) | your own; see `predictions.ts` | 401 |
| `POST /api/matches/demo/predictions` `{innings, over, bucket}`, bucket `0-5`, `6-10` or `11+` | 201 `{prediction}` | 400, 401, 409 closed or already done |
| `GET /api/matches/demo/five` (signed in) | `{fives}`, your newest two; see `MyFive` in `fives.ts` | 401 |
| `POST /api/matches/demo/five` `{players, captain, vice}`, five names, three at most from one team | 201 `{five}` | 400, 401, 409 already has one |
| `GET /api/teams` | `{teams}`, each with its players and the id of its picture. `playing` says whether a player is one of the eleven who play now | |
| `GET /api/teams/:id` | `{team, matches, results, record}`: the team with `details` (about, ground, city, coach, captain, founded, facts), its matches, the last results, and `{played, won, lost}` | 404 |
| `GET /api/players/:id` | `{player, team, career, scores, more}`; see `players.ts`. The id is on every player of a match, if they have a page | 404 |
| `GET /api/players/:id/scores?before=<id of the last score>` | `{scores, more}`, older matches | 404 |
| `GET /api/photos/<id>.jpg` | A square JPEG, which never changes | 404 |
| `GET /api/matches/demo/form` | `{matches, points}`: what each player earned on average lately | |
| `POST /api/matches/demo/chat` `{text}`, at most 5 in 10 s | 201 | 400, 401, 422 abusive, 429 |
| `POST /api/matches/demo/ask` `{question}`, at most 10 a minute | `{answer, refused}` | 400, 401, 429 |

`user` is `{id, email, name, role, confirmed}`; `role` is `fan`, `moderator`, `owner` (of a team) or `admin`. Treat a role you do not know as `fan`. After signing up, `codeSent` says that a six-digit code is in their mailbox: ask for it, but always offer "Do this later". Nothing depends on `confirmed`. 503 means that no emails can be sent right now. `web/src/EmailForms.tsx` shows the whole flow.

**Several matches.** Staff can add matches on the website, score them by hand, pause them and switch them off, also the demo. Everything above works with any id from `GET /api/matches`. For the app this means:

- Let the fan pick a match when there is more than one. Everything belongs to a match: the score, chat, predictions, questions, the team they are with and the lock screen score. `MatchesScreen.tsx`, `matches.ts` and `team.ts` show how the website does it.
- `LiveView.play` says how the match is doing: `phase` is `upcoming`, `live`, `paused`, `finished` or `off`, with `startsAt`, a `note` such as "Rain", and `repeats`. The website shows all of these in `LiveScreen.tsx`. A match that is off or gone answers 404.
- A ball that was scored by hand has no `shot`, `zone` or `speed`. `describeBall` knows that.
- After a match that does not repeat there is no next over: `nextOver` can return null.

**Players.** On the website, a tap on a name in the scorecard opens the page of that player (`PlayerScreen.tsx`), and from there their team. The admin can rename a player in the middle of a match: a new `snapshot` then follows, with the new names in `match`. Only the website has the screens to change teams and players, also for the owners of teams.

**My Five.** Pick five players; from the next over on, all they do earns points, ball by ball. The points of every player are in `state.points`, and `applyBall` keeps them up to date. The rules are in `fives.ts`: `standing` says how a five is doing, `fiveStart` when a new one would start, `gainsOf` what a ball brought (for the "+16"). It is free, with no money and no prizes: keep that line on the screen, and put no ads for betting in the app. The address for questions and complaints is in `web/src/Contact.tsx`; show it under the rules and on the account page.

**Live messages:** `wss://hyperfluid.live/ws?matchId=demo`, and after a break `&since=<last seq>`. Every message is JSON with a `type`; all of them are in `web/src/types.ts` as `ServerMessage`.

- Without `since`, a `snapshot` comes first: the match, the whole scoreboard and the recent balls. With `since` come all the missed balls, in order.
- Then `ready`: from here on it is live. Next to that: `leaderboard`, `fives` (the table of My Five, with every ball that changes it), `chat-history`, `chat`, `commentary-history`, `commentary`, `summary`.
- `status` says how the match is doing, before `ready` and on every change. `beat` only means that the connection is fine while nothing is bowled.
- `ball.seq` goes up by 1 and never resets. Where staff took a ball back or changed the match, a number is missing, and a `snapshot` comes before the next ball. On any other gap, connect again for a new snapshot. `LiveMatch` in `live.ts` already does all of this, and reconnects with growing, random waits.
- No message for 10 seconds means that the connection is dead.

**Sound files** are on the website: `/crowd/{hum,four,six,wicket,drums,groan,lost}.mp3` and `/voice/<liam|sarah>/<language>/<clip>.mp3`. `calls.ts` says which clips belong to a ball, and `commentators.json` who speaks what. Do not copy the voices into the app: they are 16 MB. Show "AI voice by elevenlabs.io" wherever a voice is chosen; the licence asks for it.

**Never run write tests against the live site**: accounts, chat and predictions there are real, and the judges see them. For those, run a server of your own:

```sh
redis-server --port 6400 --save ''          # in one terminal
psql postgres://localhost:5432/krikbuzz_test -c 'create schema if not exists app_dev'
cd backend && JWT_SECRET=$(openssl rand -hex 32) ADDR=0.0.0.0:8095 REDIS_URL=redis://localhost:6400 \
  DATABASE_URL='postgres://localhost:5432/krikbuzz_test?search_path=app_dev' go run ./cmd/server
```

Then run `adb reverse tcp:8095 tcp:8095` and start the app with `EXPO_PUBLIC_API_URL=http://localhost:8095`. Allow plain `http` in development builds only. Without AI keys, commentary comes from a ready-made collection and Ask knows only common questions. That is enough for testing.

## 6. Speed: this is part of the job

Build it fast from the first step. Measure in a release build (`npx expo run:android --variant release`), never in development mode, with `adb shell am start -W`, `dumpsys gfxinfo` and `dumpsys meminfo`.

| What | Target |
|---|---|
| Opening the app to a score on the screen | under 1 s from the saved copy, under 2.5 s live |
| Animation and scrolling | 60 frames a second, no visible stutter when a ball arrives |
| What redraws for an ordinary ball | the score, this over, the two batters, the bowler and one new row; nothing else |
| Memory after 30 minutes on Live | flat |
| Release APK (arm64) | under 30 MB |
| In the background | no socket, no timers, no sound, unless the lock screen score is on |

**Drawing less**
- Keep the live data in one store outside React. Components read small pieces of it with `useSyncExternalStore` and a selector, so that a chat message never redraws the scoreboard. Turn on the React Compiler.
- When balls are replayed, apply them all and draw once.
- Tabs that are not open are frozen, and do not work in the background.

**Lists**
- Ball by ball and chat use FlashList, with stable keys (`seq`, `id`) and light rows. Keep at most 150 balls, 250 commentary lines and 200 messages, like the website.

**Animation**
- Everything runs on the UI thread (Reanimated or Skia), only with transform and opacity. No `setState` for each frame.
- The celebration loads its drawings when it is first needed. It plays on a transparent layer above the app, never blocks touches, and is dropped if the next big moment comes.
- With "Reduce motion" on, show the words without the movement.

**Network and battery**
- One socket for the whole app. Close it when the app goes to the background; on return, connect again with the last `seq`.
- Follow the network state: do not retry while offline, and retry at once when it is back.
- No polling anywhere.

**Sound**
- Load a voice only when it is chosen, keep the clips on the phone, and delete the last voice when another is chosen. Prepare the crowd sounds after the first screen is drawn.
- Reuse a few players instead of making one for each ball. Give way to calls and other apps that play sound.

**Starting and size**
- Hermes, R8 and resource shrinking are on in the release build. Look at what is in the APK, and drop libraries that are not worth their size.
- Read the saved scorecard before the first draw. Load only the four font files that the design uses. Load the screens other than Live when they are first opened.

## 7. The look

It is called Sport: dark navy ink on nearly white paper, one lime accent, heavy condensed capitals, hard edges (radius 4), thick rules, no shadows, no gradients. Take every colour and size from `web/src/styles/tokens.css`; React Native cannot read `oklch`, so convert them to hex once, in the theme file.

Fonts: Saira Condensed 800 for headings and scores, Albert Sans 400 and 500 for text, JetBrains Mono 500 for figures. The free `@expo-google-fonts` packages have them.

It should feel like an app and not like a website: edge to edge with safe areas, the system's back gesture (closing a sheet before leaving a screen), touch targets of at least 48 dp, text that follows the phone's text size, labels for screen readers, vibration on fours, sixes and wickets, and a keyboard that never covers the field. A returning fan sees "Caught up on 6 missed balls".

## 8. Done means

- The release APK installs and opens on the `Pixel_10` emulator, and every step of section 3 works. Tell the user where the APK is and how to put it on a phone.
- `npx tsc --noEmit` and `npx expo-doctor` are clean. The logic of your own (store, selectors, saved copy, session, sound choice) has tests that run without a phone.
- Tried and working: airplane mode for 30 seconds and back, 10 minutes in the background and back, the server restarting, a full match change, a wrong password, chat too fast, an over that has just closed, the lock screen score through a wicket and through the end of a match.
- `app/README.md` says how to run it, how it is put together, and the measured numbers next to the targets above.
- Nothing outside `./app` has changed: `git log --stat` for your commits shows only `app/`.

If time is short, stop after a finished step rather than leaving two half done.
