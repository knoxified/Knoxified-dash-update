import { NextResponse } from "next/server";
import { lookupStock } from "@/lib/stocksentinel-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent registry when a caller asks whether something is in stock.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:stock`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const b = await req.json();
    return NextResponse.json(await lookupStock({ user_id: String(b.user_id || ""), item: b.item ? String(b.item) : null }));
  } catch (err) {
    console.error("stock internal error:", err);
    return NextResponse.json({ ok: false, skipped: "error" });
  }
}
