// AppointMate is ONE automation (an n8n workflow that books, cancels, reschedules and checks free
// times). Its catalog has several rows because each action has its own charge, but it must behave as a
// single switch: one card, one slot, on or off everywhere (Automations page, Systems, voice agent).
// The `appointmate` row is the one that carries the on/off state; the others are billing rows only.
export const APPOINTMATE_KEY = "appointmate";
export const APPOINTMATE_ROWS = ["appointmate", "appointment_booking", "check_availability"];
export const isAppointMateRow = (key: string | null | undefined) => !!key && APPOINTMATE_ROWS.includes(key);
