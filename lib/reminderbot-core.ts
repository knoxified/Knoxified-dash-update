import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { checkCredits } from "@/lib/automation-billing";
import { callAuth } from "@/lib/auth-service";
import type { MailProvider } from "@/lib/email-templates";
import { ensureSmsWebhook, sendSignalWireSms } from "@/lib/telephony/signalwire";
import { normalizePhone } from "@/lib/omnipulse";
import { connectedMailProvider, businessName, localHour, alertOwner } from "@/lib/proofpulse-core";
import {
  DEFAULT_SMS_24H, DEFAULT_SMS_1H, DEFAULT_EMAIL_SUBJECT, DEFAULT_EMAIL_BODY, DEFAULT_RECALL_SMS, DEFAULT_RECALL_EMAIL_SUBJECT,
  DEFAULT_RECALL_EMAIL_BODY, DEFAULT_RECALL_MONTHS, CONFIRM_RE, DECLINE_RE, renderTpl, whenText, type Channel,
} from "@/lib/reminderbot";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SMS_DAILY_CAP = 300;
const PER_USER_PER_RUN = 40;
const RECALL_PER_USER_PER_RUN = 15;
const HOUR = 3600000;
const DAY = 86400000;

type Kind = "reminderbot" | "recallbot";
type Catalog = { id: string; credit_cost: number };

// The catalog rows were created by hand, so match on key or name instead of assuming one exact key.
export async function findCatalog(kind: Kind): Promise<Catalog | null> {
  const { data } = await supabaseAdmin.from("automation_catalog").select("id, key, name, credit_cost, is_active").eq("is_active", true);
  const norm = (s: any) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const hit = (data || []).find((c: any) => norm(c.key) === kind || norm(c.name) === kind || norm(c.name).startsWith(kind));
  return hit ? { id: hit.id, credit_cost: hit.credit_cost ?? 0 } : null;
}

async function enabledUsers(catalogId: string): Promise<string[]> {
  const { data } = await supabaseAdmin.from("user_automations").select("user_id").eq("automation_id", catalogId).eq("is_enabled", true).limit(200);
  return (data || []).map((r: any) => r.user_id);
}

type Sender = {
  provider: MailProvider | null;
  num: { phone_number: string; provider_number_id: string } | null;
  business: string;
};

async function senderFor(userId: string): Promise<Sender | null> {
  const business = await businessName(userId);
  if (!business) return null;
  const provider = await connectedMailProvider(userId);
  const { data } = await supabaseAdmin.from("phone_number_mappings").select("phone_number, provider_number_id, sms_provider")
    .eq("user_id", userId).eq("source", "provisioned").eq("is_active", true).eq("sms_enabled", true)
    .is("released_at", null).is("lapsed_at", null).limit(1).maybeSingle();
  const num = data && (data as any).sms_provider === "signalwire" ? { phone_number: (data as any).phone_number, provider_number_id: (data as any).provider_number_id } : null;
  return { provider, num, business };
}

type SendOut = { ok: true; channel: "sms" | "email"; sid: string | null } | { ok: false; skipped: string };
const no = (skipped: string): SendOut => ({ ok: false, skipped });

