// Returns ICE servers for a signed-in Flarmo member.
// STUN is always included. TURN is added only when free-tier secrets are set:
//   METERED_APP_NAME + METERED_API_KEY   (Metered Open Relay free account)
//   or TURN_URLS + TURN_USERNAME + TURN_CREDENTIAL  (any TURN, including coturn)
// JWT verification stays ON. The publishable key is not enough by itself.

import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
};

const STUN = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const auth = req.headers.get("Authorization") ?? "";
  const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false },
  });
  const { data } = await supabase.auth.getUser();
  if (!data.user) return json({ error: "sign in" }, 401);

  const iceServers: unknown[] = [...STUN];
  const meteredApp = Deno.env.get("METERED_APP_NAME");
  const meteredKey = Deno.env.get("METERED_API_KEY");
  if (meteredApp && meteredKey) {
    const response = await fetch(
      `https://${meteredApp}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredKey)}`,
    );
    if (response.ok) {
      const remote = await response.json();
      if (Array.isArray(remote)) iceServers.push(...remote);
    }
  }
  const urls = Deno.env.get("TURN_URLS");
  const username = Deno.env.get("TURN_USERNAME");
  const credential = Deno.env.get("TURN_CREDENTIAL");
  if (urls && username && credential) {
    iceServers.push({
      urls: urls.split(",").map((item) => item.trim()).filter(Boolean),
      username,
      credential,
    });
  }
  return json({ iceServers });
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}
