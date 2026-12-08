"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { captureCase } from "@/lib/casesync-core";
import { CASE_KEY, CASE_TYPES, STATUSES } from "@/lib/casesync";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}

export async function getCaseSyncData() {
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, rowsR, paid] = await Promise.all([
    supabase.from("casesync_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", CASE_KEY).maybeSingle(),
    supabase.from("casesync_intakes").select("id, name, phone, email, case_type, summary, incident_date, urgency, fit, status, source, created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(200),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const rows = (rowsR.data ?? []) as any[];
  const open = rows.filter((r) => r.fit === "in_scope" && r.status === "new");
  return {
    catalogReady: !!catalogR.data, creditCost: catalogR.data?.credit_cost ?? 1, enabled, paid,
    settings: settingsR.data ?? null,
    stats: { total: rows.length, newCount: open.length, urgent: open.filter((r) => r.urgency === "high").length, outOfScope: rows.filter((r) => r.fit === "out_of_scope").length },
    // Urgent first, then newest.
    queue: [...open].sort((a, b) => (a.urgency === b.urgency ? 0 : a.urgency === "high" ? -1 : 1)),
    recent: rows.slice(0, 30),
  };
}

type Result = { ok: true } | { ok: false; error: string };

export async function saveCaseSyncSettings(i: { accepted_areas: string[]; decline_message: string; alert_phone: string; alert_sms: boolean; alert_email: boolean }): Promise<Result> {
  const { user } = await requireUser();
  const areas = (i.accepted_areas || []).filter((a) => (CASE_TYPES as readonly string[]).includes(a));
  const { error } = await supabaseAdmin.from("casesync_settings").upsert({
    user_id: user.id, accepted_areas: areas, decline_message: i.decline_message.trim().slice(0, 500) || null,
    alert_phone: i.alert_phone.trim().slice(0, 30) || null, alert_sms: !!i.alert_sms, alert_email: !!i.alert_email,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}

export async function setCaseStatus(id: string, status: string): Promise<Result> {
  const { user } = await requireUser();
  if (!(STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Pick a status from the list." };
  const { error } = await supabaseAdmin.from("casesync_intakes").update({ status, updated_at: new Date().toISOString() }).eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't update." } : { ok: true };
}

const REASONS: Record<string, string> = {
  not_paid: "CaseSync is available on paid plans.", no_catalog: "CaseSync isn't set up yet.", automation_off: "CaseSync is switched off.",
  need_details: "Add a short description of the matter.", no_credits: "Not enough automation credits.", save_failed: "Couldn't save the inquiry.",
  bad_input: "Invalid input.", already_logged: "Already logged.",
};

// Logs a walk-in or emailed inquiry the same way a call would. Also the easiest way to test CaseSync without a call.
export async function addCaseManual(i: { name: string; phone: string; email: string; case_type: string; summary: string }): Promise<Result> {
  const { user } = await requireUser();
  const r = await captureCase({ user_id: user.id, name: i.name, phone: i.phone, email: i.email, case_type: i.case_type, summary: i.summary, source: "manual" });
  return r.ok ? { ok: true } : { ok: false, error: REASONS[r.skipped] || "Couldn't log the inquiry." };
}
