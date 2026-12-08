"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { logMaintenance } from "@/lib/maintainbot-core";
import { normalizePhone } from "@/lib/omnipulse";
import { SKIP_REASONS } from "@/lib/system-automation";
import { MB_KEY, REQ_STATUSES, TRADES } from "@/lib/maintainbot";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true } | { ok: false; error: string };

export async function getMaintainData() {
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, vendorsR, reqR, paid] = await Promise.all([
    supabase.from("maintainbot_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", MB_KEY).maybeSingle(),
    supabase.from("maintainbot_vendors").select("id, name, trade, phone, active").eq("user_id", user.id).order("created_at"),
    supabase.from("maintainbot_requests").select("id, property, tenant_name, phone, issue, trade, urgency, access_ok, status, vendor_id, source, created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(150),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const requests = (reqR.data ?? []) as any[];
  const rank: Record<string, number> = { emergency: 0, high: 1, normal: 2, low: 3 };
  const open = requests.filter((r) => r.status === "new" || r.status === "assigned" || r.status === "in_progress")
    .sort((a, b) => rank[a.urgency] - rank[b.urgency]);
  return {
    catalogReady: !!catalogR.data, creditCost: catalogR.data?.credit_cost ?? 1, enabled, paid, settings: settingsR.data ?? null,
    vendors: (vendorsR.data ?? []) as any[], open, recent: requests.slice(0, 25),
    stats: { open: open.length, emergencies: open.filter((r) => r.urgency === "emergency").length, unassigned: requests.filter((r) => r.status === "new").length, total: requests.length },
  };
}

export async function saveMaintainSettings(i: { alert_phone: string; alert_sms: boolean; alert_email: boolean; auto_dispatch: boolean; notify_tenant: boolean }): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("maintainbot_settings").upsert({
    user_id: user.id, alert_phone: i.alert_phone.trim().slice(0, 30) || null, alert_sms: !!i.alert_sms, alert_email: !!i.alert_email,
    auto_dispatch: !!i.auto_dispatch, notify_tenant: !!i.notify_tenant, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}

export async function addVendor(i: { name: string; trade: string; phone: string }): Promise<Result> {
  const { user } = await requireUser();
  const phone = normalizePhone(i.phone);
  if (!i.name.trim()) return { ok: false, error: "Add the vendor's name." };
  if (!phone) return { ok: false, error: "Enter a valid phone number with country code." };
  if (!(TRADES as readonly string[]).includes(i.trade)) return { ok: false, error: "Pick a trade." };
  const { count } = await supabaseAdmin.from("maintainbot_vendors").select("id", { count: "exact", head: true }).eq("user_id", user.id);
  if ((count ?? 0) >= 50) return { ok: false, error: "That's the vendor limit." };
  const { error } = await supabaseAdmin.from("maintainbot_vendors").insert({ user_id: user.id, name: i.name.trim().slice(0, 100), trade: i.trade, phone });
  return error ? { ok: false, error: "Couldn't add the vendor." } : { ok: true };
}

export async function removeVendor(id: string): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("maintainbot_vendors").delete().eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't remove." } : { ok: true };
}

export async function setRequestStatus(id: string, status: string): Promise<Result> {
  const { user } = await requireUser();
  if (!(REQ_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Pick a status from the list." };
  const { error } = await supabaseAdmin.from("maintainbot_requests").update({ status, updated_at: new Date().toISOString() }).eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't update." } : { ok: true };
}

export async function addRequestManual(i: { property: string; name: string; phone: string; issue: string }): Promise<Result> {
  const { user } = await requireUser();
  const r = await logMaintenance({ user_id: user.id, property: i.property, name: i.name, phone: i.phone, issue: i.issue, source: "manual" });
  return r.ok ? { ok: true } : { ok: false, error: SKIP_REASONS[r.skipped] || "Couldn't log the request." };
}
