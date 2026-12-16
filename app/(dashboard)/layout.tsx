import { LegalLinks } from "@/components/LegalLinks";
import { Sidebar } from '@/components/Sidebar';
import { MobileHeader } from '@/components/MobileHeader';
import { Header } from '@/components/Header';
import { CommandMenu } from '@/components/CommandMenu';
import { InactivityLogout } from '@/components/InactivityLogout';
import { DashboardTour } from '@/components/DashboardTour';
import { DiscountOfferBanner } from '@/components/DiscountOfferBanner';
import { UsageWarningBanner } from '@/components/UsageWarningBanner';
import { getUsageStatus, type UsageStatus } from '@/lib/usage-status';
import { SupportChat } from '@/components/SupportChat';
import { createClient } from '@/lib/supabase/server';
import { Lock, AlertTriangle } from 'lucide-react';
import { planState, fmtDate } from '@/lib/plan-status';
import Link from 'next/link';

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  let isLocked = false;
  let state: ReturnType<typeof planState> = { state: 'active' };
  let expiredPlanName = '';
  let usage: UsageStatus | null = null;
  if (user) {
    const { data: userRow } = await supabase
      .from('users')
      .select('credits_locked')
      .eq('id', user.id)
      .maybeSingle();
    isLocked = Boolean(userRow?.credits_locked);

    // Separate query so a missing column can never hide the lock banner above.
    const { data: exp } = await supabase.from('users').select('billing_period_end, plan_expired_at, expired_plan_id').eq('id', user.id).maybeSingle();
    if (exp) {
      state = planState(exp.billing_period_end, exp.plan_expired_at);
      if (exp.expired_plan_id) {
        const { data: ep } = await supabase.from('plans').select('name').eq('id', exp.expired_plan_id).maybeSingle();
        expiredPlanName = ep?.name || '';
      }
    }
  }

  // Warn at 80% / 95% of this cycle's allowance. Never let this break the page.
  if (user && state.state === 'active' && !isLocked) {
    try { usage = await getUsageStatus(supabase, user.id); } catch (err) { console.error('usage status failed:', err); }
  }

  return (
    <>
      <InactivityLogout />
      <CommandMenu />
      <DashboardTour />
      <Sidebar />
      <main className="md:pl-60 min-h-screen flex flex-col">
        <Header />
        <MobileHeader />
        {isLocked && (
          <div className="bg-amber-500/10 border-b border-amber-500/20 px-5 md:px-8 py-2.5 flex items-center justify-center gap-2 text-center">
            <Lock size={14} className="text-amber-600 dark:text-amber-400 shrink-0" />
            <p className="text-[13px] text-amber-700 dark:text-amber-300">
              You can browse everything, but calls and automation runs are paused on this account.{' '}
              <Link href="/billing" className="font-semibold underline underline-offset-2 hover:opacity-80">
                Upgrade to unlock
              </Link>
            </p>
          </div>
        )}
        {state.state === 'grace' && (
          <div className="bg-amber-500/10 border-b border-amber-500/20 px-5 md:px-8 py-2.5 flex items-center justify-center gap-2 text-center">
            <AlertTriangle size={14} className="text-amber-600 dark:text-amber-400 shrink-0" />
            <p className="text-[13px] text-amber-700 dark:text-amber-300">
              Payment not received. Your plan ended on {fmtDate(state.endedOn)}. Renew by {fmtDate(state.graceEndsOn)} to keep everything running.{' '}
              <Link href="/billing" className="font-semibold underline underline-offset-2 hover:opacity-80">Renew now</Link>
            </p>
          </div>
        )}
        {state.state === 'expired' && (
          <div className="bg-red-500/10 border-b border-red-500/20 px-5 md:px-8 py-2.5 flex items-center justify-center gap-2 text-center">
            <AlertTriangle size={14} className="text-red-600 dark:text-red-400 shrink-0" />
            <p className="text-[13px] text-red-700 dark:text-red-300">
              Your {expiredPlanName || 'paid'} plan expired{state.endedOn ? ` on ${fmtDate(state.endedOn)}` : ''}. Calls and automations are paused, and your data is kept.{' '}
              <Link href="/billing" className="font-semibold underline underline-offset-2 hover:opacity-80">Renew to restore it</Link>
            </p>
          </div>
        )}
        {usage && <UsageWarningBanner status={usage} />}
        <DiscountOfferBanner />
        <div className="flex-1 p-5 md:p-8 max-w-[1400px] w-full mx-auto">
          {children}
        </div>
        <footer className="px-5 md:px-8 py-5 border-t border-slate-200/60 dark:border-white/[0.05]">
          <LegalLinks />
        </footer>
      </main>
      <SupportChat />
    </>
  );
}
