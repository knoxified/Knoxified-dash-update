import { supabaseAdmin } from "@/lib/supabase/server";
import { smsInboundUrl } from "@/lib/telephony/signalwire";
import { handleReminderReply } from "@/lib/reminderbot-core";
import { handleLeaseReply } from "@/lib/leasesync-core";

export const dynamic = "force-dynamic";

const STOP_RE = /^\s*(stop|stopall|unsubscribe|cancel|end|quit)\s*[.!]*\s*$/i;
const START_RE = /^\s*(start|unstop|yes)\s*[.!]*\s*$/i;
const HELP_RE = /^\s*help\s*[.!]*\s*$/i;

const xml = (msg?: string) =>
  new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${msg ? `<Message>${msg.replace(/[<>&]/g, "")}</Message>` : ""}</Response>`, {
    headers: { "Content-Type": "text/xml" },
  });

// SignalWire signs each request: base64 HMAC-SHA1 of the URL plus the sorted form fields, keyed with the API token.
async function validSignature(req: Request, params: Record<string, string>) {
  const token = process.env.SIGNALWIRE_API_TOKEN;
  const given = req.headers.get("x-signalwire-signature") || req.headers.get("x-twilio-signature") || "";
  if (!token || !given) return false;
  const data = smsInboundUrl() + Object.keys(params).sort().map((k) => k + params[k]).join("");
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(token), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const sig = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)))));
  if (sig.length !== given.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

export async function POST(req: Request) {
  const form = await req.formData();
  const params: Record<string, string> = {};
  form.forEach((v, k) => { if (typeof v === "string") params[k] = v; });
  if (!(await validSignature(req, params))) return new Response("Forbidden", { status: 403 });

  const from = params.From || "";
  const to = params.To || "";
  const body = params.Body || "";

  const { data: num } = await supabaseAdmin.from("phone_number_mappings").select("user_id")
    .eq("phone_number", to).eq("source", "provisioned").is("released_at", null).limit(1).maybeSingle();
  if (!num) return xml();

  await supabaseAdmin.from("sms_messages").insert({
    user_id: num.user_id, direction: "inbound", from_number: from, to_number: to, body: body.slice(0, 1000), status: "received", received_at: new Date().toISOString(),
  });

  // Lease replies first: 1 / yes = renewing, 2 / no = not renewing. Only when the last text this number got was a lease message.
  const leaseReply = await handleLeaseReply(num.user_id, from, body).catch((e) => { console.error("lease reply failed:", e); return null; });
  if (leaseReply) return xml(leaseReply);

  // 1 / yes confirms a reminder, 2 / no flags it for the owner. Only acts when this number was actually sent a reminder.
  const reminderReply = await handleReminderReply(num.user_id, from, body).catch((e) => { console.error("reminder reply failed:", e); return null; });
  if (reminderReply) return xml(reminderReply);

  if (STOP_RE.test(body)) {
    await supabaseAdmin.from("sms_optouts").upsert({ user_id: num.user_id, phone: from }, { onConflict: "user_id,phone", ignoreDuplicates: true });
    return xml("You have been unsubscribed and will not receive more texts. Reply START to resubscribe.");
  }
  if (START_RE.test(body)) {
    await supabaseAdmin.from("sms_optouts").delete().eq("user_id", num.user_id).eq("phone", from);
    return xml("You are subscribed again. Reply STOP to opt out.");
  }
  if (HELP_RE.test(body)) return xml("These texts are about your calls with us. Reply STOP to opt out.");
  return xml();
}
