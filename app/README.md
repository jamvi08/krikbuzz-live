# Krikbuzz Live, the phone app

The match centre of [hyperfluid.live](https://hyperfluid.live) as a real app for Android and iPhone: the live score with ball by ball commentary, two free games (the runs of the next over, and five players of your own), fan chat, questions about the match, a stadium that celebrates every four, six and wicket, and on Android the score on the lock screen.

It is built with Expo (React Native) and TypeScript. The parts that a phone draws and plays by itself are two small native modules in Kotlin and Swift.

## Run it

You need Node 24, Java 17 and the Android SDK (platform 36, NDK 27.1), with a phone or an emulator connected.

```sh
cd app
npm ci
npx expo run:android                      # to develop, against the live site
npx expo run:android --variant release    # the app as people get it
npm test && npm run typecheck             # needs no phone
```

The app talks to `https://hyperfluid.live`. For anything that writes (accounts, chat, predictions), start a server of your own and point the app at it:

```sh
adb reverse tcp:8095 tcp:8095
EXPO_PUBLIC_API_URL=http://localhost:8095 npx expo run:android
```

The `android` and `ios` folders are made by `expo prebuild` and are not in git. Change `app.json` or a plugin in `plugins/`, never the folders. An iPhone build needs Xcode; GitHub builds one for every push and keeps pictures and a film of it.

How a version gets into the stores is in [PUBLISHING.md](PUBLISHING.md).

## Install the APK

The release build is at `android/app/build/outputs/apk/release/app-release.apk`, and later on the Releases page of this repo. Copy it to an Android phone (Android 8 or newer, 64 bit), open it there, and allow the installation from that source once. With a cable: `adb install -r app-release.apk`.

## How it is put together

| Folder | What is in it |
|---|---|
| `src/app` | the screens, one file each. `_layout.tsx` is the frame around them |
| `src/screens`, `src/ui` | the parts of the screens, and the building blocks they share |
| `src/live` | the connection, the scoreboard, the saved copy, and which team the fan is with |
| `src/matches`, `src/predict`, `src/ask`, `src/account`, `src/sound` | what each feature knows and asks the server |
| `modules/stadium` | the stadium, the dancing squad, the crowd and the commentator, drawn and played natively |
| `modules/livescore` | the card on the lock screen, Android only |
| `test` | the logic, tested without a phone |

**The rules come from the website.** Scoring, the connection, the games and the choice of the words are imported from `../web/src` as `@web/...`, so both always agree. [metro.config.js](metro.config.js) makes sure that such a file gets React and the session from this app.

**The match lives outside React.** `MatchStore` holds one connection to one match. A component reads only the piece it shows, with `useBoard(select)`, and is drawn again only when that piece changes. A chat message never touches the scoreboard.

**In the background there is nothing.** The connection closes when the app is not on the screen, and goes on from the last ball when it comes back. Only the lock screen card keeps a small connection of its own, in a foreground service, for as long as the fan wants it.

**It opens with the last score.** The scoreboard is saved on the phone and read before the first picture is drawn, with "Score from 17:01" until the live one arrives.

**Animations run off the JavaScript thread:** the stadium in native code, the small ones with Reanimated. "Reduce motion" on the phone turns the movement off.

## Measured

A release build on the `Pixel_10` emulator (Android 17, arm64) on a Mac, against the live site, with nothing else running. A real phone was not at hand.

| What | Target | Measured |
|---|---|---|
| Opening to the saved score | under 1 s | 0.5 s after the tap, in 8 of 8 films |
| Opening to the live score | under 2.5 s | 1.0 to 1.8 s |
| Opening to the live connection, which brings the next balls | no target | 1.0 to 3.5 s, see below |
| Scrolling the ball by ball list | 60 frames a second | a frame every 17 ms, 99 in 100 within 20 ms, 2.2% late |
| Watching live, moments included | 60 frames a second | a frame every 17 ms, 99 in 100 within 22 ms, 1.1% late |
| Memory on Live | flat over 30 minutes | 197 to 213 MB from the 8th to the 45th minute, going up and down without a rise. 149 MB right after opening |
| Release APK | under 30 MB | 29.5 MB |
| 10 minutes in the background | nothing runs | no connection, service or wake lock, 0.7 s of processor time. Live again 2 s after coming back |

**The live connection opens slowly on the site itself.** A normal request to hyperfluid.live takes 0.2 to 0.5 s, but opening a WebSocket there took 0.8 to 2.9 s in eleven tries. On a server on the same computer it takes 0.04 s. So the app also asks for the score with a normal request at the same moment, and that answer usually comes first.

## Left out on purpose

- The admin portal, and push alerts from the server, which only speaks Web Push.
- Asking by voice: the microphone on the phone's keyboard does the same.
- The lock screen score on the iPhone. It needs a Live Activity, and pushes from the server.
