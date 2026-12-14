import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { connectedMailProvider } from "@/lib/proofpulse-core";
import { normalizePhone } from "@/lib/omnipulse";
import { reqInfos, type FixAction, type ReqInfo, type ReqKey } from "@/lib/readiness-info";

type State = Record<ReqKey, boolean>;
export type Ctx = { userId: string; googleConnected: boolean; googleCal: boolean; googleMail: boolean; hasNumber: boolean; calcom: boolean };

const newestByProvider = (rows: any[]) => {
  const out: Record<string, any> = {};
  for (const r of [...rows].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))) if (!(r.provider in out)) out[r.provider] = r;
  return out;
};
const isActive = (c: any) => !!c && (!c.status || c.status === "active");
// Connections made before scopes were recorded have no list: treat those as fully granted (they used the old all-in-one consent).
const hasScope = (c: any, part: string) => { const sc = c?.metadata?.scopes; return !Array.isArray(sc) || sc.some((x: string) => x.endsWith(part)); };

// What the account actually has right now. One pass, shared by every automation.
export async function accountSnapshot(userId: string): Promise<{ state: State; ctx: Ctx }> {
  const [{ data: cfg }, { data: conns }, { data: num }, mail, { data: ls }, { count: leaseCount }] = await Promise.all([
    supabaseAdmin.from("agent_configs").select("calendar_provider, business_phone").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("oauth_connections").select("provider, status, metadata, created_at").eq("user_id", userId).in("provider", ["google", "calcom"]),
    supabaseAdmin.from("phone_number_mappings").select("id").eq("user_id", userId).eq("source", "provisioned").eq("is_active", true).eq("sms_enabled", true).is("released_at", null).is("lapsed_at", null).limit(1),
    connectedMailProvider(userId),
    supabaseAdmin.from("leasesync_settings").select("sheet_url").eq("user_id", userId).maybeSingle(),
    supabaseAdmin.from("leasesync_leases").select("id", { count: "exact", head: true }).eq("user_id", userId),
  ]);
  const newest = newestByProvider(conns || []);
  const google = isActive(newest.google) ? newest.google : null;
  const calcom = isActive(newest.calcom) ? newest.calcom : null;
  const googleCal = !!google && hasScope(google, "calendar.events");
  const googleMail = !!google && hasScope(google, "gmail.send");
  const hasNumber = !!num?.length;

  // The first calendar the owner connects becomes the one the agent uses, unless they chose another that is still connected.
  const usable: { provider: string; at: string }[] = [];
  if (googleCal) usable.push({ provider: "google", at: String(google.created_at) });
  if (calcom) usable.push({ provider: "calcom", at: String(calcom.created_at) });
  usable.sort((a, b) => a.at.localeCompare(b.at));
  let provider = String(cfg?.calendar_provider || "google").toLowerCase();
  if (cfg && usable.length && !usable.some((u) => u.provider === provider)) {
    provider = usable[0].provider;
    await supabaseAdmin.from("agent_configs").update({ calendar_provider: provider }).eq("user_id", userId);
  }
  return {
    ctx: { userId, googleConnected: !!google, googleCal, googleMail, hasNumber, calcom: !!calcom },
    state: {
      calendar: usable.some((u) => u.provider === provider),
      messaging: hasNumber || !!mail,
      mailbox: !!mail,
      leases: !!ls?.sheet_url || (leaseCount ?? 0) > 0,
      owner_alerts: (hasNumber && !!normalizePhone(cfg?.business_phone || "")) || !!mail,
    },
  };
}
export const accountState = async (userId: string): Promise<State> => (await accountSnapshot(userId)).state;

const safeReturn = (p: string | null | undefined) => (typeof p === "string" && p.startsWith("/") && !p.startsWith("//") && p.length < 200 ? p : "/integrations");

