# Sending the app to Google Play and the App Store

Two buttons do it, both under **Actions** on GitHub:

- **publish** sends out a new version for Android and iPhone together. Run this one normally.
- **android-release** and **ios-release** each do one half, for when only one of them has to run again.

Every release takes the next version number from the newest tag (`v1.0.1` becomes `v1.0.2`), so there is no number to edit in a file. The APK and the bundle for Google Play also land on the Releases page of this repo.

## The secrets

Add them under **Settings, Secrets and variables, Actions**, or with `gh secret set NAME` from a terminal in this repo. Never put any of these files into git.

### Android

| Secret | What it is |
|---|---|
| `KEYSTORE_BASE64` | the key the app is signed with, as text |
| `KEYSTORE_PASSWORD` | its password |
| `KEY_ALIAS` | `krikbuzz`, if you use the command below |
| `KEY_PASSWORD` | the same password again |
| `PLAY_STORE_CREDENTIALS` | the JSON key of a Google service account. Without it everything runs, but nothing is sent to Google Play |

Make the key once, and keep the file and the password somewhere safe:

```sh
keytool -genkeypair -keystore krikbuzz.keystore -alias krikbuzz -keyalg RSA -keysize 2048 -validity 10000
base64 -i krikbuzz.keystore | gh secret set KEYSTORE_BASE64
```

For `PLAY_STORE_CREDENTIALS`:

1. In the Google Cloud console, make a project and switch on the **Google Play Android Developer API**.
2. Make a **service account** there, then a key for it of the type JSON. The secret is the whole text of that file.
3. In the Play Console, under **Users and permissions**, invite the email address of the service account and allow it to release this app.

### iPhone

| Secret | What it is |
|---|---|
| `IOS_DIST_CERT_P12_BASE64` | an Apple Distribution certificate with its key, as text |
| `IOS_DIST_CERT_PASSWORD` | the password you chose when you exported it |
| `IOS_PROFILE_BASE64` | an App Store profile for `live.hyperfluid.krikbuzz`, as text |
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | the two ids of an App Store Connect API key |
| `ASC_KEY_P8` | the text of its `.p8` file |

None of this needs Xcode:

1. In **Keychain Access**, choose Certificate Assistant, then Request a Certificate From a Certificate Authority, and save it to disk.
2. On developer.apple.com, under **Certificates**, make one of the type **Apple Distribution** with that file. Download it and open it, so that it lands in your keychain.
3. In Keychain Access, export that certificate as a `.p12` with a password.
4. Under **Identifiers**, make an App ID for `live.hyperfluid.krikbuzz`. It needs no capabilities.
5. Under **Profiles**, make one of the type **App Store Connect** for that App ID and that certificate, and download it.
6. In App Store Connect, under **Users and Access, Integrations**, make a team key with the role **App Manager**. Its file can be downloaded only once.

```sh
base64 -i dist.p12 | gh secret set IOS_DIST_CERT_P12_BASE64
base64 -i krikbuzz.mobileprovision | gh secret set IOS_PROFILE_BASE64
gh secret set ASC_KEY_P8 < AuthKey_XXXXXXXXXX.p8
```

The certificate and the profile are valid for a year. After that, make both again and replace the secrets.

### Optional

`WHATSAPP_NOTIFY_URL` and `WHATSAPP_NOTIFY_TOKEN`: a relay of your own that passes a message on to WhatsApp. With them, `live-check` tells you there how a release went. Without them, GitHub emails you when something fails.

## The first time

Neither store lets a program create an app, so this part is by hand, once.

**Google Play**

1. Create the app in the Play Console.
2. Run **android-release** with the four signing secrets, but without `PLAY_STORE_CREDENTIALS` yet. Choose `none`, which makes it version 1.0.0.
3. Take `krikbuzz-live.aab` from the Releases page and upload it by hand under **Internal testing**.
4. Now add `PLAY_STORE_CREDENTIALS`. Until Google has let the first version out, tick **play_draft** on every run: Google refuses anything but drafts until then.

**App Store**

1. Create the app in App Store Connect, with the bundle ID `live.hyperfluid.krikbuzz`.
2. Under **TestFlight**, make a group for internal testing and add yourself.
3. Run **publish**, or **ios-release** alone, with `internal`. The app appears in the TestFlight app on your iPhone after Apple has processed it.

`production` sends the app to Apple's review, and it goes out by itself once approved. That needs the page of the app in App Store Connect to be filled in: screenshots, a description, the age rating and the privacy answers.

## What both stores will ask for

These are rules of the stores. The app does not meet the first three yet:

- **Deleting an account.** Whoever can sign up in the app has to be able to delete the account in the app. Google also wants a web page for it. The server has no such request yet.
- **Reporting and blocking in the chat.** Apple wants a way to report a message and to block a fan. The server already refuses abusive messages.
- **A privacy policy** at a public address, linked in the store and in the app.
- **A name of its own.** "Krikbuzz" is close to Cricbuzz, which a reviewer may object to.
- **The score on the lock screen (Google only).** It runs as a foreground service of the type "special use". The Play Console asks what it is for, under **App content**, with a link to a short film of it: start it in the settings, lock the phone, show the card, press Stop. The reason is written in `modules/livescore/android/src/main/AndroidManifest.xml`.
- **Testers.** New personal accounts at Google Play have to run a closed test with at least 12 people for 14 days before they may publish to everybody.

## What runs by itself

| Workflow | When | What it does |
|---|---|---|
| `ci` | a change in `app/` or `web/src/` | types, tests, and the bundle for both kinds of phone |
| `android-build` | a change in `app/` | a release build. Its APK, signed with a debug key, is at the foot of the run |
| `ios-build` | a change in `app/` | builds the iPhone app, opens it on a simulator and films it |
| `live-check` | every 12 hours, and after `publish` or `deploy` | watches the match on the real site like a few fans would |
| `main.yml` | a change outside `app/` | tests the website and puts it online |

**What it costs.** On a public repo, GitHub runs all of this for free. On a private one, a free account has 12 dollars of it a month. Linux takes $0.006 of that per minute and a Mac $0.062, so one `ios-build` of 10 minutes is about 60 cents, and some 19 of them use up the month. After that GitHub runs nothing more, not even the tests of the website, or it charges the account if a card is on file. While the repo is private, put `[skip ci]` in the message of a commit that changes no code.

`deploy` puts the website online again by hand. Most of these files come from [sattle-tech/sattle](https://github.com/sattle-tech/sattle), under the licence in [scripts/LICENSE-sattle](scripts/LICENSE-sattle).
