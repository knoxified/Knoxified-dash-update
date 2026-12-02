"use client";
import { SelectField } from "@/components/ui/Select";
import AutomationCard from "@/components/AutomationCard";
import { EmptyState, btnGhost } from "@/components/automation-ui";
import { Search, Settings, X, Plus, Workflow, ArrowRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getMyPlanAccess } from "@/lib/actions/plan-actions";
import { syncAfterAutomationToggle } from "@/lib/actions/system-automation-actions";
import { createClient } from "@/lib/supabase/client";
import { toast } from "sonner";
import { AUTOMATIONS, AUTOMATION_CATALOG_KEYS } from "@/data/automations";

export default function AutomationsPage() {
  const router = useRouter();
  const [automations, setAutomations] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [planLimit, setPlanLimit] = useState<number>(1);
  const [planName, setPlanName] = useState<string>("");
  // Same rule as the voice agent + lib/plan-access.ts: a plan with a price is paid.
  // The 24h swap lock only applies to non-paid plans (trial / expired).
  const [isPaid, setIsPaid] = useState<boolean>(false);
  
  // Settings modal state
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isRuleBuilderOpen, setIsRuleBuilderOpen] = useState(false);
  const [activeAutomation, setActiveAutomation] = useState<any>(null);
  const [settingsJson, setSettingsJson] = useState<string>("");

  const supabase = createClient();

  useEffect(() => {
    let isMounted = true;
    const fetchAutomations = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (isMounted) setCurrentUser(user);
        
        let userAutomationsMap = new Map();
        let catalogByKey = new Map();
        let catalogByName = new Map();
        if (user) {
          const [userAutosRes, catalogRes, planAccess] = await Promise.all([
            supabase.from('user_automations').select('*').eq('user_id', user.id),
            supabase.from('automation_catalog').select('id, key, name, slot_required, trial_eligible, is_active').eq('is_active', true),
            getMyPlanAccess().catch(() => null),
          ]);

          if (userAutosRes.error) {
            console.warn("Could not fetch user automations (expected in mock mode)", userAutosRes.error);
          } else if (userAutosRes.data) {
            userAutosRes.data.forEach(ua => userAutomationsMap.set(ua.automation_id, ua));
          }

          if (catalogRes.error) {
            console.error("Could not fetch automation_catalog -- every automation will show as 'Coming soon' until this is fixed", catalogRes.error);
          } else if (catalogRes.data) {
            catalogRes.data.forEach((c: any) => catalogByKey.set(c.key, c));
            // Fallback match by name (e.g. "ProofPulse" -> id "proofpulse") so Pro-system
            // automations resolve without a hardcoded key for every one.
            catalogRes.data.forEach((c: any) => { if (c.name) catalogByName.set(String(c.name).toLowerCase().replace(/[^a-z0-9]/g, ''), c); });
          }

          if (isMounted && planAccess) {
            setPlanLimit(planAccess.limit);
            setPlanName(planAccess.name);
            setIsPaid(planAccess.paid);
          } else if (isMounted) {
            console.error("Could not load plan access; treating the account as not paid until it loads.");
          }
        }

        // Merge hardcoded automations with real catalog data + user state.
        // Only automations listed in AUTOMATION_CATALOG_KEYS have a real,
        // live backend -- everything else stays catalogId: null, which the
        // toggle handler treats as "Coming soon".
        const merged = AUTOMATIONS.map(aut => {
          const catalogKey = AUTOMATION_CATALOG_KEYS[aut.id];
          const catalog = (catalogKey ? catalogByKey.get(catalogKey) : null) || (aut.id === "appointmate" ? catalogByKey.get("appointment_booking") : null) || catalogByName.get(aut.id) || null;
          const ua = catalog ? userAutomationsMap.get(catalog.id) : null;
          return {
            ...aut,
            catalogId: catalog?.id || null,
            slotRequired: catalog?.slot_required ?? 1,
            trialEligible: catalog?.trial_eligible ?? false,
            user_automation_id: ua?.id || null,
            enabled: ua?.is_enabled || false,
            settings: ua?.settings || {},
            disabledAt: ua?.disabled_at || null,
            lockedUntil: ua?.locked_until || null,
          };
        });
        
        if (isMounted) {
          setAutomations(merged);
        }
      } catch (err: any) {
        console.error("Error fetching automations:", err);
        if (isMounted) toast.error(err.message || "Failed to load automations");
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    fetchAutomations();
    return () => { isMounted = false; };
  }, [supabase]);

  const toggleAutomation = async (aut: any) => {
    if (!currentUser) {
      toast.error("You must be logged in to enable automations");
      return;
    }

    if (!aut.catalogId) {
      toast.info("This automation isn't available to activate yet — check back soon.");
      return;
    }

    const newEnabled = !aut.enabled;
    const nowMs = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;

    // A "self-undo": this exact automation was swapped in earlier (still under
    // its 24h lock) and got disabled early. Turning it back on is always free.
    const isUndo = newEnabled && !!aut.lockedUntil && new Date(aut.lockedUntil).getTime() > nowMs;

    let lockedUntilToSet: string | null = null; // only used when newEnabled is true

    if (newEnabled) {
      const isTrial = planName.toLowerCase().includes("trial");
      if (isTrial && !aut.trialEligible) {
        toast.error("This automation isn't included in the Trial plan. Upgrade to unlock it.");
        return;
      }

      if (!isUndo && !isPaid) {
        // Paid plans have no swap lock. Is a DIFFERENT automation currently sitting in its 24h swap-lock,
        // disabled early? If so, block picking anything but that one until
        // the lock clears (re-enabling IT is always allowed, see isUndo above).
        const lockedElsewhere = automations.find(
          a => a.id !== aut.id && !a.enabled && a.lockedUntil && new Date(a.lockedUntil).getTime() > nowMs
        );
        if (lockedElsewhere) {
          const unlockTime = new Date(lockedElsewhere.lockedUntil).toLocaleString(undefined, {
            month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
          });
          toast.error(
            `${lockedElsewhere.name} is still in its 24h swap window. Re-enable it anytime, or wait until ${unlockTime} to switch to something else — or upgrade for more slots.`
          );
          return;
        }
      }

      const usedSlots = automations
        .filter(a => a.enabled && a.id !== aut.id)
        .reduce((sum, a) => sum + (a.slotRequired ?? 1), 0);

      if (usedSlots + aut.slotRequired > planLimit) {
        toast.error(
          `Your ${planName || "current"} plan allows ${planLimit} active automation${planLimit === 1 ? "" : "s"} at a time. Disable another first, or upgrade for more.`
        );
        return;
      }

      if (isUndo || isPaid) {
        // Paid plans never earn a lock (also clears any stale lock from before upgrading).
        lockedUntilToSet = null;
      } else {
        // Only counts as a "swap" (and earns a fresh 24h lock) if this enable
        // genuinely relies on slots freed by a disable in the last 24h --
        // not just "something happened to be disabled recently" on a plan
        // with plenty of spare capacity anyway.
        const recentlyDisabled = automations.filter(
          a => a.id !== aut.id && !a.enabled && a.disabledAt && (nowMs - new Date(a.disabledAt).getTime()) < DAY_MS
        );
        const recentlyFreedSlots = recentlyDisabled.reduce((sum, a) => sum + (a.slotRequired ?? 1), 0);
        const neededTheFreedSlot = (usedSlots + recentlyFreedSlots + aut.slotRequired) > planLimit;

        lockedUntilToSet = (recentlyDisabled.length > 0 && neededTheFreedSlot)
          ? new Date(nowMs + DAY_MS).toISOString()
          : null;
      }
    }

    const previousState = [...automations];
    
    // Optimistic update
    setAutomations(prev => 
      prev.map(a => a.id === aut.id ? {
        ...a,
        enabled: newEnabled,
        disabledAt: newEnabled ? a.disabledAt : new Date(nowMs).toISOString(),
        lockedUntil: newEnabled ? lockedUntilToSet : a.lockedUntil,
      } : a)
    );
    
    try {
      if (aut.user_automation_id) {
        // Update existing record
        const updatePayload: any = { is_enabled: newEnabled };
        if (!newEnabled) {
          updatePayload.disabled_at = new Date(nowMs).toISOString();
        } else {
          updatePayload.locked_until = lockedUntilToSet;
        }

        const { error } = await supabase
          .from('user_automations')
          .update(updatePayload)
          .eq('id', aut.user_automation_id);
          
        if (error) throw error;
      } else {
        // Insert new record
        const { data, error } = await supabase
          .from('user_automations')
          .insert({
            user_id: currentUser.id,
            automation_id: aut.catalogId,
            is_enabled: newEnabled,
            settings: aut.settings || {},
            locked_until: lockedUntilToSet,
          })
          .select()
          .single();
          
        if (error) throw error;
        
        // Update with the newly created ID
        setAutomations(prev => 
          prev.map(a => a.id === aut.id ? { ...a, user_automation_id: data.id } : a)
        );
      }
      // Keep Systems in step with this switch (and AppointMate's rows as one).
      const syncKey = aut.id === "appointmate" ? "appointmate" : AUTOMATION_CATALOG_KEYS[aut.id];
      if (syncKey) syncAfterAutomationToggle(syncKey).catch(() => {});
      toast.success(`${aut.name} ${newEnabled ? 'enabled' : 'disabled'}`);
    } catch (err: any) {
      console.error("Error toggling automation:", err);
      // Revert optimistic update
      setAutomations(previousState);
      toast.error("Something went wrong. Please try again.");
    }
  };

  const openSettings = (aut: any) => {
    setActiveAutomation(aut);
    setSettingsJson(JSON.stringify(aut.settings || {}, null, 2));
    setIsSettingsOpen(true);
  };

  const saveSettings = async () => {
    if (!currentUser || !activeAutomation) return;

    if (!activeAutomation.catalogId) {
      toast.info("This automation isn't available to activate yet — check back soon.");
      return;
    }
    
    let parsedSettings = {};
    try {
      parsedSettings = JSON.parse(settingsJson);
    } catch (err) {
      toast.error("Invalid JSON structure");
      return;
    }
    
    try {
      if (activeAutomation.user_automation_id) {
        // Update existing
        const { error } = await supabase
          .from('user_automations')
          .update({ settings: parsedSettings })
          .eq('id', activeAutomation.user_automation_id);
          
        if (error) throw error;
      } else {
        // Insert new (implicitly disabled since it hasn't been toggled, but creating record anyway)
        const { data, error } = await supabase
          .from('user_automations')
          .insert({
            user_id: currentUser.id,
            automation_id: activeAutomation.catalogId,
            is_enabled: false,
            settings: parsedSettings
          })
          .select()
          .single();
          
        if (error) throw error;
        
        // Update ID
        setAutomations(prev => 
          prev.map(a => a.id === activeAutomation.id ? { ...a, user_automation_id: data.id } : a)
        );
      }
      
      setAutomations(prev => 
        prev.map(a => a.id === activeAutomation.id ? { ...a, settings: parsedSettings } : a)
      );
      
      toast.success("Settings saved successfully");
      setIsSettingsOpen(false);
    } catch (err: any) {
      console.error("Error saving settings:", err);
      if (err.code === '23503') {
        toast.info("This automation isn't available to activate yet — check back soon.");
      } else {
        toast.error("Failed to save settings. Automation might not be available yet.");
      }
    }
  };

  const filteredAutomations = automations.filter(aut =>
    (category === "All" || aut.category === category) &&
    (aut.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (aut.description && aut.description.toLowerCase().includes(searchQuery.toLowerCase())))
  );
  const usedSlots = automations.filter(a => a.enabled).reduce((sum, a) => sum + (a.slotRequired ?? 1), 0);
  const categories = ["All", ...Array.from(new Set(AUTOMATIONS.map(a => a.category)))];

  if (loading) {
    return (
      <div className="space-y-8 animate-in fade-in duration-700">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <div className="h-8 w-48 bg-slate-200 dark:bg-slate-800 rounded-lg animate-pulse mb-2"></div>
            <div className="h-4 w-96 bg-slate-200 dark:bg-slate-800 rounded-lg animate-pulse"></div>
          </div>
        </div>

        <div className="flex flex-col md:flex-row gap-4 mb-8">
          <div className="h-10 flex-1 max-w-md bg-slate-200 dark:bg-slate-800 rounded-lg animate-pulse"></div>
          <div className="h-10 w-48 bg-slate-200 dark:bg-slate-800 rounded-lg animate-pulse"></div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/5 rounded-xl p-6 flex flex-col h-[280px]">
              <div className="flex items-start justify-between mb-5">
                <div className="flex gap-3 items-center">
                  <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-white/5 animate-pulse"></div>
                  <div>
                    <div className="h-5 w-32 bg-slate-200 dark:bg-white/5 rounded animate-pulse mb-2"></div>
                    <div className="h-4 w-16 bg-slate-200 dark:bg-white/5 rounded animate-pulse"></div>
                  </div>
                </div>
                <div className="h-5 w-9 rounded-full bg-slate-200 dark:bg-white/5 animate-pulse"></div>
              </div>
              
              <div className="space-y-2 mb-4 flex-1 mt-4">
                <div className="h-4 w-full bg-slate-200 dark:bg-white/5 rounded animate-pulse"></div>
                <div className="h-4 w-full bg-slate-200 dark:bg-white/5 rounded animate-pulse"></div>
                <div className="h-4 w-2/3 bg-slate-200 dark:bg-white/5 rounded animate-pulse"></div>
              </div>

              <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-white/5 mt-auto">
                <div className="h-4 w-24 bg-slate-200 dark:bg-white/5 rounded animate-pulse"></div>
                <div className="h-8 w-24 bg-slate-200 dark:bg-white/5 rounded-lg animate-pulse"></div>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-7 animate-in fade-in slide-in-from-bottom-4 duration-700">
      <div className="flex flex-col gap-5 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-white">Automations</h1>
          <p className="mt-2 max-w-xl text-sm text-slate-500 dark:text-slate-400">
            Turn on the automations you need. They run in the background of your business.
          </p>
        </div>
        <div className="w-full md:w-72 rounded-2xl border border-slate-200 dark:border-white/[0.07] bg-white dark:bg-[#0F172A] p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-medium text-slate-900 dark:text-white">Active slots</span>
            <span className="text-sm text-slate-500 dark:text-slate-400"><b className="text-slate-900 dark:text-white">{usedSlots}</b> of {planLimit}</span>
          </div>
          <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-[color:var(--accent)] to-violet-400 shadow-[0_0_10px_var(--accent-glow)] transition-all duration-500"
              style={{ width: `${Math.min(100, planLimit ? (usedSlots / planLimit) * 100 : 0)}%` }}
            />
          </div>
          {planName && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{planName} plan</p>}
        </div>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center">
        <div className="relative w-full md:max-w-sm">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
          <input
            type="text"
            placeholder="Search automations"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0F172A] py-2.5 pl-10 pr-4 text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-[color:var(--accent)] focus:outline-none focus:ring-2 focus:ring-[color:var(--accent)]/25"
          />
        </div>
        <div className="-mx-1 flex min-w-0 gap-2 overflow-x-auto px-1 pb-1">
          {categories.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              aria-pressed={category === c}
              className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]/60 ${
                category === c
                  ? "border-[color:var(--accent)]/50 bg-[color:var(--accent)]/10 text-slate-900 dark:text-[color:var(--accent)] shadow-[0_0_14px_-6px_var(--accent-glow)]"
                  : "border-slate-200 dark:border-white/10 text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/20"
              }`}
            >
              {c}
            </button>
          ))}
        </div>
        <button onClick={() => setIsRuleBuilderOpen(true)} className={`${btnGhost} md:ml-auto shrink-0 whitespace-nowrap`}>
          <Plus size={16} /> Custom rule
        </button>
      </div>

      {filteredAutomations.length === 0 ? (
        <EmptyState title="No automations match" hint="Try a different search or category." />
      ) : (
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
          {filteredAutomations.map((aut, idx) => (
            <AutomationCard
              key={aut.id}
              aut={aut}
              index={idx}
              onOpen={() => router.push(`/automations/${aut.id}`)}
              onToggle={() => toggleAutomation(aut)}
              onSettings={() => openSettings(aut)}
            />
          ))}
        </div>
      )}

      {isSettingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
          <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/10 rounded-xl shadow-2xl w-full max-w-2xl overflow-hidden flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between">
              <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                <Settings size={18} className="text-slate-500 dark:text-[#888]" /> 
                {activeAutomation?.name} Settings
              </h3>
              <button 
                onClick={() => setIsSettingsOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
              >
                <X size={20} />
              </button>
            </div>
            
            <div className="p-6 flex-1 overflow-y-auto">
              <p className="text-sm text-slate-500 dark:text-[#888] mb-4">
                Advanced: edit this automation's settings as JSON. Most people never need this.
              </p>
              
              <textarea
                value={settingsJson}
                onChange={(e) => setSettingsJson(e.target.value)}
                className="w-full h-64 font-mono text-sm bg-slate-50 dark:bg-[#020617] border border-slate-200 dark:border-white/10 rounded-lg p-4 text-slate-900 dark:text-slate-300 focus:outline-none focus:ring-1 focus:ring-[color:var(--accent)] focus:border-[color:var(--accent)]"
                spellCheck={false}
              />
            </div>
            
            <div className="px-6 py-4 bg-slate-50 dark:bg-white/5 border-t border-slate-200 dark:border-white/10 flex justify-end gap-3">
              <button
                onClick={() => setIsSettingsOpen(false)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={saveSettings}
                className="px-4 py-2 rounded-lg text-sm font-medium bg-[color:var(--accent)] hover:opacity-90 text-slate-900 transition-all shadow-[0_0_15px_rgba(0,229,255,0.25)]"
              >
                Save Settings
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Visual Rule Builder Modal */}
      <RuleBuilderModal 
        isOpen={isRuleBuilderOpen} 
        onClose={() => setIsRuleBuilderOpen(false)} 
      />
    </div>
  );
}

// Add the Visual Rule Builder Component locally here (or you can extract to a separate file later)
function RuleBuilderModal({ isOpen, onClose }: { isOpen: boolean, onClose: () => void }) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm animate-in fade-in">
      <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/10 rounded-xl shadow-2xl w-full max-w-3xl overflow-hidden flex flex-col h-[80vh] max-h-[800px]">
        
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-white/10 flex items-center justify-between shrink-0">
          <div>
            <h3 className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Workflow size={18} className="text-[color:var(--accent)]" /> 
              Visual Automation Builder (preview)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Define trigger and action sequences for your agent.</p>
          </div>
          <button 
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
          >
            <X size={20} />
          </button>
        </div>
        
        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 bg-slate-50/50 dark:bg-[#020617]/50 space-y-8">
          
          {/* Trigger Block */}
          <div className="relative">
            <div className="bg-white dark:bg-[#0F172A] border border-slate-200 dark:border-white/10 rounded-xl p-5 shadow-sm">
              <div className="flex items-center gap-2 mb-4 border-b border-slate-100 dark:border-white/5 pb-3">
                <div className="bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">Trigger</div>
                <span className="text-sm font-medium text-slate-900 dark:text-white">When this happens...</span>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Event Type</label>
                  <SelectField className="w-full" options={["Call Ends", "Meeting Booked", "Lead Captured", "Voicemail Received"]} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Condition (Optional)</label>
                  <div className="flex gap-2">
                     <SelectField className="flex-1" options={["Call Outcome", "Duration", "Sentiment"]} />
                    <SelectField className="w-32" options={["Equals", "Contains"]} />
                    <input type="text" placeholder="Value" className="flex-1 bg-slate-50 dark:bg-[#020617] border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-sky-500" defaultValue="Success" />
                  </div>
                </div>
              </div>
            </div>
            
            {/* Connecting Line */}
            <div className="absolute left-8 top-full h-8 w-px bg-[color:var(--accent)]/30"></div>
          </div>

          {/* Action Block 1 */}
          <div className="relative">
            <div className="bg-white dark:bg-[#0F172A] border border-[color:var(--accent)]/30 rounded-xl p-5 shadow-sm ring-1 ring-[color:var(--accent)]/10">
              <div className="flex items-center gap-2 mb-4 border-b border-slate-100 dark:border-white/5 pb-3">
                <div className="bg-[color:var(--accent)]/15 text-[color:var(--accent)] px-2 py-1 rounded text-xs font-bold uppercase tracking-wider">Action</div>
                <span className="text-sm font-medium text-slate-900 dark:text-white">Do this...</span>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Action Provider</label>
                  <SelectField className="w-full" options={["Send SMS (Twilio)", "Create CRM Contact", "Send Email (SendGrid)", "Slack Notification"]} />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-500 dark:text-slate-400 mb-1.5">Message Template</label>
                  <textarea rows={3} placeholder="Hi {{contact.name}}, thanks for speaking with us today..." className="w-full bg-slate-50 dark:bg-[#020617] border border-slate-200 dark:border-white/10 text-slate-900 dark:text-white text-sm rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-sky-500 resize-none" defaultValue="Hi {{caller.name}}, thanks for your time today. We've confirmed your appointment for {{appointment.time}}." />
                </div>
              </div>
            </div>
             {/* Connecting Line */}
             <div className="absolute left-8 top-full h-8 w-px bg-slate-200 dark:bg-white/10 border-l border-dashed"></div>
          </div>

          {/* Add Node Button */}
          <div className="pl-4">
            <button className="flex items-center gap-2 px-4 py-2 bg-slate-100 hover:bg-slate-200 dark:bg-white/5 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300 rounded-lg text-sm font-medium transition-colors border border-slate-200 dark:border-white/10 border-dashed">
              <Plus size={16} /> Add Action
            </button>
          </div>

        </div>
        
        {/* Footer */}
        <div className="px-6 py-4 bg-slate-50 dark:bg-white/5 border-t border-slate-200 dark:border-white/10 flex justify-end gap-3 shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              toast.info("Custom rules aren't available yet. Nothing was saved.");
              onClose();
            }}
            className="px-4 py-2 rounded-lg text-sm font-medium bg-[color:var(--accent)] hover:opacity-90 text-slate-900 transition-all shadow-[0_0_15px_rgba(0,229,255,0.25)]"
          >
            Save Automation
          </button>
        </div>
      </div>
    </div>
  );
}