// Sends one message by SMS (preferred) or email. Never throws.
async function deliver(p: {
  userId: string; sender: Sender; pref: Channel; phone: string | null; email: string | null;
  sms: string; subject: string; body: string; preferSms: boolean;
}): Promise<SendOut> {
  const { sender, pref } = p;
  const wantSms = !!p.phone && !!sender.num && pref !== "email";
  const wantEmail = !!p.email && !!sender.provider && pref !== "sms";
  const order: ("sms" | "email")[] = p.preferSms ? ["sms", "email"] : ["email", "sms"];
  const channel = order.find((c) => (c === "sms" ? wantSms : wantEmail));
  if (!channel) return no(!p.phone && !p.email ? "no_contact" : "no_channel");

  if (channel === "email") {
    const res = await callAuth("/auth/mail/send", { userId: p.userId, provider: sender.provider, to: p.email, subject: p.subject.split("\n")[0].slice(0, 150), body: p.body });
    return res.status === 200 && res.json?.ok ? { ok: true, channel, sid: null } : no("provider_error");
  }

  const { data: optout } = await supabaseAdmin.from("sms_optouts").select("id").eq("user_id", p.userId).eq("phone", p.phone!).maybeSingle();
  if (optout) return no("opted_out");
  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  const { count } = await supabaseAdmin.from("sms_messages").select("id", { count: "exact", head: true })
    .eq("user_id", p.userId).eq("direction", "outbound").gte("created_at", dayStart.toISOString());
  if ((count ?? 0) >= SMS_DAILY_CAP) return no("daily_cap");

  let body = p.sms.trim().slice(0, 320);
  if (!/stop/i.test(body)) body += " Reply STOP to opt out.";
  await ensureSmsWebhook(sender.num!.provider_number_id).catch(() => {});
  const res = await sendSignalWireSms(sender.num!.phone_number, p.phone!, body);
  if (!res.ok) {
    if (res.code === 21610) await supabaseAdmin.from("sms_optouts").upsert({ user_id: p.userId, phone: p.phone! }, { onConflict: "user_id,phone", ignoreDuplicates: true });
    return no(res.code === 21610 ? "opted_out" : "provider_error");
  }
  await supabaseAdmin.from("sms_messages").insert({ user_id: p.userId, direction: "outbound", from_number: sender.num!.phone_number, to_number: p.phone!, body, provider_message_id: res.sid, status: "sent" });
  return { ok: true, channel, sid: res.sid };
}

async function bill(userId: string, cat: Catalog, key: string, idem: string, channel: string) {
  const { error } = await supabaseAdmin.from("automation_runs").insert({
    user_id: userId, automation_id: cat.id, automation_key: key, run_units: 1, status: "completed",
    input_data: { channel }, output_data: {}, completed_at: new Date().toISOString(), idempotency_key: idem,
  });
  if (error) console.error("ReminderBot billing insert failed:", error.message);
}

export async function runDueReminders(): Promise<{ users: number; sent: number; skipped: Record<string, number> }> {
  const out = { users: 0, sent: 0, skipped: {} as Record<string, number> };
  const cat = await findCatalog("reminderbot");
  if (!cat) return out;
  const bump = (k: string) => { out.skipped[k] = (out.skipped[k] || 0) + 1; };

  for (const userId of await enabledUsers(cat.id)) {
    if (!(await isPaidUser(userId))) continue;
    const { data: s } = await supabaseAdmin.from("reminderbot_settings").select("*").eq("user_id", userId).maybeSingle();
    const do24 = s?.auto_24h !== false, do1 = s?.auto_1h !== false;
    if (!do24 && !do1) continue;
    const sender = await senderFor(userId);
    if (!sender) { bump("no_business_name"); continue; }
    out.users++;
    const pref = ((s?.channel_pref as Channel) || "auto") as Channel;
    const { data: cfg } = await supabaseAdmin.from("agent_configs").select("timezone").eq("user_id", userId).maybeSingle();

    const now = Date.now();
    const { data: rows } = await supabaseAdmin.from("reminders")
      .select("id, client_name, client_phone, client_email, appointment_start, timezone, confirmation_status, reminder_24h_sent_at, reminder_1h_sent_at, created_at")
      .eq("user_id", userId).neq("confirmation_status", "cancelled")
      .gt("appointment_start", new Date(now + 20 * 60000).toISOString())
      .lte("appointment_start", new Date(now + 24 * HOUR).toISOString())
      .order("appointment_start", { ascending: true }).limit(200);

    let sentThisRun = 0;
    for (const r of (rows || []) as any[]) {
      if (sentThisRun >= PER_USER_PER_RUN) break;
      const start = Date.parse(r.appointment_start);
      const until = start - now;
      const tz = r.timezone || cfg?.timezone || "UTC";
      const hour = localHour(tz);

      // Which reminder is due? 1h: inside the last ~65 minutes. 24h: more than 3 hours out and not booked less than a day ahead.
      let which: "24h" | "1h" | null = null;
      if (do1 && until <= 65 * 60000 && !r.reminder_1h_sent_at) which = "1h";
      else if (do24 && until > 3 * HOUR && !r.reminder_24h_sent_at && Date.parse(r.created_at) < start - 24 * HOUR) which = "24h";
      if (!which) continue;
      if (which === "24h" && (hour < 8 || hour >= 21)) continue; // a later run catches it inside sending hours
      if (which === "1h" && (hour < 6 || hour >= 22)) continue;

      const phone = r.client_phone ? normalizePhone(r.client_phone) : null;
      const email = r.client_email && EMAIL_RE.test(String(r.client_email).trim()) ? String(r.client_email).trim().toLowerCase() : null;
      if (!phone && !email) { bump("no_contact"); continue; }
      const credits = await checkCredits(userId, cat.credit_cost);
      if (!credits.ok) { bump("no_credits"); break; }

      const col = which === "24h" ? "reminder_24h_sent_at" : "reminder_1h_sent_at";
      // Claim first: only one run can flip this column from null, which stops a double send.
      const { data: claimed } = await supabaseAdmin.from("reminders").update({ [col]: new Date().toISOString() }).eq("id", r.id).is(col, null).select("id").maybeSingle();
      if (!claimed) continue;

      const first = String(r.client_name || "").trim().split(/\s+/)[0] || "there";
      const vars = { name: first, business_name: sender.business, when: whenText(r.appointment_start, tz) };
      const res = await deliver({
        userId, sender, pref, phone, email, preferSms: true,
        sms: renderTpl((which === "24h" ? s?.sms_24h_body : s?.sms_1h_body) || (which === "24h" ? DEFAULT_SMS_24H : DEFAULT_SMS_1H), vars),
        subject: renderTpl(s?.email_subject || DEFAULT_EMAIL_SUBJECT, vars),
        body: renderTpl(s?.email_body || DEFAULT_EMAIL_BODY, vars),
      });
      if (!res.ok) {
        // Let the next run try again for temporary failures; permanent ones stay claimed so we don't loop.
        if (res.skipped === "provider_error" || res.skipped === "daily_cap") await supabaseAdmin.from("reminders").update({ [col]: null }).eq("id", r.id);
        bump(res.skipped);
        continue;
      }
      if (res.sid) await supabaseAdmin.from("reminders").update({ [which === "24h" ? "sms_24h_message_id" : "sms_1h_message_id"]: res.sid }).eq("id", r.id);
      await bill(userId, cat, "reminderbot", `reminderbot:${r.id}:${which}`, res.channel);
      out.sent++; sentThisRun++;
    }
  }
  return out;
}

