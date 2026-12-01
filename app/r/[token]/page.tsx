import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { supabaseAdmin } from "@/lib/supabase/server";
import ReviewClient from "./ReviewClient";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your feedback", robots: { index: false, follow: false } };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function ReviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!UUID_RE.test(token)) notFound();
  const { data: r } = await supabaseAdmin.from("proofpulse_requests").select("user_id, name, rating").eq("public_token", token).maybeSingle();
  if (!r) notFound();
  const [{ data: s }, { data: cfg }] = await Promise.all([
    supabaseAdmin.from("proofpulse_settings").select("google_url, yelp_url, trustpilot_url").eq("user_id", r.user_id).maybeSingle(),
    supabaseAdmin.from("agent_configs").select("organization_name").eq("user_id", r.user_id).maybeSingle(),
  ]);
  const links = [
    s?.google_url ? { key: "google", label: "Review us on Google", url: s.google_url as string } : null,
    s?.yelp_url ? { key: "yelp", label: "Review us on Yelp", url: s.yelp_url as string } : null,
    s?.trustpilot_url ? { key: "trustpilot", label: "Review us on Trustpilot", url: s.trustpilot_url as string } : null,
  ].filter(Boolean) as { key: string; label: string; url: string }[];
  const business = cfg?.organization_name && cfg.organization_name !== "My Business" ? cfg.organization_name : "us";
  return <ReviewClient token={token} business={business} firstName={String(r.name || "").split(" ")[0]} initialRating={r.rating} links={links} />;
}
