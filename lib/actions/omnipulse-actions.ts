"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { requireComplianceAcknowledged } from "@/lib/actions/compliance-actions";
import { checkCredits } from "@/lib/automation-billing";
import { openSecret, sealSecret } from "@/lib/secret-box";
import { cleanSpace, sendSms, verifyAccount, type SmsAccount } from "@/lib/sms-provider";
import { extractFields, renderTemplate } from "@/lib/docuflow";
import { CONSENT_SOURCES, DEFAULT_TEMPLATES, EVENT_TYPES, SMS_AUTO_FIELDS, normalizePhone, type EventType } from "@/lib/omnipulse";

const SMS_KEY = "sms_send";
const MAX_PER_SEND = 25;
const DAILY_CAP = 300;

type Result<T = {}> = ({ ok: true } & T) | { ok: false; error: string };

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
const clip = (v: unknown, n: number) => String(v ?? "").trim().slice(0, n);

async function loadAccount(userId: string): Promise<SmsAccount | null> {
  const { data } = await supabaseAdmin.from("omnipulse_accounts").select("*").eq("user_id", userId).maybeSingle();
  if (!data || !data.verified_at) return null;
  try {
    return { provider: data.provider, account_sid: data.account_sid, auth_token: await openSecret(data.auth_token_enc), space_url: data.space_url, from_number: data.from_number };
  } catch {
    return null;
  }
}

// ---------- Load ----------

export async function getOmniPulseData() {
  const { supabase, user } = await requireUser();
  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  const [contactsR, tplR, acctR, msgR, bizR, profileR, catalogR] = await Promise.all([
    supabase.from("sms_contacts").select("id, name, phone, consent_source, consent_at, opted_out, opted_out_at, created_at").order("created_at", { ascending: false }).limit(500),
    supabase.from("sms_templates").select("event_type, body"),
    supabaseAdmin.from("omnipulse_accounts").select("provider, account_sid, space_url, from_number, verified_at").eq("user_id", user.id).maybeSingle(),
    supabaseAdmin.from("sms_messages").select("id, to_number, body, status, created_at").eq("user_id", user.id).eq("direction", "outbound").order("created_at", { ascending: false }).limit(30),
    supabase.from("invoice_settings").select("business_name").eq("user_id", user.id).maybeSingle(),
    supabase.from("user_profiles").select("organization_name, full_name").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id").eq("key", SMS_KEY).maybeSingle(),
  ]);

  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const templates: Record<string, string> = { ...DEFAULT_TEMPLATES };
  for (const t of tplR.data || []) templates[t.event_type] = t.body;

  const a: any = acctR.data;
  return {
    contacts: contactsR.data || [],
    templates,
    account: a ? { provider: a.provider, account_sid_hint: "…" + String(a.account_sid).slice(-4), space_url: a.space_url, from_number: a.from_number, verified: !!a.verified_at } : null,
    messages: msgR.data || [],
    businessName: bizR.data?.business_name || profileR.data?.organization_name || profileR.data?.full_name || "",
    catalogReady: !!catalogR.data?.id,
    enabled,
    dailyCap: DAILY_CAP,
    maxPerSend: MAX_PER_SEND,
  };
}

// ---------- Setup ----------

export async function saveSmsAccount(input: Record<string, unknown>): Promise<Result> {
  const { user } = await requireUser();
  const provider = input.provider === "signalwire" ? "signalwire" : input.provider === "twilio" ? "twilio" : null;
  if (!provider) return { ok: false, error: "Pick Twilio or SignalWire." };
  const sid = clip(input.account_sid, 80);
  const from = normalizePhone(clip(input.from_number, 30));
  if (!sid) return { ok: false, error: provider === "twilio" ? "Enter your Account SID." : "Enter your Project ID." };
  if (!from) return { ok: false, error: "Enter the sending number with the country code, like +15551234567." };

  let space: string | null = null;
  if (provider === "signalwire") {
    space = cleanSpace(clip(input.space_url, 120));
    if (!space) return { ok: false, error: "Enter your SignalWire space, like yourname.signalwire.com." };
  }

  let token = clip(input.auth_token, 200);
  let sealed: string;
  if (!token) {
    const { data: existing } = await supabaseAdmin.from("omnipulse_accounts").select("auth_token_enc").eq("user_id", user.id).maybeSingle();
    if (!existing) return { ok: false, error: "Enter your auth token." };
    sealed = existing.auth_token_enc;
    try { token = await openSecret(sealed); } catch { return { ok: false, error: "Enter your auth token again." }; }
  } else {
    sealed = await sealSecret(token);
  }

  const ok = await verifyAccount({ provider, account_sid: sid, auth_token: token, space_url: space, from_number: from });
  if (!ok) return { ok: false, error: "Those details didn't work. Check the ID, token and space, then try again." };

  const { error } = await supabaseAdmin.from("omnipulse_accounts").upsert(
    { user_id: user.id, provider, account_sid: sid, auth_token_enc: sealed, space_url: space, from_number: from, verified_at: new Date().toISOString() },
    { onConflict: "user_id" }
  );
  if (error) return { ok: false, error: "Could not save your SMS account." };
  return { ok: true };
}

