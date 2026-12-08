import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName } from "@/lib/proofpulse-core";
import { chargeRun, gateAutomation, hasCredits, notifyOwner, sendFromAccount } from "@/lib/system-automation";
import { MB_KEY, tradeOf, urgencyOf, type Urgency } from "@/lib/maintainbot";

export type MaintainInput = {
  user_id: string; call_id?: string | null; property?: string | null; name?: string | null; phone?: string | null;
  issue: string; urgency?: string | null; access_ok?: boolean | null; source: "voice" | "manual";
};
export type MaintainResult =
  | { ok: true; id: string; urgency: Urgency; trade: string; assigned: boolean; duplicate?: boolean; say: string }
  | { ok: false; skipped: string; say?: string };
const skip = (skipped: string, say?: string): MaintainResult => ({ ok: false, skipped, say });

export async function logMaintenance(p: MaintainInput): Promise<MaintainResult> {
  const issue = String(p.issue || "").trim().slice(0, 1500);
  if (issue.length < 6) return skip("need_details", "Ask the caller what exactly is wrong, then try again.");
  const gate = await gateAutomation(p.user_id, MB_KEY);
  if (!gate.ok) return skip(gate.skipped);

  const callId = p.call_id ? String(p.call_id).slice(0, 120) : null;
  if (callId) {
    const { data: dup } = await supabaseAdmin.from("maintainbot_requests").select("id, urgency, trade, status").eq("user_id", p.user_id).eq("call_id", callId).ilike("issue", issue).maybeSingle();
    if (dup) return { ok: true, id: dup.id, urgency: dup.urgency, trade: dup.trade, assigned: dup.status === "assigned", duplicate: true, say: "Say this request is already logged and the team has it." };
  }
  if (!(await hasCredits(p.user_id, gate.catalog.credit_cost))) return skip("no_credits");

  const urgency = urgencyOf(issue, p.urgency);
  const trade = tradeOf(issue);
  const phone = p.phone ? normalizePhone(p.phone) : null;
  const property = p.property ? String(p.property).trim().slice(0, 200) : null;
  const tenant = p.name ? String(p.name).trim().slice(0, 120) : null;

  const { data: row, error } = await supabaseAdmin.from("maintainbot_requests").insert({
    user_id: p.user_id, call_id: callId, property, tenant_name: tenant, phone, issue, trade, urgency,
    access_ok: typeof p.access_ok === "boolean" ? p.access_ok : null, source: p.source,
  }).select("id").single();
  if (error || !row) return skip(error?.code === "23505" ? "already_logged" : "save_failed");
  await chargeRun(p.user_id, gate.catalog.id, MB_KEY, `maintainbot:${row.id}`, { source: p.source, urgency, trade });

  const { data: s } = await supabaseAdmin.from("maintainbot_settings").select("*").eq("user_id", p.user_id).maybeSingle();
  const business = (await businessName(p.user_id)) || "Property team";
  const ref = row.id.slice(0, 6).toUpperCase();
  const accessTxt = p.access_ok === true ? "entry OK" : p.access_ok === false ? "do NOT enter without contact" : "access not asked";

  // Auto-dispatch: the first active vendor for this trade gets the job by text. Emergencies fall back to the owner.
  let assigned = false;
  let vendorName: string | null = null;
  if (s?.auto_dispatch !== false) {
    const { data: vendor } = await supabaseAdmin.from("maintainbot_vendors").select("id, name, phone").eq("user_id", p.user_id).eq("trade", trade).eq("active", true).order("created_at").limit(1).maybeSingle();
    if (vendor) {
      const txt = `${business} maintenance #${ref} (${urgency.toUpperCase()}): ${property || "address not given"}. ${issue.slice(0, 160)} Tenant: ${tenant || "unknown"} ${phone || ""}. ${accessTxt}.`;
      const sent = await sendFromAccount({ userId: p.user_id, to: vendor.phone, body: txt, respectOptOut: false });
      if (sent.ok) {
        assigned = true; vendorName = vendor.name;
        await supabaseAdmin.from("maintainbot_requests").update({ status: "assigned", vendor_id: vendor.id, assigned_at: new Date().toISOString() }).eq("id", row.id);
      }
    }
  }

  // The owner hears about every request; urgent ones also by text, right away.
  const urgent = urgency === "emergency" || urgency === "high";
  await notifyOwner(p.user_id, s, {
    sms: `${business}: ${urgency === "emergency" ? "EMERGENCY " : urgent ? "URGENT " : ""}maintenance #${ref} at ${property || "unknown address"}: ${issue.slice(0, 110)}${assigned ? ` Sent to ${vendorName}.` : urgent ? " No vendor sent, please act." : ""}`,
    subject: `${urgency === "emergency" ? "EMERGENCY: " : urgent ? "Urgent: " : ""}Maintenance request #${ref}`,
    body: `${property || "Address not given"}\nTenant: ${tenant || "unknown"} ${phone || ""}\nUrgency: ${urgency} | Trade: ${trade} | ${accessTxt}\n\n${issue}\n\n${assigned ? `Sent to vendor: ${vendorName}.` : "No vendor was sent yet."}`,
  }, { sms: urgent });

  if (phone && s?.notify_tenant !== false) {
    await sendFromAccount({
      userId: p.user_id, to: phone,
      body: `${business}: we logged your maintenance request${property ? ` for ${property}` : ""} (#${ref}). ${urgency === "emergency" ? "It is marked urgent and our team has been alerted." : "Our team will arrange it and contact you."}`,
    });
  }

  const say = urgency === "emergency"
    ? "Tell the caller you have marked this as an emergency and the on-call team has been alerted right now, and that a confirmation text is on its way. Do not promise an arrival time."
    : "Tell the caller the request is logged, the property team will arrange the repair and contact them, and a confirmation text is on its way. Do not promise a time or a visit window.";
  return { ok: true, id: row.id, urgency, trade, assigned, say };
}
