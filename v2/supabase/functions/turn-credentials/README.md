# turn-credentials

Returns STUN servers, plus TURN when Frog has set free-tier secrets.

JWT verification stays **on**. Only a signed-in member can fetch ICE servers.

## Free TURN setup

1. Create a free Metered Open Relay account at https://www.metered.ca/tools/openrelay/
2. Copy the app name and API key.
3. In Supabase → Edge Functions → Secrets, set `METERED_APP_NAME` and `METERED_API_KEY`.
4. Deploy this function as `turn-credentials`.

Alternatively set `TURN_URLS`, `TURN_USERNAME`, and `TURN_CREDENTIAL` for coturn or another free TURN host.

Do not put the Metered API key in the app.
