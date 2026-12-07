"use server";

import { createClient } from "@/lib/supabase/server";
import { isPaidUser } from "@/lib/plan-access";
import { findCatalog } from "@/lib/reminderbot-core";

export async function getSignSyncData() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Not authenticated");

  const [cat, paid, docsR, sigsR] = await Promise.all([
    findCatalog("signsync"),
    isPaidUser(user.id),
    supabase.from("generated_documents").select("id, title, status, recipient_name, recipient_email, public_token, sent_at, sign_expires_at")
      .eq("user_id", user.id).eq("signature_required", true).order("sent_at", { ascending: false }).limit(200),
    supabase.from("doc_signatures").select("id, document_id, signer_name, signer_email, signed_at, ip_address, doc_hash")
      .eq("user_id", user.id).order("signed_at", { ascending: false }).limit(200),
  ]);
  let enabled = false;
  if (cat?.id) {
    const { data: ua } = await supabase.from("user_automations").select("is_enabled").eq("user_id", user.id).eq("automation_id", cat.id).maybeSingle();
    enabled = !!ua?.is_enabled;
  }
  const docs = (docsR.data ?? []) as any[];
  const sigs = (sigsR.data ?? []) as any[];
  const signedIds = new Set(sigs.map((x) => x.document_id));
  const now = Date.now();
  const open = docs.filter((d) => d.status === "sent" && !signedIds.has(d.id));
  return {
    catalogReady: !!cat, creditCost: cat?.credit_cost ?? 0, enabled, paid,
    stats: {
      signed: sigs.length,
      awaiting: open.filter((d) => !d.sign_expires_at || Date.parse(d.sign_expires_at) >= now).length,
      expired: open.filter((d) => d.sign_expires_at && Date.parse(d.sign_expires_at) < now).length,
    },
    awaiting: open.slice(0, 20),
    signed: sigs.slice(0, 30).map((x) => ({ ...x, token: docs.find((d) => d.id === x.document_id)?.public_token ?? null, title: docs.find((d) => d.id === x.document_id)?.title ?? "Document" })),
  };
}
