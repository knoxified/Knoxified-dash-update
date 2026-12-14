"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlertTriangle, Info } from "lucide-react";
import { toast } from "sonner";
import { getAutomationSetup } from "@/lib/actions/readiness-actions";
import type { FixAction, ReqInfo } from "@/lib/readiness-info";

const btn = (primary?: boolean) =>
  `inline-flex items-center rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${primary ? "bg-[color:var(--accent)] text-slate-900 hover:opacity-90" : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-white/10 dark:bg-transparent dark:text-slate-200 dark:hover:bg-white/5"}`;

// Sign-in screens live on another domain, so those links are plain anchors. Our own pages use the router.
function Action({ a }: { a: FixAction }) {
  return /^https?:/.test(a.href) ? <a href={a.href} className={btn(a.primary)}>{a.label}</a> : <Link href={a.href} className={btn(a.primary)}>{a.label}</Link>;
}

function Req({ r }: { r: ReqInfo }) {
  return (
    <li className="space-y-2">
      <p><span className="font-medium">{r.label}.</span> <span className="opacity-80">{r.why}</span></p>
      <div className="flex flex-wrap gap-2">{(r.actions?.length ? r.actions : [{ label: r.fix, href: r.href, primary: true }]).map((a) => <Action key={a.label} a={a} />)}</div>
    </li>
  );
}

// Shown above an automation's board: what it still needs before it works, with a button for each way to fix it.
export default function SetupBanner({ automationId }: { automationId: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const params = useSearchParams();
  const [d, setD] = useState<{ missing: ReqInfo[]; tips: ReqInfo[] } | null>(null);

  // Coming back from a connect screen: say how it went, then clean the address bar.
  useEffect(() => {
    const status = params.get("status");
    if (!status) return;
    const provider = params.get("provider") || "Account";
    const name = provider === "google" ? "Google" : provider === "microsoft" ? "Microsoft" : provider;
    if (status === "connected") toast.success(`${name} connected.`);
    else if (status === "already_used") toast.info("That connection link was already used. Try connecting again.");
    else toast.error(`Couldn't connect ${name}. Please try again.`);
    router.replace(pathname);
  }, [params, pathname, router]);

  useEffect(() => { getAutomationSetup(automationId, pathname).then(setD).catch(() => {}); }, [automationId, pathname, params]);
  if (!d || (!d.missing.length && !d.tips.length)) return null;
  return (
    <div className="space-y-2">
      {d.missing.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          <p className="mb-2 flex items-center gap-2 font-semibold"><AlertTriangle size={16} /> Needs setup before it can go live</p>
          <ul className="space-y-3">{d.missing.map((m) => <Req key={m.key} r={m} />)}</ul>
        </div>
      )}
      {d.tips.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 dark:border-white/10 dark:bg-white/5 dark:text-slate-300">
          <p className="mb-2 flex items-center gap-2 font-semibold"><Info size={16} /> Works better with</p>
          <ul className="space-y-3">{d.tips.map((m) => <Req key={m.key} r={m} />)}</ul>
        </div>
      )}
    </div>
  );
}
