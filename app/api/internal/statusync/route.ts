import { NextResponse } from "next/server";
import { lookupStatus } from "@/lib/statusync-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent registry (service binding) when a caller asks where their job or delivery is.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:statusync`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const b = await req.json();
    return NextResponse.json(await lookupStatus({ user_id: String(b.user_id || ""), phone: b.phone ? String(b.phone) : null }));
  } catch (err) {
    console.error("statusync internal error:", err);
    return NextResponse.json({ ok: false, skipped: "error" });
  }
}
