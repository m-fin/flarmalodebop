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

The Android app registers a native FCM token as `sub.type = "fcm"`. Set the Edge Function secret `FCM_SERVICE_ACCOUNT_JSON` to the Firebase HTTP v1 service-account JSON. Keep `google-services.json` out of git and point the local Android build at it. Allow notifications and full-screen call notifications on the phone.

The app invokes this function after it writes a `ringing` row to `public.calls`.
