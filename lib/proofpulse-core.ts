import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { checkCredits } from "@/lib/automation-billing";
import { callAuth } from "@/lib/auth-service";
import { MAIL_PROVIDERS, type MailProvider } from "@/lib/email-templates";
import { ensureSmsWebhook, sendSignalWireSms } from "@/lib/telephony/signalwire";
import { normalizePhone } from "@/lib/omnipulse";
import {
  REVIEW_KEY, DEFAULT_DELAY_DAYS, DEFAULT_SMS, DEFAULT_EMAIL_SUBJECT, DEFAULT_EMAIL_BODY, renderTemplate, type Channel,
} from "@/lib/proofpulse";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SMS_DAILY_CAP = 300;
const SEND_FROM_HOUR = 9;
const SEND_TO_HOUR = 19;
const APP_URL = () => process.env.APP_URL || "https://dashboard.knoxified.org";

export type SendInput = {
  user_id: string; name?: string | null; phone?: string | null; email?: string | null;
  appointment_id?: string | null; source: "auto" | "manual"; channel?: Channel;
};
export type SendResult = { ok: true; id: string; channel: "sms" | "email"; link: string } | { ok: false; skipped: string };

const skip = (skipped: string): SendResult => ({ ok: false, skipped });

export async function connectedMailProvider(userId: string): Promise<MailProvider | null> {
  const { data } = await supabaseAdmin.from("oauth_connections").select("provider, status, metadata, created_at").eq("user_id", userId).in("provider", MAIL_PROVIDERS).order("created_at", { ascending: false });
  // Newest connection per provider wins. A Google connection made without ticking the Gmail box cannot send, so it does not count.
  const seen = new Set<string>();
  for (const c of (data || []) as any[]) {
    if (seen.has(c.provider)) continue;
    seen.add(c.provider);
    if (c.status && c.status !== "active") continue;
    const scopes: string[] | null = Array.isArray(c.metadata?.scopes) ? c.metadata.scopes : null;
    if (c.provider === "google" && scopes && !scopes.some((s) => s.endsWith("gmail.send"))) continue;
    return c.provider as MailProvider;
  }
  return null;
}

export async function businessName(userId: string): Promise<string> {
  const [{ data: cfg }, { data: prof }] = await Promise.all([
    supabaseAdmin.from("agent_configs").select("organization_name").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("user_profiles").select("organization_name").eq("user_id", userId).maybeSingle(),
  ]);
  return (cfg?.organization_name && cfg.organization_name !== "My Business" ? cfg.organization_name : prof?.organization_name) || "";
}

