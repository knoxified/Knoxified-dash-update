import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { alertOwner } from "@/lib/proofpulse-core";
import { chargeRun, gateAutomation, hasCredits } from "@/lib/system-automation";

type Insight = { summary: string; decisions: string[]; actions: { task: string; owner: string | null; due: string | null }[]; sentiment: string; urgency: string };

function transcriptText(messages: any[]): string {
  return messages.map((m) => {
    const who = m?.role === "assistant" ? "Agent" : "Caller";
    const text = String(m?.content ?? m?.text ?? "").trim();
    return text ? `${who}: ${text}` : "";
  }).filter(Boolean).join("\n").slice(0, 7000);
}

// One bounded model call per call transcript. Anything malformed is dropped, never guessed.
export async function extractInsight(messages: any[], systemType?: string | null): Promise<Insight | null> {
  if (!process.env.GROQ_API_KEY) return null;
  const text = transcriptText(messages);
  if (text.length < 80) return null;
  const system = "You write short internal memos about phone calls handled by a business's AI receptionist. " +
    'Reply with ONLY JSON: {"summary":"2 to 3 sentences on who called and what they wanted and what happened","decisions":["things that were agreed or confirmed"],"actions":[{"task":"something the BUSINESS TEAM must still do","owner":null,"due":null}],"sentiment":"positive|neutral|negative","urgency":"low|normal|high"}. ' +
    "Only include actions the human team must do, never things the AI agent already did. Maximum 5 decisions and 6 actions. If the call was empty, spam or a hang-up, reply with an empty summary and empty lists. Use only facts in the transcript." +
    (systemType === "recruitment" ? " This business is a recruiter: in the summary name the candidate or client, the role discussed, their experience or requirements, and the agreed next step." : systemType === "corporate" ? " This is a company front desk: in the summary say who called, who they wanted, and what needs to happen next." : "");
  try {
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST", headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai/gpt-oss-20b", temperature: 0.1, max_tokens: 700, reasoning_effort: "low", messages: [{ role: "system", content: system }, { role: "user", content: text }] }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) return null;
    const out: string = (await res.json())?.choices?.[0]?.message?.content || "";
    const j = JSON.parse(out.match(/\{[\s\S]*\}/)?.[0] || "null");
    if (!j) return null;
    const list = (a: any, n: number) => (Array.isArray(a) ? a : []).map((x) => String(x).trim().slice(0, 200)).filter(Boolean).slice(0, n);
    const actions = (Array.isArray(j.actions) ? j.actions : []).map((a: any) => ({ task: String(a?.task || "").trim().slice(0, 200), owner: a?.owner ? String(a.owner).slice(0, 60) : null, due: a?.due ? String(a.due).slice(0, 60) : null })).filter((a: any) => a.task).slice(0, 6);
    return {
      summary: String(j.summary || "").trim().slice(0, 600), decisions: list(j.decisions, 5), actions,
      sentiment: ["positive", "neutral", "negative"].includes(j.sentiment) ? j.sentiment : "neutral", urgency: ["low", "normal", "high"].includes(j.urgency) ? j.urgency : "normal",
    };
  } catch { return null; }
}

type Gate = Awaited<ReturnType<typeof gateAutomation>>;
const normTitle = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();

