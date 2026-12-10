// Shared (client + server) config for the phone-intake automations: one table, one board, three behaviours.
export type IntakeKey = "claimbot" | "screensync" | "returnbot";
export type Field = { key: string; label: string };
export type Extra = { key: string; label: string; type: "text" | "number" | "textarea" };
export type IntakeCfg = {
  key: IntakeKey; name: string; noun: string; plural: string; statuses: string[];
  fields: Field[]; extras: Extra[]; blurb: string; summaryLabel: string; systemHint: string;
};

export const INTAKES: Record<IntakeKey, IntakeCfg> = {
  claimbot: {
    key: "claimbot", name: "ClaimBot", noun: "claim", plural: "claims", statuses: ["new", "reviewing", "approved", "closed"],
    fields: [{ key: "policy_number", label: "Policy number" }, { key: "incident_type", label: "What happened" }, { key: "incident_date", label: "When" }, { key: "location", label: "Where" }, { key: "injuries", label: "Injuries" }],
    extras: [], summaryLabel: "Describe what happened",
    blurb: "When a customer calls to report a loss or damage, your agent collects the policy number, what happened, when, where and any injuries, flags serious ones as urgent and alerts your claims team.",
    systemHint: "your Insurance system",
  },
  screensync: {
    key: "screensync", name: "ScreenSync", noun: "candidate", plural: "candidates", statuses: ["new", "shortlisted", "interview", "rejected"],
    fields: [{ key: "position", label: "Role" }, { key: "experience", label: "Experience" }, { key: "availability", label: "Availability" }, { key: "salary_expectation", label: "Pay expectation" }],
    extras: [{ key: "rules", label: "What you are looking for (optional, shown next to each candidate)", type: "textarea" }], summaryLabel: "Background in their words",
    blurb: "When a job applicant calls, your agent asks the screening questions (role, experience, availability, pay expectation), records the answers and lines them up for your recruiter. It never tells a candidate they are hired or rejected.",
    systemHint: "your Recruitment system",
  },
  returnbot: {
    key: "returnbot", name: "ReturnBot", noun: "return", plural: "returns", statuses: ["new", "approved", "received", "refunded", "declined"],
    fields: [{ key: "order_number", label: "Order number" }, { key: "item", label: "Item" }, { key: "purchase_date", label: "Purchase date" }, { key: "resolution", label: "Wants" }],
    extras: [{ key: "window_days", label: "Return window in days (optional, flags older orders)", type: "number" }, { key: "instructions", label: "What the agent tells customers about sending items back (optional)", type: "textarea" }],
    summaryLabel: "Reason for the return",
    blurb: "When a customer calls to return or exchange something, your agent collects the order number, item, purchase date and reason, checks it against your return window if you set one, flags exceptions and alerts your team.",
    systemHint: "your Retail or Ecommerce system",
  },
};
export const INTAKE_KEYS = Object.keys(INTAKES) as IntakeKey[];
export const isIntakeKey = (k: string): k is IntakeKey => (INTAKE_KEYS as string[]).includes(k);

export const CLAIM_URGENT_RE = /\b(injur\w*|hurt|hospital|ambulance|fire|flood\w*|stolen|theft|burglar\w*|total(ed| loss)|death|died|police|assault|gas leak|collapse\w*)\b/i;
