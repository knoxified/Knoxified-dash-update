import { NextResponse } from "next/server";
import { processCallNow } from "@/lib/insights-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent right after a call transcript is saved.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:callended`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const b = await req.json();
    const str = (v: unknown) => (v ? String(v) : null);
    return NextResponse.json(await processCallNow(String(b.user_id || ""), String(b.call_id || "")));
  } catch (err) {
    console.error("callended route error:", err);
    return NextResponse.json({ ok: false, skipped: "error" });
  }
}
