"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { createEstimate } from "@/lib/estimate-core";
import { SKIP_REASONS } from "@/lib/system-automation";
import { EST_KEY, EST_STATUSES, parseMaterials } from "@/lib/estimate";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true } | { ok: false; error: string };

export async function getEstimateData() {
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, rulesR, estR, paid] = await Promise.all([
    supabase.from("estimate_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", EST_KEY).maybeSingle(),
    supabase.from("estimate_rules").select("id, job_type, pricing, unit_label, rate, minimum, spread_pct, materials").eq("user_id", user.id).order("created_at"),
    supabase.from("estimates").select("id, name, phone, email, job_type, dimensions, materials, low, high, currency, status, source, texted_at, public_token, created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(100),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const est = (estR.data ?? []) as any[];
  return {
    catalogReady: !!catalogR.data, creditCost: catalogR.data?.credit_cost ?? 1, enabled, paid, settings: settingsR.data ?? null,
    rules: (rulesR.data ?? []) as any[], estimates: est,
    stats: { total: est.length, needQuote: est.filter((e) => e.status === "needs_quote").length, won: est.filter((e) => e.status === "won").length, rules: (rulesR.data ?? []).length },
  };
}

export async function saveEstimateSettings(i: { text_customer: boolean; disclaimer: string; alert_phone: string; alert_sms: boolean; alert_email: boolean }): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("estimate_settings").upsert({
    user_id: user.id, text_customer: !!i.text_customer, disclaimer: i.disclaimer.trim().slice(0, 400) || null, alert_phone: i.alert_phone.trim().slice(0, 30) || null,
    alert_sms: !!i.alert_sms, alert_email: !!i.alert_email, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}

export async function addRule(i: { job_type: string; pricing: string; unit_label: string; rate: string; minimum: string; spread_pct: string; materials: string }): Promise<Result> {
  const { user } = await requireUser();
  const rate = Number(i.rate), minimum = Number(i.minimum || 0), spread = Number(i.spread_pct || 15);
  if (i.job_type.trim().length < 3) return { ok: false, error: "Name the job type, for example Roof replacement." };
  if (!Number.isFinite(rate) || rate < 0) return { ok: false, error: "Enter the price (a number)." };
  if (!Number.isFinite(minimum) || minimum < 0) return { ok: false, error: "Minimum must be a number." };
  if (!Number.isFinite(spread) || spread < 0 || spread > 50) return { ok: false, error: "Range spread must be between 0 and 50." };
  if (i.pricing !== "per_unit" && i.pricing !== "flat") return { ok: false, error: "Pick how this job is priced." };
  const { count } = await supabaseAdmin.from("estimate_rules").select("id", { count: "exact", head: true }).eq("user_id", user.id);
  if ((count ?? 0) >= 60) return { ok: false, error: "That's the price-list limit." };
  const { error } = await supabaseAdmin.from("estimate_rules").insert({
    user_id: user.id, job_type: i.job_type.trim().slice(0, 80), pricing: i.pricing, unit_label: (i.unit_label.trim() || "sq ft").slice(0, 20),
    rate, minimum, spread_pct: spread, materials: parseMaterials(i.materials),
  });
  return error ? { ok: false, error: error.code === "23505" ? "You already have a price for that job type." : "Couldn't add the price." } : { ok: true };
}

export async function removeRule(id: string): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("estimate_rules").delete().eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't remove." } : { ok: true };
}

export async function setEstimateStatus(id: string, status: string): Promise<Result> {
  const { user } = await requireUser();
  if (!(EST_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Pick a status from the list." };
  const { error } = await supabaseAdmin.from("estimates").update({ status }).eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't update." } : { ok: true };
}

export async function addEstimateManual(i: { name: string; phone: string; job_type: string; dimensions: string; materials: string }): Promise<Result> {
  const { user } = await requireUser();
  const dims = Number(i.dimensions);
  const r = await createEstimate({ user_id: user.id, name: i.name, phone: i.phone, job_type: i.job_type, dimensions: Number.isFinite(dims) && dims > 0 ? dims : null, materials: i.materials, source: "manual" });
  return r.ok ? { ok: true } : { ok: false, error: (r.say && r.skipped === "need_details" ? r.say.replace(/^Ask /, "Add ").replace(/ Then try again\.$/, "") : null) || SKIP_REASONS[r.skipped] || "Couldn't create the estimate." };
}
