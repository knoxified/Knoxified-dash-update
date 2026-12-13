import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { businessName } from "@/lib/proofpulse-core";
import { SHEET_ERRORS, fetchGoogleCsv } from "@/lib/google-sheet";
import { sheetCsvUrl } from "@/lib/leasesync";
import { chargeRun, gateAutomation, hasCredits, notifyOwner } from "@/lib/system-automation";
import { SK_KEY, findStockItem, itemKey, stockFromCsv, stockStatus } from "@/lib/stocksentinel";

// Adds new items and updates known ones. An item that is back above its reorder level can alert again next time it runs low.
export async function upsertStock(userId: string, rows: { item: string; quantity: number; reorder_at: number }[]): Promise<number> {
  const keys = rows.map((r) => itemKey(r.item));
  const prior = new Map<string, { alerted_status: string | null }>();
  for (let i = 0; i < keys.length; i += 200) {
    const { data } = await supabaseAdmin.from("stocksentinel_items").select("item_key, alerted_status").eq("user_id", userId).in("item_key", keys.slice(i, i + 200));
    for (const p of data || []) prior.set((p as any).item_key, { alerted_status: (p as any).alerted_status });
  }
  const seen = new Set<string>();
  const upserts = rows.filter((r) => { const k = itemKey(r.item); return seen.has(k) ? false : (seen.add(k), true); }).map((r) => {
    const k = itemKey(r.item); const status = stockStatus(r.quantity, r.reorder_at);
    return { user_id: userId, item_key: k, item: r.item, quantity: r.quantity, reorder_at: r.reorder_at, status, alerted_status: status === "ok" ? null : prior.get(k)?.alerted_status ?? null, updated_at: new Date().toISOString() };
  });
  for (let i = 0; i < upserts.length; i += 300) await supabaseAdmin.from("stocksentinel_items").upsert(upserts.slice(i, i + 300), { onConflict: "user_id,item_key" });
  return upserts.length;
}

// A CSV the owner exported from any spreadsheet or stock system and pasted in. No Google access involved.
export async function importStockCsv(userId: string, text: string): Promise<{ ok: true; items: number; bad: number } | { ok: false; error: string }> {
  const { rows, bad } = stockFromCsv(text);
  if (!rows.length) return { ok: false, error: "No items found. Each row needs an item name and a quantity." };
  return { ok: true, items: await upsertStock(userId, rows), bad };
}

export async function syncStockSheet(userId: string, rawUrl: string): Promise<{ ok: true; items: number; bad: number } | { ok: false; error: string }> {
  const csvUrl = sheetCsvUrl(rawUrl);
  const stamp = async (error: string | null) => { await supabaseAdmin.from("stocksentinel_settings").upsert({ user_id: userId, sheet_url: rawUrl, sheet_synced_at: new Date().toISOString(), sheet_error: error, updated_at: new Date().toISOString() }, { onConflict: "user_id" }); };
  if (!csvUrl) return { ok: false, error: "That doesn't look like a Google Sheets link." };
  try {
    const { rows, bad } = stockFromCsv(await fetchGoogleCsv(csvUrl));
    if (!rows.length) { const e = "No items found. The sheet needs an item column and a quantity column."; await stamp(e); return { ok: false, error: e }; }
    const items = await upsertStock(userId, rows);
    await stamp(null);
    return { ok: true, items, bad };
  } catch (err: any) {
    const e = SHEET_ERRORS[err?.message] || "Couldn't read the sheet.";
    await stamp(e);
    return { ok: false, error: e };
  }
}

