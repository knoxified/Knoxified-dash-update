import { NextResponse } from "next/server";
import { handlePostCallSms } from "@/lib/post-call-sms";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent (service binding) right after a call ends.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:post-call-sms`))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const b = await req.json();
    const out = await handlePostCallSms({
      user_id: String(b.user_id || ""), call_id: String(b.call_id || ""), caller_number: String(b.caller_number || ""),
      outcome: String(b.outcome || ""), follow_up: !!b.follow_up, name: b.name ? String(b.name).slice(0, 100) : null,
    });
    return NextResponse.json(out);
  } catch (err) {
    console.error("post-call-sms error:", err);
    return NextResponse.json({ sent: false, skipped: "error" });
  }
}
