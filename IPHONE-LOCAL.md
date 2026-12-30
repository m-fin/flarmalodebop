# Flarmo on iPhone, local path only

This note is for installing Flarmo on an iPhone from this Mac without a public tunnel, without rotating passwords, and without putting secrets in the repo.

## What is already true

- The current app is the static Supabase client in `v2/` plus the Expo app in `ios-app/`.
- The older Node server in the repo root can open a Cloudflare quick tunnel when `TUNNEL=1`. Do not use that path for this desk. Public tunnels are off.
- Passwords stay in the existing secrets file. Do not rotate them.

## Path A — Expo Go on the same Wi-Fi

This is the fastest local iPhone path. It does not need a public URL.

1. iPhone and Mac on the same home Wi-Fi.
2. On the Mac:

```bash
cd /Users/matthew/Developer/flarmalodebop/ios-app
npx expo start --lan
```

3. Open the iPhone Camera, scan the QR code, and open the project in Expo Go.
4. Sign in with the existing account. Do not create a new password.

If the phone cannot see the Mac, stop. Do not fall back to `--tunnel`.

## Path B — Add the web app to the Home Screen

iOS Add to Home Screen and notifications need HTTPS. A LAN `http://` page can still open in Safari for a check, but it is not the install path.

1. Serve the static app only on this Mac:

```bash
cd /Users/matthew/Developer/flarmalodebop/v2/public
python3 -m http.server 8793 --bind 127.0.0.1
```

2. Open http://127.0.0.1:8793 on the Mac to confirm the login screen.
3. For a real Home Screen install, the page must already be on an HTTPS host Matthew controls. Do not stand up `trycloudflare`, `lhr.life`, or a github.io store for this.

## Path C — Local Xcode device build

Use this when the iPhone is free and a development team can sign `app.flarmalodebop.ios`.

```bash
cd /Users/matthew/Developer/flarmalodebop/ios-app
npx expo run:ios --device
```

Do not claim the app is installed unless the device listing or a launch result says so.

## Reliability already in the clients

- The web client reconnects the private room after `CHANNEL_ERROR`, `TIMED_OUT`, or `CLOSED`, and again when Safari comes back through `pageshow`.
- The iPhone client reconnects the pair channel when the app returns to the foreground if the channel is not joined.
- Both clients still poll every 10 seconds as a safety net.