// One transcript -> memo + tasks, once. Used by the call-end hook and by the hourly safety net.
async function processTranscript(userId: string, mm: Gate, tg: Gate, systemType: string | null, t: any): Promise<{ done: boolean; memoLine?: string; newTasks: number; memo: boolean }> {
  if (!(mm.ok && (await hasCredits(userId, mm.catalog.credit_cost))) && !(tg.ok && (await hasCredits(userId, tg.catalog.credit_cost)))) return { done: false, newTasks: 0, memo: false };
  const ins = await extractInsight(t.messages, systemType);
  if (!ins) return { done: false, newTasks: 0, memo: false }; // try again later
  const { data: row, error } = await supabaseAdmin.from("call_insights").insert({ user_id: userId, transcript_id: t.id, call_id: t.call_id, caller_number: t.caller_number, summary: ins.summary, decisions: ins.decisions, actions: ins.actions, sentiment: ins.sentiment, urgency: ins.urgency }).select("id").single();
  if (error || !row) return { done: true, newTasks: 0, memo: false }; // another run got there first
  if (!ins.summary) return { done: true, newTasks: 0, memo: false }; // empty calls are recorded as processed and never charged
  let memo = false, newTasks = 0;
  if (mm.ok) { await chargeRun(userId, mm.catalog.id, "memomind", `memomind:${row.id}`, {}); memo = true; }
  if (tg.ok && ins.actions.length) {
    // Skip anything the agent already turned into a task during the call itself.
    const { data: already } = await supabaseAdmin.from("taskgen_tasks").select("title").eq("user_id", userId).eq("call_id", t.call_id);
    const have = (already || []).map((a: any) => normTitle(a.title));
    const fresh = ins.actions.filter((a) => { const n = normTitle(a.task); return !have.some((h: string) => h === n || h.includes(n) || n.includes(h)); });
    if (fresh.length) {
      await supabaseAdmin.from("taskgen_tasks").insert(fresh.map((a) => ({ user_id: userId, insight_id: row.id, call_id: t.call_id, title: a.task, assignee: a.owner, due_text: a.due })));
      await chargeRun(userId, tg.catalog.id, "taskgen", `taskgen:${row.id}`, { tasks: fresh.length });
      newTasks = fresh.length;
    }
  }
  const memoLine = `Call from ${t.caller_number || "unknown"} (${new Date(t.created_at).toLocaleString()})${ins.urgency === "high" ? " [URGENT]" : ""}\n${ins.summary}${ins.decisions.length ? `\nDecisions: ${ins.decisions.join("; ")}` : ""}${ins.actions.length ? `\nTo do: ${ins.actions.map((a) => a.task).join("; ")}` : ""}`;
  return { done: true, memoLine, newTasks, memo };
}

async function emailMemos(userId: string, mm: Gate, memoLines: string[], newTasks: number, settings: any, single: boolean) {
  if (!memoLines.length) return;
  if (mm.ok && settings?.email_memos !== false) await alertOwner(userId, single ? "Call memo" : `Call memos (${memoLines.length})`, memoLines.join("\n\n---\n\n"));
  else if (!mm.ok && newTasks && settings?.email_tasks !== false) await alertOwner(userId, `${newTasks} new task${newTasks === 1 ? "" : "s"} from your calls`, memoLines.join("\n\n---\n\n"));
}

// The voice agent tells us a call just ended: make its memo and tasks now instead of waiting for the hourly sweep.
export async function processCallNow(userId: string, callId: string): Promise<{ ok: boolean; skipped?: string }> {
  const [mm, tg] = await Promise.all([gateAutomation(userId, "memomind"), gateAutomation(userId, "taskgen")]);
  if (!mm.ok && !tg.ok) return { ok: false, skipped: "automation_off" };
  const { data: t } = await supabaseAdmin.from("call_transcripts").select("id, call_id, caller_number, duration_secs, messages, created_at").eq("user_id", userId).eq("call_id", callId).maybeSingle();
  if (!t || (t.duration_secs ?? 0) < 45 || !Array.isArray(t.messages) || t.messages.length < 4) return { ok: false, skipped: "too_short" };
  const { data: have } = await supabaseAdmin.from("call_insights").select("id").eq("transcript_id", t.id).maybeSingle();
  if (have) return { ok: true, skipped: "already_done" };
  const [{ data: s }, { data: cfg }] = await Promise.all([supabaseAdmin.from("insight_settings").select("*").eq("user_id", userId).maybeSingle(), supabaseAdmin.from("agent_configs").select("system_type").eq("user_id", userId).maybeSingle()]);
  const r = await processTranscript(userId, mm, tg, cfg?.system_type ?? null, t);
  if (r.memoLine) await emailMemos(userId, mm, [r.memoLine], r.newTasks, s, true);
  return { ok: r.done };
}

