import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { callAuth } from "@/lib/auth-service";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName, connectedMailProvider, localHour } from "@/lib/proofpulse-core";
import { chargeRun, hasCredits, notifyOwner, sendFromAccount } from "@/lib/system-automation";
import { isPaidUser } from "@/lib/plan-access";
import { DEFAULT_DAYS, DEFAULT_EMAIL_BODY, DEFAULT_EMAIL_SUBJECT, DEFAULT_SMS, LS_KEY, daysUntil, fill, leasesFromCsv, sheetCsvUrl, sourceKey, type LeaseRow } from "@/lib/leasesync";

// Runs on the cron (hourly). For every account with LeaseSync on, it sends the next due lease message by text, or email if there is no phone.
export async function runDueLeases(): Promise<{ users: number; sent: number; skipped: Record<string, number> }> {
  const skipped: Record<string, number> = {};
  const bump = (k: string) => { skipped[k] = (skipped[k] || 0) + 1; };
  let sent = 0;
  const { data: cat } = await supabaseAdmin.from("automation_catalog").select("id, credit_cost").eq("key", LS_KEY).eq("is_active", true).maybeSingle();
  if (!cat) return { users: 0, sent, skipped };
  const { data: on } = await supabaseAdmin.from("user_automations").select("user_id").eq("automation_id", cat.id).eq("is_enabled", true).limit(300);
  const users = (on || []).map((r: any) => r.user_id as string);

  for (const userId of users) {
    try {
      if (!(await isPaidUser(userId))) { bump("not_paid"); continue; }
      const { data: s } = await supabaseAdmin.from("leasesync_settings").select("*").eq("user_id", userId).maybeSingle();
      // The landlord's own sheet is the source of truth: re-read it every few hours so nobody has to type anything in.
      if (s?.sheet_url && (!s.sheet_synced_at || Date.now() - Date.parse(s.sheet_synced_at) > 6 * 3600000)) await syncLeaseSheet(userId, s.sheet_url).catch(() => {});
      const { data: cfg } = await supabaseAdmin.from("agent_configs").select("timezone").eq("user_id", userId).maybeSingle();
      const hr = localHour(cfg?.timezone || "UTC");
      if (hr < 9 || hr >= 19) { bump("quiet_hours"); continue; }
      const days: number[] = Array.isArray(s?.days) && s!.days.length ? s!.days : DEFAULT_DAYS;
      const maxDay = Math.max(...days);
      const horizon = new Date(Date.now() + (maxDay + 1) * 86400000).toISOString().slice(0, 10);
      const { data: leases } = await supabaseAdmin.from("leasesync_leases").select("*").eq("user_id", userId).eq("status", "active").lte("lease_end", horizon).order("lease_end").limit(60);
      if (!leases?.length) continue;
      const business = (await businessName(userId)) || "your property manager";
      const provider = await connectedMailProvider(userId);

      for (const l of leases as any[]) {
        const left = daysUntil(l.lease_end);
        if (left < 0) { await supabaseAdmin.from("leasesync_leases").update({ status: "ended", updated_at: new Date().toISOString() }).eq("id", l.id); continue; }
        const sentStages: number[] = l.sent_stages || [];
        const crossed = days.filter((d) => left <= d);
        const unsent = crossed.filter((d) => !sentStages.includes(d));
        if (!unsent.length) continue;
        const stage = Math.min(...unsent);
        if (!(await hasCredits(userId, cat.credit_cost ?? 1))) { bump("no_credits"); break; }

        const vars = { name: String(l.tenant_name).split(/\s+/)[0], business, unit: l.unit || "your home", date: l.lease_end, days: String(left) };
        let ok = false;
        const phone = l.phone ? normalizePhone(l.phone) : null;
        if (phone) {
          const r = await sendFromAccount({ userId, to: phone, body: fill(s?.sms_body || DEFAULT_SMS, vars), extra: { lease_id: l.id } });
          ok = r.ok; if (!r.ok) bump(r.skipped);
        }
        if (!ok && l.email && provider) {
          const res = await callAuth("/auth/mail/send", { userId, provider, to: l.email, subject: fill(s?.email_subject || DEFAULT_EMAIL_SUBJECT, vars).slice(0, 150), body: fill(s?.email_body || DEFAULT_EMAIL_BODY, vars) });
          ok = res.status === 200 && !!res.json?.ok; if (!ok) bump("email_error");
        }
        if (!ok) { if (!phone && !l.email) bump("no_contact"); continue; }
        await supabaseAdmin.from("leasesync_leases").update({ sent_stages: Array.from(new Set([...sentStages, ...crossed])), last_sent_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", l.id);
        await chargeRun(userId, cat.id, LS_KEY, `leasesync:${l.id}:${stage}`, { stage, days_left: left });
        sent++;
      }
    } catch (err) {
      console.error("LeaseSync user failed:", err);
      bump("error");
    }
  }
  return { users: users.length, sent, skipped };
}

// "1"/"yes" = renewing, "2"/"no" = not renewing. Only acts when the last text we sent that number was a lease message.
export async function handleLeaseReply(userId: string, from: string, body: string): Promise<string | null> {
  const m = body.trim().toLowerCase();
  const yes = /^(1|yes|y|renew|i will renew|i'll renew)\b/.test(m);
  const no = /^(2|no|n|not renewing|moving out)\b/.test(m);
  if (!yes && !no) return null;
  const { data: last } = await supabaseAdmin.from("sms_messages").select("lease_id, created_at").eq("user_id", userId).eq("direction", "outbound").eq("to_number", from).order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (!last?.lease_id || Date.now() - Date.parse(last.created_at) > 30 * 86400000) return null;
  const { data: lease } = await supabaseAdmin.from("leasesync_leases").select("id, tenant_name, unit, lease_end, status").eq("id", last.lease_id).eq("user_id", userId).maybeSingle();
  if (!lease || (lease.status !== "active" && lease.status !== "renewing" && lease.status !== "not_renewing")) return null;
  const status = yes ? "renewing" : "not_renewing";
  await supabaseAdmin.from("leasesync_leases").update({ status, reply: body.trim().slice(0, 200), replied_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", lease.id);
  const { data: s } = await supabaseAdmin.from("leasesync_settings").select("alert_phone, alert_sms, alert_email").eq("user_id", userId).maybeSingle();
  const word = yes ? "wants to RENEW" : "is NOT renewing";
  await notifyOwner(userId, s, {
    sms: `LeaseSync: ${lease.tenant_name} (${lease.unit || "unit"}) ${word}. Lease ends ${lease.lease_end}.`,
    subject: `${lease.tenant_name} ${word}`, body: `${lease.tenant_name} (${lease.unit || "unit"}) replied "${body.trim().slice(0, 80)}" to the lease message. Lease ends ${lease.lease_end}.`,
  }, { sms: !yes });
  return yes ? "Thank you! We will be in touch about your renewal." : "Thank you for letting us know. We will be in touch about the move-out.";
}


// Adds new leases and updates known ones (same tenant + unit). A changed end date means a new term, so reminders start over.
export async function upsertLeases(userId: string, rows: LeaseRow[]): Promise<{ added: number; updated: number }> {
  let added = 0, updated = 0;
  const withKey = rows.map((r) => ({ r, key: sourceKey(r.tenant_name, r.unit) }));
  const seen = new Set<string>();
  const uniq = withKey.filter((x) => (seen.has(x.key) ? false : (seen.add(x.key), true)));
  const existing = new Map<string, { id: string; lease_end: string }>();
  for (let i = 0; i < uniq.length; i += 150) {
    const { data } = await supabaseAdmin.from("leasesync_leases").select("id, source_key, lease_end").eq("user_id", userId).in("source_key", uniq.slice(i, i + 150).map((x) => x.key));
    for (const e of data || []) existing.set((e as any).source_key, { id: (e as any).id, lease_end: (e as any).lease_end });
  }
  const fresh: Record<string, unknown>[] = [];
  const clean = (r: LeaseRow) => ({
    phone: r.phone ? normalizePhone(r.phone) : null,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email) ? r.email.toLowerCase() : null,
  });
  for (const { r, key } of uniq) {
    const have = existing.get(key);
    const c = clean(r);
    if (!have) { fresh.push({ user_id: userId, tenant_name: r.tenant_name, source_key: key, unit: r.unit || null, lease_end: r.lease_end, ...c }); continue; }
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (c.phone) patch.phone = c.phone;
    if (c.email) patch.email = c.email;
    if (have.lease_end !== r.lease_end) Object.assign(patch, { lease_end: r.lease_end, sent_stages: [], status: "active", reply: null, replied_at: null, last_sent_at: null });
    await supabaseAdmin.from("leasesync_leases").update(patch).eq("id", have.id);
    updated++;
  }
  if (fresh.length) {
    const { count } = await supabaseAdmin.from("leasesync_leases").select("id", { count: "exact", head: true }).eq("user_id", userId);
    const room = Math.max(0, 2000 - (count ?? 0));
    const batch = fresh.slice(0, room);
    if (batch.length) { const { error } = await supabaseAdmin.from("leasesync_leases").insert(batch); if (!error) added = batch.length; }
  }
  return { added, updated };
}

async function fetchGoogleCsv(url: string): Promise<string> {
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(cur);
    if (u.protocol !== "https:" || !(u.hostname === "docs.google.com" || u.hostname.endsWith(".googleusercontent.com"))) throw new Error("private");
    const res = await fetch(cur, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Knoxified-LeaseSync" } });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("redirect");
      cur = new URL(loc, cur).toString();
      continue;
    }
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 || res.status === 404 ? "private" : `status ${res.status}`);
    if (!/csv|text\/plain/i.test(res.headers.get("content-type") || "")) throw new Error("not_csv");
    const text = await res.text();
    if (text.length > 1_000_000) throw new Error("too_big");
    return text;
  }
  throw new Error("redirect");
}

const SHEET_ERRORS: Record<string, string> = {
  private: "Couldn't open the sheet. Share it as \"Anyone with the link can view\", then try again.",
  not_csv: "That link didn't return a spreadsheet. Check that it is a Google Sheet link.",
  too_big: "That sheet is too large (limit 1 MB).",
  redirect: "Couldn't read the sheet.",
};

export async function syncLeaseSheet(userId: string, rawUrl: string): Promise<{ ok: true; added: number; updated: number; bad: number } | { ok: false; error: string }> {
  const csvUrl = sheetCsvUrl(rawUrl);
  const stamp = async (error: string | null) => { await supabaseAdmin.from("leasesync_settings").upsert({ user_id: userId, sheet_url: rawUrl, sheet_synced_at: new Date().toISOString(), sheet_error: error, updated_at: new Date().toISOString() }, { onConflict: "user_id" }); };
  if (!csvUrl) { return { ok: false, error: "That doesn't look like a Google Sheets link." }; }
  try {
    const { rows, bad } = leasesFromCsv(await fetchGoogleCsv(csvUrl));
    if (!rows.length) { const e = "No leases found. The sheet needs a name column and a lease end date column."; await stamp(e); return { ok: false, error: e }; }
    const r = await upsertLeases(userId, rows);
    await stamp(null);
    return { ok: true, ...r, bad };
  } catch (err: any) {
    const e = SHEET_ERRORS[err?.message] || "Couldn't read the sheet.";
    await stamp(e);
    return { ok: false, error: e };
  }
}
