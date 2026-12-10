import "server-only";
// Reads a Google Sheet that is shared as "anyone with the link can view", as CSV. Only Google hosts are ever contacted.
export async function fetchGoogleCsv(url: string): Promise<string> {
  let cur = url;
  for (let hop = 0; hop < 4; hop++) {
    const u = new URL(cur);
    if (u.protocol !== "https:" || !(u.hostname === "docs.google.com" || u.hostname.endsWith(".googleusercontent.com"))) throw new Error("private");
    const res = await fetch(cur, { redirect: "manual", signal: AbortSignal.timeout(15000), headers: { "User-Agent": "Knoxified-Sheets" } });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new Error("redirect");
      cur = new URL(loc, cur).toString();
      continue;
    }
    if (!res.ok) throw new Error(res.status === 401 || res.status === 403 || res.status === 404 ? "private" : `status ${res.status}`);
    if (!/csv|text\/plain/i.test(res.headers.get("content-type") || "")) throw new Error("not_csv");
    const text = await res.text();
    if (text.length > 1_000_000) throw new Error("too_big");
    return text;
  }
  throw new Error("redirect");
}

export const SHEET_ERRORS: Record<string, string> = {
  private: "Couldn't open the sheet. Share it as \"Anyone with the link can view\", then try again.",
  not_csv: "That link didn't return a spreadsheet. Check that it is a Google Sheet link.",
  too_big: "That sheet is too large (limit 1 MB).",
  redirect: "Couldn't read the sheet.",
};
