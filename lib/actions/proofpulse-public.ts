"use server";

import { supabaseAdmin } from "@/lib/supabase/server";
import { alertOwner } from "@/lib/proofpulse-core";
import { LOW_RATING_MAX } from "@/lib/proofpulse";

// Public (token-based) actions behind the /r/[token] page. The token is the only credential.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function load(token: string) {
  if (!UUID_RE.test(token)) return null;
  const { data } = await supabaseAdmin.from("proofpulse_requests").select("id, user_id, name, phone, email, rating, feedback").eq("public_token", token).maybeSingle();
  return data;
}
async function bizName(userId: string): Promise<string> {
  const { data } = await supabaseAdmin.from("agent_configs").select("organization_name").eq("user_id", userId).maybeSingle();
  return data?.organization_name || "your business";
}
const contact = (r: any) => [r.name, r.phone, r.email].filter(Boolean).join(" · ") || "no contact details";

export async function submitRating(token: string, rating: number): Promise<{ ok: boolean; low?: boolean }> {
  const r = await load(token);
  const n = Math.round(Number(rating));
  if (!r || !(n >= 1 && n <= 5)) return { ok: false };
  const first = r.rating == null;
  await supabaseAdmin.from("proofpulse_requests").update({ rating: n, rated_at: new Date().toISOString(), status: "rated" }).eq("id", r.id);
  const wasLow = r.rating != null && r.rating <= LOW_RATING_MAX;
  if (n <= LOW_RATING_MAX && (first || !wasLow)) {
    await alertOwner(r.user_id, `${n}-star rating from ${r.name || "a customer"}`,
      `A customer just rated ${await bizName(r.user_id)} ${n} out of 5.\n\nCustomer: ${contact(r)}\n\nThey were offered a private box to tell you what went wrong. Any message will show in your ProofPulse board.`);
  }
  return { ok: true, low: n <= LOW_RATING_MAX };
}

export async function submitFeedback(token: string, text: string): Promise<{ ok: boolean }> {
  const r = await load(token);
  const msg = String(text || "").trim().slice(0, 1000);
  if (!r || !msg || r.rating == null || r.rating > LOW_RATING_MAX) return { ok: false };
  await supabaseAdmin.from("proofpulse_requests").update({ feedback: msg, feedback_at: new Date().toISOString() }).eq("id", r.id);
  await alertOwner(r.user_id, `Feedback from ${r.name || "a customer"} (${r.rating} stars)`,
    `${contact(r)} rated ${await bizName(r.user_id)} ${r.rating} out of 5 and wrote:\n\n"${msg}"`);
  return { ok: true };
}

export async function trackPublicClick(token: string, which: string): Promise<void> {
  const r = await load(token);
  if (!r || !["google", "yelp", "trustpilot"].includes(which)) return;
  await supabaseAdmin.from("proofpulse_requests").update({ clicked_public_at: new Date().toISOString(), clicked_which: which }).eq("id", r.id);
}
