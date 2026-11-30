import { NextResponse } from "next/server";
import { planRoute } from "@/lib/routemaster-core";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Called by the voice agent (service binding) in the middle of a call.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:routemaster`))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }
  try {
    const b = await req.json();
    const out = await planRoute({
      user_id: String(b.user_id || ""),
      call_id: b.call_id ? String(b.call_id).slice(0, 120) : null,
      start_address: b.start_address ? String(b.start_address).slice(0, 200) : null,
      stops: Array.isArray(b.stops) ? b.stops.slice(0, 12).map((s: unknown) => String(s).slice(0, 200)) : [],
      return_to_start: !!b.return_to_start,
      priority: b.priority ? String(b.priority) : undefined,
      source: "voice",
    });
    // The link is for the business's dashboard history; the agent never reads it aloud.
    return NextResponse.json(out);
  } catch (err) {
    console.error("routemaster internal error:", err);
    return NextResponse.json({ ok: false, error: "error", message: "Something went wrong." });
  }
}
