// Returns ICE servers for a paired Flarmo member. STUN is always included. TURN comes from:
//   CLOUDFLARE_TURN_KEY_ID + CLOUDFLARE_TURN_API_TOKEN  (short-lived credentials)
//   TURN_URLS + TURN_SHARED_SECRET                      (coturn use-auth-secret)
//   METERED_APP_NAME + METERED_API_KEY
//   TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL
// JWT verification stays ON.

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};
const STUN = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] }];
const TTL = 4 * 3600;
const env = (k: string) => Deno.env.get(k)?.trim() || "";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const admin = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: "sign in" }, 401);
  const { data: pair } = await admin.from("partnerships").select("partner_id").eq("user_id", auth.user.id).maybeSingle();
  if (!pair) return json({ iceServers: STUN });

  const iceServers: unknown[] = [...STUN];
  const urls = env("TURN_URLS").split(",").map((u) => u.trim()).filter(Boolean);
  try {
    if (env("CLOUDFLARE_TURN_KEY_ID") && env("CLOUDFLARE_TURN_API_TOKEN")) {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${env("CLOUDFLARE_TURN_KEY_ID")}/credentials/generate-ice-servers`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env("CLOUDFLARE_TURN_API_TOKEN")}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: TTL }),
        signal: AbortSignal.timeout(3000),
      });
      if (r.ok) {
        const out = await r.json();
        for (const s of Array.isArray(out.iceServers) ? out.iceServers : [out.iceServers]) {
          if (s?.username) iceServers.push({ ...s, urls: [s.urls].flat().filter((u: string) => !/:53(\?|$)/.test(u)) });
        }
      } else console.error("cloudflare turn failed", r.status);
    } else if (env("METERED_APP_NAME") && env("METERED_API_KEY")) {
      const r = await fetch(`https://${env("METERED_APP_NAME")}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(env("METERED_API_KEY"))}`, {
        signal: AbortSignal.timeout(3000),
      });
      const remote = r.ok ? await r.json() : null;
      if (Array.isArray(remote)) iceServers.push(...remote);
      else console.error("metered turn failed", r.status);
    }
  } catch (e) {
    console.error("turn provider failed", String(e));
  }
  if (urls.length && env("TURN_SHARED_SECRET")) {
    const username = `${Math.floor(Date.now() / 1000) + TTL}:${auth.user.id}`;
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", enc.encode(env("TURN_SHARED_SECRET")), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
    const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(username)));
    iceServers.push({ urls, username, credential: btoa(String.fromCharCode(...sig)) });
  } else if (urls.length && env("TURN_USERNAME") && env("TURN_CREDENTIAL")) {
    iceServers.push({ urls, username: env("TURN_USERNAME"), credential: env("TURN_CREDENTIAL") });
  }
  return json({ iceServers, ttl: TTL });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
