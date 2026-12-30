# Flarmo on Android

The same Expo app in `ios-app/` builds for Android. Package `app.flarmalodebop`, version `1.0.0`, version code `1` (the production profile auto-increments the version code). It talks to the same private Supabase project as the web app and the iPhone app. Passwords stay out of the repo.

Chat, photos, and voice notes work in Expo Go. Two things do not:

- Expo Go on Android cannot receive Expo push notifications (SDK 53 and later). Use a development build or a Play build.
- `expo-calendar` is not in Expo Go. **Add to calendar** needs a development build or a Play build. Until then, download the `.ics` file from the web app.

Android has no write-only calendar permission. Adding a meetup asks for calendar access so the app can pick a writable calendar. It writes the meetup and does not read your events.

## 1. Try it in Expo Go

```bash
cd ios-app
npm install
npx expo start
```

Open Expo Go on the Android phone and scan the QR code. Sign in as Frog or Hailey with the password you already share.

## 2. Install a preview APK

This does not need a Play listing. It does need an Expo account. A Google Play developer account is only required to publish on Play.

```bash
cd ios-app
npx eas-cli@latest login
npx eas-cli@latest init
npx eas-cli@latest build -p android --profile preview
```

`eas init` writes `extra.eas.projectId` into `app.json`. Commit that id. It is not a secret. The preview profile builds an APK. Open the build page on the phone and install it. Allow installs from that source if Android asks.

## 3. Turn on native push

Android push goes through Firebase Cloud Messaging. Expo’s guide is [Add Android FCM V1 credentials](https://docs.expo.dev/push-notifications/fcm-credentials/).

1. Create a Firebase project and add an Android app with package `app.flarmalodebop`.
2. Download `google-services.json`. Do not commit it. Point `android.googleServicesFile` at it only on the machine that builds, or upload the FCM credentials with `eas credentials`.
3. Upload the FCM V1 service-account key to the Expo project.
4. Deploy `v2/supabase/functions/expo-push` and the `flarm_expo_push` webhook if they are not already live. The same function sends to iPhone and Android tokens. The payload uses the Android channel `messages`.
5. On the phone: install the preview or Play build, sign in, ⋯ → **Turn on notifications** → Allow.

A notification is sent when a message is inserted and the other person’s app has not called `heartbeat()` in the last 40 seconds.

## 4. Google Play internal testing

A Play listing needs a paid Google Play developer account.

1. Play Console → **Create app**. Name: **Flarmo**. Default language: **English (United States)**. App or game: **App**. Free.
2. Privacy policy URL: `https://<your-web-host>/privacy.html`.
3. Build the store bundle and submit it to the internal track:

```bash
npx eas-cli@latest build -p android --profile production
npx eas-cli@latest submit -p android --profile production --latest
```

4. Play Console → **Testing → Internal testing**. Add the two tester emails and share the opt-in link.
5. On each phone, open the link, install **Flarmo**, sign in, and turn notifications on.

The first Play upload may need you to finish the store listing, content rating, target audience, and data safety form. The privacy policy already says the app is for two invited people, stores messages and push tokens, and does not sell data or show ads.

## 5. What you still have to do yourself

- Run `eas login`, `eas init`, and the Android builds on a computer where you can sign in to Expo. This agent cannot sign into Expo, Firebase, or Play for you.
- Keep `google-services.json`, the FCM service-account key, and the Play service-account key out of git.
- Share Hailey’s existing password yourself. It is not in git.
- The home-screen widget is iPhone-only. Android uses the in-app calendar.
