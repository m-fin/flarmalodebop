# call-push

Wakes the other phone for an incoming Flarmo call.

The app invokes this function after it writes a `ringing` row to `public.calls`. JWT verification stays **on**. Only the signed-in caller can trigger a push, and only while that row is still ringing and younger than 45 seconds.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically by Supabase.

## iPhone, including killed app

Apple only wakes a killed app for a call through a PushKit VoIP push. Create an APNs Auth Key (.p8) in the Apple Developer account, then set these Edge Function secrets:

- `APNS_KEY_ID` — required for VoIP
- `APNS_P8` — required for VoIP; the .p8 contents
- `APNS_TEAM_ID` — optional; defaults to `5L6NK453V3`
- `APNS_BUNDLE_ID` — optional; defaults to `app.flarmalodebop.ios`

If `APNS_KEY_ID` or `APNS_P8` is missing, VoIP sends return `unconfigured` and the function falls through to Expo.

Enable Push Notifications and Background Modes (Voice over IP, Audio) on `app.flarmalodebop.ios`.

## Android and other devices

Devices without a successful VoIP send get an Expo push. Keep the existing Expo push token. Optional secret:

- `EXPO_ACCESS_TOKEN` — higher Expo push rate limits; not required for two people

For killed-app ringing on Android, add FCM credentials in the Expo project and allow full-screen call notifications on the phone.
