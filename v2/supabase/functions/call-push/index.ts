// Incoming-call wakeups. Trigger from the app or a Database Webhook on public.calls INSERT.
// iOS killed/background ringing needs APNs VoIP:
//   APNS_KEY_ID, APNS_TEAM_ID, APNS_BUNDLE_ID, APNS_P8
// Android uses FCM HTTP v1 high-priority data:
//   FCM_SERVICE_ACCOUNT_JSON
// Expo push tokens still ring as a fallback.
// JWT verification stays ON when the app invokes this function.

import { createClient } from "npm:@supabase/supabase-js@2";
import { SignJWT, importPKCS8 } from "npm:jose@5";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-flarm-secret",
};

type CallRow = {
  id: string;
  caller: string;
  callee: string;
  kind: string;
  status: string;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const webhookSecret = Deno.env.get("FLARM_WEBHOOK_SECRET");
  const headerSecret = req.headers.get("x-flarm-secret");
  let call: CallRow | null = null;

  if (webhookSecret && headerSecret === webhookSecret) {
    const payload = await req.json().catch(() => null);
    call = payload?.record ?? payload;
  } else {
    const userClient = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false },
    });
    const { data } = await userClient.auth.getUser();
    if (!data.user) return json({ error: "sign in" }, 401);
    const body = await req.json().catch(() => null);
    if (!body?.callId) return json({ error: "missing call" }, 400);
    const { data: row } = await admin.from("calls").select("id, caller, callee, kind, status").eq("id", body.callId).maybeSingle();
    if (!row || row.caller !== data.user.id) return json({ error: "not your call" }, 403);
    call = row as CallRow;
  }

  if (!call?.id || call.status !== "ringing") return json({ ignored: true });

  const { data: caller } = await admin.from("profiles").select("display").eq("id", call.caller).maybeSingle();
  const callerName = caller?.display ?? "Flarmo";
  const { data: subs } = await admin.from("push_subscriptions").select("endpoint, sub").eq("user_id", call.callee);

  let voip = 0;
  let expo = 0;
  let fcm = 0;
  for (const row of subs ?? []) {
    const sub = row.sub as { type?: string; token?: string };
    if (sub?.type === "apns-voip" && sub.token) {
      const ok = await sendVoip(sub.token, {
        uuid: call.id,
        callId: call.id,
        kind: call.kind,
        callerName,
        flarm: "call",
      });
      if (ok) voip++;
    }
    if (sub?.type === "fcm" && sub.token) {
      const ok = await sendFcm(sub.token, {
        flarm: "call",
        callId: call.id,
        uuid: call.id,
        kind: call.kind,
        callerName,
      });
      if (ok) fcm++;
    }
    const expoToken = sub?.type === "expo" ? sub.token : (typeof row.endpoint === "string" && row.endpoint.startsWith("ExponentPushToken") ? row.endpoint : null);
    if (expoToken) {
      const ok = await sendExpo(expoToken, callerName, call);
      if (ok) expo++;
    }
  }
  return json({ voip, expo, fcm });
});

async function sendExpo(token: string, callerName: string, call: CallRow): Promise<boolean> {
  const response = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({
      to: token,
      title: call.kind === "video" ? "Incoming video call" : "Incoming call",
      body: `${callerName} is calling`,
      sound: "default",
      priority: "high",
      channelId: "calls",
      categoryId: "incoming-call",
      data: { flarm: "call", callId: call.id, uuid: call.id, kind: call.kind, callerName },
    }),
  });
  const jsonBody = await response.json().catch(() => null) as { data?: { status?: string } } | null;
  return jsonBody?.data?.status === "ok" || response.ok;
}

async function sendFcm(deviceToken: string, payload: Record<string, string>): Promise<boolean> {
  const raw = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON");
  if (!raw) return false;
  const account = JSON.parse(raw) as { client_email?: string; private_key?: string; project_id?: string };
  if (!account.client_email || !account.private_key || !account.project_id) return false;
  const access = await fcmAccessToken(account.client_email, account.private_key);
  if (!access) return false;
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${access}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      message: {
        token: deviceToken,
        android: { priority: "HIGH", ttl: "30s" },
        data: payload,
      },
    }),
  });
  return response.ok;
}

async function fcmAccessToken(clientEmail: string, privateKey: string): Promise<string | null> {
  const key = await importPKCS8(privateKey.replace(/\\n/g, "\n"), "RS256");
  const jwt = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg: "RS256", typ: "JWT" })
    .setIssuer(clientEmail)
    .setSubject(clientEmail)
    .setAudience("https://oauth2.googleapis.com/token")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(key);
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  const body = await response.json().catch(() => null) as { access_token?: string } | null;
  return body?.access_token ?? null;
}

async function sendVoip(deviceToken: string, payload: Record<string, string>): Promise<boolean> {
  const keyId = Deno.env.get("APNS_KEY_ID");
  const teamId = Deno.env.get("APNS_TEAM_ID");
  const bundle = Deno.env.get("APNS_BUNDLE_ID") ?? "app.flarmalodebop.ios";
  const p8 = Deno.env.get("APNS_P8");
  if (!keyId || !teamId || !p8) return false;
  const jwt = await apnsJwt(p8, keyId, teamId);
  const host = Deno.env.get("APNS_HOST") ?? "https://api.push.apple.com";
  const response = await fetch(`${host}/3/device/${deviceToken}`, {
    method: "POST",
    headers: {
      authorization: `bearer ${jwt}`,
      "apns-topic": `${bundle}.voip`,
      "apns-push-type": "voip",
      "apns-priority": "10",
      "apns-expiration": "0",
    },
    body: JSON.stringify(payload),
  });
  return response.ok;
}

async function apnsJwt(p8: string, keyId: string, teamId: string): Promise<string> {
  const key = await importPKCS8(p8.replace(/\\n/g, "\n"), "ES256");
  return await new SignJWT({})
    .setProtectedHeader({ alg: "ES256", kid: keyId })
    .setIssuer(teamId)
    .setIssuedAt()
    .sign(key);
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}
