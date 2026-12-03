import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { alertOwner } from "@/lib/proofpulse-core";
import { GRACE_DAYS, TRIAL_PLAN_NAME, fmtDate } from "@/lib/plan-status";

// Moves paid accounts whose billing period ended more than GRACE_DAYS ago to Trial Package.
// Everything keyed to the plan (slot limit trigger, voice agent, paid checks) then follows.
// Accounts with no billing_period_end are never touched. Safe to run repeatedly.
export async function runPlanExpiry(): Promise<{ expired: number }> {
  const out = { expired: 0 };
  const { data: trial } = await supabaseAdmin.from("plans").select("id").eq("name", TRIAL_PLAN_NAME).maybeSingle();
  if (!trial?.id) { console.error("plan-expiry: no Trial Package plan found"); return out; }

  const cutoff = new Date(Date.now() - GRACE_DAYS * 86400000).toISOString();
  const { data: due, error } = await supabaseAdmin.from("users")
    .select("id, plan_id, billing_period_end, plans ( name, price )")
    .not("billing_period_end", "is", null).lt("billing_period_end", cutoff).is("plan_expired_at", null).limit(50);
  if (error) { console.error("plan-expiry query failed:", error.message); return out; }

  for (const u of (due || []) as any[]) {
    const plan = Array.isArray(u.plans) ? u.plans[0] : u.plans;
    if (!(Number(plan?.price) > 0)) continue; // already on a free plan
    // Claim the account: only one run can win this update.
    const { data: claimed } = await supabaseAdmin.from("users")
      .update({ plan_id: trial.id, expired_plan_id: u.plan_id, plan_expired_at: new Date().toISOString() })
      .eq("id", u.id).is("plan_expired_at", null).select("id").maybeSingle();
    if (!claimed) continue;

    // Trial Package has one slot: switch everything off, the customer picks the one to keep after renewing or downgrading.
    await supabaseAdmin.from("user_automations").update({ is_enabled: false, disabled_at: new Date().toISOString() }).eq("user_id", u.id).eq("is_enabled", true);
    await supabaseAdmin.from("user_systems").update({ is_enabled: false }).eq("user_id", u.id).eq("is_enabled", true);

    await alertOwner(u.id, `Your Knoxified ${plan?.name || "plan"} has expired`,
      `Your ${plan?.name || "plan"} ended on ${fmtDate(new Date(u.billing_period_end))} and the ${GRACE_DAYS}-day grace period has passed.\n\n` +
      `Until you renew, callers to your line hear that it is temporarily unavailable, and your automations are paused. Your data is kept, and renewing restores your plan right away.\n\n` +
      `Renew here: ${process.env.APP_URL || "https://dashboard.knoxified.org"}/billing`);
    out.expired++;
  }
  return out;
}
