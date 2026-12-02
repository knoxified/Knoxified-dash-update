"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";

// Plan facts for the signed-in user, read on the server so they don't depend on what the
// browser is allowed to read from the plans table.
export async function getMyPlanAccess(): Promise<{ name: string; limit: number; paid: boolean } | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const { data, error } = await supabaseAdmin.from("users").select("plans ( name, price, limit_active_automations )").eq("id", user.id).maybeSingle();
  if (error) console.error("getMyPlanAccess failed:", error);
  const plan: any = Array.isArray((data as any)?.plans) ? (data as any).plans[0] : (data as any)?.plans;
  if (!plan) return null;
  return { name: plan.name || "", limit: plan.limit_active_automations ?? 1, paid: Number(plan.price) > 0 };
}
