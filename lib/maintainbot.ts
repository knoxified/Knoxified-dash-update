// Shared (client + server) MaintainBot helpers.
export const MB_KEY = "maintainbot";
export const TRADES = ["plumbing", "electrical", "hvac", "appliance", "locksmith", "pest", "general"] as const;
export type Trade = (typeof TRADES)[number];
export const REQ_STATUSES = ["new", "assigned", "in_progress", "done", "cancelled"] as const;
export type Urgency = "low" | "normal" | "high" | "emergency";

// Plain code, so the same words always give the same answer. The model's own urgency can only raise it, never lower it.
const EMERGENCY_RE = /\b(gas (smell|leak)|smell(s)? (of )?gas|fire|smoke|burning smell|sparks?|sparking|electrical fire|flood(ed|ing)?|burst|water (is )?(pouring|gushing|everywhere)|sewage|carbon monoxide|no heat|locked out|lockout|break[- ]?in|door (won'?t|will not) (lock|close)|front door (is )?broken)\b/i;
const HIGH_RE = /\b(no (hot )?water|no power|no electricity|no (ac|a\/c|air ?con\w*)|toilet (is )?(overflow\w*|not flushing|clogged)|leak(s|ing)?|dripping through|ceiling (is )?(leak\w*|sagging)|mold|mould|rats?|mice|roach(es)?|infestation|fridge (is )?(not|stopped)|stove (is )?not)\b/i;
const LOW_RE = /\b(squeak\w*|paint(ing)?|cosmetic|scratch(es|ed)?|loose (handle|knob)|cabinet (door|handle)|light ?bulb|blinds?|minor)\b/i;
const URG_RANK: Urgency[] = ["low", "normal", "high", "emergency"];

export function urgencyOf(text: string, hint?: string | null): Urgency {
  let u: Urgency = EMERGENCY_RE.test(text) ? "emergency" : HIGH_RE.test(text) ? "high" : LOW_RE.test(text) ? "low" : "normal";
  if (hint && URG_RANK.includes(hint as Urgency) && URG_RANK.indexOf(hint as Urgency) > URG_RANK.indexOf(u)) u = hint as Urgency;
  return u;
}

export function tradeOf(text: string): Trade {
  const t = text.toLowerCase();
  if (/\b(leak\w*|pipe|toilet|sink|faucet|tap|drain|clog\w*|plumb\w*|water heater|sewage|shower|flood\w*|burst)\b/.test(t)) return "plumbing";
  if (/\b(outlet|socket|sparks?|breaker|fuse|wiring|electric\w*|no power|light fixture|switch)\b/.test(t)) return "electrical";
  if (/\b(heat\w*|furnace|boiler|a\/c|\bac\b|air ?con\w*|hvac|thermostat|radiator|cooling)\b/.test(t)) return "hvac";
  if (/\b(fridge|refrigerator|oven|stove|dishwasher|washer|dryer|microwave|appliance)\b/.test(t)) return "appliance";
  if (/\b(lock\w*|key|deadbolt|door (won'?t|will not)|front door|entry door)\b/.test(t)) return "locksmith";
  if (/\b(pests?|roach\w*|mice|mouse|rats?|bed ?bugs?|ants|termites?|infestation)\b/.test(t)) return "pest";
  return "general";
}
