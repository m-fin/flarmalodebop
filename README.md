# Flarmo ♫

A private messenger for exactly two people. The product name is Flarmo. This GitHub repo, the iOS bundle id `app.flarmalodebop.ios`, the Android package `app.flarmalodebop`, and the Expo slug stay `flarmalodebop` so existing URLs and installs keep working. Warm musical theme, live text, photos, voice notes, reactions, replies, edits, search, and read receipts. It runs as a web app you can install on an iPhone or Android home screen, and as an Expo app you can open in Expo Go on either phone. TestFlight and Google Play still need the matching developer accounts.

The sample shots below are fixture threads used to build the UI, not a real conversation.

![Sample web thread](v2/screens/web-dusk-thread.png)

![Sample iOS thread](ios-app/screenshots/chat.png)

Replace those with your own App Store screenshots before you submit. A 6.7-inch and a 6.1-inch iPhone capture of the signed-in thread, plus the sign-in screen, are what App Store Connect asks for.

## What you need

- Node.js 22 or newer
- A [Supabase](https://supabase.com) project of your own
- For a store build later: an [Apple Developer](https://developer.apple.com) account, a [Google Play](https://play.google.com/console) developer account, and an Expo account. Expo Go does not need any of those.

## Point it at your Supabase project

1. In the Supabase SQL editor, run [`v2/supabase/setup.sql`](v2/supabase/setup.sql). It creates the tables, forces Row Level Security, and limits the thread to invited members.
2. If the project already ran an older copy of that file, also run [`v2/supabase/migrations/20261115060000_private_helpers_and_force_rls.sql`](v2/supabase/migrations/20261115060000_private_helpers_and_force_rls.sql), then [`v2/supabase/migrations/20261127120000_shared_calendar_restaurant_meetups.sql`](v2/supabase/migrations/20261127120000_shared_calendar_restaurant_meetups.sql). That migration adds the shared calendar and daily restaurant meetups. It does not rewrite messages or accounts.
3. Create the two users out of band (the dashboard, or a SQL file you do **not** commit). Their emails must match `allowed_members` in `setup.sql`. Change those emails in the SQL and in both clients before you invite anyone else.
4. Authentication → turn **Allow new users to sign up** off.
5. Copy [`v2/public/config.example.js`](v2/public/config.example.js) over `v2/public/config.js` and set your project URL and publishable key. Put the same two values in [`ios-app/src/lib/config.ts`](ios-app/src/lib/config.ts).

The publishable key is designed to live in the app. The service-role key, database password, member passwords, and the VAPID private key are not. See [SECURITY.md](SECURITY.md) and [`.env.example`](.env.example).

Privacy policy for the web app, App Store Connect, and Google Play: `/privacy.html` on the deployed site (source: [`v2/public/privacy.html`](v2/public/privacy.html)).

## Run the web app

The current app is the static site in `v2/`. From the repo root:

```bash
cd v2/public
python3 -m http.server 8793 --bind 127.0.0.1
```

Open http://127.0.0.1:8793 . To install it, serve that folder over HTTPS (Vercel is the path in [`v2/DEPLOY_STEPS.md`](v2/DEPLOY_STEPS.md)). On iPhone, Safari → Share → Add to Home Screen. On Android, Chrome → menu → Install app or Add to Home screen. The manifest, 192 and 512 icons, maskable icon, and service worker are what make it installable. Push notifications on iPhone need iOS 16.4 or newer and the home-screen icon. Android Chrome can allow web push without installing. Both need the optional `push` edge function.

There is also an older Node server in the repo root (`server.js`, SQLite, no Supabase). `npm install` then `node setup.js` and `./run.sh`. New installs should use `v2/`.

## Run the phone app in Expo Go

No Apple or Google Play account required. Chat, photos, and voice notes work in Expo Go. Adding a meetup to the phone calendar needs a development build, because Expo Go does not include `expo-calendar`. Native push on Android also needs a development or store build; Expo Go on Android cannot receive those pushes.

```bash
cd ios-app
npm install
npx expo start
```

Scan the QR code with the iPhone camera, or open it in Expo Go on Android. `npx expo start --ios` needs a Mac. `npm run web` runs the same UI in a browser.

```bash
npm test
npm run typecheck
```

## TestFlight, the App Store, and Google Play

iPhone bundle id `app.flarmalodebop.ios`. Android package `app.flarmalodebop`. Icons and the splash screen are already in `ios-app/assets`. [`ios-app/eas.json`](ios-app/eas.json) has `development`, `preview` (an Android APK you can install directly), and `production` (App Store / TestFlight, or a Play app bundle) profiles. iPhone steps are in [`ios-app/TESTFLIGHT.md`](ios-app/TESTFLIGHT.md). Android steps are in [`ios-app/PLAY.md`](ios-app/PLAY.md).

```bash
cd ios-app
npx eas-cli@latest build -p ios --profile production
npx eas-cli@latest submit -p ios --profile production --latest
npx eas-cli@latest build -p android --profile preview
```

`eas init` writes `extra.eas.projectId` into `app.json`. That id is not a secret. Do not put the Apple password or the Supabase service-role key in the app.

## Tests

```bash
npm test                 # web chat rules
cd ios-app && npm test   # the same rules on the native side
```

## License

[MIT](LICENSE) © 2026 Matthew Finley
