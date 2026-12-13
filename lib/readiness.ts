import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { connectedMailProvider } from "@/lib/proofpulse-core";
import { normalizePhone } from "@/lib/omnipulse";
import type { ReqKey } from "@/lib/readiness-info";

type State = Record<ReqKey, boolean>;

// What the account actually has right now. One pass, shared by every automation.
export async function accountState(userId: string): Promise<State> {
  const [{ data: cfg }, { data: conns }, { data: num }, mail, { data: ls }, { count: leaseCount }] = await Promise.all([
    supabaseAdmin.from("agent_configs").select("calendar_provider, business_phone").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("oauth_connections").select("provider, status").eq("user_id", userId).in("provider", ["google", "calcom"]),
    supabaseAdmin.from("phone_number_mappings").select("id").eq("user_id", userId).eq("source", "provisioned").eq("is_active", true).eq("sms_enabled", true).is("released_at", null).is("lapsed_at", null).limit(1),
    connectedMailProvider(userId),
    supabaseAdmin.from("leasesync_settings").select("sheet_url").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("leasesync_leases").select("id", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  const active = (conns || []).filter((c: any) => !c.status || c.status === "active").map((c: any) => c.provider as string);
  const provider = String(cfg?.calendar_provider || "google").toLowerCase();
  const hasNumber = !!num?.length;
  return {
    calendar: active.includes(provider),
    messaging: hasNumber || !!mail,
    mailbox: !!mail,
    leases: !!ls?.sheet_url || (leaseCount ?? 0) > 0,
    owner_alerts: (hasNumber && !!normalizePhone(cfg?.business_phone || "")) || !!mail,
  };
}

const gaps = (list: string[] | null | undefined, st: State) => (list || []).filter((k) => k in st && !st[k as ReqKey]);

export type Setup = { missing: string[]; tips: string[] };
export const setupFor = (cat: { requires?: string[] | null; recommends?: string[] | null }, st: State): Setup => ({ missing: gaps(cat.requires, st), tips: gaps(cat.recommends, st) });

// Writes each account automation's ready / needs_setup state, so the voice agent only has to read one column.
export async function refreshReadiness(userId: string): Promise<void> {
  try {
    const [st, { data: rows }] = await Promise.all([
      accountState(userId),
      supabaseAdmin.from("user_automations").select("id, setup_status, setup_missing, automation_catalog ( requires )").eq("user_id", userId),
    ]);
    for (const r of (rows || []) as any[]) {
      const missing = gaps(r.automation_catalog?.requires, st);
      const status = missing.length ? "needs_setup" : "ready";
      const same = r.setup_status === status && JSON.stringify([...(r.setup_missing || [])].sort()) === JSON.stringify([...missing].sort());
      if (!same) await supabaseAdmin.from("user_automations").update({ setup_status: status, setup_missing: missing }).eq("id", r.id);
    }
  } catch (err) { console.error("refreshReadiness failed:", err); }
}

// Hourly safety net, in case an integration changed somewhere the dashboard never saw.
export async function refreshAllReadiness(): Promise<{ users: number }> {
  const { data } = await supabaseAdmin.from("user_automations").select("user_id").eq("is_enabled", true).limit(2000);
  const users = Array.from(new Set((data || []).map((r: any) => r.user_id as string))).slice(0, 300);
  for (const u of users) await refreshReadiness(u);
  return { users: users.length };
}

// Turning one automation on by itself: what is missing, if anything.
export async function missingBeforeEnable(userId: string, catalogId: string): Promise<string[]> {
  const [st, { data: cat }] = await Promise.all([accountState(userId), supabaseAdmin.from("automation_catalog").select("requires").eq("id", catalogId).maybeSingle()]);
  return gaps(cat?.requires, st);
}

// For a system the owner just activated: every linked automation that would not work yet.
export async function systemSetupGaps(userId: string, systemId: string): Promise<{ name: string; missing: string[] }[]> {
  const [st, { data: links }] = await Promise.all([accountState(userId), supabaseAdmin.from("system_automations").select("automation_catalog ( name, requires )").eq("system_id", systemId)]);
  const out: { name: string; missing: string[] }[] = [];
  for (const l of (links || []) as any[]) {
    const m = gaps(l.automation_catalog?.requires, st);
    if (m.length) out.push({ name: l.automation_catalog.name, missing: m });
  }
  return out;
}