export async function sendReviewRequest(p: SendInput): Promise<SendResult> {
  if (!UUID_RE.test(p.user_id)) return skip("bad_input");
  const phone = p.phone ? normalizePhone(p.phone) : null;
  const email = p.email && EMAIL_RE.test(p.email.trim()) ? p.email.trim().toLowerCase() : null;
  if (!phone && !email) return skip("no_contact");
  if (!(await isPaidUser(p.user_id))) return skip("not_paid");

  const { data: catalog } = await supabaseAdmin.from("automation_catalog").select("id, credit_cost").eq("key", REVIEW_KEY).eq("is_active", true).maybeSingle();
  if (!catalog) return skip("no_catalog");
  const { data: ua } = await supabaseAdmin.from("user_automations").select("is_enabled").eq("user_id", p.user_id).eq("automation_id", catalog.id).maybeSingle();
  if (!ua?.is_enabled) return skip("automation_off");

  const { data: s } = await supabaseAdmin.from("proofpulse_settings").select("*").eq("user_id", p.user_id).maybeSingle();
  if (!s || !(s.google_url || s.yelp_url || s.trustpilot_url)) return skip("no_review_link");

  const business = await businessName(p.user_id);
  if (!business) return skip("no_business_name");

  if (p.appointment_id) {
    const { data: dup } = await supabaseAdmin.from("proofpulse_requests").select("id").eq("user_id", p.user_id).eq("appointment_id", p.appointment_id).maybeSingle();
    if (dup) return skip("already_requested");
  }
  if (p.source === "auto") {
    // Don't ask the same customer again within 30 days.
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const ors = [phone ? `phone.eq.${phone}` : "", email ? `email.eq.${email}` : ""].filter(Boolean).join(",");
    const { data: recent } = await supabaseAdmin.from("proofpulse_requests").select("id").eq("user_id", p.user_id).gte("created_at", since).or(ors).limit(1);
    if (recent && recent.length) return skip("recently_asked");
  }

  // Pick the channel: email first when a mailbox is connected, otherwise SMS from the dedicated number.
  const pref: Channel = p.channel || (s.channel_pref as Channel) || "auto";
  const provider = email && pref !== "sms" ? await connectedMailProvider(p.user_id) : null;
  let num: { phone_number: string; provider_number_id: string; sms_provider: string } | null = null;
  if (phone && pref !== "email") {
    const { data } = await supabaseAdmin.from("phone_number_mappings").select("phone_number, provider_number_id, sms_provider")
      .eq("user_id", p.user_id).eq("source", "provisioned").eq("is_active", true).eq("sms_enabled", true)
      .is("released_at", null).is("lapsed_at", null).limit(1).maybeSingle();
    if (data && data.sms_provider === "signalwire") num = data as any;
  }
  const channel: "sms" | "email" | null = provider ? "email" : num ? "sms" : null;
  if (!channel) return skip(pref === "sms" ? "no_dedicated_number" : pref === "email" ? "no_mailbox" : "no_channel");

  if (channel === "sms") {
    const { data: optout } = await supabaseAdmin.from("sms_optouts").select("id").eq("user_id", p.user_id).eq("phone", phone!).maybeSingle();
    if (optout) return skip("opted_out");
    const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
    const { count } = await supabaseAdmin.from("sms_messages").select("id", { count: "exact", head: true })
      .eq("user_id", p.user_id).eq("direction", "outbound").gte("created_at", dayStart.toISOString());
    if ((count ?? 0) >= SMS_DAILY_CAP) return skip("daily_cap");
  }
  const credits = await checkCredits(p.user_id, catalog.credit_cost ?? 0);
  if (!credits.ok) return skip("no_credits");

  // Claim first (the unique index on user + appointment stops a double send), then send.
  const { data: row, error: insErr } = await supabaseAdmin.from("proofpulse_requests").insert({
    user_id: p.user_id, appointment_id: p.appointment_id || null, name: p.name || null, phone, email,
    channel, source: p.source, status: "queued",
  }).select("id, public_token").single();
  if (insErr || !row) return skip(insErr?.code === "23505" ? "already_requested" : "save_failed");

  const link = `${APP_URL()}/r/${row.public_token}`;
  const first = String(p.name || "").trim().split(/\s+/)[0] || "there";
  const vars = { name: first, business_name: business, link };
  let ok = false;

  if (channel === "email") {
    const res = await callAuth("/auth/mail/send", {
      userId: p.user_id, provider, to: email,
      subject: renderTemplate(s.email_subject || DEFAULT_EMAIL_SUBJECT, vars).split("\n")[0].slice(0, 150),
      body: renderTemplate(s.email_body || DEFAULT_EMAIL_BODY, vars),
    });
    ok = res.status === 200 && !!res.json?.ok;
  } else {
    let body = renderTemplate(s.sms_body || DEFAULT_SMS, vars).trim().slice(0, 320);
    if (!/stop/i.test(body)) body += " Reply STOP to opt out.";
    await ensureSmsWebhook(num!.provider_number_id).catch(() => {});
    const res = await sendSignalWireSms(num!.phone_number, phone!, body);
    ok = res.ok;
    if (res.ok) {
      await supabaseAdmin.from("sms_messages").insert({ user_id: p.user_id, direction: "outbound", from_number: num!.phone_number, to_number: phone!, body, provider_message_id: res.sid, status: "sent" });
    } else if (res.code === 21610) {
      await supabaseAdmin.from("sms_optouts").upsert({ user_id: p.user_id, phone: phone! }, { onConflict: "user_id,phone", ignoreDuplicates: true });
    }
  }

  if (!ok) {
    await supabaseAdmin.from("proofpulse_requests").update({ status: "failed" }).eq("id", row.id);
    return skip("provider_error");
  }
  await supabaseAdmin.from("proofpulse_requests").update({ status: "sent", sent_at: new Date().toISOString() }).eq("id", row.id);
  const { error: runErr } = await supabaseAdmin.from("automation_runs").insert({
    user_id: p.user_id, automation_id: catalog.id, automation_key: REVIEW_KEY, run_units: 1, status: "completed",
    input_data: { request_id: row.id, channel, source: p.source }, output_data: {}, completed_at: new Date().toISOString(),
    idempotency_key: `proofpulse:${row.id}`,
  });
  if (runErr) console.error("ProofPulse billing insert failed:", runErr);
  return { ok: true, id: row.id, channel, link };
}

