import { NextResponse } from "next/server";
import { captureCase } from "@/lib/casesync-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent (service binding) in the middle of a call.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:casesync`))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const b = await req.json();
    const out = await captureCase({
      user_id: String(b.user_id || ""),
      call_id: b.call_id ? String(b.call_id) : null,
      name: b.name ? String(b.name) : null,
      phone: b.phone ? String(b.phone) : null,
      email: b.email ? String(b.email) : null,
      case_type: b.case_type ? String(b.case_type) : null,
      summary: String(b.summary || ""),
      incident_date: b.incident_date ? String(b.incident_date) : null,
      urgency: b.urgency ? String(b.urgency) : null,
      source: "voice",
    });
    return NextResponse.json(out);
  } catch (err) {
    console.error("casesync internal error:", err);
    return NextResponse.json({ ok: false, skipped: "error" });
  }
}
