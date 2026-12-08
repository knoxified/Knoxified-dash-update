import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName } from "@/lib/proofpulse-core";
import { APP_URL, chargeRun, gateAutomation, hasCredits, notifyOwner, sendFromAccount } from "@/lib/system-automation";
import { BASIS_LABEL, EST_KEY, UNIT_WORD, durationText, findListed, findMarket, money, priceFromList, priceFromMarket, type Basis } from "@/lib/estimate";

export type EstimateInput = {
  user_id: string; call_id?: string | null; name?: string | null; phone?: string | null; email?: string | null;
  job_type: string; dimensions?: number | null; materials?: string | null; notes?: string | null; source: "voice" | "manual";
};
export type EstimateResult =
  | { ok: true; id: string; priced: boolean; low?: number; high?: number; duplicate?: boolean; say: string }
  | { ok: false; skipped: string; say?: string };
const skip = (skipped: string, say?: string): EstimateResult => ({ ok: false, skipped, say });

type Ctx = { country: string | null; location: string; services: { name: string; price: number }[] };

// Where the business is, and the prices it already keeps in Agent Config. All read automatically, nothing to set up.
async function businessContext(userId: string): Promise<Ctx> {
  const { data: cfg } = await supabaseAdmin.from("agent_configs").select("*").eq("user_id", userId).maybeSingle();
  const services = (Array.isArray((cfg as any)?.services) ? (cfg as any).services : [])
    .map((s: any) => ({ name: String(s?.name || "").trim(), price: Number(s?.price) || 0 })).filter((s: any) => s.name);
  let country: string | null = null;
  const { data: num } = await supabaseAdmin.from("phone_number_mappings").select("country_code").eq("user_id", userId).eq("is_active", true).eq("source", "provisioned").limit(1).maybeSingle();
  if (num?.country_code) country = num.country_code;
  if (!country && cfg?.business_phone) {
    const e164 = normalizePhone(cfg.business_phone);
    if (e164) {
      const { data: cs } = await supabaseAdmin.from("countries").select("country_code, dial_code");
      const hit = (cs || []).filter((c: any) => e164.startsWith(c.dial_code.startsWith("+") ? c.dial_code : `+${c.dial_code}`)).sort((a: any, b: any) => b.dial_code.length - a.dial_code.length)[0];
      if (hit) country = hit.country_code;
    }
  }
  return { country, location: String((cfg as any)?.business_location || "").slice(0, 160), services };
}

function validCurrency(c: unknown): string | null {
  const s = String(c || "").toUpperCase();
  if (!/^[A-Z]{3}$/.test(s)) return null;
  try { new Intl.NumberFormat("en-US", { style: "currency", currency: s }); return s; } catch { return null; }
}

// Last layer: a bounded model estimate in the business's own currency. Anything odd is rejected, and the caller is told the team will quote.
async function aiBallpark(job: string, size: number | null, materials: string | null, notes: string | null, ctx: Ctx): Promise<{ low: number; high: number; currency: string; daysLow: number | null; daysHigh: number | null } | null> {
  if (!process.env.GROQ_API_KEY) return null;
  const system = "You are a construction and home-services cost estimator. Give a realistic PRELIMINARY price range for the whole job, as a local contractor in the stated place would typically charge for complete, installed work, in that place's local currency. " +
    'Reply with ONLY JSON: {"low":number,"high":number,"currency":"ISO 4217 code","days_low":number,"days_high":number}. low and high are totals for the whole job and high must be at most 3 times low. days_* are working days of work once started. ' +
    'If the request is too vague or is not a priceable job, reply {"low":0,"high":0,"currency":"USD","days_low":0,"days_high":0}.';
  const user = `Job: ${job}\nSize: ${size ?? "not given"}\nMaterials: ${materials || "not given"}\nDetails: ${notes || "none"}\nCountry: ${ctx.country || "unknown"}\nLocation: ${ctx.location || "unknown"}`;
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-oss-20b", temperature: 0.2, max_tokens: 600, reasoning_effort: "low", messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const text: string = (await res.json())?.choices?.[0]?.message?.content || "";
    const j = JSON.parse(text.match(/\{[\s\S]*\}/)?.[0] || "null");
    const low = Number(j?.low), high = Number(j?.high), currency = validCurrency(j?.currency);
    if (!currency || !Number.isFinite(low) || !Number.isFinite(high) || low <= 0 || high <= low || high > low * 3.2) return null;
    const dl = Math.round(Number(j.days_low)), dh = Math.round(Number(j.days_high));
    return { low, high, currency, daysLow: dl > 0 && dl <= 365 ? dl : null, daysHigh: dh >= dl && dh <= 365 ? dh : null };
  } catch { return null; }
}

function roundNice(n: number): number {
  const step = n >= 100000 ? 1000 : n >= 10000 ? 500 : n >= 1000 ? 50 : n >= 100 ? 10 : 1;
  return Math.max(step, Math.round(n / step) * step);
}

