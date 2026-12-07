"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { findCatalog } from "@/lib/reminderbot-core";
import { CHANNELS, RECALL_MONTH_OPTIONS } from "@/lib/reminderbot";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}

export async function getReminderBotData(mode: "reminder" | "recall") {
  const { supabase, user } = await requireUser();
  const kind = mode === "recall" ? "recallbot" : "reminderbot";
  const since = new Date(Date.now() - 30 * 86400000).toISOString();
  const [cat, settingsR, paid, remR, recallR] = await Promise.all([
    findCatalog(kind),
    supabase.from("reminderbot_settings").select("*").eq("user_id", user.id).maybeSingle(),
    isPaidUser(user.id),
    supabase.from("reminders")
      .select("id, client_name, client_phone, appointment_start, confirmation_status, needs_admin_review, reminder_24h_sent_at, reminder_1h_sent_at")
      .eq("user_id", user.id).gte("appointment_start", since).order("appointment_start", { ascending: false }).range(0, 4999),
    supabase.from("reminderbot_recalls").select("id, name, phone, email, channel, status, sent_at, created_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(200),
  ]);
  let enabled = false;
  if (cat?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", cat.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const rems = (remR.data ?? []) as any[];
  const recalls = (recallR.data ?? []) as any[];
  const recent30 = recalls.filter((r) => r.created_at >= since);
  return {
    catalogReady: !!cat, creditCost: cat?.credit_cost ?? 0, enabled, paid, settings: settingsR.data ?? null,
    reminderStats: {
      sent24: rems.filter((r) => r.reminder_24h_sent_at).length,
      sent1: rems.filter((r) => r.reminder_1h_sent_at).length,
      confirmed: rems.filter((r) => r.confirmation_status === "confirmed").length,
      needsReview: rems.filter((r) => r.needs_admin_review).length,
    },
    attention: rems.filter((r) => r.needs_admin_review).slice(0, 15),
    recallStats: { sent: recent30.filter((r) => r.status === "sent").length, failed: recent30.filter((r) => r.status === "failed").length },
    recentRecalls: recalls.slice(0, 15),
  };
}

type Result = { ok: true } | { ok: false; error: string };

export async function saveReminderBotSettings(i: {
  auto_24h: boolean; auto_1h: boolean; channel_pref: string; sms_24h_body: string; sms_1h_body: string; email_subject: string; email_body: string;
  recall_months: number; recall_sms_body: string; recall_email_subject: string; recall_email_body: string;
}): Promise<Result> {
  const { user } = await requireUser();
  if (!(CHANNELS as readonly string[]).includes(i.channel_pref)) return { ok: false, error: "Pick a channel." };
  if (!(RECALL_MONTH_OPTIONS as readonly number[]).includes(i.recall_months)) return { ok: false, error: "Pick a recall time from the list." };
  const t = (v: string, n: number) => v.trim().slice(0, n) || null;
  const { error } = await supabaseAdmin.from("reminderbot_settings").upsert({
    user_id: user.id, auto_24h: !!i.auto_24h, auto_1h: !!i.auto_1h, channel_pref: i.channel_pref,
    sms_24h_body: t(i.sms_24h_body, 320), sms_1h_body: t(i.sms_1h_body, 320), email_subject: t(i.email_subject, 150), email_body: t(i.email_body, 2000),
    recall_months: i.recall_months, recall_sms_body: t(i.recall_sms_body, 320), recall_email_subject: t(i.recall_email_subject, 150), recall_email_body: t(i.recall_email_body, 2000),
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}
