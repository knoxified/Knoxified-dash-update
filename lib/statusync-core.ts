import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName } from "@/lib/proofpulse-core";
import { APP_URL, UUID_RE, chargeRun, gateAutomation, hasCredits, sendFromAccount } from "@/lib/system-automation";
import { SS_KEY, phraseFor, type JobStatus } from "@/lib/statusync";


function whenText(d: Date, tz: string): string {
  const zone = (() => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return tz; } catch { return "UTC"; } })();
  const dayKey = (x: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(x);
  const now = new Date();
  const time = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(d);
  const dk = dayKey(d);
  const day = dk === dayKey(now) ? "today" : dk === dayKey(new Date(now.getTime() + 86400000)) ? "tomorrow"
    : new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long", month: "short", day: "numeric" }).format(d);
  return `${day} at ${time}`;
}

// The customer's booking, read from the appointments that AppointMate already keeps. Nobody has to enter anything.
async function fromBooking(userId: string, phone: string): Promise<string | null> {
  const tail = phone.replace(/\D/g, "").slice(-9);
  if (tail.length < 7) return null;
  const from = new Date(Date.now() - 12 * 3600000).toISOString();
  const to = new Date(Date.now() + 7 * 86400000).toISOString();
  const { data: rows } = await supabaseAdmin.from("reminders").select("client_phone, appointment_start, appointment_end, appointment_type, timezone, confirmation_status")
    .eq("user_id", userId).gte("appointment_start", from).lte("appointment_start", to).order("appointment_start").limit(300);
  const mine = (rows || []).filter((r: any) => r.client_phone && String(r.client_phone).replace(/\D/g, "").endsWith(tail) && r.confirmation_status !== "cancelled");
  const now = Date.now();
  const hit: any = mine.find((r: any) => (r.appointment_end ? Date.parse(r.appointment_end) : Date.parse(r.appointment_start) + 3600000) >= now);
  if (!hit) return null;
  let tz = hit.timezone as string | null;
  if (!tz) { const { data: cfg } = await supabaseAdmin.from("agent_configs").select("timezone").eq("user_id", userId).maybeSingle(); tz = cfg?.timezone || "UTC"; }
  const what = hit.appointment_type ? `${String(hit.appointment_type).slice(0, 60)} appointment` : "appointment";
  const start = new Date(hit.appointment_start);
  if (start.getTime() > now) {
    return `Tell the caller their ${what} is booked for ${whenText(start, tz!)}. Say the team arrives at the scheduled time. Say honestly that you can see the booking but not the team's live location, and offer to take a message for the team if they need something sooner. Do not give any other arrival time.`;
  }
  return `Tell the caller their ${what} was scheduled to start ${whenText(start, tz!)}, so the team should be with them or about to arrive. Say honestly that you can see the booking but not the team's live location. If they are still waiting, offer to take a message for the team right now. Do not give any other arrival time.`;
}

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
  if (!job) {
    const booking = await fromBooking(p.user_id, phone).catch(() => null);
    if (booking) return { ok: true, say: booking };
  }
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