// Turns requirement keys into cards with buttons that go straight to the place that fixes them.
export function resolveReqs(keys: string[], ctx: Ctx, returnTo?: string | null): ReqInfo[] {
  const back = encodeURIComponent(safeReturn(returnTo));
  const oauth = (provider: string, need?: string) => `https://oauth.knoxified.org/auth/${provider}/start?user_id=${ctx.userId}${need ? `&need=${need}` : ""}&return_to=${back}`;
  const mail = (primary: boolean): FixAction[] => [
    { label: ctx.googleConnected && !ctx.googleMail ? "Allow Gmail sending" : "Connect Gmail", href: oauth("google", "mail"), primary },
    { label: "Connect Outlook", href: oauth("microsoft") },
  ];
  const number: FixAction = { label: "Get a Knoxified number", href: "/agent-config#number", primary: true };
  const actions: Record<string, FixAction[]> = {
    calendar: [
      { label: ctx.googleConnected && !ctx.googleCal ? "Allow Google Calendar access" : "Connect Google Calendar", href: oauth("google", "calendar"), primary: true },
      { label: "Use Cal.com instead", href: "/integrations?tab=calendars&focus=calcom" },
    ],
    messaging: ctx.hasNumber ? mail(true) : [number, ...mail(false)],
    owner_alerts: ctx.hasNumber ? [{ label: "Add your phone to get texts", href: "/agent-config", primary: true }, ...mail(false)] : [number, ...mail(false)],
    mailbox: mail(true),
    leases: [{ label: "Add leases", href: "/automations/leasesync", primary: true }],
  };
  return reqInfos(keys).map((r) => ({ ...r, actions: actions[r.key] }));
}

const gaps = (list: string[] | null | undefined, st: State) => (list || []).filter((k) => k in st && !st[k as ReqKey]);

export type Setup = { missing: string[]; tips: string[] };
export const setupFor = (cat: { requires?: string[] | null; recommends?: string[] | null }, st: State): Setup => ({ missing: gaps(cat.requires, st), tips: gaps(cat.recommends, st) });

// Writes each account automation's ready / needs_setup state, so the voice agent only has to read one column.
export async function refreshReadiness(userId: string): Promise<void> {
  try {
    const [st, { data: rows }] = await Promise.all([
      accountState(userId),
      supabaseAdmin.from("user_automations").select("id, setup_status, setup_missing, automation_catalog ( requires )").eq("user_id", userId),
    ]);
    for (const r of (rows || []) as any[]) {
      const missing = gaps(r.automation_catalog?.requires, st);
      const status = missing.length ? "needs_setup" : "ready";
      const same = r.setup_status === status && JSON.stringify([...(r.setup_missing || [])].sort()) === JSON.stringify([...missing].sort());
      if (!same) await supabaseAdmin.from("user_automations").update({ setup_status: status, setup_missing: missing }).eq("id", r.id);
    }
  } catch (err) { console.error("refreshReadiness failed:", err); }
}

// Hourly safety net, in case an integration changed somewhere the dashboard never saw.
export async function refreshAllReadiness(): Promise<{ users: number }> {
  const { data } = await supabaseAdmin.from("user_automations").select("user_id").eq("is_enabled", true).limit(2000);
  const users = Array.from(new Set((data || []).map((r: any) => r.user_id as string))).slice(0, 300);
  for (const u of users) await refreshReadiness(u);
  return { users: users.length };
}

// Turning one automation on by itself: what is missing, if anything.
export async function missingBeforeEnable(userId: string, catalogId: string, returnTo?: string | null): Promise<ReqInfo[]> {
  const [{ state, ctx }, { data: cat }] = await Promise.all([accountSnapshot(userId), supabaseAdmin.from("automation_catalog").select("requires").eq("id", catalogId).maybeSingle()]);
  return resolveReqs(gaps(cat?.requires, state), ctx, returnTo);
}

// For a system the owner just activated: every linked automation that would not work yet.
export async function systemSetupGaps(userId: string, systemId: string, returnTo?: string | null): Promise<{ name: string; missing: ReqInfo[] }[]> {
  const [{ state, ctx }, { data: links }] = await Promise.all([accountSnapshot(userId), supabaseAdmin.from("system_automations").select("automation_catalog ( name, requires )").eq("system_id", systemId)]);
  const out: { name: string; missing: ReqInfo[] }[] = [];
  for (const l of (links || []) as any[]) {
    const m = gaps(l.automation_catalog?.requires, state);
    if (m.length) out.push({ name: l.automation_catalog.name, missing: resolveReqs(m, ctx, returnTo) });
  }
  return out;
}
