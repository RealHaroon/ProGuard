import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarOff,
  Check,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Target,
  X,
} from 'lucide-react';
import { formatTimeWithTz, useTimePrefs } from '../engine/timeFormat';
import {
  DailySessionRitualRecord,
  DailyShieldRuleId,
  DisciplineRules,
} from '../engine/types';

interface DailySessionRitualModalProps {
  open: boolean;
  dateKey: string;
  existingRitual: DailySessionRitualRecord | null;
  initialGoalUsd: number;
  initialDisciplineRules: DisciplineRules;
  initialEodFlattenEnabled: boolean;
  initialEodCutoffEt: string;
  onClose: () => void;
  onLockSession: (payload: Omit<DailySessionRitualRecord, 'lockedAtIso'>) => Promise<void>;
}

const ALL_RULE_IDS: DailyShieldRuleId[] = [
  'daily_max_loss',
  'daily_profit_lock',
  'max_trades_per_day',
  'loss_streak_cooldown',
  'trailing_giveback_guard',
  'eod_auto_flatten',
  'news_blackout_shield',
  'anti_revenge_window',
];

const ESSENTIAL_RULE_IDS: DailyShieldRuleId[] = [
  'daily_max_loss',
  'max_trades_per_day',
  'loss_streak_cooldown',
  'eod_auto_flatten',
  'news_blackout_shield',
];

