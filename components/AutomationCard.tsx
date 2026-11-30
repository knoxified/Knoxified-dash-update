"use client";

import { motion } from "motion/react";
import { ArrowRight, Settings } from "lucide-react";
import { StatusDot } from "@/components/automation-ui";

// One tint per category (sales=emerald, marketing=violet, support=accent, operations=sky,
// finance=amber, HR=rose, legal=indigo, admin=slate).
export const CATEGORY_THEME: Record<string, { tile: string; dot: string; glow: string }> = {
  Sales: { tile: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 ring-emerald-400/25", dot: "bg-emerald-400", glow: "from-emerald-400/70" },
  Marketing: { tile: "bg-violet-500/10 text-violet-600 dark:text-violet-400 ring-violet-400/25", dot: "bg-violet-400", glow: "from-violet-400/70" },
  Support: { tile: "bg-[color:var(--accent)]/10 text-[color:var(--accent)] ring-[color:var(--accent)]/25", dot: "bg-[color:var(--accent)]", glow: "from-[color:var(--accent)]/70" },
  Operations: { tile: "bg-sky-500/10 text-sky-600 dark:text-sky-400 ring-sky-400/25", dot: "bg-sky-400", glow: "from-sky-400/70" },
  Finance: { tile: "bg-amber-500/10 text-amber-600 dark:text-amber-400 ring-amber-400/25", dot: "bg-amber-400", glow: "from-amber-400/70" },
  HR: { tile: "bg-rose-500/10 text-rose-600 dark:text-rose-400 ring-rose-400/25", dot: "bg-rose-400", glow: "from-rose-400/70" },
  Legal: { tile: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 ring-indigo-400/25", dot: "bg-indigo-400", glow: "from-indigo-400/70" },
  Admin: { tile: "bg-slate-500/10 text-slate-600 dark:text-slate-400 ring-slate-400/25", dot: "bg-slate-400", glow: "from-slate-400/70" },
};

export default function AutomationCard({
  aut, index, onOpen, onToggle, onSettings,
}: {
  aut: any; index: number; onOpen: () => void; onToggle: () => void; onSettings: () => void;
}) {
  const parts = String(aut.name).split(" ");
  const last = parts[parts.length - 1];
  const hasEmoji = /\p{Emoji}/u.test(last);
  const icon = hasEmoji ? last : "⚡";
  const title = hasEmoji ? parts.slice(0, -1).join(" ") : aut.name;
  const theme = CATEGORY_THEME[aut.category] || CATEGORY_THEME.Support;
  const live = !!aut.catalogId;
  const state: "running" | "paused" | "soon" = !live ? "soon" : aut.enabled ? "running" : "paused";

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: (index % 9) * 0.04 }}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border bg-white dark:bg-[#0F172A] p-5 sm:p-6 transition-all duration-300 ${
        live ? "hover:-translate-y-0.5" : "opacity-60"
      } ${aut.enabled ? "border-slate-200 dark:border-white/10" : "border-slate-200 dark:border-white/[0.06]"}`}
    >
      {/* Running cards get a glowing top edge in their category color */}
      {aut.enabled && live && (
        <>
          <div className={`pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r ${theme.glow} via-transparent to-transparent`} />
          <div className="pointer-events-none absolute -top-16 -right-16 h-44 w-44 rounded-full bg-[color:var(--accent)]/[0.07] blur-3xl" />
        </>
      )}

      <div className="relative flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3.5">
          <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-2xl ring-1 ${theme.tile}`}>{icon}</div>
          <div className="min-w-0">
            <h3 className="truncate text-lg font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
              <StatusDot state={state} />
              <span className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <span className={`h-1.5 w-1.5 rounded-full ${theme.dot}`} />
                {aut.category}
              </span>
            </div>
          </div>
        </div>

        <button
          onClick={onToggle}
          disabled={!live}
          role="switch"
          aria-checked={!!aut.enabled}
          aria-label={`${aut.enabled ? "Turn off" : "Turn on"} ${title}`}
          className={`relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]/60 disabled:cursor-not-allowed ${
            aut.enabled ? "bg-[color:var(--accent)] shadow-[0_0_12px_-2px_var(--accent-glow)]" : "bg-slate-300 dark:bg-white/15"
          }`}
        >
          <span className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow transition-transform ${aut.enabled ? "translate-x-[23px]" : "translate-x-[3px]"}`} />
        </button>
      </div>

      <p className="relative mt-4 mb-5 flex-1 text-[15px] leading-relaxed text-slate-600 dark:text-slate-400 line-clamp-3">{aut.description}</p>

      {aut.enabled && aut.metrics && (
        <div className="relative mb-5 grid grid-cols-2 gap-3 rounded-xl border border-slate-200 dark:border-white/5 bg-slate-50/80 dark:bg-[#020617]/70 p-4">
          <div>
            <div className="mb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">{aut.metrics.label1}</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">{aut.metrics.value1}</div>
          </div>
          <div>
            <div className="mb-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">{aut.metrics.label2}</div>
            <div className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">{aut.metrics.value2}</div>
          </div>
        </div>
      )}

      <div className="relative mt-auto flex items-center justify-between border-t border-slate-200 dark:border-white/[0.06] pt-4">
        <button
          onClick={onSettings}
          aria-label={`${title} advanced settings`}
          className="rounded-lg p-1.5 text-slate-400 transition-colors hover:text-slate-700 dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]/60"
        >
          <Settings size={16} />
        </button>
        {live ? (
          <button
            onClick={onOpen}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[color:var(--accent)]/30 bg-[color:var(--accent)]/[0.06] px-3.5 py-2 text-sm font-semibold text-slate-900 dark:text-[color:var(--accent)] transition-all hover:border-[color:var(--accent)]/60 hover:bg-[color:var(--accent)]/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]/60"
          >
            Open <ArrowRight size={14} className="transition-transform group-hover:translate-x-0.5" />
          </button>
        ) : (
          <span className="text-sm text-slate-500 dark:text-slate-400">Not available yet</span>
        )}
      </div>
    </motion.div>
  );
}
