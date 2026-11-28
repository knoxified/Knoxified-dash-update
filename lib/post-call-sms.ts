import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { checkCredits } from "@/lib/automation-billing";
import { ensureSmsWebhook, sendSignalWireSms } from "@/lib/telephony/signalwire";
import { DEFAULT_BODIES, TRIGGER_INFO, normalizePhone, renderSms, type Trigger } from "@/lib/omnipulse";

export const SMS_KEY = "sms_send";
const DAILY_CAP = 300;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PostCallInput = {
  user_id: string; call_id: string; caller_number: string;
  outcome: string; follow_up: boolean; name?: string | null;
};

// Called by the voice agent when a call ends. Always resolves; `skipped` says why nothing was sent.
export async function handlePostCallSms(p: PostCallInput): Promise<{ sent: boolean; skipped?: string }> {
  if (!UUID_RE.test(p.user_id) || !p.call_id) return { sent: false, skipped: "bad_input" };
  const to = normalizePhone(p.caller_number);
  if (!to) return { sent: false, skipped: "no_caller_number" };

  const trigger: Trigger | null =
    p.outcome === "booked" ? "booked" : p.follow_up ? "follow_up" : p.outcome === "abandoned" ? "missed" : null;
  if (!trigger) return { sent: false, skipped: "no_trigger" };

  if (!(await isPaidUser(p.user_id))) return { sent: false, skipped: "not_paid" };

  const { data: catalog } = await supabaseAdmin.from("automation_catalog").select("id, credit_cost").eq("key", SMS_KEY).eq("is_active", true).maybeSingle();
  if (!catalog) return { sent: false, skipped: "no_catalog" };
  const { data: ua } = await supabaseAdmin.from("user_automations").select("is_enabled").eq("user_id", p.user_id).eq("automation_id", catalog.id).maybeSingle();
  if (!ua?.is_enabled) return { sent: false, skipped: "automation_off" };

  const { data: settings } = await supabaseAdmin.from("omnipulse_settings").select("*").eq("user_id", p.user_id).maybeSingle();
  const on = settings ? !!settings[`${trigger}_enabled`] : TRIGGER_INFO[trigger].defaultOn;
  if (!on) return { sent: false, skipped: "trigger_off" };

  // Texts go out from the customer's own dedicated Knoxified number only.
  const { data: num } = await supabaseAdmin.from("phone_number_mappings")
    .select("phone_number, provider_number_id, sms_provider")
    .eq("user_id", p.user_id).eq("source", "provisioned").eq("is_active", true).eq("sms_enabled", true)
    .is("released_at", null).is("lapsed_at", null).limit(1).maybeSingle();
  if (!num || num.sms_provider !== "signalwire") return { sent: false, skipped: "no_dedicated_number" };

  const { data: optout } = await supabaseAdmin.from("sms_optouts").select("id").eq("user_id", p.user_id).eq("phone", to).maybeSingle();
  if (optout) return { sent: false, skipped: "opted_out" };

  const key = `sms:${p.call_id}`;
  const { data: done } = await supabaseAdmin.from("automation_runs").select("id").eq("idempotency_key", key).maybeSingle();
  if (done) return { sent: false, skipped: "already_sent" };

  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  const { count } = await supabaseAdmin.from("sms_messages").select("id", { count: "exact", head: true })
    .eq("user_id", p.user_id).eq("direction", "outbound").gte("created_at", dayStart.toISOString());
  if ((count ?? 0) >= DAILY_CAP) return { sent: false, skipped: "daily_cap" };

  const credits = await checkCredits(p.user_id, catalog.credit_cost ?? 0);
  if (!credits.ok) return { sent: false, skipped: "no_credits" };

  const [{ data: cfg }, { data: prof }] = await Promise.all([
    supabaseAdmin.from("agent_configs").select("organization_name").eq("user_id", p.user_id).maybeSingle(),
    supabaseAdmin.from("user_profiles").select("organization_name").eq("user_id", p.user_id).maybeSingle(),
  ]);
  const business = (cfg?.organization_name && cfg.organization_name !== "My Business" ? cfg.organization_name : prof?.organization_name) || "";
  if (!business) return { sent: false, skipped: "no_business_name" };

  const first = String(p.name || "").trim().split(/\s+/)[0] || "there";
  const template = (settings?.[`${trigger}_body`] as string | null) || DEFAULT_BODIES[trigger];
  let body = renderSms(template, { name: first, business_name: business }).trim().slice(0, 320);
  if (!/stop/i.test(body)) body += " Reply STOP to opt out.";

  await ensureSmsWebhook(num.provider_number_id).catch(() => {});
  const res = await sendSignalWireSms(num.phone_number, to, body);
  if (!res.ok) {
    if (res.code === 21610) await supabaseAdmin.from("sms_optouts").upsert({ user_id: p.user_id, phone: to }, { onConflict: "user_id,phone", ignoreDuplicates: true });
    console.error("Post-call SMS failed:", res.status, res.code);
    return { sent: false, skipped: "provider_error" };
  }

  await supabaseAdmin.from("sms_messages").insert({
    user_id: p.user_id, direction: "outbound", from_number: num.phone_number, to_number: to, body, provider_message_id: res.sid, status: "sent",
  });
  const { error } = await supabaseAdmin.from("automation_runs").insert({
    user_id: p.user_id, automation_id: catalog.id, automation_key: SMS_KEY, run_units: 1, status: "completed",
    input_data: { call_id: p.call_id, trigger }, output_data: { to_last4: to.slice(-4) },
    completed_at: new Date().toISOString(), idempotency_key: key,
  });
  if (error) console.error("OmniPulse billing insert failed:", error);
  return { sent: true };
}
