import type { SupabaseClient } from "@supabase/supabase-js";
import { getBillingWindow } from "@/lib/billing-period";
import { usageLevel, type UsageLevel } from "@/lib/usage-level";

export type UsageItem = { used: number; limit: number; pct: number; level: UsageLevel };
export type UsageStatus = { minutes: UsageItem; credits: UsageItem; resetsAt: string };

// Current-cycle usage for the warning banner. Same window and limits as the voice agent and billing page.
export async function getUsageStatus(supabase: SupabaseClient, userId: string): Promise<UsageStatus> {
  const { data: u } = await supabase.from("users").select("billing_period_start, billing_period_end").eq("id", userId).maybeSingle();
  const win = getBillingWindow({ periodStart: u?.billing_period_start, periodEnd: u?.billing_period_end });
  const since = win.usageStart.toISOString();

  const [eff, voice, credits] = await Promise.all([
    supabase.rpc("get_effective_limits", { p_user_id: userId }),
    supabase.from("voice_usage").select("minutes_used, seconds_used").eq("user_id", userId).gte("created_at", since),
    supabase.from("usage").select("used_quantity").eq("user_id", userId).eq("feature_key", "credits").gte("created_at", since),
  ]);
  const row: any = Array.isArray(eff.data) ? eff.data[0] : eff.data;

  const usedSeconds = (voice.data || []).reduce((s: number, r: any) => s + (r.seconds_used > 0 ? r.seconds_used : (r.minutes_used || 0) * 60), 0);
  const minLimit = Number(row?.limit_voice_minutes) || 0;
  const minUsed = usedSeconds / 60;
  const credUsed = (credits.data || []).reduce((s: number, r: any) => s + (r.used_quantity || 0), 0);
  const credLimit = Number(row?.limit_credits) || 0;

  const m = usageLevel(minUsed, minLimit);
  const c = usageLevel(credUsed, credLimit);
  return {
    minutes: { used: Math.floor(minUsed), limit: minLimit, ...m },
    credits: { used: credUsed, limit: credLimit, ...c },
    resetsAt: win.usageEnd.toISOString(),
  };
}
