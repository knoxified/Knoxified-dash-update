import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { callAuth } from "@/lib/auth-service";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName, connectedMailProvider, localHour } from "@/lib/proofpulse-core";
import { APP_URL, chargeRun, gateAutomation, hasCredits, notifyOwner, sendFromAccount } from "@/lib/system-automation";
import { money } from "@/lib/estimate";
import { PP_KEY, PP_DEFAULT_DAYS } from "@/lib/pulsepay";

// Hourly. For every account with PulsePay on, nudges clients whose invoices are past due: friendly first, firmer later, then tells the owner.
export async function runDuePulsePay(): Promise<{ users: number; sent: number; skipped: Record<string, number> }> {
  const skipped: Record<string, number> = {};
  const bump = (k: string) => { skipped[k] = (skipped[k] || 0) + 1; };
  let sent = 0;
  const { data: cat } = await supabaseAdmin.from("automation_catalog").select("id").eq("key", PP_KEY).eq("is_active", true).maybeSingle();
  if (!cat) return { users: 0, sent, skipped };
  const { data: on } = await supabaseAdmin.from("user_automations").select("user_id").eq("automation_id", cat.id).eq("is_enabled", true).limit(300);
  const users = (on || []).map((r: any) => r.user_id as string);
  const today = new Date().toISOString().slice(0, 10);

  for (const userId of users) {
    try {
      const gate = await gateAutomation(userId, PP_KEY);
      if (!gate.ok) { bump(gate.skipped); continue; }
      const { data: cfg } = await supabaseAdmin.from("agent_configs").select("timezone").eq("user_id", userId).maybeSingle();
      const hr = localHour(cfg?.timezone || "UTC");
      if (hr < 9 || hr >= 19) { bump("quiet_hours"); continue; }
      const { data: s } = await supabaseAdmin.from("pulsepay_settings").select("*").eq("user_id", userId).maybeSingle();
      const days: number[] = (Array.isArray(s?.days) && s!.days.length ? s!.days : PP_DEFAULT_DAYS).slice().sort((a: number, b: number) => a - b);
      const { data: invoices } = await supabaseAdmin.from("invoices").select("id, number, due_date, total, currency, public_token, invoice_clients(name, email, phone)")
        .eq("user_id", userId).eq("status", "sent").lt("due_date", today).order("due_date").limit(40);
      if (!invoices?.length) continue;
      const business = (await businessName(userId)) || "Your provider";
      const provider = await connectedMailProvider(userId);

      for (const inv of invoices as any[]) {
        const overdue = Math.round((Date.parse(today) - Date.parse(inv.due_date)) / 86400000);
        const crossed = days.filter((d) => overdue >= d);
        if (!crossed.length) continue;
        const { data: done } = await supabaseAdmin.from("pulsepay_reminders").select("stage").eq("invoice_id", inv.id);
        const have = new Set((done || []).map((r: any) => r.stage as number));
        const unsent = crossed.filter((d) => !have.has(d));
        if (!unsent.length) continue;
        const stage = Math.max(...unsent);
        const client = Array.isArray(inv.invoice_clients) ? inv.invoice_clients[0] : inv.invoice_clients;
        if (!client?.phone && !client?.email) { bump("no_contact"); continue; }
        if (!(await hasCredits(userId, gate.catalog.credit_cost))) { bump("no_credits"); break; }

        const first = String(client.name || "").split(/\s+/)[0] || "there";
        const amount = money(Number(inv.total), inv.currency || "USD");
        const link = `${APP_URL()}/invoice/${inv.public_token}`;
        const lastStage = days[days.length - 1];
        const tone = stage >= lastStage && days.length > 1 ? `This is a final reminder that invoice ${inv.number} (${amount}) is ${overdue} days overdue.` : stage === days[0] ? `A friendly reminder that invoice ${inv.number} (${amount}) was due on ${inv.due_date}.` : `Invoice ${inv.number} (${amount}) is now ${overdue} days overdue.`;
        const text = `Hi ${first}, ${business}: ${tone} View and pay here: ${link}`;

        let channel: string | null = null;
        const phone = client.phone ? normalizePhone(client.phone) : null;
        if (phone) { const r = await sendFromAccount({ userId, to: phone, body: text }); if (r.ok) channel = "sms"; else bump(r.skipped); }
        if (!channel && client.email && provider) {
          const res = await callAuth("/auth/mail/send", { userId, provider, to: client.email, subject: `Invoice ${inv.number} is overdue`, body: `${text}\n\nIf you have already paid, please ignore this message.\n\n${business}` });
          if (res.status === 200 && res.json?.ok) channel = "email"; else bump("email_error");
        }
        if (!channel) continue;
        // Every crossed stage is recorded so a late-added invoice gets one message, not three.
        await supabaseAdmin.from("pulsepay_reminders").upsert(unsent.map((d) => ({ user_id: userId, invoice_id: inv.id, stage: d, channel: d === stage ? channel : "skipped" })), { onConflict: "invoice_id,stage", ignoreDuplicates: true });
        await chargeRun(userId, gate.catalog.id, PP_KEY, `pulsepay:${inv.id}:${stage}`, { stage, overdue });
        sent++;
        if (stage >= lastStage) {
          await notifyOwner(userId, s, { sms: `${business}: invoice ${inv.number} (${amount}) from ${client.name || "a client"} is ${overdue} days overdue and still unpaid.`, subject: `Invoice ${inv.number} is ${overdue} days overdue`, body: `${client.name || "A client"} still owes ${amount} on invoice ${inv.number}, due ${inv.due_date}. All automatic reminders have now been sent.` });
        }
      }
    } catch (err) { console.error("PulsePay user failed:", err); bump("error"); }
  }
  return { users: users.length, sent, skipped };
}
