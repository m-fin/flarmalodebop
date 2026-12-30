# Flarmo for iPhone and Android

Expo SDK 58 app (TypeScript, expo-router) for the same two people as the web app in `v2/`. Sign-in maps `frog` / `hailey` to `frog@flarmalodebop.app` and `hailey@flarmalodebop.app`. Chat uses the private realtime topic `flarm:room` (message changes, reactions, presence, typing), `mark_read` / `heartbeat`, and signed URLs for the private `media` bucket.

Long-press a message to react, reply, copy, edit, or unsend. Double-tap sends a heart. Search is the magnifying glass. Settings cycles appearance: Dusk, Dawn, or Match device. Native push tokens still go to `push_subscriptions`, and `v2/supabase/functions/expo-push` sends them once a device exists. No Apple or Google Play account is required to open the app in Expo Go.

```bash
cd ios-app
npm install
npx expo start
```

`npx expo start --ios` needs a Mac. Day-to-day UI can also run in Expo’s web preview (`npm run web`). A dev-only `/preview` route renders a fixture thread for screenshots and is not reachable in a release build.

Expo Go can run the chat on both phones. It cannot add a meetup to the system calendar, and Android Expo Go cannot receive native push. Those need a development build or a store build.

Checks:

```bash
npm test
npm run typecheck
npm run export:ios
```

The publishable Supabase key in `src/lib/config.ts` is the same public key as `v2/public/config.js`. Member passwords are not in the app. The session is stored in the iOS keychain or the Android keystore.

Native push tokens are saved on `push_subscriptions` and delivered by `v2/supabase/functions/expo-push`. See that function’s README, [`TESTFLIGHT.md`](TESTFLIGHT.md), and [`PLAY.md`](PLAY.md).

App name **Flarmo**. iPhone bundle id **app.flarmalodebop.ios**. Android package **app.flarmalodebop**.

```bash
npx eas-cli@latest build -p ios --profile production
npx eas-cli@latest submit -p ios --profile production --latest
npx eas-cli@latest build -p android --profile preview
```
