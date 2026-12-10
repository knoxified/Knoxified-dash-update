import { NextResponse } from "next/server";
import { captureIntake } from "@/lib/intake-core";
import { INTAKES, isIntakeKey } from "@/lib/intake";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// One door for ClaimBot, ScreenSync and ReturnBot. Called by the voice agent registry in the middle of a call.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:intake`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const b = await req.json();
    const automation = String(b.automation || "");
    if (!isIntakeKey(automation)) return NextResponse.json({ ok: false, skipped: "bad_input" });
    const fields: Record<string, unknown> = {};
    for (const f of INTAKES[automation].fields) fields[f.key] = b[f.key];
    return NextResponse.json(await captureIntake({
      automation, user_id: String(b.user_id || ""), call_id: b.call_id ? String(b.call_id) : null, name: b.name ? String(b.name) : null,
      phone: b.phone ? String(b.phone) : null, email: b.email ? String(b.email) : null, summary: String(b.summary || ""), fields, source: "voice",
    }));
  } catch (err) {
    console.error("intake internal error:", err);
    return NextResponse.json({ ok: false, skipped: "error" });
  }
}
