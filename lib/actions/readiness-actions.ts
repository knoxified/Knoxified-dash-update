"use server";

import { createClient } from "@/lib/supabase/server";
import { AUTOMATION_CATALOG_KEYS } from "@/data/automations";
import { accountState, refreshReadiness, setupFor } from "@/lib/readiness";
import { reqInfos, type ReqInfo } from "@/lib/readiness-info";

// What an automation still needs before it can go live, and what would make it better. Also refreshes the stored status.
export async function getAutomationSetup(slug: string): Promise<{ missing: ReqInfo[]; tips: ReqInfo[] }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const key = AUTOMATION_CATALOG_KEYS[slug];
  if (!user || !key) return { missing: [], tips: [] };
  const { data: cat } = await supabase.from("automation_catalog").select("requires, recommends").eq("key", key).maybeSingle();
  if (!cat) return { missing: [], tips: [] };
  await refreshReadiness(user.id);
  const s = setupFor(cat, await accountState(user.id));
  return { missing: reqInfos(s.missing), tips: reqInfos(s.tips) };
}
