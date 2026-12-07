"use server";

import { headers } from "next/headers";
import { supabaseAdmin } from "@/lib/supabase/server";
import { callAuth } from "@/lib/auth-service";
import { connectedMailProvider, alertOwner } from "@/lib/proofpulse-core";
import { docHash } from "@/lib/signsync-core";
import { SIGN_CONSENT } from "@/lib/signsync";

// Public (token-based) signing behind /doc/[token]. The unguessable token is the only credential,
// the same way the document page itself works.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Result = { ok: true } | { ok: false; error: string };

export async function signDocument(token: string, typedName: string, consent: boolean): Promise<Result> {
  if (!UUID_RE.test(token)) return { ok: false, error: "This link isn't valid." };
  const name = String(typedName || "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (name.length < 2) return { ok: false, error: "Type your full name to sign." };
  if (consent !== true) return { ok: false, error: "Tick the box to confirm you agree to sign electronically." };

  const { data: doc } = await supabaseAdmin.from("generated_documents")
    .select("id, user_id, title, body, status, recipient_email, signature_required, doc_hash, sign_expires_at")
    .eq("public_token", token).maybeSingle();
  if (!doc || doc.status === "draft") return { ok: false, error: "This document isn't available." };
  if (doc.status === "void") return { ok: false, error: "The sender has withdrawn this document." };
  if (!doc.signature_required || !doc.doc_hash) return { ok: false, error: "This document doesn't need a signature." };
  if (doc.sign_expires_at && Date.parse(doc.sign_expires_at) < Date.now()) return { ok: false, error: "This signing link has expired. Ask the sender for a new one." };

  // The text must still be exactly what was sent.
  const now = await docHash(doc.title, doc.body);
  if (now !== doc.doc_hash) return { ok: false, error: "This document was changed after it was sent, so it can't be signed. Ask the sender for a new copy." };

  const h = await headers();
  const ip = (h.get("cf-connecting-ip") || (h.get("x-forwarded-for") || "").split(",")[0] || "").trim().slice(0, 64) || null;
  const ua = (h.get("user-agent") || "").slice(0, 300) || null;

  const { error } = await supabaseAdmin.from("doc_signatures").insert({
    document_id: doc.id, user_id: doc.user_id, signer_name: name, signer_email: doc.recipient_email || null,
    ip_address: ip, user_agent: ua, doc_hash: now, consent_text: SIGN_CONSENT,
  });
  if (error) return { ok: false, error: error.code === "23505" ? "This document has already been signed." : "We couldn't record your signature. Please try again." };

  // Best-effort emails: a copy for the signer, and an alert for the owner. Neither blocks the signature.
  try {
    const appUrl = process.env.APP_URL || "https://dashboard.knoxified.org";
    const link = `${appUrl}/doc/${token}`;
    await alertOwner(doc.user_id, `${name} signed "${doc.title}"`,
      `${name}${doc.recipient_email ? ` (${doc.recipient_email})` : ""} has signed "${doc.title}".\n\nYou can view the signed document and its certificate here:\n${link}\n\nThe signature details (time, IP address and document fingerprint) are on your SignSync board.`);
    const provider = await connectedMailProvider(doc.user_id);
    if (provider && doc.recipient_email) {
      await callAuth("/auth/mail/send", {
        userId: doc.user_id, provider, to: doc.recipient_email, subject: `You signed: ${doc.title}`,
        body: `Hi ${name.split(" ")[0]},\n\nThis confirms you signed "${doc.title}". You can open and print your signed copy any time here:\n${link}\n\nThank you.`,
      });
    }
  } catch (e) {
    console.error("SignSync notifications failed:", e);
  }
  return { ok: true };
}