export const DailySessionRitualModal: React.FC<DailySessionRitualModalProps> = ({
  open,
  dateKey,
  existingRitual,
  initialGoalUsd,
  initialDisciplineRules,
  initialEodFlattenEnabled,
  initialEodCutoffEt,
  onClose,
  onLockSession,
}) => {
  const timePrefs = useTimePrefs();
  const isLockedToday = Boolean(existingRitual);

  const [step, setStep] = useState<1 | 2>(1);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);
  const [confirmDayOff, setConfirmDayOff] = useState(false);

  // Step 2 editable rules & goals (frozen once locked)
  const [goalUsd, setGoalUsd] = useState<number>(initialGoalUsd || 1000);
  const [maxLossUsd, setMaxLossUsd] = useState<number>(1000);
  const [enabledRuleIds, setEnabledRuleIds] = useState<DailyShieldRuleId[]>(ALL_RULE_IDS);
  const [rulesDraft, setRulesDraft] = useState<DisciplineRules>(initialDisciplineRules);
  const [eodEnabled, setEodEnabled] = useState<boolean>(initialEodFlattenEnabled);
  const [eodCutoffEt, setEodCutoffEt] = useState<string>(initialEodCutoffEt || '16:55');
  const [newsBlackoutShield, setNewsBlackoutShield] = useState<boolean>(true);
  const [lockAcknowledged, setLockAcknowledged] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  // Reset draft cleanly whenever a new day opens unlocked
  useEffect(() => {
    if (!open) return;
    if (existingRitual) {
      setGoalUsd(existingRitual.dailyProfitGoalUsd);
      setMaxLossUsd(existingRitual.dailyMaxLossUsd);
      setEnabledRuleIds(existingRitual.enabledRuleIds);
      setRulesDraft(existingRitual.disciplineRules);
      setEodEnabled(existingRitual.eodFlattenEnabled);
      setEodCutoffEt(existingRitual.eodCutoffEt);
      setNewsBlackoutShield(existingRitual.newsBlackoutShield);
      setCheckedIds(existingRitual.preSessionChecklist);
      setStep(2);
      setErrorMsg('');
    } else {
      setStep(1);
      setCheckedIds([]);
      setConfirmDayOff(false);
      setGoalUsd(initialGoalUsd || 1000);
      setMaxLossUsd(1000);
      setEnabledRuleIds(ALL_RULE_IDS);
      setRulesDraft(initialDisciplineRules);
      setEodEnabled(initialEodFlattenEnabled);
      setEodCutoffEt(initialEodCutoffEt || '16:55');
      setNewsBlackoutShield(true);
      setLockAcknowledged(false);
      setErrorMsg('');
    }
  }, [
    open,
    dateKey,
    existingRitual,
    initialGoalUsd,
    initialDisciplineRules,
    initialEodFlattenEnabled,
    initialEodCutoffEt,
  ]);

  if (!open) return null;

  const preSessionItems = [
    {
      id: 'sleep_calm',
      title: 'Sleep & Emotional Baseline',
      text: 'I slept well and I feel calm — not angry, rushed or chasing.',
    },
    {
      id: 'setups_clear',
      title: 'A+ Setup Plan',
      text: "I know my setups for today and I'll only trade those.",
    },
    {
      id: 'accept_max_loss',
      title: 'Hard Daily Stop Acceptance',
      text: `I accept that I stop at $${maxLossUsd.toLocaleString('en-US')} loss today, no exceptions.`,
    },
    {
      id: 'news_checked',
      title: 'Economic Calendar & News Awareness',
      text: "I checked high-impact news times today and won't enter during blackout windows.",
    },
    {
      id: 'stop_honor',
      title: 'Sizing & Stop-Loss Commitment',
      text: 'I will size from my planned risk and never move my stop loss further away.',
    },
  ];

  const allPreSessionChecked = preSessionItems.every((item) => checkedIds.includes(item.id));

  const togglePreItem = (id: string) => {
    if (isLockedToday) return;
    setCheckedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const toggleRuleId = (id: DailyShieldRuleId) => {
    if (isLockedToday) return;
    setEnabledRuleIds((prev) =>
      prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id]
    );
  };

  const formatDateDisplay = () => {
    try {
      const dt = new Date(`${dateKey}T12:00:00Z`);
      return dt.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    } catch {
      return dateKey;
    }
  };

  const handleConfirmDayOff = async () => {
    if (isLockedToday || submitting) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await onLockSession({
        dateKey,
        status: 'day_off',
        timeZone: timePrefs.timeZone,
        preSessionChecklist: checkedIds,
        dailyProfitGoalUsd: goalUsd,
        dailyMaxLossUsd: maxLossUsd,
        enabledRuleIds: [],
        disciplineRules: rulesDraft,
        eodFlattenEnabled: eodEnabled,
        eodCutoffEt,
        newsBlackoutShield: true,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save Day Off state.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLockAndStart = async () => {
    if (isLockedToday || submitting || !lockAcknowledged) return;
    setSubmitting(true);
    setErrorMsg('');
    try {
      await onLockSession({
        dateKey,
        status: 'active_locked',
        timeZone: timePrefs.timeZone,
        preSessionChecklist: checkedIds,
        dailyProfitGoalUsd: Math.max(50, goalUsd),
        dailyMaxLossUsd: Math.max(50, maxLossUsd),
        enabledRuleIds,
        disciplineRules: {
          ...rulesDraft,
          dailyProfitLock: enabledRuleIds.includes('daily_profit_lock')
            ? Math.max(100, rulesDraft.dailyProfitLock ?? 1500)
            : null,
        },
        eodFlattenEnabled: enabledRuleIds.includes('eod_auto_flatten') && eodEnabled,
        eodCutoffEt,
        newsBlackoutShield: enabledRuleIds.includes('news_blackout_shield') && newsBlackoutShield,
      });
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to lock daily rules.');
    } finally {
      setSubmitting(false);
    }
  };

  const rewardRiskRatio = maxLossUsd > 0 ? (goalUsd / maxLossUsd).toFixed(2) : '0.00';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="daily-ritual-title"
    >
      <div
        className="fixed inset-0 bg-black/75 backdrop-blur-sm"
        onClick={() => {
          if (isLockedToday) onClose();
        }}
      />

      <div className="relative z-10 w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-zinc-900/[0.1] dark:border-white/[0.1] bg-white dark:bg-[#111114] shadow-2xl overflow-hidden">
        {/* Top Editorial Header */}
        <div className="px-6 py-5 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400">
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {isLockedToday
                  ? existingRitual?.status === 'day_off'
                    ? 'Daily Contract · Day Off Locked'
                    : 'Daily Contract · Rules Locked'
                  : step === 1
                  ? 'Daily Session Ritual · 01 of 02'
                  : 'Daily Shield Rules · 02 of 02'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatDateDisplay()}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{timePrefs.timeZone}</span>
            </div>

            <h2
              id="daily-ritual-title"
              className="text-xl sm:text-2xl font-extrabold text-zinc-950 dark:text-white font-display tracking-tight"
            >
              {isLockedToday
                ? existingRitual?.status === 'day_off'
                  ? 'Day Off Active — Trading Desk Locked'
                  : "Today's Session Rules & Goal (Locked)"
                : step === 1
                ? 'Pre-Session Check-In'
                : "Set Today's Goal & Shield Rules"}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {!isLockedToday && (
              <div className="inline-flex items-center rounded-xl bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDayOff(false);
                    setStep(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors ${
                    step === 1
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  1. Check-In
                </button>
                <button
                  type="button"
                  disabled={!allPreSessionChecked}
                  onClick={() => {
                    if (allPreSessionChecked) setStep(2);
                  }}
                  className={`px-3 py-1.5 rounded-lg font-semibold transition-colors disabled:opacity-40 ${
                    step === 2
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  2. Rules &amp; Goal
                </button>
              </div>
            )}

            {isLockedToday && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-zinc-900/[0.1] dark:border-white/[0.1] text-zinc-600 dark:text-zinc-300 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.06]"
                aria-label="Close daily session contract"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {errorMsg && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-700 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {/* LOCKED CONTRACT BANNER WHEN REOPENED */}
          {isLockedToday && existingRitual && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/8 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Lock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-xs space-y-0.5">
                  <div className="font-bold text-zinc-950 dark:text-white">
                    {existingRitual.status === 'day_off'
                      ? 'Day Off Confirmed — New Trade Entries Blocked Today'
                      : 'Session Contract Locked — No Modifications Allowed Today'}
                  </div>
                  <div className="text-zinc-600 dark:text-zinc-300">
                    Locked at{' '}
                    <span className="font-mono tabular-nums font-semibold">
                      {formatTimeWithTz(existingRitual.lockedAtIso, {
                        timeZone: timePrefs.timeZone,
                        timeFormat: timePrefs.timeFormat,
                      })}
                    </span>
                    . All rules and goals unlock for fresh review tomorrow ({dateKey} locked).
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* STEP 1: PRE-SESSION CHECK-IN */}
          {step === 1 && !isLockedToday && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
                <span>
                  Tick every honesty check below before your risk shield unlocks for today.
                </span>
                <span className="font-mono tabular-nums font-semibold text-zinc-900 dark:text-white">
                  {checkedIds.length} / {preSessionItems.length} confirmed
                </span>
              </div>

              <div className="divide-y divide-zinc-900/[0.08] dark:divide-white/[0.08] rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] overflow-hidden">
                {preSessionItems.map((item, idx) => {
                  const checked = checkedIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => togglePreItem(item.id)}
                      className={`w-full text-left px-4 py-4 flex items-start gap-3.5 transition-colors min-h-[56px] ${
                        checked
                          ? 'bg-emerald-500/[0.06]'
                          : 'hover:bg-zinc-900/[0.025] dark:hover:bg-white/[0.03]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                          checked
                            ? 'bg-emerald-500 border-emerald-500 text-white'
                            : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C]'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                      </span>
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 text-[11px] text-zinc-500 dark:text-zinc-400">
                          <span className="font-mono">0{idx + 1}.</span>
                          <span>{item.title}</span>
                        </div>
                        <div
                          className={`text-sm font-semibold leading-snug ${
                            checked
                              ? 'text-zinc-950 dark:text-white'
                              : 'text-zinc-800 dark:text-zinc-200'
                          }`}
                        >
                          {item.text}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/60 dark:bg-[#141418] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="text-zinc-700 dark:text-zinc-300 font-medium">
                  If you can&apos;t tick all {preSessionItems.length}, today is a day off.
                </div>
                {!confirmDayOff ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDayOff(true)}
                    className="inline-flex items-center gap-1.5 text-amber-600 dark:text-amber-400 font-semibold hover:underline"
                  >
                    <CalendarOff className="w-3.5 h-3.5" />
                    <span>Not 100% ready — take today off</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDayOff(false)}
                      className="text-zinc-500 hover:text-zinc-900 dark:hover:text-white font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleConfirmDayOff()}
                      className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 font-semibold text-amber-700 dark:text-amber-300 hover:bg-amber-500/25"
                    >
                      Confirm Day Off (Lock Entries)
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 2: EDITABLE GOAL & SHIELD RULES CHECKLIST (OR LOCKED SUMMARY) */}
          {(step === 2 || isLockedToday) && (
            <div className="space-y-5">
              {/* Daily Goal & Hard Max Loss Card */}
              <div className="rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Target className="w-4 h-4 text-emerald-500 shrink-0" />
                    <div>
                      <div className="text-sm font-bold text-zinc-950 dark:text-white font-display">
                        Today&apos;s Financial Targets
                      </div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">
                        Edit your profit goal and daily loss ceiling before locking.
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                    Goal / Risk Ratio: <strong className="text-zinc-950 dark:text-white">{rewardRiskRatio}R</strong>
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                      Daily Profit Goal ($)
                    </label>
                    <input
                      type="number"
                      min={50}
                      step={50}
                      disabled={isLockedToday}
                      value={goalUsd}
                      onChange={(e) => setGoalUsd(Math.max(50, Number(e.target.value)))}
                      className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3.5 py-2.5 text-lg font-extrabold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 disabled:opacity-65"
                    />
                    {!isLockedToday && (
                      <div className="flex flex-wrap gap-1.5">
                        {[500, 1000, 1500, 2500].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setGoalUsd(preset)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono tabular-nums border transition-colors ${
                              goalUsd === preset
                                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-semibold'
                                : 'border-zinc-900/[0.08] dark:border-white/[0.08] text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                            }`}
                          >
                            ${preset.toLocaleString()}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-300">
                      Hard Daily Max Loss Stop ($)
                    </label>
                    <input
                      type="number"
                      min={100}
                      step={50}
                      disabled={isLockedToday}
                      value={maxLossUsd}
                      onChange={(e) => setMaxLossUsd(Math.max(100, Number(e.target.value)))}
                      className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-3.5 py-2.5 text-lg font-extrabold font-mono tabular-nums text-rose-500 disabled:opacity-65"
                    />
                    {!isLockedToday && (
                      <div className="flex flex-wrap gap-1.5">
                        {[500, 750, 1000, 1500].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setMaxLossUsd(preset)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-mono tabular-nums border transition-colors ${
                              maxLossUsd === preset
                                ? 'border-rose-500 bg-rose-500/15 text-rose-600 dark:text-rose-300 font-semibold'
                                : 'border-zinc-900/[0.08] dark:border-white/[0.08] text-zinc-500 hover:text-zinc-900 dark:hover:text-white'
                            }`}
                          >
                            -${preset.toLocaleString()}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Selectable Shield Rules Checklist */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <SlidersHorizontal className="w-4 h-4 text-emerald-500 shrink-0" />
                    <div>
                      <div className="text-sm font-bold text-zinc-950 dark:text-white font-display">
                        Choose Shield Rules to Apply Today
                      </div>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400">
                        {enabledRuleIds.length} of {ALL_RULE_IDS.length} protection rules selected
                      </div>
                    </div>
                  </div>

                  {!isLockedToday && (
                    <div className="flex items-center gap-3 text-xs">
                      <button
                        type="button"
                        onClick={() => setEnabledRuleIds(ALL_RULE_IDS)}
                        className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        Select All Rules
                      </button>
                      <button
                        type="button"
                        onClick={() => setEnabledRuleIds(ESSENTIAL_RULE_IDS)}
                        className="font-medium text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                      >
                        Essentials Only
                      </button>
                    </div>
                  )}
                </div>

                <div className="divide-y divide-zinc-900/[0.08] dark:divide-white/[0.08] rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#141418] overflow-hidden">
                  {/* 1. Daily Max Loss Shield */}
                  <RuleChecklistRow
                    checked={enabledRuleIds.includes('daily_max_loss')}
                    locked={isLockedToday}
                    title="Hard Daily Max Loss Shield"
                    description="Blocks all new entries and triggers protection once daily net drawdown reaches your loss stop."
                    onToggle={() => toggleRuleId('daily_max_loss')}
                  >
                    <span className="text-[11px] font-mono tabular-nums text-rose-500 font-semibold">
                      Stop at -${maxLossUsd.toLocaleString()}
                    </span>
                  </RuleChecklistRow>

                  {/* 2. Daily Profit Lock */}
                  <RuleChecklistRow
                    checked={enabledRuleIds.includes('daily_profit_lock')}
                    locked={isLockedToday}
                    title="Daily Profit Lock"
                    description="Automatically locks in green days once cumulative session profit reaches your walk-away lock."
                    onToggle={() => toggleRuleId('daily_profit_lock')}
                  >
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
                      <span>Lock at ($)</span>
                      <input
                        type="number"
                        min={100}
                        step={100}
                        disabled={isLockedToday || !enabledRuleIds.includes('daily_profit_lock')}
                        value={rulesDraft.dailyProfitLock ?? 1500}
                        onChange={(e) =>
                          setRulesDraft((prev) => ({
                            ...prev,
                            dailyProfitLock: Math.max(100, Number(e.target.value)),
                          }))
                        }
                        className="w-20 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-50"
                      />
                    </label>
                  </RuleChecklistRow>

                  {/* 3. Max Trades Per Day */}
                  <RuleChecklistRow
                    checked={enabledRuleIds.includes('max_trades_per_day')}
                    locked={isLockedToday}
                    title="Max Trades Per Day Cap"
                    description="Prevents overtrading and mid-session chop by blocking entries after your trade limit."
                    onToggle={() => toggleRuleId('max_trades_per_day')}
                  >
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
                      <span>Max trades</span>
                      <input
                        type="number"
                        min={1}
                        max={50}
                        disabled={isLockedToday || !enabledRuleIds.includes('max_trades_per_day')}
                        value={rulesDraft.maxTradesPerDay}
                        onChange={(e) =>
                          setRulesDraft((prev) => ({
                            ...prev,
                            maxTradesPerDay: Math.max(1, Number(e.target.value)),
                          }))
                        }
                        className="w-16 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-50"
                      />
                    </label>
                  </RuleChecklistRow>

                  {/* 4. Loss Streak Cool-Down */}
                  <RuleChecklistRow
                    checked={enabledRuleIds.includes('loss_streak_cooldown')}
                    locked={isLockedToday}
                    title="Loss Streak Cool-Down Timer"
                    description="Engages a mandatory trading pause after consecutive losing trades to reset focus."
                    onToggle={() => toggleRuleId('loss_streak_cooldown')}
                  >
                    <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                      <input
                        type="number"
                        min={1}
                        max={10}
                        disabled={isLockedToday || !enabledRuleIds.includes('loss_streak_cooldown')}
                        value={rulesDraft.maxConsecutiveLosses}
                        onChange={(e) =>
                          setRulesDraft((prev) => ({
                            ...prev,
                            maxConsecutiveLosses: Math.max(1, Number(e.target.value)),
                          }))
                        }
                        className="w-12 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-1.5 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-50"
                      />
                      <span>losses →</span>
                      <input
                        type="number"
                        min={5}
                        max={120}
                        step={5}
                        disabled={isLockedToday || !enabledRuleIds.includes('loss_streak_cooldown')}
                        value={rulesDraft.cooldownMin}
                        onChange={(e) =>
                          setRulesDraft((prev) => ({
                            ...prev,
                            cooldownMin: Math.max(5, Number(e.target.value)),
                          }))
                        }
                        className="w-14 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-1.5 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-50"
                      />
                      <span>min</span>
                    </div>
                  </RuleChecklistRow>

                  {/* 5. Trailing Profit Giveback Guard */}
                  <RuleChecklistRow
                    checked={enabledRuleIds.includes('trailing_giveback_guard')}
                    locked={isLockedToday}
                    title="Trailing Profit Giveback Guard"
                    description="Blocks entries if you give back too much of your intraday profit peak."
                    onToggle={() => toggleRuleId('trailing_giveback_guard')}
                  >
                    <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                      <span>Max</span>
                      <input
                        type="number"
                        min={10}
                        max={90}
                        step={5}
                        disabled={isLockedToday || !enabledRuleIds.includes('trailing_giveback_guard')}
                        value={Math.round(rulesDraft.givebackPct * 100)}
                        onChange={(e) =>
                          setRulesDraft((prev) => ({
                            ...prev,
                            givebackPct: Math.min(0.9, Math.max(0.1, Number(e.target.value) / 100)),
                          }))
                        }
                        className="w-14 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-1.5 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-50"
                      />
                      <span>% above $</span>
                      <input
                        type="number"
                        min={100}
                        step={50}
                        disabled={isLockedToday || !enabledRuleIds.includes('trailing_giveback_guard')}
                        value={rulesDraft.givebackMinPeak}
                        onChange={(e) =>
                          setRulesDraft((prev) => ({
                            ...prev,
                            givebackMinPeak: Math.max(100, Number(e.target.value)),
                          }))
                        }
                        className="w-16 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-1.5 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-50"
                      />
                    </div>
                  </RuleChecklistRow>

                  {/* 6. Auto EOD Flatten */}
                  <RuleChecklistRow
                    checked={enabledRuleIds.includes('eod_auto_flatten')}
                    locked={isLockedToday}
                    title="End-of-Day Auto-Flatten"
                    description="Automatically closes open positions before firm settlement cutoff so nothing holds overnight."
                    onToggle={() => {
                      toggleRuleId('eod_auto_flatten');
                      setEodEnabled(!enabledRuleIds.includes('eod_auto_flatten'));
                    }}
                  >
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
                      <span>Cutoff (ET)</span>
                      <input
                        type="time"
                        disabled={isLockedToday || !enabledRuleIds.includes('eod_auto_flatten')}
                        value={eodCutoffEt}
                        onChange={(e) => setEodCutoffEt(e.target.value)}
                        className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-2 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-50"
                      />
                    </label>
                  </RuleChecklistRow>

                  {/* 7. High-Impact News Blackout Shield */}
                  <RuleChecklistRow
                    checked={enabledRuleIds.includes('news_blackout_shield')}
                    locked={isLockedToday}
                    title="High-Impact News Blackout Shield"
                    description="Enforces prop-firm CPI, FOMC, and NFP blackout windows automatically on order entry."
                    onToggle={() => {
                      toggleRuleId('news_blackout_shield');
                      setNewsBlackoutShield(!enabledRuleIds.includes('news_blackout_shield'));
                    }}
                  >
                    <span className="text-[11px] font-mono text-zinc-500">Firm Window Guard</span>
                  </RuleChecklistRow>

                  {/* 8. Anti-Revenge Entry Pause */}
                  <RuleChecklistRow
                    checked={enabledRuleIds.includes('anti_revenge_window')}
                    locked={isLockedToday}
                    title="Anti-Revenge Re-Entry Window"
                    description="Blocks immediate impulsive re-entries right after a losing stop-out."
                    onToggle={() => toggleRuleId('anti_revenge_window')}
                  >
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-zinc-500">
                      <span>Wait</span>
                      <input
                        type="number"
                        min={1}
                        max={30}
                        disabled={isLockedToday || !enabledRuleIds.includes('anti_revenge_window')}
                        value={rulesDraft.revengeWindowMin}
                        onChange={(e) =>
                          setRulesDraft((prev) => ({
                            ...prev,
                            revengeWindowMin: Math.max(1, Number(e.target.value)),
                          }))
                        }
                        className="w-14 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] px-1.5 py-1 font-mono text-zinc-950 dark:text-white disabled:opacity-50"
                      />
                      <span>min</span>
                    </label>
                  </RuleChecklistRow>
                </div>
              </div>

              {/* Explicit No-Modification Warning & Confirmation */}
              {!isLockedToday && (
                <div className="rounded-2xl border border-amber-500/35 bg-amber-500/[0.07] p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="text-xs space-y-1">
                      <div className="font-bold text-zinc-950 dark:text-white">
                        Permanent Daily Lock Notice — Read Before Starting
                      </div>
                      <p className="text-zinc-600 dark:text-zinc-300 leading-relaxed">
                        Once you lock today&apos;s profit goal and shield rules, <strong>no modifications, goal edits, or rule overrides</strong> are permitted until tomorrow&apos;s trading day.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setLockAcknowledged((v) => !v)}
                    className="w-full text-left flex items-center gap-3 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white/80 dark:bg-[#141418] px-3.5 py-3 text-xs font-semibold text-zinc-900 dark:text-white min-h-[44px]"
                  >
                    <span
                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
                        lockAcknowledged
                          ? 'bg-emerald-500 border-emerald-500 text-white'
                          : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C]'
                      }`}
                    >
                      {lockAcknowledged && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
                    </span>
                    <span>
                      I understand: once locked for today, my goal and shield rules cannot be changed until tomorrow.
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Sticky Footer Actions */}
        <div className="px-6 py-4 border-t border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50/70 dark:bg-[#0C0C0F] flex flex-wrap items-center justify-between gap-3">
          {isLockedToday ? (
            <>
              <div className="text-xs text-zinc-500 dark:text-zinc-400 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                <span>
                  {existingRitual?.status === 'day_off'
                    ? 'Day Off active — entries locked until tomorrow.'
                    : `${enabledRuleIds.length} shield rules & $${goalUsd.toLocaleString()} goal locked for today.`}
                </span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="pg-btn-primary px-5 py-2.5 text-xs min-h-[42px]"
              >
                Close
              </button>
            </>
          ) : step === 1 ? (
            <>
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirmDayOff()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-900/[0.12] dark:border-white/[0.12] px-4 py-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] min-h-[42px]"
              >
                <CalendarOff className="w-3.5 h-3.5 text-amber-500" />
                <span>Take Day Off</span>
              </button>

              <button
                type="button"
                disabled={!allPreSessionChecked}
                onClick={() => setStep(2)}
                className="pg-btn-primary disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-2 px-5 py-2.5 text-xs min-h-[42px]"
              >
                <span>Continue to Rules &amp; Goal</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setStep(1)}
                className="rounded-xl border border-zinc-900/[0.12] dark:border-white/[0.12] px-4 py-2.5 text-xs font-semibold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-900/[0.04] dark:hover:bg-white/[0.05] min-h-[42px]"
              >
                Back to Check-In
              </button>

              <button
                type="button"
                disabled={!lockAcknowledged || submitting}
                onClick={() => void handleLockAndStart()}
                className="pg-btn-primary disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-2 px-5 py-2.5 text-xs min-h-[42px]"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>
                  {submitting ? 'Locking Session...' : 'Lock Rules & Start My Session'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

interface RuleChecklistRowProps {
  checked: boolean;
  locked: boolean;
  title: string;
  description: string;
  onToggle: () => void;
  children?: React.ReactNode;
}

const RuleChecklistRow: React.FC<RuleChecklistRowProps> = ({
  checked,
  locked,
  title,
  description,
  onToggle,
  children,
}) => (
  <div
    className={`px-4 py-3.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${
      checked ? 'bg-emerald-500/[0.04]' : 'opacity-65'
    }`}
  >
    <button
      type="button"
      disabled={locked}
      onClick={onToggle}
      className="flex items-start gap-3 text-left flex-1 min-w-[220px] disabled:cursor-default"
    >
      <span
        className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${
          checked
            ? 'bg-emerald-500 border-emerald-500 text-white'
            : 'border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C]'
        } ${locked ? 'opacity-80' : ''}`}
      >
        {checked && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
      </span>
      <div className="space-y-0.5">
        <div className="text-xs font-bold text-zinc-950 dark:text-white">{title}</div>
        <div className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-snug">
          {description}
        </div>
      </div>
    </button>

    {children && <div className="shrink-0 pl-8 sm:pl-0">{children}</div>}
  </div>
);
