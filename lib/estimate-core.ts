import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName } from "@/lib/proofpulse-core";
import { APP_URL, chargeRun, gateAutomation, hasCredits, notifyOwner, sendFromAccount } from "@/lib/system-automation";
import { EST_KEY, findRule, money, priceFrom, type Rule } from "@/lib/estimate";

export type EstimateInput = {
  user_id: string; call_id?: string | null; name?: string | null; phone?: string | null; email?: string | null;
  job_type: string; dimensions?: number | null; materials?: string | null; notes?: string | null; source: "voice" | "manual";
};
export type EstimateResult =
  | { ok: true; id: string; priced: boolean; low?: number; high?: number; duplicate?: boolean; say: string }
  | { ok: false; skipped: string; say?: string };
const skip = (skipped: string, say?: string): EstimateResult => ({ ok: false, skipped, say });

export async function createEstimate(p: EstimateInput): Promise<EstimateResult> {
  const job = String(p.job_type || "").trim().slice(0, 120);
  if (job.length < 3) return skip("need_details", "Ask what kind of job it is, then try again.");
  const gate = await gateAutomation(p.user_id, EST_KEY);
  if (!gate.ok) return skip(gate.skipped);

  const callId = p.call_id ? String(p.call_id).slice(0, 120) : null;
  if (callId) {
    const { data: dup } = await supabaseAdmin.from("estimates").select("id, low, high, status").eq("user_id", p.user_id).eq("call_id", callId).ilike("job_type", job).maybeSingle();
    if (dup) return { ok: true, id: dup.id, priced: dup.status === "estimated", low: dup.low ?? undefined, high: dup.high ?? undefined, duplicate: true, say: "Say the estimate has already been prepared and sent." };
  }

  const { data: rulesData } = await supabaseAdmin.from("estimate_rules").select("*").eq("user_id", p.user_id).limit(100);
  const rules = (rulesData || []) as (Rule & { id: string })[];
  const rule = findRule(rules, job);
  const dims = p.dimensions != null && Number(p.dimensions) > 0 ? Number(p.dimensions) : null;
  if (rule && rule.pricing === "per_unit" && !dims) return skip("need_details", `Ask roughly how big the job is (for example in ${rule.unit_label}); a rough guess is fine. Then try again.`);

  const priced = rule ? priceFrom(rule, dims, p.materials) : null;
  if (priced && !(await hasCredits(p.user_id, gate.catalog.credit_cost))) return skip("no_credits");

  const { data: inv } = await supabaseAdmin.from("invoice_settings").select("currency").eq("user_id", p.user_id).maybeSingle();
  const currency = inv?.currency || "USD";
  const phone = p.phone ? normalizePhone(p.phone) : null;
  const email = p.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()) ? p.email.trim().toLowerCase() : null;
  const { data: row, error } = await supabaseAdmin.from("estimates").insert({
    user_id: p.user_id, call_id: callId, name: p.name ? String(p.name).trim().slice(0, 120) : null, phone, email, job_type: job,
    dimensions: dims, materials: p.materials ? String(p.materials).trim().slice(0, 200) : null, notes: p.notes ? String(p.notes).trim().slice(0, 500) : null,
    low: priced?.low ?? null, high: priced?.high ?? null, currency, status: priced ? "estimated" : "needs_quote", source: p.source,
  }).select("id, public_token").single();
  if (error || !row) return skip(error?.code === "23505" ? "already_logged" : "save_failed");

  const { data: s } = await supabaseAdmin.from("estimate_settings").select("*").eq("user_id", p.user_id).maybeSingle();
  const business = (await businessName(p.user_id)) || "The team";
  const who = [p.name, phone].filter(Boolean).join(" ") || "a caller";

  if (!priced) {
    await notifyOwner(p.user_id, s, {
      sms: `${business}: ${who} asked for a quote on "${job}". No price rule matched, so please prepare a quote.`,
      subject: `Quote needed: ${job}`, body: `${who}\n${email || ""}\n\nJob: ${job}\nSize: ${dims ?? "not given"}\nMaterials: ${p.materials || "not given"}\n${p.notes || ""}\n\nNo price rule matched this job, so nothing was quoted to the caller.`,
    });
    return { ok: true, id: row.id, priced: false, say: "Say the team will prepare a proper quote for this job and get back to them. Do not mention or guess any price." };
  }

  await chargeRun(p.user_id, gate.catalog.id, EST_KEY, `estimate:${row.id}`, { source: p.source });
  const range = `${money(priced.low, currency)} to ${money(priced.high, currency)}`;
  let texted = false;
  if (phone && s?.text_customer !== false) {
    const r = await sendFromAccount({
      userId: p.user_id, to: phone,
      body: `${business}: your preliminary estimate for ${job} is ${range}. Details: ${APP_URL()}/estimate/${row.public_token}`,
    });
    if (r.ok) { texted = true; await supabaseAdmin.from("estimates").update({ texted_at: new Date().toISOString() }).eq("id", row.id); }
  }
  await notifyOwner(p.user_id, s, {
    sms: `${business}: new estimate for ${who}: ${job}, ${range}.`,
    subject: `New estimate: ${job} (${range})`, body: `${who}\n${email || ""}\n\nJob: ${job}\nSize: ${dims ?? "not given"}\nMaterials: ${p.materials || "not given"}\nRange: ${range}\n${texted ? "The customer was texted the estimate." : "The customer was not texted."}`,
  }, { sms: false });

  return {
    ok: true, id: row.id, priced: true, low: priced.low, high: priced.high,
    say: `Tell the caller the preliminary range for ${job} is ${range}. Say it is an estimate only and the final price is confirmed after the team looks at the job.${texted ? " Say you are texting them the details." : " Offer to have the team follow up with the details."}`,
  };
}