// Hourly: re-read each connected sheet, then send ONE alert listing everything that just ran low or out.
export async function runDueStock(): Promise<{ users: number; alerts: number }> {
  let alerts = 0;
  const { data: cat } = await supabaseAdmin.from("automation_catalog").select("id").eq("key", SK_KEY).eq("is_active", true).maybeSingle();
  if (!cat) return { users: 0, alerts };
  const { data: on } = await supabaseAdmin.from("user_automations").select("user_id").eq("automation_id", cat.id).eq("is_enabled", true).limit(300);
  const users = (on || []).map((r: any) => r.user_id as string);
  for (const userId of users) {
    try {
      const gate = await gateAutomation(userId, SK_KEY);
      if (!gate.ok) continue;
      const { data: s } = await supabaseAdmin.from("stocksentinel_settings").select("*").eq("user_id", userId).maybeSingle();
      if (!s?.sheet_url) continue;
      if (!s.sheet_synced_at || Date.now() - Date.parse(s.sheet_synced_at) > 50 * 60000) await syncStockSheet(userId, s.sheet_url);
      const { data: items } = await supabaseAdmin.from("stocksentinel_items").select("id, item, quantity, status, alerted_status").eq("user_id", userId).in("status", ["low", "out"]);
      const fresh = (items || []).filter((i: any) => i.alerted_status !== i.status);
      if (!fresh.length) continue;
      if (!(await hasCredits(userId, gate.catalog.credit_cost))) continue;
      const business = (await businessName(userId)) || "Stock alert";
      const out = fresh.filter((i: any) => i.status === "out"), low = fresh.filter((i: any) => i.status === "low");
      const names = (list: any[]) => list.slice(0, 4).map((i) => `${i.item} (${i.quantity})`).join(", ") + (list.length > 4 ? `, +${list.length - 4} more` : "");
      await notifyOwner(userId, s, {
        sms: `${business}: stock alert. ${out.length ? `Out: ${names(out)}. ` : ""}${low.length ? `Low: ${names(low)}.` : ""}`.trim(),
        subject: `Stock alert: ${out.length} out, ${low.length} low`,
        body: `${out.length ? `OUT OF STOCK\n${out.map((i: any) => `- ${i.item}`).join("\n")}\n\n` : ""}${low.length ? `RUNNING LOW\n${low.map((i: any) => `- ${i.item}: ${i.quantity} left`).join("\n")}\n` : ""}`,
      });
      for (const i of fresh as any[]) await supabaseAdmin.from("stocksentinel_items").update({ alerted_status: i.status, alerted_at: new Date().toISOString() }).eq("id", i.id);
      await chargeRun(userId, gate.catalog.id, SK_KEY, `stocksentinel:${userId}:${new Date().toISOString().slice(0, 13)}`, { items: fresh.length });
      alerts++;
    } catch (err) { console.error("StockSentinel user failed:", err); }
  }
  return { users: users.length, alerts };
}

export type StockLookup = { ok: true; say: string } | { ok: false; skipped: string; say?: string };
// A caller asks "do you have X in stock?". The answer comes from the sheet and never includes exact counts.
export async function lookupStock(p: { user_id: string; item?: string | null }): Promise<StockLookup> {
  const gate = await gateAutomation(p.user_id, SK_KEY);
  if (!gate.ok) return { ok: false, skipped: gate.skipped };
  const q = String(p.item || "").trim();
  if (q.length < 2) return { ok: false, skipped: "need_details", say: "Ask which item they are asking about, then try again." };
  const { data: items } = await supabaseAdmin.from("stocksentinel_items").select("item, status, quantity, updated_at").eq("user_id", p.user_id).limit(2000);
  if (!items?.length) return { ok: false, skipped: "not_found", say: "Say you cannot check stock right now and offer to take a message for the team." };
  const hit: any = findStockItem(items as any[], q);
  if (!hit) return { ok: false, skipped: "not_found", say: `Say you cannot see "${q.slice(0, 60)}" in the stock list. Offer to take a message so the team can confirm. Do not guess.` };
  const line = hit.status === "out" ? "is out of stock right now" : hit.status === "low" ? "is in stock, but only a few are left" : "is in stock";
  return { ok: true, say: `Tell the caller ${hit.item} ${line}. Do not give exact quantities or promise it will still be there later.` };
}