export async function removeSmsAccount(): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("omnipulse_accounts").delete().eq("user_id", user.id);
  if (error) return { ok: false, error: "Could not remove the account." };
  return { ok: true };
}

export async function sendTestSms(to: string): Promise<Result> {
  const { user } = await requireUser();
  const phone = normalizePhone(to);
  if (!phone) return { ok: false, error: "Enter your own number with the country code." };
  const acct = await loadAccount(user.id);
  if (!acct) return { ok: false, error: "Save and verify your SMS account first." };
  const res = await sendSms(acct, phone, "OmniPulse test: your Knoxified text setup works.");
  if (!res.ok) return { ok: false, error: describeProviderError(res.status, res.code) };
  return { ok: true };
}

function describeProviderError(status: number, code: number | null): string {
  if (status === 401 || code === 20003) return "Your SMS account details stopped working. Update them in Setup.";
  if (code === 21608 || code === 21606) return "That sending number isn't allowed to send texts yet. Check it in your SMS provider account.";
  if (code === 21211 || code === 21614) return "That phone number isn't a valid mobile number.";
  if (code === 21610) return "That person has opted out of texts.";
  if (code === 30034 || code === 30007) return "US carriers blocked the text. The sending number likely needs business registration (A2P 10DLC) with your SMS provider.";
  return "Your SMS provider couldn't send the text. Check your provider account and try again.";
}

// ---------- Contacts ----------

export async function addSmsContacts(input: { entries: { name: string; phone: string }[]; consent_source: string; attested: boolean }): Promise<Result<{ added: number; skipped: number; invalid: string[] }>> {
  const { supabase, user } = await requireUser();
  if (!input.attested) return { ok: false, error: "Confirm that these people agreed to receive texts from you." };
  const consent = (CONSENT_SOURCES as readonly string[]).includes(input.consent_source) ? input.consent_source : null;
  if (!consent) return { ok: false, error: "Choose how they gave consent." };

  const rows: any[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const e of (input.entries || []).slice(0, 200)) {
    const phone = normalizePhone(e.phone);
    if (!phone) { invalid.push(clip(e.phone, 30) || "(blank)"); continue; }
    if (seen.has(phone)) continue;
    seen.add(phone);
    rows.push({ user_id: user.id, name: clip(e.name, 100) || null, phone, consent_source: consent });
  }
  if (rows.length === 0) return { ok: false, error: "No valid phone numbers. Include the country code, like +15551234567." };

  const { data, error } = await supabase.from("sms_contacts").upsert(rows, { onConflict: "user_id,phone", ignoreDuplicates: true }).select("id");
  if (error) return { ok: false, error: "Could not save contacts." };
  const added = data?.length ?? 0;
  return { ok: true, added, skipped: rows.length - added, invalid };
}

export async function deleteSmsContact(id: string): Promise<Result> {
  const { supabase, user } = await requireUser();
  const { error } = await supabase.from("sms_contacts").delete().eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Could not delete contact." } : { ok: true };
}

export async function optOutSmsContact(id: string): Promise<Result> {
  const { supabase, user } = await requireUser();
  const { error } = await supabase.from("sms_contacts").update({ opted_out: true, opted_out_at: new Date().toISOString() }).eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Could not update contact." } : { ok: true };
}

// ---------- Templates ----------

export async function saveSmsTemplate(eventType: string, body: string): Promise<Result> {
  const { supabase, user } = await requireUser();
  if (!(EVENT_TYPES as readonly string[]).includes(eventType)) return { ok: false, error: "Unknown event type." };
  const text = clip(body, 480);
  if (text.length < 5) return { ok: false, error: "The message is too short." };
  const { error } = await supabase.from("sms_templates").upsert({ user_id: user.id, event_type: eventType, body: text }, { onConflict: "user_id,event_type" });
  return error ? { ok: false, error: "Could not save the message." } : { ok: true };
}

export async function resetSmsTemplate(eventType: string): Promise<Result> {
  const { supabase, user } = await requireUser();
  const { error } = await supabase.from("sms_templates").delete().eq("user_id", user.id).eq("event_type", eventType);
  return error ? { ok: false, error: "Could not reset the message." } : { ok: true };
}

// ---------- Send ----------

