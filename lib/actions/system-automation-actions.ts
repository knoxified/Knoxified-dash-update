"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { AUTOMATIONS } from "@/data/automations";
import { APPOINTMATE_KEY, APPOINTMATE_ROWS, isAppointMateRow } from "@/lib/appointmate";
import { accountState, missingBeforeEnable, refreshReadiness, setupFor } from "@/lib/readiness";
import { reqInfos, type ReqInfo } from "@/lib/readiness-info";

export interface SystemAutomation {
  id: string; // automation_catalog.id (uuid)
  key: string;
  name: string;
  description: string;
  icon: string | null;
  slotRequired: number;
  isEnabled: boolean;
  missing: ReqInfo[]; // must be fixed before it works
  tips: ReqInfo[]; // would make it work better
}

type Sb = Awaited<ReturnType<typeof createClient>>;

// The single catalog row that carries AppointMate's on/off state, plus the other AppointMate rows.
async function appointMateRows(supabase: Sb) {
  const { data } = await supabase.from("automation_catalog").select("id, key, name, description, icon, slot_required, requires, recommends").in("key", APPOINTMATE_ROWS);
  const rows = (data || []) as any[];
  const canonical = rows.find((r) => r.key === APPOINTMATE_KEY) || rows[0] || null;
  return { canonical, others: rows.filter((r) => canonical && r.id !== canonical.id) };
}

// Keep AppointMate to one enabled row, so it only ever costs one slot.
async function normalizeAppointMate(supabase: Sb, userId: string) {
  const { others } = await appointMateRows(supabase);
  if (others.length) {
    await supabase.from("user_automations").update({ is_enabled: false }).eq("user_id", userId).eq("is_enabled", true).in("automation_id", others.map((o: any) => o.id));
  }
}

// A system is active when every automation it needs is on. AppointMate counts as one automation
// however many of its rows the system links to. Used by both pages so the two always agree.
async function recomputeSystems(supabase: Sb, userId: string, automationKeys: string[]) {
  const keys = automationKeys.some(isAppointMateRow) ? Array.from(new Set([...automationKeys, ...APPOINTMATE_ROWS])) : automationKeys;
  const { data: affected } = await supabase.from("system_automations").select("system_id").in("automation_key", keys);
  const systemIds = Array.from(new Set((affected || []).map((r: any) => r.system_id)));
  if (!systemIds.length) return;
  const { canonical } = await appointMateRows(supabase);

  for (const system_id of systemIds) {
    const { data: links } = await supabase.from("system_automations").select("automation_key, automation_catalog ( id )").eq("system_id", system_id);
    const required = new Set<string>();
    let needsAppointMate = false;
    for (const l of (links || []) as any[]) {
      if (isAppointMateRow(l.automation_key)) needsAppointMate = true;
      else if (l.automation_catalog?.id) required.add(l.automation_catalog.id);
    }
    if (needsAppointMate && canonical) required.add(canonical.id);
    if (required.size === 0) continue;

    const { data: enabledForSystem } = await supabase.from("user_automations").select("automation_id").eq("user_id", userId).eq("is_enabled", true).in("automation_id", Array.from(required));
    const allEnabled = (enabledForSystem?.length || 0) === required.size;
    await supabase.from("user_systems").upsert(
      { user_id: userId, system_id, is_enabled: allEnabled, activated_at: allEnabled ? new Date().toISOString() : null },
      { onConflict: "user_id,system_id" },
    );
  }
}

export async function getSystemAutomations(systemId: string): Promise<{ automations: SystemAutomation[]; error?: string }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { automations: [], error: "Not authenticated" };

  const { data: links, error: linksError } = await supabase
    .from("system_automations")
    .select("automation_catalog ( id, key, name, description, icon, slot_required, requires, recommends )")
    .eq("system_id", systemId);
  if (linksError) return { automations: [], error: linksError.message };

  let catalogEntries = (links || []).map((l: any) => l.automation_catalog).filter(Boolean);
  if (catalogEntries.length === 0) return { automations: [] };

  // Show AppointMate once, under its real name, however many of its rows the system links to.
  const linksAppointMate = catalogEntries.some((c: any) => isAppointMateRow(c.key));
  let appointMate: any = null;
  let appointMateIds: string[] = [];
  if (linksAppointMate) {
    const { canonical, others } = await appointMateRows(supabase);
    appointMateIds = [canonical, ...others].filter(Boolean).map((r: any) => r.id);
    const card = AUTOMATIONS.find((a) => a.id === "appointmate");
    appointMate = canonical ? { ...canonical, name: card?.name || "AppointMate", description: card?.description || canonical.description } : null;
    catalogEntries = catalogEntries.filter((c: any) => !isAppointMateRow(c.key));
    if (appointMate) catalogEntries.unshift(appointMate);
  }

  const catalogIds = Array.from(new Set([...catalogEntries.map((c: any) => c.id), ...appointMateIds]));
  const { data: userAutomations } = await supabase
    .from("user_automations")
    .select("automation_id, is_enabled")
    .eq("user_id", user.id)
    .in("automation_id", catalogIds);

  const enabledSet = new Set((userAutomations || []).filter((u) => u.is_enabled).map((u) => u.automation_id));
  const st = await accountState(user.id);
  await refreshReadiness(user.id);
  const automations: SystemAutomation[] = catalogEntries.map((c: any) => ({
    id: c.id,
    key: c.key,
    name: c.name,
    description: c.description,
    icon: c.icon,
    slotRequired: c.slot_required ?? 1,
    isEnabled: c.id === appointMate?.id ? appointMateIds.some((id) => enabledSet.has(id)) : enabledSet.has(c.id),
    missing: reqInfos(setupFor(c, st).missing),
    tips: reqInfos(setupFor(c, st).tips),
  }));
  return { automations };
}

