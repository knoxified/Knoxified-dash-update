"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { sendReviewRequest } from "@/lib/proofpulse-core";
import { REVIEW_KEY, DELAY_OPTIONS, CHANNELS, LOW_RATING_MAX, isHttpsUrl, type Channel } from "@/lib/proofpulse";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}

export async function getProofPulseData() {
  const { supabase, user } = await requireUser();
  const [settingsR, catalogR, reqR, paid] = await Promise.all([
    supabase.from("proofpulse_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", REVIEW_KEY).maybeSingle(),
    supabase.from("proofpulse_requests").select("id, name, phone, email, channel, source, status, rating, feedback, clicked_public_at, clicked_which, created_at, sent_at, rated_at, feedback_at")
      .eq("user_id", user.id).order("created_at", { ascending: false }).limit(200),
    isPaidUser(user.id),
  ]);
  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const rows = (reqR.data ?? []) as any[];
  const sent = rows.filter((r) => r.status === "sent" || r.status === "rated");
  const rated = rows.filter((r) => r.rating != null);
  return {
    catalogReady: !!catalogR.data, creditCost: catalogR.data?.credit_cost ?? 1, enabled, paid,
    settings: settingsR.data ?? null,
    stats: {
      sent: sent.length, rated: rated.length,
      avg: rated.length ? Math.round((rated.reduce((a, r) => a + r.rating, 0) / rated.length) * 10) / 10 : null,
      clicked: rows.filter((r) => r.clicked_public_at).length,
    },
    attention: rated.filter((r) => r.rating <= LOW_RATING_MAX).slice(0, 15),
    recent: rows.slice(0, 20),
  };
}

type Result = { ok: true } | { ok: false; error: string };

export async function saveProofPulseSettings(i: {
  google_url: string; yelp_url: string; trustpilot_url: string; delay_days: number; auto_send: boolean; channel_pref: string;
  sms_body: string; email_subject: string; email_body: string;
}): Promise<Result> {
  const { user } = await requireUser();
  const urls = { google_url: i.google_url.trim(), yelp_url: i.yelp_url.trim(), trustpilot_url: i.trustpilot_url.trim() };
  for (const [k, v] of Object.entries(urls)) if (v && !isHttpsUrl(v)) return { ok: false, error: `${k.replace("_url", "")} link must start with https://` };
  if (!(DELAY_OPTIONS as readonly number[]).includes(i.delay_days)) return { ok: false, error: "Pick a delay from the list." };
  if (!(CHANNELS as readonly string[]).includes(i.channel_pref)) return { ok: false, error: "Pick a channel." };
  const { error } = await supabaseAdmin.from("proofpulse_settings").upsert({
    user_id: user.id, google_url: urls.google_url || null, yelp_url: urls.yelp_url || null, trustpilot_url: urls.trustpilot_url || null,
    delay_days: i.delay_days, auto_send: !!i.auto_send, channel_pref: i.channel_pref,
    sms_body: i.sms_body.trim().slice(0, 320) || null, email_subject: i.email_subject.trim().slice(0, 150) || null, email_body: i.email_body.trim().slice(0, 2000) || null,
    updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}

const REASONS: Record<string, string> = {
  not_paid: "ProofPulse is available on paid plans.", no_catalog: "ProofPulse isn't set up yet.", automation_off: "ProofPulse is switched off.",
  no_review_link: "Add at least one review link first.", no_business_name: "Set your business name in your agent settings first.",
  no_contact: "Add a valid phone number or email.", no_channel: "No way to send: connect a mailbox or get a Knoxified number.",
  no_mailbox: "Connect a mailbox to send email.", no_dedicated_number: "SMS needs your Knoxified number.", opted_out: "This number opted out of texts.",
  daily_cap: "Daily text limit reached.", no_credits: "Not enough automation credits.", provider_error: "The message couldn't be delivered. Try again.",
  already_requested: "Already requested.", recently_asked: "Asked recently.", save_failed: "Couldn't save the request.", bad_input: "Invalid input.",
};

export async function sendReviewManual(i: { name: string; phone: string; email: string; channel: string }): Promise<Result & { link?: string }> {
  const { user } = await requireUser();
  const r = await sendReviewRequest({
    user_id: user.id, name: i.name.trim() || null, phone: i.phone.trim() || null, email: i.email.trim() || null,
    source: "manual", channel: (CHANNELS as readonly string[]).includes(i.channel) ? (i.channel as Channel) : "auto",
  });
  return r.ok ? { ok: true, link: r.link } : { ok: false, error: REASONS[r.skipped] || "Couldn't send." };
}