export async function runDueRecalls(): Promise<{ users: number; sent: number; skipped: Record<string, number> }> {
  const out = { users: 0, sent: 0, skipped: {} as Record<string, number> };
  const cat = await findCatalog("recallbot");
  if (!cat) return out;
  const bump = (k: string) => { out.skipped[k] = (out.skipped[k] || 0) + 1; };

  for (const userId of await enabledUsers(cat.id)) {
    if (!(await isPaidUser(userId))) continue;
    const { data: s } = await supabaseAdmin.from("reminderbot_settings").select("*").eq("user_id", userId).maybeSingle();
    const months = Number(s?.recall_months) || DEFAULT_RECALL_MONTHS;
    const sender = await senderFor(userId);
    if (!sender) { bump("no_business_name"); continue; }
    out.users++;
    const pref = ((s?.channel_pref as Channel) || "auto") as Channel;
    const { data: cfg } = await supabaseAdmin.from("agent_configs").select("timezone").eq("user_id", userId).maybeSingle();

    const now = Date.now();
    const dueBefore = now - months * 30 * DAY;      // last visit at least this long ago...
    const notOlderThan = now - (months + 2) * 30 * DAY; // ...but not so old that turning this on blasts a backlog
    const { data: rows } = await supabaseAdmin.from("reminders")
      .select("appointment_id, client_name, client_phone, client_email, appointment_start, timezone")
      .eq("user_id", userId).neq("confirmation_status", "cancelled")
      .gte("appointment_start", new Date(notOlderThan).toISOString())
      .order("appointment_start", { ascending: false }).range(0, 1999);

    // Last visit per client; anyone with a later (or upcoming) appointment is not lapsed.
    const last = new Map<string, any>();
    for (const r of (rows || []) as any[]) {
      const phone = r.client_phone ? normalizePhone(r.client_phone) : null;
      const email = r.client_email && EMAIL_RE.test(String(r.client_email).trim()) ? String(r.client_email).trim().toLowerCase() : null;
      const key = phone || email;
      if (!key) continue;
      if (!last.has(key)) last.set(key, { ...r, phone, email, key });
    }

    let sentThisRun = 0;
    for (const c of last.values()) {
      if (sentThisRun >= RECALL_PER_USER_PER_RUN) break;
      const start = Date.parse(c.appointment_start);
      if (start > dueBefore || start < notOlderThan) continue;
      const hour = localHour(c.timezone || cfg?.timezone || "UTC");
      if (hour < 9 || hour >= 19) continue;

      const visitId = String(c.appointment_id || c.appointment_start);
      const { data: dup } = await supabaseAdmin.from("reminderbot_recalls").select("id").eq("user_id", userId).eq("contact_key", c.key)
        .gte("created_at", new Date(now - 90 * DAY).toISOString()).limit(1);
      if (dup && dup.length) continue;
      const credits = await checkCredits(userId, cat.credit_cost);
      if (!credits.ok) { bump("no_credits"); break; }

      const { data: row, error } = await supabaseAdmin.from("reminderbot_recalls").insert({
        user_id: userId, contact_key: c.key, name: c.client_name || null, phone: c.phone, email: c.email, last_appointment_id: visitId, status: "queued",
      }).select("id").single();
      if (error || !row) { if (error?.code !== "23505") bump("save_failed"); continue; }

      const first = String(c.client_name || "").trim().split(/\s+/)[0] || "there";
      const vars = { name: first, business_name: sender.business };
      const res = await deliver({
        userId, sender, pref, phone: c.phone, email: c.email, preferSms: false,
        sms: renderTpl(s?.recall_sms_body || DEFAULT_RECALL_SMS, vars),
        subject: renderTpl(s?.recall_email_subject || DEFAULT_RECALL_EMAIL_SUBJECT, vars),
        body: renderTpl(s?.recall_email_body || DEFAULT_RECALL_EMAIL_BODY, vars),
      });
      if (!res.ok) {
        await supabaseAdmin.from("reminderbot_recalls").update({ status: "failed" }).eq("id", row.id);
        bump(res.skipped);
        continue;
      }
      await supabaseAdmin.from("reminderbot_recalls").update({ status: "sent", channel: res.channel, sent_at: new Date().toISOString() }).eq("id", row.id);
      await bill(userId, cat, "recallbot", `recallbot:${row.id}`, res.channel);
      out.sent++; sentThisRun++;
    }
  }
  return out;
}

