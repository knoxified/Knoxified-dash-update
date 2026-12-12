import "server-only";
import { supabaseAdmin } from "@/lib/supabase/server";
import { callAuth } from "@/lib/auth-service";
import { normalizePhone } from "@/lib/omnipulse";
import { businessName, connectedMailProvider, localHour } from "@/lib/proofpulse-core";
import { APP_URL, chargeRun, gateAutomation, hasCredits, notifyOwner, sendFromAccount } from "@/lib/system-automation";
import { money } from "@/lib/estimate";
import { toIsoDate } from "@/lib/leasesync";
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

      // A client who promised a date on the phone is left alone until that date.
      const { data: holds } = await supabaseAdmin.from("pulsepay_holds").select("invoice_id, hold_until").in("invoice_id", (invoices as any[]).map((i) => i.id));
      const held = new Set((holds || []).filter((h: any) => h.hold_until >= today).map((h: any) => h.invoice_id));

      for (const inv of invoices as any[]) {
        if (held.has(inv.id)) { bump("on_hold"); continue; }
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


const tailOf = (n: string | null | undefined) => String(n || "").replace(/\D/g, "").slice(-9);

export type CallResult = { ok: true; say: string } | { ok: false; skipped: string; say?: string };

// A client phones and asks what they owe, or promises a date. Identity is the number they are calling FROM, never a number they speak.
export async function lookupBalance(p: { user_id: string; caller_number?: string | null; call_id?: string | null; pay_by?: string | null }): Promise<CallResult> {
  const gate = await gateAutomation(p.user_id, PP_KEY);
  if (!gate.ok) return { ok: false, skipped: gate.skipped };
  const tail = tailOf(p.caller_number);
  if (tail.length < 7) return { ok: false, skipped: "verify", say: "Say that for security you can only discuss an account when they call from the phone number on it. Offer to take a message, or ask them to call again from that number. Do not read out any amounts." };
  const { data: clients } = await supabaseAdmin.from("invoice_clients").select("id, name, phone").eq("user_id", p.user_id).not("phone", "is", null).limit(2000);
  const mine = (clients || []).filter((c: any) => tailOf(c.phone) === tail);
  if (!mine.length) return { ok: false, skipped: "not_found", say: "Say you could not find an account under this number and offer to take a message for the team. Do not guess." };
  const { data: invoices } = await supabaseAdmin.from("invoices").select("id, number, due_date, total, currency, public_token").eq("user_id", p.user_id).eq("status", "sent").in("client_id", mine.map((c: any) => c.id)).order("due_date").limit(5);
  if (!invoices?.length) return { ok: true, say: "Tell the caller there is nothing outstanding on their account right now." };

  const today = new Date().toISOString().slice(0, 10);
  const lines = invoices.map((i: any) => {
    const late = Math.round((Date.parse(today) - Date.parse(i.due_date)) / 86400000);
    return `invoice ${i.number} for ${money(Number(i.total), i.currency || "USD")}, ${late > 0 ? `${late} days overdue` : `due ${i.due_date}`}`;
  });
  const first: any = invoices[0];
  const business = (await businessName(p.user_id)) || "Your provider";
  const [{ data: s }] = await Promise.all([supabaseAdmin.from("pulsepay_settings").select("alert_phone, alert_sms, alert_email").eq("user_id", p.user_id).maybeSingle()]);

  // A promised date pauses the automatic reminders until then.
  let promised: string | null = null;
  const iso = p.pay_by ? toIsoDate(String(p.pay_by)) : null;
  if (iso && iso >= today && Date.parse(iso) - Date.parse(today) <= 45 * 86400000) {
    await supabaseAdmin.from("pulsepay_holds").upsert(invoices.map((i: any) => ({ invoice_id: i.id, user_id: p.user_id, hold_until: iso, note: "promised by phone" })), { onConflict: "invoice_id" });
    promised = iso;
    await notifyOwner(p.user_id, s, { sms: `${business}: ${mine[0].name || "A client"} says they will pay ${lines.length === 1 ? `invoice ${first.number}` : `${lines.length} invoices`} by ${iso}. Reminders are paused until then.`, subject: `${mine[0].name || "A client"} promised to pay by ${iso}`, body: `Promise made on a call: ${lines.join("; ")}. Automatic reminders are paused until ${iso}.` }, { sms: false });
  }
  const link = `${APP_URL()}/invoice/${first.public_token}`;
  const r = await sendFromAccount({ userId: p.user_id, to: String(p.caller_number), body: `${business}: ${lines[0]}. View and pay securely: ${link}` });
  if ((r.ok || promised) && (await hasCredits(p.user_id, gate.catalog.credit_cost))) await chargeRun(p.user_id, gate.catalog.id, PP_KEY, `pulsepay:call:${p.call_id || first.id}:${today}`, { texted: r.ok, promised: !!promised });

  return {
    ok: true,
    say: `Tell the caller they have ${lines.length === 1 ? "one open invoice" : `${lines.length} open invoices`}: ${lines.join("; ")}.${r.ok ? " Say you are texting them a secure link to view and pay." : ""}${promised ? ` Say you have noted that they will pay by ${promised}, and no reminders will go out until then.` : ""} Do not discuss anyone else's account, and do not offer discounts or payment plans.`,
  };
}
