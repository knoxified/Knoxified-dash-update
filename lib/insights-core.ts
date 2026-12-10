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
export async function extractInsight(messages: any[]): Promise<Insight | null> {
  if (!process.env.GROQ_API_KEY) return null;
  const text = transcriptText(messages);
  if (text.length < 80) return null;
  const system = "You write short internal memos about phone calls handled by a business's AI receptionist. " +
    'Reply with ONLY JSON: {"summary":"2 to 3 sentences on who called and what they wanted and what happened","decisions":["things that were agreed or confirmed"],"actions":[{"task":"something the BUSINESS TEAM must still do","owner":null,"due":null}],"sentiment":"positive|neutral|negative","urgency":"low|normal|high"}. ' +
    "Only include actions the human team must do, never things the AI agent already did. Maximum 5 decisions and 6 actions. If the call was empty, spam or a hang-up, reply with an empty summary and empty lists. Use only facts in the transcript.";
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

// Hourly. Turns recent call transcripts into memos (MemoMind) and tasks (TaskGen), once per call.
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
      const { data: s } = await supabaseAdmin.from("insight_settings").select("*").eq("user_id", userId).maybeSingle();
      const since = new Date(Date.now() - 36 * 3600000).toISOString();
      const { data: ts } = await supabaseAdmin.from("call_transcripts").select("id, call_id, caller_number, duration_secs, messages, created_at").eq("user_id", userId).gte("created_at", since).gte("duration_secs", 45).order("created_at", { ascending: false }).limit(25);
      if (!ts?.length) continue;
      const { data: have } = await supabaseAdmin.from("call_insights").select("transcript_id").in("transcript_id", ts.map((t: any) => t.id));
      const done = new Set((have || []).map((h: any) => h.transcript_id));
      const todo = (ts as any[]).filter((t) => !done.has(t.id) && Array.isArray(t.messages) && t.messages.length >= 4).slice(0, 6);
      const memoLines: string[] = [];
      let newTasks = 0;

      for (const t of todo) {
        if (!(mm.ok && (await hasCredits(userId, mm.catalog.credit_cost))) && !(tg.ok && (await hasCredits(userId, tg.catalog.credit_cost)))) break;
        const ins = await extractInsight(t.messages);
        if (!ins) continue; // try again next hour
        const { data: row } = await supabaseAdmin.from("call_insights").insert({ user_id: userId, transcript_id: t.id, call_id: t.call_id, caller_number: t.caller_number, summary: ins.summary, decisions: ins.decisions, actions: ins.actions, sentiment: ins.sentiment, urgency: ins.urgency }).select("id").single();
        if (!row || !ins.summary) continue; // empty calls are recorded as processed and never charged
        if (mm.ok) { await chargeRun(userId, mm.catalog.id, "memomind", `memomind:${row.id}`, {}); memos++; }
        if (tg.ok && ins.actions.length) {
          await supabaseAdmin.from("taskgen_tasks").insert(ins.actions.map((a) => ({ user_id: userId, insight_id: row.id, title: a.task, assignee: a.owner, due_text: a.due })));
          await chargeRun(userId, tg.catalog.id, "taskgen", `taskgen:${row.id}`, { tasks: ins.actions.length });
          tasks += ins.actions.length; newTasks += ins.actions.length;
        }
        memoLines.push(`Call from ${t.caller_number || "unknown"} (${new Date(t.created_at).toLocaleString()})${ins.urgency === "high" ? " [URGENT]" : ""}\n${ins.summary}${ins.decisions.length ? `\nDecisions: ${ins.decisions.join("; ")}` : ""}${ins.actions.length ? `\nTo do: ${ins.actions.map((a) => a.task).join("; ")}` : ""}`);
      }
      if (memoLines.length && mm.ok && s?.email_memos !== false) await alertOwner(userId, `Call memos (${memoLines.length})`, memoLines.join("\n\n---\n\n"));
      else if (memoLines.length && !mm.ok && newTasks && s?.email_tasks !== false) await alertOwner(userId, `${newTasks} new task${newTasks === 1 ? "" : "s"} from your calls`, memoLines.join("\n\n---\n\n"));
    } catch (err) { console.error("Insights user failed:", err); }
  }
  return { users: users.length, memos, tasks };
}
