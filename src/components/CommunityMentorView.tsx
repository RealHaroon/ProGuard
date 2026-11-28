import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import {
  CheckCircle2,
  Circle,
  ClipboardCheck,
  GraduationCap,
  HelpCircle,
  MessageSquarePlus,
  Send,
  ThumbsUp,
  UserPlus,
  Users,
} from 'lucide-react';
import { isVerifiedWithinHours } from '../engine/copierAndDiscipline';
import {
  CommunityPost,
  CopierMode,
  LedgerEntryRecord,
  MentorCohortMember,
  SupportTicket,
  TradingAccount,
} from '../engine/types';

interface CommunityMentorViewProps {
  accounts: TradingAccount[];
  ledger: LedgerEntryRecord[];
  dailyPnlTarget: number;
  copierMode: CopierMode;
  eodAutoFlattenEnabled: boolean;
  brokerAuditDone?: boolean;
  onJumpToTab: (tab: 'console' | 'copier' | 'rules' | 'infra' | 'ledger' | 'account') => void;
}

const KNOWLEDGE_BASE = [
  {
    q: 'How does the 92% instant auto-close + 85% early close work?',
    a: 'Every SSE tick runs in microseconds on both client and server. Warning fires at 70%, entries lock at 80%, and flatten commands execute automatically at 85% (or 92% hard stop) or when loss velocity exceeds your 10-second predictive horizon.',
  },
  {
    q: 'What is the difference between Cloud Copier and Local Low-Latency Bridge?',
    a: 'Cloud Mode routes orders through the ProGuard Express server and multi-broker adapters (Tradovate, Rithmic, ProjectX, cTrader). Local Bridge Mode routes directly to a downloadable localhost workstation daemon (127.0.0.1:8787) forwarding to NinjaTrader 8 ATI / MT5 for sub-millisecond dispatch.',
  },
  {
    q: 'How do I share my verified track record with an investor or mentor?',
    a: 'Open Verified Ledger, choose the scopes (summary, history, payouts, accounts) and expiry hours, then generate a SHA-256 hashed link. Share the ?share= link or raw token directly; you can revoke access in one click.',
  },
  {
    q: 'Why did my prop firm enter Rule Quarantine?',
    a: 'If the Rule Watcher detects a snapshot hash change or rules are older than 1 hour, ProGuard blocks new entries automatically while keeping exits and auto-flatten live until you review and sign off.',
  },
];