// Best-effort heads-up to the business owner (needs a connected mailbox; the board always shows it too).
export async function alertOwner(userId: string, subject: string, body: string): Promise<void> {
  try {
    const [provider, { data: u }] = await Promise.all([connectedMailProvider(userId), supabaseAdmin.from("users").select("email").eq("id", userId).maybeSingle()]);
    if (!provider || !u?.email) return;
    await callAuth("/auth/mail/send", { userId, provider, to: u.email, subject, body });
  } catch (err) {
    console.error("ProofPulse owner alert failed:", err);
  }
}

export function localHour(tz: string): number {
  try {
    return Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: tz }).format(new Date())) % 24;
  } catch { return new Date().getUTCHours(); }
}

// Called from the */10 cron. Sends requests for appointments that ended `delay_days` ago.
export async function runDueProofPulse(): Promise<{ users: number; sent: number; skipped: Record<string, number> }> {
  const out = { users: 0, sent: 0, skipped: {} as Record<string, number> };
  const { data: catalog } = await supabaseAdmin.from("automation_catalog").select("id").eq("key", REVIEW_KEY).eq("is_active", true).maybeSingle();
  if (!catalog) return out;
  const { data: on } = await supabaseAdmin.from("user_automations").select("user_id").eq("automation_id", catalog.id).eq("is_enabled", true).limit(200);

  const DAY = 86400000;
  for (const { user_id } of on || []) {
    const { data: s } = await supabaseAdmin.from("proofpulse_settings").select("auto_send, delay_days").eq("user_id", user_id).maybeSingle();
    if (!s || s.auto_send === false) continue;
    out.users++;
    const delay = Number(s.delay_days) || DEFAULT_DELAY_DAYS;
    const now = Date.now();
    // Only appointments that are at least `delay` days old but not older than delay + 3 days, so turning
    // the automation on never blasts a backlog.
    const { data: appts } = await supabaseAdmin.from("reminders")
      .select("appointment_id, client_name, client_phone, client_email, appointment_start, appointment_end, timezone, confirmation_status")
      .eq("user_id", user_id).neq("confirmation_status", "cancelled")
      .gte("appointment_start", new Date(now - (delay + 4) * DAY).toISOString())
      .lte("appointment_start", new Date(now - delay * DAY).toISOString())
      .limit(200);
    const { data: cfg } = await supabaseAdmin.from("agent_configs").select("timezone").eq("user_id", user_id).maybeSingle();

    let sentThisRun = 0;
    for (const a of appts || []) {
      if (sentThisRun >= 15) break;
      const end = a.appointment_end ? new Date(a.appointment_end).getTime() : new Date(a.appointment_start).getTime() + 3600000;
      if (end > now - delay * DAY || end < now - (delay + 3) * DAY) continue;
      const h = localHour(a.timezone || cfg?.timezone || "UTC");
      if (h < SEND_FROM_HOUR || h >= SEND_TO_HOUR) continue; // later runs will catch it inside sending hours
      const r = await sendReviewRequest({ user_id, name: a.client_name, phone: a.client_phone, email: a.client_email, appointment_id: a.appointment_id, source: "auto" });
      if (r.ok) { out.sent++; sentThisRun++; }
      else if (r.skipped !== "already_requested") out.skipped[r.skipped] = (out.skipped[r.skipped] || 0) + 1;
    }
  }
  return out;
}