export async function sendOmniPulse(input: { event_type: string; contact_ids: string[]; values: Record<string, string> }): Promise<Result<{ sent: number; failed: number; skipped: string[] }>> {
  const { supabase, user } = await requireUser();

  if (!(EVENT_TYPES as readonly string[]).includes(input.event_type)) return { ok: false, error: "Pick an event type." };
  const ids = [...new Set((input.contact_ids || []).filter((x) => typeof x === "string"))];
  if (ids.length === 0) return { ok: false, error: "Pick at least one contact." };
  if (ids.length > MAX_PER_SEND) return { ok: false, error: `You can text up to ${MAX_PER_SEND} people at a time.` };

  const compliance = await requireComplianceAcknowledged(user.id);
  if (!compliance.ok) return { ok: false, error: compliance.error };

  const { data: catalog } = await supabase.from("automation_catalog").select("id, credit_cost").eq("key", SMS_KEY).maybeSingle();
  if (!catalog) return { ok: false, error: "OmniPulse isn't set up yet." };
  const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalog.id).maybeSingle();
  if (!ua?.is_enabled) return { ok: false, error: "Turn on OmniPulse in Automations before sending." };

  const acct = await loadAccount(user.id);
  if (!acct) return { ok: false, error: "Connect and verify your SMS account in Setup first." };

  // Template for this event (customer override, else default).
  const { data: tpl } = await supabase.from("sms_templates").select("body").eq("user_id", user.id).eq("event_type", input.event_type).maybeSingle();
  const template = tpl?.body || DEFAULT_TEMPLATES[input.event_type as EventType];

  const [{ data: biz }, { data: profile }] = await Promise.all([
    supabase.from("invoice_settings").select("business_name").eq("user_id", user.id).maybeSingle(),
    supabase.from("user_profiles").select("organization_name, full_name").eq("user_id", user.id).maybeSingle(),
  ]);
  const businessName = biz?.business_name || profile?.organization_name || profile?.full_name || "";

  const needed = extractFields(template).filter((f) => !(SMS_AUTO_FIELDS as readonly string[]).includes(f));
  const values = Object.fromEntries(Object.entries(input.values || {}).map(([k, v]) => [k.toLowerCase(), clip(v, 160)]));
  const missing = needed.filter((f) => !values[f]);
  if (missing.length) return { ok: false, error: `Fill in: ${missing.join(", ")}.` };
  if (extractFields(template).includes("business_name") && !businessName) return { ok: false, error: "Add your business name in InvoiceAI settings first. It appears at the start of each text." };

  // Daily safety cap per account.
  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  const { count: today } = await supabaseAdmin.from("sms_messages").select("id", { count: "exact", head: true })
    .eq("user_id", user.id).eq("direction", "outbound").gte("created_at", dayStart.toISOString());
  if ((today ?? 0) + ids.length > DAILY_CAP) return { ok: false, error: `Daily limit of ${DAILY_CAP} texts reached. Try again tomorrow.` };

  const { data: contacts } = await supabase.from("sms_contacts").select("id, name, phone, opted_out, consent_source").in("id", ids).eq("user_id", user.id);
  const { data: suppressed } = await supabaseAdmin.from("suppression_list").select("phone_number").eq("user_id", user.id);
  const blocked = new Set((suppressed || []).map((s: any) => s.phone_number));

  const skipped: string[] = [];
  const eligible = (contacts || []).filter((c: any) => {
    if (c.opted_out) { skipped.push(`${c.name || c.phone} (opted out)`); return false; }
    if (!c.consent_source) { skipped.push(`${c.name || c.phone} (no consent recorded)`); return false; }
    if (blocked.has(c.phone)) { skipped.push(`${c.name || c.phone} (on your do-not-contact list)`); return false; }
    return true;
  });
  if (eligible.length === 0) return { ok: false, error: "None of those contacts can be texted. " + skipped.join("; ") };

  const credits = await checkCredits(user.id, (catalog.credit_cost ?? 0) * eligible.length);
  if (!credits.ok) return credits;

  let sent = 0, failed = 0;
  for (const c of eligible as any[]) {
    const first = String(c.name || "").trim().split(/\s+/)[0] || "there";
    let body = renderTemplate(template, { ...values, name: first, business_name: businessName }).trim().slice(0, 480);
    if (!/stop/i.test(body)) body += " Reply STOP to opt out.";

    const res = await sendSms(acct, c.phone, body);
    if (res.ok) {
      sent++;
      await supabaseAdmin.from("sms_messages").insert({ user_id: user.id, direction: "outbound", from_number: acct.from_number, to_number: c.phone, body, provider_message_id: res.sid, status: "sent" });
      await supabaseAdmin.from("sms_contacts").update({ last_texted_at: new Date().toISOString() }).eq("id", c.id);
      const { error: runErr } = await supabaseAdmin.from("automation_runs").insert({
        user_id: user.id, automation_id: catalog.id, automation_key: SMS_KEY, run_units: 1, status: "completed",
        input_data: { event_type: input.event_type, contact_id: c.id }, output_data: { provider: acct.provider },
        completed_at: new Date().toISOString(), idempotency_key: `sms:${crypto.randomUUID()}`,
      });
      if (runErr) console.error("OmniPulse billing insert failed:", runErr);
      continue;
    }
    failed++;
    if (res.code === 21610) {
      await supabaseAdmin.from("sms_contacts").update({ opted_out: true, opted_out_at: new Date().toISOString() }).eq("id", c.id);
      skipped.push(`${c.name || c.phone} (replied STOP)`);
    } else if (res.status === 401 || res.code === 20003) {
      return { ok: false, error: describeProviderError(res.status, res.code) };
    } else {
      skipped.push(`${c.name || c.phone} (${describeProviderError(res.status, res.code)})`);
    }
  }
  return { ok: true, sent, failed, skipped };
}