// Called by the Automations page after it flips a switch, so Systems always matches.
export async function syncAfterAutomationToggle(automationKey: string): Promise<void> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || !automationKey) return;
  if (isAppointMateRow(automationKey)) await normalizeAppointMate(supabase, user.id);
  await recomputeSystems(supabase, user.id, [automationKey]);
  revalidatePath("/systems");
}

export async function toggleUserAutomation(automationCatalogId: string, automationKey: string, enable: boolean, returnTo?: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Not authenticated" };

  // AppointMate is one switch: always act on its single state row.
  if (isAppointMateRow(automationKey)) {
    const { canonical } = await appointMateRows(supabase);
    if (canonical) { automationCatalogId = canonical.id; automationKey = canonical.key; }
  }

  const { data: userRow } = await supabase
    .from("users")
    .select("credits_locked, plan_id")
    .eq("id", user.id)
    .maybeSingle();

  if (enable && userRow?.credits_locked) {
    return { error: "locked" };
  }

  // Turning one automation on by itself needs its requirements first. (Activating a whole system is never blocked, it just shows what is left to set up.)
  if (enable) {
    const missing = await missingBeforeEnable(user.id, automationCatalogId, returnTo);
    if (missing.length) return { error: "needs_setup", missing };
  }

  if (enable) {
    // Real slot enforcement: plans.limit_active_automations caps how many
    // automation slots a plan allows at once (automation_catalog.
    // slot_required per automation, usually 1) -- this was never actually
    // checked before, just a column sitting unused.
    const [{ data: plan }, { data: currentlyEnabled }, { data: thisAutomation }] = await Promise.all([
      supabase.from("plans").select("limit_active_automations").eq("id", userRow?.plan_id).maybeSingle(),
      supabase
        .from("user_automations")
        .select("automation_catalog ( slot_required )")
        .eq("user_id", user.id)
        .eq("is_enabled", true),
      supabase.from("automation_catalog").select("slot_required").eq("id", automationCatalogId).maybeSingle(),
    ]);

    const limit = plan?.limit_active_automations;
    if (limit != null) {
      const usedSlots = (currentlyEnabled || []).reduce((sum: number, row: any) => sum + (row.automation_catalog?.slot_required ?? 1), 0);
      const thisSlotCost = thisAutomation?.slot_required ?? 1;
      if (usedSlots + thisSlotCost > limit) {
        return { error: "slot_limit", limit, used: usedSlots };
      }
    }
  }

  const { data: existing } = await supabase
    .from("user_automations")
    .select("id")
    .eq("user_id", user.id)
    .eq("automation_id", automationCatalogId)
    .maybeSingle();

  if (existing) {
    const { error } = await supabase
      .from("user_automations")
      .update({ is_enabled: enable })
      .eq("id", existing.id);
    if (error) return { error: error.message };
  } else {
    const { error } = await supabase
      .from("user_automations")
      .insert({ user_id: user.id, automation_id: automationCatalogId, is_enabled: enable });
    if (error) return { error: error.message };
  }

  // Recompute derived "system active" status -- user_systems.is_enabled is what getEnabledSystemPrompts
  // (voice-agent-beta) reads to decide which industry prompt to include on calls.
  if (isAppointMateRow(automationKey)) await normalizeAppointMate(supabase, user.id);
  await recomputeSystems(supabase, user.id, [automationKey]);

  await refreshReadiness(user.id);
  revalidatePath("/systems");
  return { success: true };
}

export async function getAgentReadiness(): Promise<{ hasPhoneNumber: boolean; hasMemory: boolean }> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { hasPhoneNumber: false, hasMemory: false };

  const [{ data: numbers }, { data: config }] = await Promise.all([
    supabase.from("phone_number_mappings").select("id").eq("user_id", user.id).eq("is_active", true).limit(1),
    supabase.from("agent_configs").select("memory_context").eq("user_id", user.id).maybeSingle(),
  ]);

  return {
    hasPhoneNumber: Boolean(numbers && numbers.length > 0),
    hasMemory: Boolean(config?.memory_context && config.memory_context.trim().length > 0),
  };
}
