// Incoming-call wakeups, invoked by the caller's app after it inserts a ringing call.
// iOS killed/background ringing needs APNs VoIP: APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_P8
// Other devices get an Expo push. Optional: EXPO_ACCESS_TOKEN.
// JWT verification stays ON.

import { createClient } from "npm:@supabase/supabase-js@2";
import { SignJWT, importPKCS8 } from "npm:jose@5";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
};
const PROD = "https://api.push.apple.com";
const SANDBOX = "https://api.sandbox.push.apple.com";

type CallRow = { id: string; caller: string; callee: string; kind: string; status: string };
type Sub = { type?: string; token?: string; sandbox?: boolean; platform?: string };

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = await admin.auth.getUser(token);
  if (!auth?.user) return json({ error: "sign in" }, 401);
  const body = await req.json().catch(() => null);
  if (typeof body?.callId !== "string") return json({ error: "missing call" }, 400);

  // Claim the push so each call rings once, and only while it is fresh.
  const { data: call } = await admin.from("calls")
    .update({ pushed_at: new Date().toISOString() })
    .eq("id", body.callId).eq("caller", auth.user.id).eq("status", "ringing")
    .is("pushed_at", null)
    .gte("created_at", new Date(Date.now() - 45_000).toISOString())
    .select("id, caller, callee, kind, status")
    .maybeSingle<CallRow>();
  if (!call) return json({ ignored: true });

  const [{ data: pair }, { data: blocks }] = await Promise.all([
    admin.from("partnerships").select("partner_id").eq("user_id", call.caller).eq("partner_id", call.callee).maybeSingle(),
    admin.from("user_blocks").select("blocker_id")
      .or(`and(blocker_id.eq.${call.caller},blocked_id.eq.${call.callee}),and(blocker_id.eq.${call.callee},blocked_id.eq.${call.caller})`),
  ]);
  if (!pair || blocks?.length) return json({ ignored: true });

  const { data: caller } = await admin.from("profiles").select("display").eq("id", call.caller).maybeSingle();
  const callerName: string = caller?.display ?? "Flarmo";
  const { data: subs } = await admin.from("push_subscriptions").select("endpoint, sub").eq("user_id", call.callee);
  const payload = { uuid: call.id, callId: call.id, kind: call.kind, callerName, flarm: "call" };

  const forget = (endpoint: string) => admin.from("push_subscriptions").delete().eq("endpoint", endpoint);
  const results = await Promise.all((subs ?? []).map(async (row) => {
    const sub = row.sub as Sub;
    if (sub?.type !== "apns-voip" || !sub.token) return false;
    const result = await sendVoip(sub.token, payload, Boolean(sub.sandbox)).catch((e) => {
      console.error("voip push failed", String(e));
      return "error";
    });
    if (result === "gone") await forget(row.endpoint);
    return result === "ok";
  }));
  const voip = results.filter(Boolean).length;

  const expoResults = await Promise.all((subs ?? []).map(async (row) => {
    const sub = row.sub as Sub;
    const expoToken = sub?.type === "expo" ? sub.token
      : (typeof row.endpoint === "string" && row.endpoint.startsWith("ExponentPushToken") ? row.endpoint : null);
    // CallKit already rings the iPhone; a second banner would only confuse.
    if (!expoToken || (voip > 0 && sub?.platform !== "android")) return false;
    const result = await sendExpo(expoToken, payload).catch(() => "error");
    if (result === "gone") await forget(row.endpoint);
    return result === "ok";
  }));
  return json({ voip, expo: expoResults.filter(Boolean).length });
});

async function sendExpo(token: string, data: Record<string, string>): Promise<string> {
  const access = Deno.env.get("EXPO_ACCESS_TOKEN");
  const response = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(access ? { Authorization: `Bearer ${access}` } : {}) },
    body: JSON.stringify({
      to: token,
      title: data.kind === "video" ? "Incoming video call" : "Incoming call",
      body: `${data.callerName} is calling`,
      sound: "default",
      priority: "high",
      ttl: 40,
      interruptionLevel: "time-sensitive",
      data,
    }),
  });
  const out = await response.json().catch(() => null) as { data?: { status?: string; details?: { error?: string } } } | null;
  if (out?.data?.status === "ok") return "ok";
  return out?.data?.details?.error === "DeviceNotRegistered" ? "gone" : "error";
}

async function sendVoip(deviceToken: string, payload: Record<string, string>, sandbox: boolean): Promise<string> {
  const keyId = Deno.env.get("APNS_KEY_ID");
  const teamId = Deno.env.get("APNS_TEAM_ID") ?? "5L6NK453V3";
  const bundle = Deno.env.get("APNS_BUNDLE_ID") ?? "app.flarmalodebop.ios";
  const p8 = Deno.env.get("APNS_P8");
  if (!keyId || !p8) return "unconfigured";
  const jwt = await apnsJwt(p8, keyId, teamId);
  const post = async (host: string) => {
    const response = await fetch(`${host}/3/device/${deviceToken}`, {
      method: "POST",
      headers: {
        authorization: `bearer ${jwt}`,
        "apns-topic": `${bundle}.voip`,
        "apns-push-type": "voip",
        "apns-priority": "10",
        "apns-expiration": String(Math.floor(Date.now() / 1000) + 40),
      },
      body: JSON.stringify(payload),
    });
    if (response.ok) return { status: 200, reason: "" };
    const err = await response.json().catch(() => null) as { reason?: string } | null;
    return { status: response.status, reason: err?.reason ?? "" };
  };
  let res = await post(sandbox ? SANDBOX : PROD);
  if (res.reason === "BadDeviceToken") res = await post(sandbox ? PROD : SANDBOX);
  if (res.status === 200) return "ok";
  if (res.status === 410 || res.reason === "BadDeviceToken" || res.reason === "Unregistered") return "gone";
  if (res.reason === "ExpiredProviderToken") cached = null;
  console.error("voip push failed", res.status, res.reason);
  return "error";
}

// Apple rejects provider tokens that are regenerated too often.
let cached: { jwt: string; at: number } | null = null;
async function apnsJwt(p8: string, keyId: string, teamId: string): Promise<string> {
  if (cached && Date.now() - cached.at < 40 * 60_000) return cached.jwt;
  const key = await importPKCS8(p8.replace(/\\n/g, "\n"), "ES256");
  const jwt = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: keyId }).setIssuer(teamId).setIssuedAt().sign(key);
  cached = { jwt, at: Date.now() };
  return jwt;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
