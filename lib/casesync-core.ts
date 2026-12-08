import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { checkCredits } from "@/lib/automation-billing";
import { ensureSmsWebhook, sendSignalWireSms } from "@/lib/telephony/signalwire";
import { normalizePhone } from "@/lib/omnipulse";
import { alertOwner, businessName } from "@/lib/proofpulse-core";
import { CASE_KEY, DEFAULT_DECLINE, normalizeCaseType, urgencyFromText } from "@/lib/casesync";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CaptureInput = {
  user_id: string; call_id?: string | null; name?: string | null; phone?: string | null; email?: string | null;
  case_type?: string | null; summary: string; incident_date?: string | null; urgency?: string | null;
  source: "voice" | "manual";
};
export type CaptureResult =
  | { ok: true; id: string; fit: "in_scope" | "out_of_scope"; urgency: "normal" | "high"; duplicate?: boolean; say: string }
  | { ok: false; skipped: string; say?: string };

const skip = (skipped: string, say?: string): CaptureResult => ({ ok: false, skipped, say });

// Texts the owner from the account's own Knoxified number. Best effort: the intake is already saved.
async function smsOwner(userId: string, text: string, alertPhone: string | null): Promise<void> {
  try {
    let to = alertPhone ? normalizePhone(alertPhone) : null;
    if (!to) {
      const { data: cfg } = await supabaseAdmin.from("agent_configs").select("business_phone").eq("user_id", userId).maybeSingle();
      to = cfg?.business_phone ? normalizePhone(cfg.business_phone) : null;
    }
    if (!to) return;
    const { data: num } = await supabaseAdmin.from("phone_number_mappings").select("phone_number, provider_number_id, sms_provider")
      .eq("user_id", userId).eq("source", "provisioned").eq("is_active", true).eq("sms_enabled", true)
      .is("released_at", null).is("lapsed_at", null).limit(1).maybeSingle();
    if (!num || num.sms_provider !== "signalwire") return;
    await ensureSmsWebhook(num.provider_number_id).catch(() => {});
    const body = text.slice(0, 320);
    const res = await sendSignalWireSms(num.phone_number, to, body);
    if (res.ok) {
      await supabaseAdmin.from("sms_messages").insert({ user_id: userId, direction: "outbound", from_number: num.phone_number, to_number: to, body, provider_message_id: res.sid, status: "sent" });
    }
  } catch (err) {
    console.error("CaseSync owner SMS failed:", err);
  }
}

export async function captureCase(p: CaptureInput): Promise<CaptureResult> {
  if (!UUID_RE.test(p.user_id)) return skip("bad_input");
  const summary = String(p.summary || "").trim().slice(0, 2000);
  if (summary.length < 10) return skip("need_details", "Ask the caller to briefly describe what happened, then try again.");
  if (!(await isPaidUser(p.user_id))) return skip("not_paid");

  const { data: catalog } = await supabaseAdmin.from("automation_catalog").select("id, credit_cost").eq("key", CASE_KEY).eq("is_active", true).maybeSingle();
  if (!catalog) return skip("no_catalog");
  const { data: ua } = await supabaseAdmin.from("user_automations").select("is_enabled").eq("user_id", p.user_id).eq("automation_id", catalog.id).maybeSingle();
  if (!ua?.is_enabled) return skip("automation_off");

  const callId = p.call_id ? String(p.call_id).slice(0, 120) : null;
  if (callId) {
    const { data: dup } = await supabaseAdmin.from("casesync_intakes").select("id, fit, urgency").eq("user_id", p.user_id).eq("call_id", callId).maybeSingle();
    if (dup) return { ok: true, id: dup.id, fit: dup.fit, urgency: dup.urgency, duplicate: true, say: "Say the inquiry is already noted and the team will be in touch." };
  }

  const { data: s } = await supabaseAdmin.from("casesync_settings").select("*").eq("user_id", p.user_id).maybeSingle();
  const caseType = normalizeCaseType(p.case_type);
  const accepted: string[] = Array.isArray(s?.accepted_areas) ? s!.accepted_areas : [];
  // No areas chosen means the firm takes everything. Otherwise the type has to be on the list.
  const fit: "in_scope" | "out_of_scope" = accepted.length === 0 || accepted.includes(caseType) ? "in_scope" : "out_of_scope";
  const urgency = urgencyFromText(summary, p.urgency);

  if (fit === "in_scope") {
    const credits = await checkCredits(p.user_id, catalog.credit_cost ?? 0);
    if (!credits.ok) return skip("no_credits");
  }

  const phone = p.phone ? normalizePhone(p.phone) : null;
  const email = p.email && EMAIL_RE.test(p.email.trim()) ? p.email.trim().toLowerCase() : null;
  const { data: row, error } = await supabaseAdmin.from("casesync_intakes").insert({
    user_id: p.user_id, call_id: callId, name: p.name ? String(p.name).trim().slice(0, 120) : null, phone, email,
    case_type: caseType, summary, incident_date: p.incident_date ? String(p.incident_date).trim().slice(0, 80) : null,
    urgency, fit, status: fit === "in_scope" ? "new" : "declined", source: p.source,
  }).select("id").single();
  if (error || !row) return skip(error?.code === "23505" ? "already_logged" : "save_failed");

  if (fit === "out_of_scope") {
    const msg = (s?.decline_message || "").trim() || DEFAULT_DECLINE;
    return { ok: true, id: row.id, fit, urgency, say: `Say kindly, in your own words: ${msg} Do not give legal advice or suggest a specific lawyer.` };
  }

  const { error: runErr } = await supabaseAdmin.from("automation_runs").insert({
    user_id: p.user_id, automation_id: catalog.id, automation_key: CASE_KEY, run_units: 1, status: "completed",
    input_data: { intake_id: row.id, source: p.source }, output_data: {}, completed_at: new Date().toISOString(),
    idempotency_key: `casesync:${row.id}`,
  });
  if (runErr) console.error("CaseSync billing insert failed:", runErr);

  // Owner alerts run on their own, nobody has to press anything.
  const business = await businessName(p.user_id);
  const tag = urgency === "high" ? "URGENT " : "";
  const who = [p.name, phone].filter(Boolean).join(" ") || "a caller";
  const line = `${business || "CaseSync"}: ${tag}new ${caseType} inquiry from ${who}. ${summary.slice(0, 140)}`;
  if (s?.alert_sms !== false) await smsOwner(p.user_id, line, s?.alert_phone ?? null);
  if (s?.alert_email !== false) {
    await alertOwner(p.user_id, `${tag}New ${caseType} inquiry`, `${who}\n${email || ""}\n\n${summary}\n\nOpen CaseSync in your dashboard to review it.`);
  }

  const soon = urgency === "high" ? "very soon, today if possible" : "shortly";
  return {
    ok: true, id: row.id, fit, urgency,
    say: `Thank the caller. Say the firm has their details and an attorney's office will contact them ${soon}. Make clear you cannot give legal advice and that this call does not create an attorney-client relationship or guarantee the firm will take the matter.`,
  };
}
