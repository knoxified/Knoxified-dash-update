// Shared (client + server) StatuSync helpers.
export const SS_KEY = "statusync";
export const JOB_STATUSES = ["scheduled", "dispatched", "arriving", "delivered", "cancelled"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const STATUS_LABEL: Record<JobStatus, string> = { scheduled: "Scheduled", dispatched: "On the way", arriving: "Arriving", delivered: "Complete", cancelled: "Cancelled" };

// What a caller is told on the phone. Built from stored facts only, never guessed.
export function phraseFor(status: JobStatus, etaAt: string | null, now = Date.now()): string {
  const mins = etaAt ? Math.round((Date.parse(etaAt) - now) / 60000) : null;
  switch (status) {
    case "scheduled": return "is scheduled and has not left yet";
    case "dispatched": return mins != null && mins > 0 ? `is on the way, with an estimated arrival in about ${mins} minute${mins === 1 ? "" : "s"}` : mins != null ? "is on the way, and the original estimated arrival time has passed" : "is on the way";
    case "arriving": return "is arriving now";
    case "delivered": return "has been completed";
    case "cancelled": return "was cancelled";
  }
}

// One job per line: reference, name, phone, address (all but the reference optional).
export function parseJobLines(text: string): { rows: { ref: string; customer_name: string; phone: string; address: string }[]; bad: number } {
  const rows: { ref: string; customer_name: string; phone: string; address: string }[] = [];
  let bad = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [ref, name, phone, ...addr] = line.split(/\t|,/).map((x) => x.trim());
    if (!ref) { bad++; continue; }
    rows.push({ ref: ref.slice(0, 80), customer_name: (name || "").slice(0, 120), phone: phone || "", address: addr.join(", ").slice(0, 200) });
  }
  return { rows: rows.slice(0, 300), bad };
}
