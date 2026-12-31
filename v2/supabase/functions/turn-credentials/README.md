# turn-credentials

Returns STUN servers, plus TURN when the matching secrets are set.

JWT verification stays **on**. Only a signed-in member can fetch ICE servers. An unpaired account still receives STUN.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided automatically by Supabase.

STUN is always included (`stun.l.google.com` and `stun.cloudflare.com`). TURN is added from the first matching provider, then from static or coturn URLs if those are also set.

## Cloudflare TURN (preferred)

Short-lived credentials. Set both:

- `CLOUDFLARE_TURN_KEY_ID`
- `CLOUDFLARE_TURN_API_TOKEN`

The function requests a 4-hour credential from Cloudflare and drops port-53 URLs.

## Metered Open Relay

Used only when Cloudflare secrets are absent. Set both:

- `METERED_APP_NAME`
- `METERED_API_KEY`

Do not put the Metered API key in the app.

## coturn or another TURN host

Set `TURN_URLS` to a comma-separated list of `turn:` / `turns:` URLs, then either:

- `TURN_SHARED_SECRET` — coturn `use-auth-secret`; the function mints a time-limited username and HMAC credential
- or `TURN_USERNAME` and `TURN_CREDENTIAL` — static long-term credentials

`TURN_URLS` can be combined with Cloudflare or Metered. `TURN_SHARED_SECRET` wins over the static username/password pair.

Deploy this function as `turn-credentials`.
