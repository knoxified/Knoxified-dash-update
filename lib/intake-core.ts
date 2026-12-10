import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName } from "@/lib/proofpulse-core";
import { chargeRun, gateAutomation, hasCredits, notifyOwner } from "@/lib/system-automation";
import { toIsoDate } from "@/lib/leasesync";
import { CLAIM_URGENT_RE, INTAKES, type IntakeKey } from "@/lib/intake";

export type IntakeInput = {
  automation: IntakeKey; user_id: string; call_id?: string | null; name?: string | null; phone?: string | null; email?: string | null;
  summary: string; fields?: Record<string, unknown>; source: "voice" | "manual";
};
export type IntakeResult =
  | { ok: true; id: string; priority: "normal" | "high"; duplicate?: boolean; say: string }
  | { ok: false; skipped: string; say?: string };
const skip = (skipped: string, say?: string): IntakeResult => ({ ok: false, skipped, say });

export async function captureIntake(p: IntakeInput): Promise<IntakeResult> {
  const cfg = INTAKES[p.automation];
  if (!cfg) return skip("bad_input");
  const summary = String(p.summary || "").trim().slice(0, 2000);
  if (summary.length < 8) return skip("need_details", `Ask the caller for a bit more detail (${cfg.summaryLabel.toLowerCase()}), then try again.`);
  const gate = await gateAutomation(p.user_id, p.automation);
  if (!gate.ok) return skip(gate.skipped);

  const callId = p.call_id ? String(p.call_id).slice(0, 120) : null;
  if (callId) {
    const { data: dup } = await supabaseAdmin.from("system_intakes").select("id, priority").eq("user_id", p.user_id).eq("automation_key", p.automation).eq("call_id", callId).maybeSingle();
    if (dup) return { ok: true, id: dup.id, priority: dup.priority, duplicate: true, say: `Say this ${cfg.noun} is already recorded and the team will be in touch.` };
  }
  if (!(await hasCredits(p.user_id, gate.catalog.credit_cost))) return skip("no_credits");

  const { data: s } = await supabaseAdmin.from("system_intake_settings").select("*").eq("user_id", p.user_id).eq("automation_key", p.automation).maybeSingle();
  const extra: Record<string, any> = (s?.extra as any) || {};

  // Keep only this automation's own fields, as short strings.
  const fields: Record<string, string> = {};
  for (const f of cfg.fields) { const v = p.fields?.[f.key]; if (v != null && String(v).trim()) fields[f.key] = String(v).trim().slice(0, 200); }

  // Priority is plain code, so the same words always give the same answer.
  let priority: "normal" | "high" = "normal";
  let exception: string | null = null;
  if (p.automation === "claimbot" && CLAIM_URGENT_RE.test(`${summary} ${fields.incident_type || ""} ${fields.injuries || ""}`)) priority = "high";
  if (p.automation === "returnbot" && Number(extra.window_days) > 0 && fields.purchase_date) {
    const iso = toIsoDate(fields.purchase_date);
    if (iso) {
      const age = Math.round((Date.now() - Date.parse(iso)) / 86400000);
      if (age > Number(extra.window_days)) { priority = "high"; exception = `Purchased ${age} days ago, outside the ${extra.window_days}-day window`; fields.exception = exception; }
    }
  }

  const phone = p.phone ? normalizePhone(p.phone) : null;
  const email = p.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()) ? p.email.trim().toLowerCase() : null;
  const { data: row, error } = await supabaseAdmin.from("system_intakes").insert({
    user_id: p.user_id, automation_key: p.automation, call_id: callId, name: p.name ? String(p.name).trim().slice(0, 120) : null, phone, email,
    fields, summary, priority, source: p.source,
  }).select("id").single();
  if (error || !row) return skip(error?.code === "23505" ? "already_logged" : "save_failed");
  await chargeRun(p.user_id, gate.catalog.id, p.automation, `${p.automation}:${row.id}`, { source: p.source, priority });

  const business = (await businessName(p.user_id)) || cfg.name;
  const who = [p.name, phone].filter(Boolean).join(" ") || "a caller";
  const urgent = priority === "high";
  await notifyOwner(p.user_id, s, {
    sms: `${business}: ${urgent ? (exception ? "EXCEPTION " : "URGENT ") : ""}new ${cfg.noun} from ${who}. ${summary.slice(0, 120)}`,
    subject: `${urgent ? (exception ? "Exception: " : "Urgent: ") : ""}New ${cfg.noun}`,
    body: `${who}\n${email || ""}\n\n${Object.entries(fields).map(([k, v]) => `${cfg.fields.find((f) => f.key === k)?.label || k}: ${v}`).join("\n")}\n\n${summary}${extra.rules && p.automation === "screensync" ? `\n\nYour criteria: ${extra.rules}` : ""}\n\nOpen ${cfg.name} in your dashboard to review it.`,
  }, { sms: urgent });

  let say: string;
  if (p.automation === "claimbot") {
    say = "Thank the caller. Say their claim details are recorded and the claims team will contact them with next steps. Do not say whether it is covered or approved and do not promise any payout or timeline." +
      (urgent ? " Because of injuries or a serious loss, say the team treats it as urgent. If anyone is hurt or in danger right now, tell them to call emergency services first." : "");
  } else if (p.automation === "screensync") {
    say = "Thank the candidate. Say their details are recorded and the recruiting team will review them and get in touch if there is a fit. Do not say whether they will be hired or rejected, and do not discuss pay or role details you were not given.";
  } else if (exception) {
    say = "Say the request is recorded but the purchase may be outside the return window, so the team will review it and get back to them. Do not promise approval, a refund amount or a date.";
  } else {
    say = `Say the return request is recorded and the team will send return instructions.${extra.instructions ? ` Tell them: ${String(extra.instructions).slice(0, 300)}` : ""} Do not promise a refund amount or date.`;
  }
  return { ok: true, id: row.id, priority, say };
}
