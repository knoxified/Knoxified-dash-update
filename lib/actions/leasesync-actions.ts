"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { normalizePhone } from "@/lib/omnipulse";
import { LEASE_STATUSES, LS_KEY, daysUntil, parseDays, parseLeaseLines, DEFAULT_DAYS, sheetCsvUrl } from "@/lib/leasesync";
import { syncLeaseSheet, upsertLeases } from "@/lib/leasesync-core";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true; note?: string } | { ok: false; error: string };

export async function getLeaseData() {
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, leasesR, paid] = await Promise.all([
    supabase.from("leasesync_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", LS_KEY).maybeSingle(),
    supabase.from("leasesync_leases").select("id, tenant_name, phone, email, unit, lease_end, status, sent_stages, last_sent_at, reply, replied_at").eq("user_id", user.id).order("lease_end").limit(500),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const leases = ((leasesR.data ?? []) as any[]).map((l) => ({ ...l, days_left: daysUntil(l.lease_end) }));
  const active = leases.filter((l) => l.status === "active" || l.status === "renewing" || l.status === "not_renewing");
  return {
    catalogReady: !!catalogR.data, creditCost: catalogR.data?.credit_cost ?? 1, enabled, paid, settings: settingsR.data ?? null, leases: active.concat(leases.filter((l) => l.status === "ended")).slice(0, 200),
    stats: {
      total: leases.filter((l) => l.status !== "ended").length,
      ending90: leases.filter((l) => l.status === "active" && l.days_left >= 0 && l.days_left <= 90).length,
      renewing: leases.filter((l) => l.status === "renewing").length,
      notRenewing: leases.filter((l) => l.status === "not_renewing").length,
    },
  };
}

export async function saveLeaseSettings(i: { days: string; sms_body: string; email_subject: string; email_body: string; alert_phone: string; alert_sms: boolean; alert_email: boolean }): Promise<Result> {
  const { user } = await requireUser();
  const days = parseDays(i.days);
  const { error } = await supabaseAdmin.from("leasesync_settings").upsert({
    user_id: user.id, days: days.length ? days : DEFAULT_DAYS, sms_body: i.sms_body.trim().slice(0, 300) || null,
    email_subject: i.email_subject.trim().slice(0, 150) || null, email_body: i.email_body.trim().slice(0, 2000) || null,
    alert_phone: i.alert_phone.trim().slice(0, 30) || null, alert_sms: !!i.alert_sms, alert_email: !!i.alert_email, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}

export async function importLeases(text: string): Promise<Result> {
  const { user } = await requireUser();
  const { rows, bad } = parseLeaseLines(text);
  if (!rows.length) return { ok: false, error: bad ? "No valid lines. Each line needs a name and a date like 2027-03-31." : "Paste at least one line." };
  const r = await upsertLeases(user.id, rows);
  return { ok: true, note: `${r.added} added, ${r.updated} updated${bad ? `, ${bad} line(s) skipped` : ""}.` };
}

// Connect once: the landlord keeps their own Google Sheet, and LeaseSync re-reads it every few hours.
export async function connectLeaseSheet(url: string): Promise<Result> {
  const { user } = await requireUser();
  if (!sheetCsvUrl(url)) return { ok: false, error: "Paste a Google Sheets link (docs.google.com/spreadsheets/...)." };
  const r = await syncLeaseSheet(user.id, url.trim());
  return r.ok ? { ok: true, note: `Connected. ${r.added} added, ${r.updated} updated${r.bad ? `, ${r.bad} row(s) skipped` : ""}.` } : { ok: false, error: r.error };
}

export async function disconnectLeaseSheet(): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("leasesync_settings").update({ sheet_url: null, sheet_error: null, updated_at: new Date().toISOString() }).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't disconnect." } : { ok: true };
}

export async function setLeaseStatus(id: string, status: string): Promise<Result> {
  const { user } = await requireUser();
  if (!(LEASE_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Pick a status from the list." };
  const { error } = await supabaseAdmin.from("leasesync_leases").update({ status, updated_at: new Date().toISOString() }).eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't update." } : { ok: true };
}

export async function removeLease(id: string): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("leasesync_leases").delete().eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't remove." } : { ok: true };
}
