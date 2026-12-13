"use client";

import { useAutomations } from "@/lib/services/hooks";
import { useParams, useRouter } from "next/navigation";
import { Activity } from "lucide-react";
import LeadReachBoard from "./LeadReachBoard";
import MailCraftBoard from "./MailCraftBoard";
import FollowFlowBoard from "./FollowFlowBoard";
import ScheduleManager from "@/components/ScheduleManager";
import AutomationRunner from "@/components/AutomationRunner";

import AppointMateBoard from "./AppointMateBoard";
import GenericAutomationBoard from "./GenericAutomationBoard";
import InvoiceAIBoard from "./InvoiceAIBoard";
import DocuFlowBoard from "./DocuFlowBoard";
import OmniPulseBoard from "./OmniPulseBoard";
import RouteMasterBoard from "./RouteMasterBoard";
import ProofPulseBoard from "./ProofPulseBoard";
import ReminderBotBoard from "./ReminderBotBoard";
import SignSyncBoard from "./SignSyncBoard";
import CaseSyncBoard from "./CaseSyncBoard";
import MaintainBotBoard from "./MaintainBotBoard";
import LeaseSyncBoard from "./LeaseSyncBoard";
import EstiMateBoard from "./EstiMateBoard";
import StatuSyncBoard from "./StatuSyncBoard";
import IntakeBoard from "./IntakeBoard";
import PulsePayBoard from "./PulsePayBoard";
import StockSentinelBoard from "./StockSentinelBoard";
import MemoMindBoard from "./MemoMindBoard";
import TaskGenBoard from "./TaskGenBoard";
import SetupBanner from "@/components/SetupBanner";
export default function AutomationDetailsPage() {
  const params = useParams();
  const router = useRouter();
  const { data: automations, loading } = useAutomations();
  const id = params.id as string;
  
  if (loading) {
     return <div className="animate-pulse bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl h-64 w-full"></div>;
  }

  const automation = automations.find(a => a.id === id);

  if (!automation) {
    return <div className="text-slate-900 dark:text-white p-8">Automation not found</div>;
  }

  const nameParts = automation.name.split(" ");
  const possibleEmoji = nameParts[nameParts.length - 1];
  const hasEmojiMatch = /\p{Emoji}/u.test(possibleEmoji);
  const title = hasEmojiMatch ? nameParts.slice(0, -1).join(" ") : automation.name;

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div>
        <nav className="flex items-center text-sm font-medium mb-4 space-x-2">
          <button 
            onClick={() => router.push('/automations')}
            className="text-slate-500 dark:text-[#888] hover:text-slate-900 dark:hover:text-white transition-colors flex items-center gap-1"
          >
            <Activity size={14} className="mr-1" />
            Automations
          </button>
          <span className="text-slate-300 dark:text-[#444]">/</span>
          <span className="text-slate-900 dark:text-white">{title}</span>
        </nav>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white mb-2">
              {title} Board
            </h1>
            <p className="text-slate-500 dark:text-[#888] text-sm">
              Configure parameters and run {title} manually or via API.
            </p>
          </div>
        </div>
      </div>

      <SetupBanner automationId={id} />

      {id === "leadreach" ? (
        <LeadReachBoard />
      ) : id === "mailcraft" ? (
        <MailCraftBoard />
      ) : id === "followflow" ? (
        <FollowFlowBoard />
      ) : id === "appointmate" ? (
        <AppointMateBoard automation={automation} />
      ) : id === "invoiceai" ? (
        <InvoiceAIBoard />
      ) : id === "docuflow" ? (
        <DocuFlowBoard />
      ) : id === "omnipulse" ? (
        <OmniPulseBoard />
      ) : id === "routemaster" ? (
        <RouteMasterBoard />
      ) : id === "proofpulse" ? (
        <ProofPulseBoard />
      ) : id === "reminderbot" ? (
        <ReminderBotBoard mode="reminder" />
      ) : id === "recallbot" ? (
        <ReminderBotBoard mode="recall" />
      ) : id === "signsync" ? (
        <SignSyncBoard />
      ) : id === "casesync" ? (
        <CaseSyncBoard />
      ) : id === "maintainbot" ? (
        <MaintainBotBoard />
      ) : id === "leasesync" ? (
        <LeaseSyncBoard />
      ) : id === "estimate" ? (
        <EstiMateBoard />
      ) : id === "statusync" ? (
        <StatuSyncBoard />
      ) : id === "claimbot" || id === "screensync" || id === "returnbot" ? (
        <IntakeBoard automation={id} />
      ) : id === "pulsepay" ? (
        <PulsePayBoard />
      ) : id === "stocksentinel" ? (
        <StockSentinelBoard />
      ) : id === "memomind" ? (
        <MemoMindBoard />
      ) : id === "taskgen" ? (
        <TaskGenBoard />
      ) : (
        <GenericAutomationBoard automation={automation} />
      )}
      <ScheduleManager type="automation" targetId={id} />
    </div>
  );
}