// A caller (or staff member) asks the agent to arrange a follow-up. Created during the call, so nothing waits for the hourly sweep.
export async function addTaskFromCall(p: { user_id: string; call_id?: string | null; title: string; assignee?: string | null; due?: string | null }): Promise<{ ok: true; say: string } | { ok: false; skipped: string; say?: string }> {
  const gate = await gateAutomation(p.user_id, "taskgen");
  if (!gate.ok) return { ok: false, skipped: gate.skipped };
  const title = String(p.title || "").trim().slice(0, 200);
  if (title.length < 4) return { ok: false, skipped: "need_details", say: "Ask what exactly needs to be done, then try again." };
  if (!(await hasCredits(p.user_id, gate.catalog.credit_cost))) return { ok: false, skipped: "no_credits" };
  const callId = p.call_id ? String(p.call_id).slice(0, 120) : null;
  const { data: row, error } = await supabaseAdmin.from("taskgen_tasks").insert({ user_id: p.user_id, call_id: callId, title, assignee: p.assignee ? String(p.assignee).slice(0, 60) : null, due_text: p.due ? String(p.due).slice(0, 60) : null }).select("id").single();
  if (error?.code === "23505") return { ok: true, say: "Say that task is already noted for the team." };
  if (error || !row) return { ok: false, skipped: "save_failed" };
  await chargeRun(p.user_id, gate.catalog.id, "taskgen", `taskgen:${row.id}`, { source: "call" });
  await alertOwner(p.user_id, `New task from a call: ${title.slice(0, 60)}`, `${title}${p.assignee ? `\nFor: ${p.assignee}` : ""}${p.due ? `\nDue: ${p.due}` : ""}\n\nAdded by your agent during a call. It is on your TaskGen list.`);
  return { ok: true, say: `Tell the caller the task is noted for the team${p.assignee ? ` (for ${p.assignee})` : ""}${p.due ? `, due ${p.due}` : ""}. Do not promise it will be done by a specific time.` };
}

// Hourly safety net: catches any call whose end-of-call hook did not run. Same pipeline, once per call.
export async function runDueInsights(): Promise<{ users: number; memos: number; tasks: number }> {
  let memos = 0, tasks = 0;
  const { data: cats } = await supabaseAdmin.from("automation_catalog").select("id, key").in("key", ["memomind", "taskgen"]).eq("is_active", true);
  if (!cats?.length) return { users: 0, memos, tasks };
  const { data: on } = await supabaseAdmin.from("user_automations").select("user_id").in("automation_id", cats.map((c: any) => c.id)).eq("is_enabled", true).limit(500);
  const users = Array.from(new Set((on || []).map((r: any) => r.user_id as string)));

  for (const userId of users) {
    try {
      const [mm, tg] = await Promise.all([gateAutomation(userId, "memomind"), gateAutomation(userId, "taskgen")]);
      if (!mm.ok && !tg.ok) continue;
      const [{ data: s }, { data: cfg }] = await Promise.all([supabaseAdmin.from("insight_settings").select("*").eq("user_id", userId).maybeSingle(), supabaseAdmin.from("agent_configs").select("system_type").eq("user_id", userId).maybeSingle()]);
      const since = new Date(Date.now() - 36 * 3600000).toISOString();
      const { data: ts } = await supabaseAdmin.from("call_transcripts").select("id, call_id, caller_number, duration_secs, messages, created_at").eq("user_id", userId).gte("created_at", since).gte("duration_secs", 45).order("created_at", { ascending: false }).limit(25);
      if (!ts?.length) continue;
      const { data: have } = await supabaseAdmin.from("call_insights").select("transcript_id").in("transcript_id", ts.map((t: any) => t.id));
      const done = new Set((have || []).map((h: any) => h.transcript_id));
      const todo = (ts as any[]).filter((t) => !done.has(t.id) && Array.isArray(t.messages) && t.messages.length >= 4).slice(0, 6);
      const memoLines: string[] = [];
      let newTasks = 0;
      for (const t of todo) {
        const r = await processTranscript(userId, mm, tg, cfg?.system_type ?? null, t);
        if (!r.done) { if (!r.memoLine) continue; }
        if (r.memoLine) memoLines.push(r.memoLine);
        if (r.memo) memos++;
        newTasks += r.newTasks; tasks += r.newTasks;
      }
      await emailMemos(userId, mm, memoLines, newTasks, s, false);
    } catch (err) { console.error("Insights user failed:", err); }
  }
  return { users: users.length, memos, tasks };
}
