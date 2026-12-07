import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/server";
import PrintButton from "@/app/invoice/[token]/PrintButton";
import SignBox from "./SignBox";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Document", robots: { index: false, follow: false } };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PublicDocumentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!UUID_RE.test(token)) notFound();

  const { data: doc } = await supabaseAdmin
    .from("generated_documents")
    .select("id, user_id, title, body, status, sent_at, viewed_at, recipient_name, signature_required, doc_hash, sign_expires_at")
    .eq("public_token", token)
    .maybeSingle();
  if (!doc || doc.status === "draft") notFound();

  const { data: biz } = await supabaseAdmin.from("invoice_settings").select("business_name").eq("user_id", doc.user_id).maybeSingle();

  if (!doc.viewed_at && doc.status === "sent") {
    await supabaseAdmin.from("generated_documents").update({ viewed_at: new Date().toISOString() }).eq("id", doc.id).is("viewed_at", null);
  }

  const { data: sig } = doc.signature_required
    ? await supabaseAdmin.from("doc_signatures").select("signer_name, signed_at, doc_hash").eq("document_id", doc.id).maybeSingle()
    : { data: null };
  const expired = !!doc.sign_expires_at && Date.parse(doc.sign_expires_at) < Date.now();

  const blocks = String(doc.body).split(/\r?\n/);

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 text-slate-900 print:bg-white print:p-0">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex justify-end print:hidden"><PrintButton /></div>
        <div className="rounded-xl bg-white p-6 shadow-sm sm:p-10 print:rounded-none print:shadow-none">
          {biz?.business_name && <p className="mb-6 text-sm text-slate-500">{biz.business_name}</p>}
          {doc.status === "void" && (
            <p className="mb-6 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">This document has been withdrawn by the sender.</p>
          )}
          {blocks.map((line, i) => {
            if (line.startsWith("## ")) return <h3 key={i} className="mt-6 mb-1 text-base font-semibold">{line.slice(3)}</h3>;
            if (line.startsWith("# ")) return <h1 key={i} className="mb-4 text-2xl font-semibold">{line.slice(2)}</h1>;
            if (!line.trim()) return <div key={i} className="h-3" />;
            return <p key={i} className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-800">{line}</p>;
          })}

          {sig && (
            <div className="mt-8 rounded-xl border border-emerald-300 bg-emerald-50 p-5">
              <p className="text-sm font-semibold text-emerald-900">Electronically signed</p>
              <p className="mt-2 text-2xl italic text-slate-800" style={{ fontFamily: "cursive" }}>{sig.signer_name}</p>
              <p className="mt-2 text-sm text-slate-700">Signed on {new Date(sig.signed_at).toUTCString()}</p>
              <p className="mt-1 break-all text-xs text-slate-500">Document fingerprint (SHA-256): {sig.doc_hash}</p>
              <p className="mt-2 text-xs text-slate-500">The signer agreed to sign electronically. This certificate matches the document text shown above.</p>
            </div>
          )}
          {!sig && doc.signature_required && doc.status === "sent" && !expired && (
            <SignBox token={token} defaultName={doc.recipient_name || ""} expiresAt={doc.sign_expires_at} />
          )}
          {!sig && doc.signature_required && doc.status === "sent" && expired && (
            <p className="mt-8 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600">This signing link has expired. Please ask the sender for a new one.</p>
          )}
        </div>
      </div>
    </main>
  );
}
