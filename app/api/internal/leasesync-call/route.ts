import { NextResponse } from "next/server";
import { leaseCall } from "@/lib/leasesync-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent when a tenant phones about their lease.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:leasesync-call`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const b = await req.json();
    const str = (v: unknown) => (v ? String(v) : null);
    return NextResponse.json(await leaseCall({ user_id: String(b.user_id || ""), caller_number: str(b.caller_number), intent: str(b.intent) }));
  } catch (err) {
    console.error("leasesync-call route error:", err);
    return NextResponse.json({ ok: false, skipped: "error" });
  }
}