export async function createEstimate(p: EstimateInput): Promise<EstimateResult> {
  const job = String(p.job_type || "").trim().slice(0, 120);
  if (job.length < 3) return skip("need_details", "Ask what kind of job it is, then try again.");
  const gate = await gateAutomation(p.user_id, EST_KEY);
  if (!gate.ok) return skip(gate.skipped);

  const callId = p.call_id ? String(p.call_id).slice(0, 120) : null;
  if (callId) {
    const { data: dup } = await supabaseAdmin.from("estimates").select("id, low, high, status").eq("user_id", p.user_id).eq("call_id", callId).ilike("job_type", job).maybeSingle();
    if (dup) return { ok: true, id: dup.id, priced: dup.status === "estimated", low: dup.low ?? undefined, high: dup.high ?? undefined, duplicate: true, say: "Say the estimate has already been prepared." };
  }

  const ctx = await businessContext(p.user_id);
  const size = p.dimensions != null && Number(p.dimensions) > 0 ? Number(p.dimensions) : null;
  const materials = p.materials ? String(p.materials).trim().slice(0, 200) : null;
  const notes = p.notes ? String(p.notes).trim().slice(0, 500) : null;
  const market = findMarket(job);

  let basis: Basis | null = null;
  let low = 0, high = 0, currency = "USD", daysLow: number | null = market?.daysLow ?? null, daysHigh: number | null = market?.daysHigh ?? null;

  // 1. The business's own price for this job.
  const listed = findListed(ctx.services, job);
  if (listed) {
    const r = priceFromList(listed.price);
    ({ low, high } = r); basis = "price_list";
    const { data: inv } = await supabaseAdmin.from("invoice_settings").select("currency").eq("user_id", p.user_id).maybeSingle();
    currency = validCurrency(inv?.currency) || "USD";
  }
  // 2. Market table, US businesses only (the table is in US dollars).
  if (!basis && market && ctx.country === "US") {
    const r = priceFromMarket(market, size, materials);
    if (!r) return skip("need_details", `Ask roughly how big the job is, in ${UNIT_WORD[market.unit]}; a rough guess is fine. Then try again.`);
    ({ low, high } = r); basis = "market_table"; currency = "USD";
  }
  // 3. Bounded model estimate for everything else.
  if (!basis) {
    const r = await aiBallpark(job, size, materials, notes, ctx);
    if (r) { low = roundNice(r.low); high = roundNice(r.high); currency = r.currency; daysLow = r.daysLow; daysHigh = r.daysHigh; basis = "ai_ballpark"; }
  }

  const priced = basis !== null;
  if (priced && !(await hasCredits(p.user_id, gate.catalog.credit_cost))) return skip("no_credits");

  const phone = p.phone ? normalizePhone(p.phone) : null;
  const email = p.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email.trim()) ? p.email.trim().toLowerCase() : null;
  const { data: row, error } = await supabaseAdmin.from("estimates").insert({
    user_id: p.user_id, call_id: callId, name: p.name ? String(p.name).trim().slice(0, 120) : null, phone, email, job_type: job,
    dimensions: size, materials, notes, low: priced ? low : null, high: priced ? high : null, currency, basis,
    days_low: priced ? daysLow : null, days_high: priced ? daysHigh : null, status: priced ? "estimated" : "needs_quote", source: p.source,
  }).select("id, public_token").single();
  if (error || !row) return skip(error?.code === "23505" ? "already_logged" : "save_failed");

  const { data: s } = await supabaseAdmin.from("estimate_settings").select("*").eq("user_id", p.user_id).maybeSingle();
  const business = (await businessName(p.user_id)) || "The team";
  const who = [p.name, phone].filter(Boolean).join(" ") || "a caller";

  if (!priced) {
    await notifyOwner(p.user_id, s, {
      sms: `${business}: ${who} asked for a quote on "${job}". I couldn't price it automatically, please follow up.`,
      subject: `Quote needed: ${job}`, body: `${who}\n${email || ""}\n\nJob: ${job}\nSize: ${size ?? "not given"}\nMaterials: ${materials || "not given"}\n${notes || ""}\n\nThis job couldn't be priced automatically, so the caller was told the team will quote.`,
    });
    return { ok: true, id: row.id, priced: false, say: "Say the team will prepare a proper quote for this job and get back to them. Do not mention or guess any price." };
  }

  await chargeRun(p.user_id, gate.catalog.id, EST_KEY, `estimate:${row.id}`, { source: p.source, basis });
  const range = `${money(low, currency)} to ${money(high, currency)}`;
  const time = durationText(daysLow, daysHigh);
  let texted = false;
  if (phone && s?.text_customer !== false) {
    const r = await sendFromAccount({ userId: p.user_id, to: phone, body: `${business}: your preliminary estimate for ${job} is ${range}${time ? `, typically ${time} of work` : ""}. Details: ${APP_URL()}/estimate/${row.public_token}` });
    if (r.ok) { texted = true; await supabaseAdmin.from("estimates").update({ texted_at: new Date().toISOString() }).eq("id", row.id); }
  }
  await notifyOwner(p.user_id, s, {
    sms: `${business}: estimate for ${who}: ${job}, ${range} (${BASIS_LABEL[basis!]}).`,
    subject: `New estimate: ${job} (${range})`,
    body: `${who}\n${email || ""}\n\nJob: ${job}\nSize: ${size ?? "not given"}\nMaterials: ${materials || "not given"}\nRange given: ${range}${time ? `\nTypical time: ${time}` : ""}\nBased on: ${BASIS_LABEL[basis!]}${basis !== "price_list" ? ". This is a market-based ballpark, not your own prices. Add your prices in Agent Config to make estimates match them." : ""}\n${texted ? "The customer was texted the estimate." : "The customer was not texted."}`,
  }, { sms: false });

  return {
    ok: true, id: row.id, priced: true, low, high,
    say: `Tell the caller the preliminary range for ${job} is ${range}${time ? `, and the work typically takes ${time} once it starts` : ""}. Say it is an estimate only and the final price is confirmed after the team looks at the job.${texted ? " Say you are texting them the details." : " Offer to have the team follow up with the details."}`,
  };
}
