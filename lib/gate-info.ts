import "server-only";
import { isPaidUser } from "@/lib/plan-access";

// What a board needs to know before it says "off", "paid plans only" or "ready".
export async function gateInfo(supabase: any, userId: string, key: string) {
  const [{ data: cat }, paid] = await Promise.all([supabase.from("automation_catalog").select("id, credit_cost").eq("key", key).maybeSingle(), isPaidUser(userId)]);
  let enabled = false;
  if (cat?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", userId).eq("automation_id", cat.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  return { catalogReady: !!cat, creditCost: (cat?.credit_cost ?? 1) as number, enabled, paid };
}