export const CommunityMentorView: React.FC<CommunityMentorViewProps> = ({
  accounts,
  ledger,
  dailyPnlTarget,
  copierMode,
  eodAutoFlattenEnabled,
  brokerAuditDone = false,
  onJumpToTab,
}) => {
  const [subTab, setSubTab] = useState<'onboarding' | 'mentor' | 'community' | 'support'>('onboarding');

  // Shared server-persisted Community Feed state (#34)
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [postSymbol, setPostSymbol] = useState('NQ');
  const [postBias, setPostBias] = useState<CommunityPost['bias']>('Bullish');
  const [postTitle, setPostTitle] = useState('');
  const [postBody, setPostBody] = useState('');

  // Persisted Live Mentor Cohort + Token Inspector (#35)
  const [cohort, setCohort] = useState<MentorCohortMember[]>([]);
  const [studentToken, setStudentToken] = useState('');
  const [studentStatus, setStudentStatus] = useState('');
  const [inspectedStudent, setInspectedStudent] = useState<{
    ownerName: string;
    label: string;
    netPnl?: number;
    winRate?: number;
    tradesCount: number;
  } | null>(null);
  const [noteSaveFeedback, setNoteSaveFeedback] = useState('');

  // Shared server-persisted Support Tickets state (#34)
  const [kbQuery, setKbQuery] = useState('');
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState<SupportTicket['category']>('Broker API');
  const [ticketPriority, setTicketPriority] = useState<SupportTicket['priority']>('Normal');
  const [ticketMessage, setTicketMessage] = useState('');

  useEffect(() => {
    void (async () => {
      try {
        const [pResp, tResp, mResp] = await Promise.all([
          apiFetch('/api/community/posts'),
          apiFetch('/api/support/tickets'),
          apiFetch('/api/mentor/cohort'),
        ]);
        if (pResp.ok) {
          const d = await pResp.json();
          if (Array.isArray(d.posts)) setPosts(d.posts);
        }
        if (tResp.ok) {
          const d = await tResp.json();
          if (Array.isArray(d.tickets)) setTickets(d.tickets);
        }
        if (mResp.ok) {
          const d = await mResp.json();
          if (Array.isArray(d.cohort)) setCohort(d.cohort);
        }
      } catch {
        // Ignore transient network error
      }
    })();
  }, []);

  const onboardingSteps = useMemo(
    () => [
      {
        id: 'ob-1',
        title: 'Configure Prop Accounts & Multi-Asset Symbols',
        done: accounts.length >= 1,
        actionLabel: 'Risk Console',
        tab: 'console' as const,
      },
      {
        id: 'ob-2',
        title: 'Verify Firm Rules Within 1-Hour Freshness Window',
        done: accounts.every((a) => isVerifiedWithinHours(a.verifiedOn, undefined, 1) && a.status !== 'quarantined'),
        actionLabel: 'Firm Rules',
        tab: 'rules' as const,
      },
      {
        id: 'ob-3',
        title: 'Set Daily P&L Profit Target & EOD Auto-Flatten',
        done: dailyPnlTarget > 0 && eodAutoFlattenEnabled,
        actionLabel: 'Console Settings',
        tab: 'console' as const,
      },
      {
        id: 'ob-4',
        title: 'Choose Cloud or Local Copier Bridge Mode',
        done: copierMode === 'cloud' || copierMode === 'local',
        actionLabel: 'Trade Copier',
        tab: 'copier' as const,
      },
      {
        id: 'ob-5',
        title: 'Connect Broker Adapter & Test 5-Step Conformance',
        done: brokerAuditDone,
        actionLabel: 'Brokers & Security',
        tab: 'infra' as const,
      },
      {
        id: 'ob-6',
        title: 'Verify Immutable SHA-256 Ledger Integrity',
        done: ledger.length > 0,
        actionLabel: 'Verified Ledger',
        tab: 'ledger' as const,
      },
    ],
    [accounts, brokerAuditDone, copierMode, dailyPnlTarget, eodAutoFlattenEnabled, ledger.length]
  );

  const completedSteps = onboardingSteps.filter((s) => s.done).length;

  const handleLoadStudentShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentToken.trim()) return;
    setStudentStatus('Fetching student verified record...');
    try {
      const resp = await apiFetch(`/api/share/${encodeURIComponent(studentToken.trim())}`);
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setStudentStatus(data.error || `HTTP ${resp.status}`);
        setInspectedStudent(null);
      } else {
        setInspectedStudent({
          ownerName: data.ownerName,
          label: data.label,
          netPnl: data.data?.summary?.netPnl,
          winRate: data.data?.summary?.winRate,
          tradesCount: Array.isArray(data.data?.history) ? data.data.history.length : 0,
        });
        setStudentStatus(`Loaded verified record for ${data.ownerName}`);
      }
    } catch (err) {
      setStudentStatus(err instanceof Error ? err.message : 'Unable to fetch student link');
    }
  };

  const handleEnrollStudentToCohort = async () => {
    if (!studentToken.trim()) return;
    setStudentStatus('Enrolling student token into persisted cohort...');
    try {
      const resp = await apiFetch('/api/mentor/cohort', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareToken: studentToken.trim(), note: 'Verified live token enrolled by mentor.' }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        setStudentStatus(data.error || `HTTP ${resp.status}`);
      } else {
        setCohort(data.cohort || []);
        setStudentStatus(`Enrolled ${data.member?.name || 'student'} into persistent Mentor Cohort.`);
      }
    } catch (err) {
      setStudentStatus(err instanceof Error ? err.message : 'Enroll failed');
    }
  };

  const handleSaveCohortNote = async (id: string, note: string) => {
    setCohort((prev) => prev.map((m) => (m.id === id ? { ...m, note } : m)));
    try {
      const resp = await apiFetch(`/api/mentor/cohort/${encodeURIComponent(id)}/note`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      });
      if (resp.ok) {
        setNoteSaveFeedback('Coaching note saved');
        setTimeout(() => setNoteSaveFeedback(''), 2000);
      }
    } catch {
      // ignore transient
    }
  };

  const handleAddPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!postTitle.trim() || !postBody.trim()) return;
    try {
      const resp = await apiFetch('/api/community/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          author: 'ProGuard Trader',
          badge: `${accounts.length} Active Accounts`,
          symbol: postSymbol.trim().toUpperCase() || 'NQ',
          bias: postBias,
          title: postTitle.trim(),
          body: postBody.trim(),
        }),
      });
      if (resp.ok) {
        const d = await resp.json();
        if (Array.isArray(d.posts)) setPosts(d.posts);
        setPostTitle('');
        setPostBody('');
      }
    } catch {
      // ignore transient error
    }
  };

  const handleLikePost = async (id: string) => {
    setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, likes: p.likes + 1 } : p)));
    try {
      const resp = await apiFetch(`/api/community/posts/${encodeURIComponent(id)}/like`, { method: 'POST' });
      if (resp.ok) {
        const d = await resp.json();
        if (Array.isArray(d.posts)) setPosts(d.posts);
      }
    } catch {
      // ignore transient
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ticketSubject.trim() || !ticketMessage.trim()) return;
    try {
      const resp = await apiFetch('/api/support/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: ticketSubject.trim(),
          category: ticketCategory,
          priority: ticketPriority,
          message: ticketMessage.trim(),
        }),
      });
      if (resp.ok) {
        const d = await resp.json();
        if (Array.isArray(d.tickets)) setTickets(d.tickets);
        setTicketSubject('');
        setTicketMessage('');
      }
    } catch {
      // ignore transient
    }
  };

  const handleCycleTicketStatus = async (ticket: SupportTicket) => {
    const nextStatus: SupportTicket['status'] =
      ticket.status === 'Open' ? 'In Review' : ticket.status === 'In Review' ? 'Resolved' : 'Open';
    try {
      const resp = await apiFetch(`/api/support/tickets/${encodeURIComponent(ticket.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (resp.ok) {
        const d = await resp.json();
        if (Array.isArray(d.tickets)) setTickets(d.tickets);
      }
    } catch {
      // ignore transient
    }
  };

  const filteredKb = KNOWLEDGE_BASE.filter(
    (item) =>
      !kbQuery.trim() ||
      item.q.toLowerCase().includes(kbQuery.toLowerCase()) ||
      item.a.toLowerCase().includes(kbQuery.toLowerCase())
  );

  return (
    <div className="space-y-6">
      {/* Sub-navigation bar */}
      <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {([
            ['onboarding', 'Onboarding Checklist', ClipboardCheck],
            ['mentor', 'Mentor Dashboard', GraduationCap],
            ['community', 'Trader Community', Users],
            ['support', 'Help & Support Desk', HelpCircle],
          ] as const).map(([key, label, Icon]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                subTab === key
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{label}</span>
            </button>
          ))}
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          Setup {completedSteps}/{onboardingSteps.length} Complete
        </span>
      </div>

      {/* 1. Guided Trader Onboarding */}
      {subTab === 'onboarding' && (
        <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Guided Trader Setup &amp; Risk Readiness
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Live state checklist synced to your active accounts, firm verifications, and copier protection gates.
              </p>
            </div>
            <span className="text-sm font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {Math.round((completedSteps / onboardingSteps.length) * 100)}% Ready
            </span>
          </div>

          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-200"
              style={{ width: `${(completedSteps / onboardingSteps.length) * 100}%` }}
            />
          </div>

          <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
            {onboardingSteps.map((step) => (
              <div key={step.id} className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5">
                  {step.done ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                  )}
                  <span
                    className={`font-medium ${
                      step.done ? 'text-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {step.title}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => onJumpToTab(step.tab)}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Open {step.actionLabel}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Mentor Oversight Dashboard */}
      {subTab === 'mentor' && (
        <div className="space-y-6">
          <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Inspect Student Consent Share Token
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paste any student&apos;s <code className="font-mono">pg_share_...</code> token (generated in Verified Ledger) to inspect their real-time verified stats.
              </p>
            </div>
            <form onSubmit={(e) => void handleLoadStudentShare(e)} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={studentToken}
                onChange={(e) => setStudentToken(e.target.value)}
                placeholder="Paste student share token (e.g. pg_share_...)"
                className="flex-1 min-w-[220px] rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs font-mono text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                className="rounded-lg pg-btn-primary px-4 py-2 text-xs font-semibold  whitespace-nowrap shrink-0"
              >
                Load Student Record
              </button>
              <button
                type="button"
                onClick={() => void handleEnrollStudentToCohort()}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-sky-600 dark:text-sky-300 hover:bg-emerald-500/20 whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Enroll in Cohort</span>
              </button>
            </form>
            {studentStatus && <div className="text-xs text-slate-500">{studentStatus}</div>}
            {inspectedStudent && (
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <div className="text-slate-500 dark:text-slate-300">Trader</div>
                  <div className="font-semibold text-slate-900 dark:text-white">{inspectedStudent.ownerName}</div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-300">Verified Net P&amp;L</div>
                  <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                    {inspectedStudent.netPnl !== undefined ? `$${inspectedStudent.netPnl.toFixed(2)}` : 'Hidden'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-300">Win Rate</div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white">
                    {inspectedStudent.winRate !== undefined ? `${inspectedStudent.winRate.toFixed(1)}%` : 'Hidden'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500 dark:text-slate-300">Shared Trades</div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white">{inspectedStudent.tradesCount}</div>
                </div>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                Mentored Desk Cohort Risk &amp; Coaching Notes
              </h3>
              {noteSaveFeedback && (
                <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{noteSaveFeedback}</span>
              )}
            </div>
            <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
              {cohort.map((m) => (
                <div key={m.id} className="py-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white text-sm">{m.name}</span>
                      {m.verifiedLive && (
                        <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">LIVE TOKEN</span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums">
                      <span className={m.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-500 font-semibold'}>
                        {m.netPnl >= 0 ? `+$${m.netPnl.toLocaleString()}` : `-$${Math.abs(m.netPnl).toLocaleString()}`}
                      </span>
                      <span>Win {m.winRate}%</span>
                      <span>DD Eff {m.ddEfficiency}%</span>
                      <span className={m.maxLimitUsedPct >= 60 ? 'text-amber-500 font-semibold' : 'text-slate-500'}>
                        Peak Limit {m.maxLimitUsedPct}%
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={m.note}
                      onChange={(e) =>
                        setCohort((prev) => prev.map((x) => (x.id === m.id ? { ...x, note: e.target.value } : x)))
                      }
                      onBlur={(e) => void handleSaveCohortNote(m.id, e.target.value)}
                      className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-1.5 text-slate-700 dark:text-slate-200"
                      aria-label={`Coaching note for ${m.name}`}
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveCohortNote(m.id, m.note)}
                      className="rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      Save Note
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3. Trader Community Playbook Feed */}
      {subTab === 'community' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddPost}
            className="lg:col-span-4 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-3 h-fit"
          >
            <div className="flex items-center gap-2">
              <MessageSquarePlus className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Share Setup &amp; Risk Playbook
              </h2>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-slate-500 mb-1">Symbol</label>
                <input
                  type="text"
                  value={postSymbol}
                  onChange={(e) => setPostSymbol(e.target.value)}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 font-mono text-slate-900 dark:text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Bias</label>
                <select
                  value={postBias}
                  onChange={(e) => setPostBias(e.target.value as CommunityPost['bias'])}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
                >
                  <option value="Bullish">Bullish</option>
                  <option value="Bearish">Bearish</option>
                  <option value="Neutral">Neutral</option>
                  <option value="Review">Review</option>
                </select>
              </div>
            </div>
            <div className="text-xs">
              <label className="block text-slate-500 mb-1">Title</label>
              <input
                type="text"
                placeholder="e.g. ES VWAP Bounce Playbook"
                value={postTitle}
                onChange={(e) => setPostTitle(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                required
              />
            </div>
            <div className="text-xs">
              <label className="block text-slate-500 mb-1">Execution &amp; Risk Plan</label>
              <textarea
                rows={3}
                placeholder="Invalidation, target, and prop rule buffer..."
                value={postBody}
                onChange={(e) => setPostBody(e.target.value)}
                className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] p-3 text-slate-900 dark:text-white"
                required
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-lg bg-sky-600 py-2 text-xs font-semibold text-white hover:bg-sky-500"
            >
              Publish to Trader Feed
            </button>
          </form>

          <div className="lg:col-span-8 space-y-3">
            {posts.map((p) => (
              <div
                key={p.id}
                className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900 dark:text-white">{p.author}</span>
                    <span className="text-slate-500">· {p.badge}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">{p.symbol}</span>
                    <span
                      className={`font-semibold ${
                        p.bias === 'Bullish'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : p.bias === 'Bearish'
                          ? 'text-rose-500'
                          : 'text-slate-500'
                      }`}
                    >
                      {p.bias}
                    </span>
                    <span className="text-slate-400">{p.createdAt}</span>
                  </div>
                </div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{p.title}</h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{p.body}</p>
                <div className="pt-1 flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleLikePost(p.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <ThumbsUp className="w-3.5 h-3.5 text-emerald-500" />
                    <span className="font-mono tabular-nums">{p.likes}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Knowledge Base & Support Desk */}
      {subTab === 'support' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Knowledge Base &amp; Operator Runbook
              </h2>
              <input
                type="text"
                value={kbQuery}
                onChange={(e) => setKbQuery(e.target.value)}
                placeholder="Search docs..."
                className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-1.5 text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] space-y-3">
              {filteredKb.map((item) => (
                <div key={item.q} className="pt-3 first:pt-0">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white">{item.q}</div>
                  <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{item.a}</p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-4">
            <form
              onSubmit={handleSubmitTicket}
              className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-5 space-y-3 text-xs"
            >
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Submit Priority Support Ticket</h3>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-500 mb-1">Category</label>
                  <select
                    value={ticketCategory}
                    onChange={(e) => setTicketCategory(e.target.value as SupportTicket['category'])}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
                  >
                    <option value="Broker API">Broker API</option>
                    <option value="Firm Rules">Firm Rules</option>
                    <option value="Billing & SLA">Billing &amp; SLA</option>
                    <option value="Bug Report">Bug Report</option>
                  </select>
                </div>
                <div>
                  <label className="block text-slate-500 mb-1">Priority</label>
                  <select
                    value={ticketPriority}
                    onChange={(e) => setTicketPriority(e.target.value as SupportTicket['priority'])}
                    className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-2.5 py-1.5 text-slate-900 dark:text-white"
                  >
                    <option value="Normal">Normal</option>
                    <option value="Urgent">Urgent (Live Position)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Subject</label>
                <input
                  type="text"
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  placeholder="e.g. Rithmic bridge token question"
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                  required
                />
              </div>
              <div>
                <label className="block text-slate-500 mb-1">Details</label>
                <textarea
                  rows={3}
                  value={ticketMessage}
                  onChange={(e) => setTicketMessage(e.target.value)}
                  placeholder="Describe your account, broker mode, and expected behavior..."
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] p-3 text-slate-900 dark:text-white"
                  required
                />
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 py-2 font-semibold text-white hover:bg-sky-500"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Submit Support Ticket</span>
              </button>
            </form>

            {tickets.length > 0 && (
              <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#111114] p-4 space-y-2 text-xs">
                <div className="font-semibold text-slate-900 dark:text-white">Your Tickets ({tickets.length})</div>
                <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
                  {tickets.map((t) => (
                    <div key={t.id} className="py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 dark:text-white truncate">
                          {t.id} · {t.subject}
                        </div>
                        <div className="text-slate-500">
                          {t.category} · {t.priority} · {t.createdAt}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCycleTicketStatus(t)}
                        className="rounded border border-zinc-300 dark:border-zinc-700 px-2 py-0.5 font-mono font-semibold text-emerald-600 dark:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
                        title="Click to update ticket status"
                      >
                        {t.status}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
