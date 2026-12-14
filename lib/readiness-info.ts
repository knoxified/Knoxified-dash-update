// Client-safe descriptions of what an automation can need before it goes live.
export type ReqKey = "calendar" | "messaging" | "mailbox" | "leases" | "owner_alerts";
export type FixAction = { label: string; href: string; primary?: boolean };
export type ReqInfo = { key: ReqKey; label: string; why: string; href: string; fix: string; actions?: FixAction[] };

export const REQ_INFO: Record<ReqKey, Omit<ReqInfo, "key">> = {
  calendar: { label: "A connected calendar", why: "Bookings and reminders read and write your calendar.", href: "/integrations", fix: "Connect calendar" },
  messaging: { label: "A way to text or email customers", why: "Messages go out from your Knoxified number or your connected email.", href: "/agent-config", fix: "Set up messaging" },
  mailbox: { label: "A connected email account", why: "Emails are sent from your own mailbox.", href: "/integrations", fix: "Connect email" },
  leases: { label: "Your leases", why: "LeaseSync needs lease dates to know who to contact.", href: "/automations/leasesync", fix: "Add leases" },
  owner_alerts: { label: "A way for us to alert you", why: "Urgent items are texted or emailed to you. Without a number and phone, or a connected email, they only wait in the dashboard.", href: "/agent-config", fix: "Set up alerts" },
};

export const reqInfo = (key: string): ReqInfo | null => (key in REQ_INFO ? { key: key as ReqKey, ...REQ_INFO[key as ReqKey] } : null);
export const reqInfos = (keys: string[] | null | undefined): ReqInfo[] => (keys || []).map(reqInfo).filter((x): x is ReqInfo => !!x);
