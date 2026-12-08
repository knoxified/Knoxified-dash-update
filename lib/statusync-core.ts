import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName } from "@/lib/proofpulse-core";
import { APP_URL, UUID_RE, chargeRun, gateAutomation, hasCredits, sendFromAccount } from "@/lib/system-automation";
import { SS_KEY, phraseFor, type JobStatus } from "@/lib/statusync";

export type LookupResult = { ok: true; say: string } | { ok: false; skipped: string; say?: string };

// A caller asks "where is my technician / order?". Matched strictly on the phone number, so one customer never hears about another's job.
export async function lookupStatus(p: { user_id: string; phone?: string | null }): Promise<LookupResult> {
  const gate = await gateAutomation(p.user_id, SS_KEY);
  if (!gate.ok) return { ok: false, skipped: gate.skipped };
  const phone = p.phone ? normalizePhone(p.phone) : null;
  if (!phone) return { ok: false, skipped: "no_phone", say: "Say you need the phone number on the booking to look it up, and ask for it. If they cannot give it, offer to take a message for the team." };
  const { data: jobs } = await supabaseAdmin.from("statusync_jobs").select("ref, status, eta_at, note, updated_at").eq("user_id", p.user_id).eq("phone", phone).neq("status", "cancelled").order("updated_at", { ascending: false }).limit(5);
  const active = (jobs || []).find((j: any) => j.status === "scheduled" || j.status === "dispatched" || j.status === "arriving");
  const recent = (jobs || []).find((j: any) => j.status === "delivered" && Date.now() - Date.parse(j.updated_at) < 3 * 86400000);
  const job: any = active || recent;
  if (!job) return { ok: false, skipped: "not_found", say: "Say you could not find a job under this number. Ask if it was booked under a different number, or offer to take a message for the team. Do not guess." };
  const what = job.ref ? `job ${job.ref}` : "job";
  return { ok: true, say: `Tell the caller their ${what} ${phraseFor(job.status as JobStatus, job.eta_at)}.${job.note ? ` Note from the team: ${String(job.note).slice(0, 150)}.` : ""} Do not add any arrival time beyond this.` };
}

export type AdvanceResult = { ok: true; texted: boolean } | { ok: false; error: string };

// Moves a job to a new status. The customer is texted on its own for on the way / arriving / complete.
export async function advanceJob(userId: string, jobId: string, status: JobStatus, etaMinutes?: number | null): Promise<AdvanceResult> {
  const { data: job } = await supabaseAdmin.from("statusync_jobs").select("*").eq("id", jobId).eq("user_id", userId).maybeSingle();
  if (!job) return { ok: false, error: "Job not found." };
  const eta = status === "dispatched" && etaMinutes && etaMinutes > 0 && etaMinutes <= 1440 ? new Date(Date.now() + etaMinutes * 60000).toISOString() : status === "dispatched" ? null : job.eta_at;
  const { error } = await supabaseAdmin.from("statusync_jobs").update({ status, eta_at: status === "delivered" || status === "cancelled" ? null : eta, updated_at: new Date().toISOString() }).eq("id", jobId).eq("user_id", userId);
  if (error) return { ok: false, error: "Couldn't update the job." };

  const textable = status === "dispatched" || status === "arriving" || status === "delivered";
  if (!textable || !job.phone || job.last_texted_status === status) return { ok: true, texted: false };
  const gate = await gateAutomation(userId, SS_KEY);
  if (!gate.ok) return { ok: true, texted: false };
  const { data: s } = await supabaseAdmin.from("statusync_settings").select("notify_customer").eq("user_id", userId).maybeSingle();
  if (s?.notify_customer === false) return { ok: true, texted: false };
  if (!(await hasCredits(userId, gate.catalog.credit_cost))) return { ok: true, texted: false };

  const business = (await businessName(userId)) || "Your provider";
  const what = job.ref ? `${job.ref}` : "service";
  const link = `${APP_URL()}/track/${job.public_token}`;
  const etaTxt = status === "dispatched" && eta ? ` (about ${etaMinutes} min)` : "";
  const body = status === "dispatched" ? `${business}: your ${what} is on the way${etaTxt}. Live status: ${link}`
    : status === "arriving" ? `${business}: your ${what} is arriving now. ${link}`
    : `${business}: your ${what} is complete. Thank you! ${link}`;
  const r = await sendFromAccount({ userId, to: job.phone, body });
  if (!r.ok) return { ok: true, texted: false };
  await supabaseAdmin.from("statusync_jobs").update({ last_texted_status: status, last_texted_at: new Date().toISOString() }).eq("id", jobId);
  await chargeRun(userId, gate.catalog.id, SS_KEY, `statusync:${jobId}:${status}`, { status });
  return { ok: true, texted: true };
}

export async function jobByToken(token: string) {
  if (!UUID_RE.test(token)) return null;
  const { data } = await supabaseAdmin.from("statusync_jobs").select("user_id, ref, customer_name, address, note, status, eta_at, updated_at").eq("public_token", token).maybeSingle();
  return data;
}
