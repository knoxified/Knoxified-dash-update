"use client";

import type { ReactNode } from "react";

// Shared look for the Automations page and every automation board.
// Colors come from the dashboard's --accent variable so the user's accent choice applies everywhere.

export const card =
  "rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0F172A] p-4 sm:p-5";

export const input =
  "w-full rounded-xl border border-slate-300 dark:border-white/10 bg-slate-50 dark:bg-[#020617]/60 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:border-[color:var(--accent)] focus:ring-2 focus:ring-[color:var(--accent)]/25 transition";

const btn =
  "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]/60";

export const btnPrimary = `${btn} bg-[color:var(--accent)] text-slate-900 shadow-[0_0_18px_-4px_var(--accent-glow)] hover:shadow-[0_0_26px_-2px_var(--accent-glow)] hover:brightness-105`;

export const btnGhost = `${btn} border border-slate-300 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/[0.06]`;

export const lbl = "block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5";

export function TabBar<T extends string>({
  tabs, value, onChange,
}: { tabs: { id: T; label: string }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div role="tablist" className="flex gap-1 overflow-x-auto rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-slate-100/70 dark:bg-white/[0.03] p-1">
      {tabs.map((t) => {
        const active = t.id === value;
        return (
          <button
            key={t.id}
            role="tab"
            aria-selected={active}
            onClick={() => onChange(t.id)}
            className={`shrink-0 rounded-xl px-4 py-2 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]/60 ${
              active
                ? "bg-white dark:bg-[#0F172A] text-slate-900 dark:text-white ring-1 ring-[color:var(--accent)]/40 shadow-[0_0_18px_-6px_var(--accent-glow)]"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white"
            }`}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

export function StatusDot({ state }: { state: "running" | "paused" | "soon" }) {
  const color = state === "running" ? "bg-emerald-400" : state === "soon" ? "bg-amber-400" : "bg-slate-400";
  const label = state === "running" ? "Running" : state === "soon" ? "Coming soon" : "Paused";
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
      <span className="relative flex h-2 w-2">
        {state === "running" && <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400/60 animate-ping motion-reduce:animate-none" />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${color}`} />
      </span>
      {label}
    </span>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-amber-400/30 bg-amber-400/[0.07] px-4 py-3 text-sm text-slate-700 dark:text-slate-200">
      <span className="mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)] translate-y-1" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 dark:border-white/10 px-4 py-8 text-center">
      <p className="text-sm font-medium text-slate-700 dark:text-slate-200">{title}</p>
      {hint && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{hint}</p>}
    </div>
  );
}
