# Flarmo

Expo SDK 58 app (TypeScript, expo-router) for a private 1-on-1 thread. On iPhone, sign in with Apple. On Android, sign in with an email one-time code. Then pair with exactly one other person using a 6-character code. An Android account can pair with an iPhone account. The original Frog and Hailey profiles stay paired. Chat uses a private pair topic (message changes, reactions, presence, typing), `mark_read` / `heartbeat`, and signed URLs for the private `media` bucket. The pair screen copies your code, shares `flarmo://pair?code=ABC234`, and checks every few seconds in case the other person enters it first. Older `flarmalodebop://` invite links still open. An invite link fills in the code and waits for Pair.

Long-press a message to react, reply, copy, edit, or unsend. Double-tap sends a heart. Search is the magnifying glass. Settings cycles appearance: Dusk, Dawn, or Match device. Native push is unchanged: tokens still go to `push_subscriptions` and `v2/supabase/functions/expo-push` sends them once a device exists. No Apple Developer account is required to build or run the app.

```bash
cd ios-app
npm install
npx expo start
```

`npx expo start --ios` needs a Mac. Day-to-day UI can also run in Expo’s web preview (`npm run web`). A dev-only `/preview` route renders a fixture thread for screenshots and is not reachable in a release build.

Checks:

```bash
npm test
npm run typecheck
npm run export:ios
```

The publishable Supabase key in `src/lib/config.ts` is the same public key as `v2/public/config.js`. Member passwords are not in the app. The session is stored in the device keychain / Keystore.

Android package **app.flarmalodebop**. Local APK (does not publish to Google Play):

```bash
npx expo prebuild --platform android
cd android && ./gradlew assembleRelease
```

The sideload APK is `android/app/build/outputs/apk/release/app-release.apk`. Email sign-in uses the existing Supabase email provider. The Magic Link template must include `{{ .Token }}` so the app can accept the emailed code.

Native push tokens are saved on `push_subscriptions` and delivered by `v2/supabase/functions/expo-push`. See that function’s README and `TESTFLIGHT.md` for the webhook and the TestFlight upload once the Apple Developer account is approved.

App name **Flarmo**, bundle id **app.flarmalodebop.ios**. Production build:

```bash
npx eas-cli@latest build -p ios --profile production
npx eas-cli@latest submit -p ios --profile production --latest
```
