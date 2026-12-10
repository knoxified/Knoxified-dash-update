"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { captureIntake } from "@/lib/intake-core";
import { SKIP_REASONS } from "@/lib/system-automation";
import { INTAKES, isIntakeKey } from "@/lib/intake";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true } | { ok: false; error: string };

export async function getIntakeData(automation: string) {
  if (!isIntakeKey(automation)) throw new Error("Unknown automation");
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, rowsR, paid] = await Promise.all([
    supabase.from("system_intake_settings").select("*").eq("user_id", user.id).eq("automation_key", automation).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", automation).maybeSingle(),
    supabase.from("system_intakes").select("id, name, phone, email, fields, summary, priority, status, source, created_at")
      .eq("user_id", user.id).eq("automation_key", automation).order("created_at", { ascending: false }).limit(150),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const rows = (rowsR.data ?? []) as any[];
  const waiting = rows.filter((r) => r.status === "new").sort((a, b) => (a.priority === b.priority ? 0 : a.priority === "high" ? -1 : 1));
  return {
    catalogReady: !!catalogR.data, creditCost: catalogR.data?.credit_cost ?? 1, enabled, paid, settings: settingsR.data ?? null, waiting, recent: rows.slice(0, 30),
    stats: { total: rows.length, waiting: waiting.length, urgent: waiting.filter((r) => r.priority === "high").length },
  };
}

export async function saveIntakeSettings(automation: string, i: { alert_phone: string; alert_sms: boolean; alert_email: boolean; extra: Record<string, string> }): Promise<Result> {
  if (!isIntakeKey(automation)) return { ok: false, error: "Unknown automation." };
  const { user } = await requireUser();
  const extra: Record<string, string | number> = {};
  for (const e of INTAKES[automation].extras) {
    const v = String(i.extra?.[e.key] ?? "").trim();
    if (!v) continue;
    if (e.type === "number") { const n = Number(v); if (Number.isFinite(n) && n > 0 && n <= 3650) extra[e.key] = n; } else extra[e.key] = v.slice(0, 600);
  }
  const { error } = await supabaseAdmin.from("system_intake_settings").upsert({
    user_id: user.id, automation_key: automation, alert_phone: i.alert_phone.trim().slice(0, 30) || null, alert_sms: !!i.alert_sms, alert_email: !!i.alert_email, extra, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id,automation_key" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}

export async function setIntakeStatus(automation: string, id: string, status: string): Promise<Result> {
  if (!isIntakeKey(automation)) return { ok: false, error: "Unknown automation." };
  const { user } = await requireUser();
  if (!INTAKES[automation].statuses.includes(status)) return { ok: false, error: "Pick a status from the list." };
  const { error } = await supabaseAdmin.from("system_intakes").update({ status, updated_at: new Date().toISOString() }).eq("id", id).eq("user_id", user.id).eq("automation_key", automation);
  return error ? { ok: false, error: "Couldn't update." } : { ok: true };
}

export async function addIntakeManual(automation: string, i: { name: string; phone: string; email: string; summary: string; fields: Record<string, string> }): Promise<Result> {
  if (!isIntakeKey(automation)) return { ok: false, error: "Unknown automation." };
  const { user } = await requireUser();
  const r = await captureIntake({ automation, user_id: user.id, name: i.name, phone: i.phone, email: i.email, summary: i.summary, fields: i.fields, source: "manual" });
  return r.ok ? { ok: true } : { ok: false, error: SKIP_REASONS[r.skipped] || "Couldn't log it." };
}
