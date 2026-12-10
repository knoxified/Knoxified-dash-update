"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { gateInfo } from "@/lib/gate-info";
import { parseDays } from "@/lib/leasesync";
import { PP_DEFAULT_DAYS, PP_KEY } from "@/lib/pulsepay";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true } | { ok: false; error: string };

export async function getPulsePayData() {
  const { supabase, user } = await requireUser();
  const today = new Date().toISOString().slice(0, 10);
  const [gate, settingsR, invR, remR] = await Promise.all([
    gateInfo(supabase, user.id, PP_KEY),
    supabase.from("pulsepay_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("invoices").select("id, number, due_date, total, currency, invoice_clients(name)").eq("user_id", user.id).eq("status", "sent").lt("due_date", today).order("due_date").limit(50),
    supabase.from("pulsepay_reminders").select("invoice_id, stage, channel, sent_at").eq("user_id", user.id).order("sent_at", { ascending: false }).limit(300),
  ]);
  const rem = (remR.data ?? []) as any[];
  const overdue = ((invR.data ?? []) as any[]).map((i) => ({
    ...i, client: (Array.isArray(i.invoice_clients) ? i.invoice_clients[0] : i.invoice_clients)?.name || "Client",
    days: Math.round((Date.parse(today) - Date.parse(i.due_date)) / 86400000), reminders: rem.filter((r) => r.invoice_id === i.id && r.channel !== "skipped").length,
  }));
  return { ...gate, settings: settingsR.data ?? null, overdue, stats: { overdue: overdue.length, owed: overdue.reduce((s, i) => s + Number(i.total || 0), 0), sent: rem.filter((r) => r.channel !== "skipped").length } };
}

export async function savePulsePaySettings(i: { days: string; alert_phone: string; alert_sms: boolean; alert_email: boolean }): Promise<Result> {
  const { user } = await requireUser();
  const days = parseDays(i.days).sort((a, b) => a - b);
  const { error } = await supabaseAdmin.from("pulsepay_settings").upsert({
    user_id: user.id, days: days.length ? days : PP_DEFAULT_DAYS, alert_phone: i.alert_phone.trim().slice(0, 30) || null, alert_sms: !!i.alert_sms, alert_email: !!i.alert_email, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}