// Customer replied 1/yes (confirm) or 2/no (can't make it) to a reminder text. Returns the text to send back, or null if
// this reply isn't about a reminder (so STOP/START/HELP handling carries on as before).
export async function handleReminderReply(userId: string, from: string, body: string): Promise<string | null> {
  const confirm = CONFIRM_RE.test(body), decline = DECLINE_RE.test(body);
  if (!confirm && !decline) return null;
  const phone = normalizePhone(from);
  if (!phone) return null;
  const now = Date.now();
  const { data: rows } = await supabaseAdmin.from("reminders")
    .select("id, client_name, client_phone, appointment_start, timezone, confirmation_status, reminder_24h_sent_at, reminder_1h_sent_at")
    .eq("user_id", userId).neq("confirmation_status", "cancelled")
    .gt("appointment_start", new Date(now - 2 * HOUR).toISOString())
    .order("appointment_start", { ascending: true }).limit(100);
  const row = ((rows || []) as any[]).find((r) =>
    (r.reminder_24h_sent_at || r.reminder_1h_sent_at) && r.client_phone && normalizePhone(r.client_phone) === phone);
  if (!row) return null;

  const at = new Date().toISOString();
  if (confirm) {
    await supabaseAdmin.from("reminders").update({ confirmation_status: "confirmed", confirmation_received_at: at }).eq("id", row.id);
    return "Thank you, you're confirmed. See you then!";
  }
  await supabaseAdmin.from("reminders").update({
    needs_admin_review: true, cancellation_reason: "Client replied that they can't make it", confirmation_received_at: at,
  }).eq("id", row.id);
  const when = whenText(row.appointment_start, row.timezone || "UTC");
  await alertOwner(userId, `${row.client_name || "A client"} can't make their appointment`,
    `${row.client_name || "A client"} (${phone}) replied that they can't make their appointment on ${when}.\n\nOpen your dashboard Appointments page to reschedule or cancel it.`);
  return "Thanks for letting us know. Our team will be in touch to find another time.";
}
