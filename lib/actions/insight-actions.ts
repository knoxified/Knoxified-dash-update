"use server";

import { createClient, supabaseAdmin } from "@/lib/supabase/server";
import { gateInfo } from "@/lib/gate-info";

async function requireUser() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");
  return { supabase, user };
}
type Result = { ok: true } | { ok: false; error: string };

export async function getMemoMindData() {
  const { supabase, user } = await requireUser();
  const [gate, sR, iR] = await Promise.all([
    gateInfo(supabase, user.id, "memomind"),
    supabase.from("insight_settings").select("*").eq("user_id", user.id).maybeSingle(),
    supabase.from("call_insights").select("id, caller_number, summary, decisions, actions, sentiment, urgency, created_at").eq("user_id", user.id).neq("summary", "").order("created_at", { ascending: false }).limit(40),
  ]);
  return { ...gate, settings: sR.data ?? null, memos: (iR.data ?? []) as any[] };
}

export async function getTaskGenData() {
  const { supabase, user } = await requireUser();
  const [gate, tR] = await Promise.all([
    gateInfo(supabase, user.id, "taskgen"),
    supabase.from("taskgen_tasks").select("id, title, assignee, due_text, status, source, created_at, done_at").eq("user_id", user.id).order("created_at", { ascending: false }).limit(200),
  ]);
  const tasks = (tR.data ?? []) as any[];
  return { ...gate, open: tasks.filter((t) => t.status === "open"), done: tasks.filter((t) => t.status === "done").slice(0, 15) };
}

export async function saveInsightSettings(i: { email_memos: boolean; email_tasks: boolean }): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("insight_settings").upsert({ user_id: user.id, email_memos: !!i.email_memos, email_tasks: !!i.email_tasks, updated_at: new Date().toISOString() }, { onConflict: "user_id" });
  return error ? { ok: false, error: "Couldn't save." } : { ok: true };
}

export async function setTaskDone(id: string, done: boolean): Promise<Result> {
  const { user } = await requireUser();
  const { error } = await supabaseAdmin.from("taskgen_tasks").update({ status: done ? "done" : "open", done_at: done ? new Date().toISOString() : null }).eq("id", id).eq("user_id", user.id);
  return error ? { ok: false, error: "Couldn't update." } : { ok: true };
}

export async function addTask(title: string): Promise<Result> {
  const { user } = await requireUser();
  if (title.trim().length < 3) return { ok: false, error: "Write what needs doing." };
  const { error } = await supabaseAdmin.from("taskgen_tasks").insert({ user_id: user.id, title: title.trim().slice(0, 200), source: "manual" });
  return error ? { ok: false, error: "Couldn't add the task." } : { ok: true };
}
