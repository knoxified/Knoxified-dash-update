import { NextResponse } from "next/server";
import { runDueReminders, runDueRecalls } from "@/lib/reminderbot-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Kicked by the voice agent's */10 cron. Handles both ReminderBot (24h + 1h reminders) and RecallBot.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:reminderbot`))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const reminders = await runDueReminders();
    const recalls = await runDueRecalls();
    return NextResponse.json({ ok: true, reminders, recalls });
  } catch (err) {
    console.error("reminderbot-due error:", err);
    return NextResponse.json({ ok: false });
  }
}
