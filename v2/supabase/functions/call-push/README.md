# call-push

Wakes the other phone for an incoming Flarmo call.

## iPhone, including killed app

Apple only wakes a killed app for a call through a PushKit VoIP push. Create an APNs Auth Key (.p8) in the Apple Developer account, then set:

- `APNS_KEY_ID`
- `APNS_TEAM_ID` (`5L6NK453V3`)
- `APNS_BUNDLE_ID` (`app.flarmalodebop.ios`)
- `APNS_P8` (the .p8 contents)

Enable Push Notifications and Background Modes (Voice over IP, Audio) on `app.flarmalodebop.ios`.

## Android

Keep the existing Expo push token. For killed-app ringing, add FCM credentials in the Expo project and allow full-screen call notifications on the phone.

The app invokes this function after it writes a `ringing` row to `public.calls`.
