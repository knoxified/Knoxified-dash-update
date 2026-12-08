"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { normalizePhone } from "@/lib/omnipulse";
import { advanceJob } from "@/lib/statusync-core";
import { JOB_STATUSES, SS_KEY, parseJobLines, type JobStatus } from "@/lib/statusync";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true; note?: string } | { ok: false; error: string };

export async function getStatusData() {
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, jobsR, paid] = await Promise.all([
    supabase.from("statusync_settings").select("notify_customer").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", SS_KEY).maybeSingle(),
    supabase.from("statusync_jobs").select("id, ref, customer_name, phone, address, status, eta_at, last_texted_at, public_token, created_at, updated_at").eq("user_id", user.id).order("updated_at", { ascending: false }).limit(150),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const jobs = (jobsR.data ?? []) as any[];
  return {
    catalogReady: !!catalogR.data, creditCost: catalogR.data?.credit_cost ?? 1, enabled, paid, notify: settingsR.data?.notify_customer !== false, jobs,
    stats: {
      scheduled: jobs.filter((j) => j.status === "scheduled").length,
      onTheWay: jobs.filter((j) => j.status === "dispatched" || j.status === "arriving").length,
      done: jobs.filter((j) => j.status === "delivered").length,
      total: jobs.length,
    },
  };
}

export async function saveStatusSettings(notify: boolean): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("statusync_settings").upsert({ user_id: user.id, notify_customer: !!notify, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}

export async function addJob(i: { ref: string; customer_name: string; phone: string; address: string }): Promise<Result> {
  const { user } = await requireUser();
  if (!i.ref.trim()) return { ok: false, error: "Give the job a reference, like an order number or a short name." };
  const phone = i.phone.trim() ? normalizePhone(i.phone) : null;
  if (i.phone.trim() && !phone) return { ok: false, error: "That phone number doesn't look right. Include the country code." };
  const { error } = await supabaseAdmin.from("statusync_jobs").insert({ user_id: user.id, ref: i.ref.trim().slice(0, 80), customer_name: i.customer_name.trim().slice(0, 120) || null, phone, address: i.address.trim().slice(0, 200) || null });
  return error ? { ok: false, error: "Couldn't add the job." } : { ok: true };
}

export async function importJobs(text: string): Promise<Result> {
  const { user } = await requireUser();
  const { rows, bad } = parseJobLines(text);
  if (!rows.length) return { ok: false, error: "Paste at least one line. Each line starts with the job reference." };
  const { error } = await supabaseAdmin.from("statusync_jobs").insert(rows.map((r) => ({ user_id: user.id, ref: r.ref, customer_name: r.customer_name || null, phone: r.phone ? normalizePhone(r.phone) : null, address: r.address || null })));
  return error ? { ok: false, error: "Couldn't import." } : { ok: true, note: `${rows.length} added${bad ? `, ${bad} skipped` : ""}.` };
}

export async function setJobStatus(id: string, status: string, etaMinutes?: number): Promise<Result> {
  const { user } = await requireUser();
  if (!(JOB_STATUSES as readonly string[]).includes(status)) return { ok: false, error: "Pick a status from the list." };
  const r = await advanceJob(user.id, id, status as JobStatus, etaMinutes ?? null);
  return r.ok ? { ok: true, note: r.texted ? "Updated, customer texted." : "Updated." } : { ok: false, error: r.error };
}

export async function removeJob(id: string): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("statusync_jobs").delete().eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't remove." } : { ok: true };
}
