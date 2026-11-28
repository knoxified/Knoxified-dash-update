"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { DEFAULT_BODIES, TRIGGERS, TRIGGER_INFO, type Trigger } from "@/lib/omnipulse";

const SMS_KEY = "sms_send";

type Result = { ok: true } | { ok: false; error: string };

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}

export async function getOmniPulseData() {
  const { supabase, user } = await requireUser();
  const [settingsR, numR, msgR, optR, catalogR] = await Promise.all([
    supabase.from("omnipulse_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("phone_number_mappings").select("phone_number")
      .eq("user_id", user.id).eq("source", "provisioned").eq("is_active", true).eq("sms_enabled", true)
      .is("released_at", null).is("lapsed_at", null).limit(1).maybeSingle(),
    supabaseAdmin.from("sms_messages").select("id, to_number, body, status, created_at")
      .eq("user_id", user.id).eq("direction", "outbound").order("created_at", { ascending: false }).limit(30),
    supabase.from("sms_optouts").select("id", { count: "exact", head: true }).eq("user_id", user.id),
    supabase.from("automation_catalog").select("id, credit_cost").eq("key", SMS_KEY).maybeSingle(),
  ]);

  let enabled = false;
  if (catalogR.data?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", catalogR.data.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }

  const s: any = settingsR.data;
  const triggers = Object.fromEntries(TRIGGERS.map((t) => [t, {
    enabled: s ? !!s[`${t}_enabled`] : TRIGGER_INFO[t].defaultOn,
    body: (s?.[`${t}_body`] as string | null) || DEFAULT_BODIES[t],
  }])) as Record<Trigger, { enabled: boolean; body: string }>;

  return {
    triggers,
    number: numR.data?.phone_number || null,
    messages: msgR.data || [],
    optOuts: optR.count ?? 0,
    catalogReady: !!catalogR.data?.id,
    creditCost: catalogR.data?.credit_cost ?? 1,
    enabled,
  };
}

export async function saveOmniPulseSettings(input: Record<Trigger, { enabled: boolean; body: string }>): Promise<Result> {
  const { supabase, user } = await requireUser();
  const row: Record<string, unknown> = { user_id: user.id };
  for (const t of TRIGGERS) {
    const body = String(input?.[t]?.body ?? "").trim().slice(0, 320);
    if (body.length < 10) return { ok: false, error: `The "${TRIGGER_INFO[t].label}" message is too short.` };
    row[`${t}_enabled`] = !!input[t].enabled;
    row[`${t}_body`] = body === DEFAULT_BODIES[t] ? null : body;
  }
  const { error } = await supabase.from("omnipulse_settings").upsert(row, { onConflict: "user_id" });
  if (error) return { ok: false, error: "Could not save your settings." };
  return { ok: true };
}
