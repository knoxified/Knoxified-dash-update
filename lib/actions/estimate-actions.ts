"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { createEstimate } from "@/lib/estimate-core";
import { SKIP_REASONS } from "@/lib/system-automation";
import { EST_KEY, EST_STATUSES } from "@/lib/estimate";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true } | { ok: false; error: string };

export async function getEstimateData() {
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, estR, cfgR, paid] = await Promise.all([
    supabase.from("estimate_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", EST_KEY).maybeSingle(),
    supabase.from("estimates").select("id, name, phone, email, job_type, dimensions, materials, low, high, currency, basis, days_low, days_high, status, source, texted_at, created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(100),
    supabase.from("agent_configs").select("*").eq("user_id", user.id).maybeSingle(),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const est = (estR.data ?? []) as any[];
  const listed = (Array.isArray((cfgR.data as any)?.services) ? (cfgR.data as any).services : []).filter((s: any) => Number(s?.price) > 0).length;
  return {
    catalogReady: !!catalogR.data, creditCost: catalogR.data?.credit_cost ?? 1, enabled, paid, settings: settingsR.data ?? null, estimates: est, pricedServices: listed,
    stats: { total: est.length, needQuote: est.filter((e) => e.status === "needs_quote").length, won: est.filter((e) => e.status === "won").length },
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
