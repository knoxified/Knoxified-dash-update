import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { checkCredits } from "@/lib/automation-billing";
import { findCatalog } from "@/lib/reminderbot-core";

// SHA-256 of the exact text the signer sees. Stored when the document is sent and checked again at signing.
export async function docHash(title: string, body: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${title}\n${body}`));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

export type SignGate = { ok: true; cat: { id: string; credit_cost: number } } | { ok: false; error: string };

// Can this user send a document for signature right now? (paid, SignSync on, credits left)
export async function signsyncGate(userId: string): Promise<SignGate> {
  const cat = await findCatalog("signsync");
  if (!cat) return { ok: false, error: "SignSync isn't set up yet." };
  if (!(await isPaidUser(userId))) return { ok: false, error: "SignSync is available on paid plans." };
  const { data: ua } = await supabaseAdmin.from("user_automations").select("is_enabled").eq("user_id", userId).eq("automation_id", cat.id).maybeSingle();
  if (!ua?.is_enabled) return { ok: false, error: "Turn on SignSync in Automations to request signatures." };
  const credits = await checkCredits(userId, cat.credit_cost);
  if (!credits.ok) return credits;
  return { ok: true, cat };
}
