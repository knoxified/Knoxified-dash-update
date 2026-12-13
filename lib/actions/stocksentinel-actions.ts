"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { gateInfo } from "@/lib/gate-info";
import { sheetCsvUrl } from "@/lib/leasesync";
import { importStockCsv, syncStockSheet } from "@/lib/stocksentinel-core";
import { SK_KEY } from "@/lib/stocksentinel";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true; note?: string } | { ok: false; error: string };

export async function getStockData() {
  const { supabase, user } = await requireUser();
  const [gate, settingsR, itemsR] = await Promise.all([
    gateInfo(supabase, user.id, SK_KEY),
    supabase.from("stocksentinel_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("stocksentinel_items").select("id, item, quantity, reorder_at, status").eq("user_id", user.id).order("status", { ascending: false }).order("item").limit(500),
  ]);
  const items = (itemsR.data ?? []) as any[];
  const rank: Record<string, number> = { out: 0, low: 1, ok: 2 };
  items.sort((a, b) => rank[a.status] - rank[b.status] || a.item.localeCompare(b.item));
  return { ...gate, settings: settingsR.data ?? null, items, stats: { total: items.length, low: items.filter((i) => i.status === "low").length, out: items.filter((i) => i.status === "out").length } };
}

export async function connectStockSheet(url: string): Promise<Result> {
  const { user } = await requireUser();
  if (!sheetCsvUrl(url)) return { ok: false, error: "Paste a Google Sheets link (docs.google.com/spreadsheets/...)." };
  const r = await syncStockSheet(user.id, url.trim());
  return r.ok ? { ok: true, note: `Connected. ${r.items} items read${r.bad ? `, ${r.bad} row(s) skipped` : ""}.` } : { ok: false, error: r.error };
}

export async function importStockText(text: string): Promise<Result> {
  const { user } = await requireUser();
  const r = await importStockCsv(user.id, text);
  return r.ok ? { ok: true, note: `${r.items} items saved${r.bad ? `, ${r.bad} row(s) skipped` : ""}.` } : { ok: false, error: r.error };
}

export async function disconnectStockSheet(): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("stocksentinel_settings").update({ sheet_url: null, sheet_error: null, updated_at: new Date().toISOString() }).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't disconnect." } : { ok: true };
}

export async function saveStockSettings(i: { alert_phone: string; alert_sms: boolean; alert_email: boolean }): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("stocksentinel_settings").upsert({
    user_id: user.id, alert_phone: i.alert_phone.trim().slice(0, 30) || null, alert_sms: !!i.alert_sms, alert_email: !!i.alert_email, updated_at: new Date().toISOString(),
  }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}
