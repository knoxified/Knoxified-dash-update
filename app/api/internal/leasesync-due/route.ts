import { NextResponse } from "next/server";
import { runDueLeases } from "@/lib/leasesync-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Kicked by the voice agent's cron, once an hour.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:leasesync`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    return NextResponse.json({ ok: true, ...(await runDueLeases()) });
  } catch (err) {
    console.error("leasesync-due error:", err);
    return NextResponse.json({ ok: false });
  }
}
