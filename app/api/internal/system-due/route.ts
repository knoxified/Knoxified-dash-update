import { NextResponse } from "next/server";
import { runDuePulsePay } from "@/lib/pulsepay-core";
import { runDueStock } from "@/lib/stocksentinel-core";
import { runDueInsights } from "@/lib/insights-core";
import { refreshAllReadiness } from "@/lib/readiness";

export const dynamic = "force-dynamic";

async function sha256Hex(input: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Kicked once an hour by the voice agent's cron. Each job is independent, so one failing never stops the others.
export async function POST(req: Request) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const given = req.headers.get("x-cron-token") || "";
  if (!key || given !== (await sha256Hex(`${key}:systemdue`))) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const out: Record<string, unknown> = {};
  for (const [name, job] of [["pulsepay", runDuePulsePay], ["stock", runDueStock], ["insights", runDueInsights], ["readiness", refreshAllReadiness]] as const) {
    try { out[name] = await job(); } catch (err) { console.error(`system-due ${name} failed:`, err); out[name] = { error: true }; }
  }
  return NextResponse.json({ ok: true, ...out });
}
