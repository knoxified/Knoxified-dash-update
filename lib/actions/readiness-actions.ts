"use server";

import { createClient } from "@/lib/supabase/server";
import { AUTOMATION_CATALOG_KEYS } from "@/data/automations";
import { accountSnapshot, refreshReadiness, resolveReqs, setupFor } from "@/lib/readiness";
import type { ReqInfo } from "@/lib/readiness-info";

// What an automation still needs before it can go live, and what would make it better, each with buttons that fix it.
// returnTo is the page the owner is on, so connecting an account brings them back to it.
export async function getAutomationSetup(slug: string, returnTo?: string): Promise<{ missing: ReqInfo[]; tips: ReqInfo[] }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const key = AUTOMATION_CATALOG_KEYS[slug];
  if (!user || !key) return { missing: [], tips: [] };
  const { data: cat } = await supabase.from("automation_catalog").select("requires, recommends").eq("key", key).maybeSingle();
  if (!cat) return { missing: [], tips: [] };
  await refreshReadiness(user.id);
  const { state, ctx } = await accountSnapshot(user.id);
  const s = setupFor(cat, state);
  return { missing: resolveReqs(s.missing, ctx, returnTo), tips: resolveReqs(s.tips, ctx, returnTo) };
}
