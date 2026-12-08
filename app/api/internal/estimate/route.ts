import { NextResponse } from "next/server";
import { createEstimate } from "@/lib/estimate-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent registry (service binding) in the middle of a call.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:estimate`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const b = await req.json();
    const dims = Number(b.dimensions);
    const out = await createEstimate({
      user_id: String(b.user_id || ""), call_id: b.call_id ? String(b.call_id) : null, name: b.name ? String(b.name) : null,
      phone: b.phone ? String(b.phone) : null, email: b.email ? String(b.email) : null, job_type: String(b.job_type || ""),
      dimensions: Number.isFinite(dims) && dims > 0 ? dims : null, materials: b.materials ? String(b.materials) : null,
      notes: b.notes ? String(b.notes) : null, source: "voice",
    });
    return NextResponse.json(out);
  } catch (err) {
    console.error("estimate internal error:", err);
    return NextResponse.json({ ok: false, skipped: "error" });
  }
}
