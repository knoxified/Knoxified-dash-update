import { NextResponse } from "next/server";
import { logMaintenance } from "@/lib/maintainbot-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent registry (service binding) in the middle of a call.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:maintainbot`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const b = await req.json();
    const out = await logMaintenance({
      user_id: String(b.user_id || ""), call_id: b.call_id ? String(b.call_id) : null, property: b.property ? String(b.property) : null,
      name: b.name ? String(b.name) : null, phone: b.phone ? String(b.phone) : null, issue: String(b.issue || ""),
      urgency: b.urgency ? String(b.urgency) : null, access_ok: typeof b.access_ok === "boolean" ? b.access_ok : null, source: "voice",
    });
    return NextResponse.json(out);
  } catch (err) {
    console.error("maintainbot internal error:", err);
    return NextResponse.json({ ok: false, skipped: "error" });
  }
}
