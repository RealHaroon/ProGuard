import React, { useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import {
  AlertTriangle,
  Bot,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  Code2,
  Download,
  Megaphone,
  MessageSquare,
  Moon,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { formatDateTime12h, formatTimeWithTz, getTimeZoneAbbr, useTimePrefs } from '../engine/timeFormat';
import { LedgerEntryRecord, PayoutRecord, TradingAccount } from '../engine/types';

export type AgentDepartment = 'executive' | 'engineering' | 'product_design' | 'growth_ops';

export interface AiAgentDefinition {
  id: string;
  codeNumber: number;
  name: string;
  roleTitle: string;
  department: AgentDepartment;
  departmentLabel: string;
  specialty: string;
  overnightMandate: string;
  defaultTaskPrompt: string;
  systemCharter: string;
  primaryOutputs: string[];
}

export interface AgentDeliverable {
  id: string;
  agentId: string;
  agentName: string;
  roleTitle: string;
  department: AgentDepartment;
  trigger: 'manual' | 'autopilot' | 'directive';
  prompt: string;
  summary: string;
  decisions: string[];
  technicalOrDesignSpec: string;
  nextActions: string[];
  priority: 'critical' | 'high' | 'normal';
  estimatedImpact: string;
  createdAt: string;
  latencyMs: number;
}

export interface AgentRuntimeState {
  agentId: string;
  status: 'idle' | 'working' | 'completed' | 'error';
  tasksCompleted: number;
  lastRunAt: string | null;
  lastHeadline: string;
  lastError?: string;
}

export interface MeetingTurn {
  id: string;
  speakerRole: 'founder' | 'ceo' | 'cfo' | 'executive';
  speakerName: string;
  speakerTitle: string;
  message: string;
  createdAt: string;
}

export interface ExecutiveMeeting {
  id: string;
  title: string;
  scheduledForIso: string;
  durationMin: number;
  organizerEmail: string;
  attendeeIds: string[];
  agendaItems: string[];
  status: 'scheduled' | 'in_session' | 'completed';
  resolutions: string[];
  transcript: MeetingTurn[];
  createdAt: string;
  updatedAt: string;
}

interface HealthScan {
  headline: string;
  status: 'nominal' | 'attention';
  findings: string[];
}

interface AgentTeamViewProps {
  accounts: TradingAccount[];
  ledger: LedgerEntryRecord[];
  payouts: PayoutRecord[];
  chainValid: boolean;
  dailyPnlTarget: number;
  copierMode: string;
  userEmail?: string;
}

const DEPT_META: Record<
  AgentDepartment,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  executive: { label: 'Executive Suite', icon: Briefcase },
  engineering: { label: 'Software Engineering', icon: Code2 },
  product_design: { label: 'Design & Quant', icon: Palette },
  growth_ops: { label: 'Growth & Operations', icon: Megaphone },
};

const QUICK_DIRECTIVES: Array<{ label: string; scope: string; prompt: string }> = [
  {
    label: 'Morning CEO & CFO Brief',
    scope: 'c_suite_sync',
    prompt:
      'Deliver a unified Founder Morning Briefing: summarize active account risk headroom, payout vs challenge-fee ROI, highest-priority engineering fix, and top growth action today.',
  },
  {
    label: 'Overnight Code & Security Audit',
    scope: 'department:engineering',
    prompt:
      'Audit ProGuard backend routes, 24 broker adapters, Watchdog fail-safe recovery, and AES-256-GCM / SHA-256 ledger security for zero-downtime operation.',
  },
  {
    label: 'App UI/UX & Mobile Redesign',
    scope: 'department:product_design',
    prompt:
      'Critique ProGuard trader flows, light/dark contrast, emergency flatten visibility, and onboarding clarity; deliver an exact visual & component upgrade specification.',
  },
  {
    label: '7-Day Prop Trader Marketing Sprint',
    scope: 'department:growth_ops',
    prompt:
      'Create a complete 7-day customer acquisition & conversion sprint: ad hooks, X/YouTube demo scripts, onboarding email copy, and support ticket replies.',
  },
];

export const AgentTeamView: React.FC<AgentTeamViewProps> = ({
  accounts,
  ledger,
  payouts,
  chainValid,
  dailyPnlTarget,
  copierMode,
  userEmail = 'ndoimyaan@gmail.com',
}) => {
  const timePrefs = useTimePrefs();
  const tzAbbr = getTimeZoneAbbr(timePrefs.timeZone);
  const [roster, setRoster] = useState<AiAgentDefinition[]>([]);
  const [agentStates, setAgentStates] = useState<Record<string, AgentRuntimeState>>({});
  const [reports, setReports] = useState<AgentDeliverable[]>([]);
  const [meetings, setMeetings] = useState<ExecutiveMeeting[]>([]);
  const [selectedMeetingId, setSelectedMeetingId] = useState<string>('mtg-ceo-cfo-exec-sync');
  const [healthScan, setHealthScan] = useState<HealthScan | null>(null);
  const [autopilotEnabled, setAutopilotEnabled] = useState(true);
  const [autopilotIntervalMin, setAutopilotIntervalMin] = useState<5 | 15 | 30 | 60>(15);
  const [autopilotUseAi, setAutopilotUseAi] = useState(true);
  const [lastAutopilotRunAt, setLastAutopilotRunAt] = useState<string | null>(null);
  const [nextScheduledRunAt, setNextScheduledRunAt] = useState<string | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState(true);

  const [deptFilter, setDeptFilter] = useState<'all' | AgentDepartment>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState<string>('ceo');
  const [rightPaneTab, setRightPaneTab] = useState<'meeting' | 'agent' | 'feed'>('meeting');

  // Executive meeting room controls
  const [showArrangeForm, setShowArrangeForm] = useState(false);
  const [newMeetingTitle, setNewMeetingTitle] = useState('CEO & CFO Quarterly Growth & Capital Sync');
  const [newMeetingWhen, setNewMeetingWhen] = useState(() => {
    const dt = new Date(Date.now() + 30 * 60_000);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
  });
  const [newMeetingDuration, setNewMeetingDuration] = useState(30);
  const [newMeetingAttendees, setNewMeetingAttendees] = useState<string[]>(['ceo', 'cfo']);
  const [newMeetingAgenda, setNewMeetingAgenda] = useState(
    'Review product roadmap & competitor edge\nAudit prop-firm payout ROI & SaaS margins\nApprove engineering & marketing priorities'
  );
  const [meetingMessage, setMeetingMessage] = useState('');
  const [meetingBusy, setMeetingBusy] = useState(false);
  const [lastFollowUpPrompt, setLastFollowUpPrompt] = useState<string | null>(null);

  const [customAgentPrompt, setCustomAgentPrompt] = useState('');
  const [teamScope, setTeamScope] = useState<string>('c_suite_sync');
  const [teamDirective, setTeamDirective] = useState('');

  const [runningAgentIds, setRunningAgentIds] = useState<Record<string, boolean>>({});
  const [teamRunning, setTeamRunning] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const workspaceSnapshot = useMemo(() => {
    const netPnl = Math.round(ledger.reduce((sum, e) => sum + e.netPnl, 0) * 100) / 100;
    const totalPayouts = payouts
      .filter((p) => p.kind === 'payout')
      .reduce((s, p) => s + p.amount, 0);
    const totalExpenses = payouts
      .filter((p) => p.kind === 'expense')
      .reduce((s, p) => s + p.amount, 0);
    const totalEquity = Math.round(accounts.reduce((s, a) => s + a.state.equity, 0) * 100) / 100;
    const activePositions = accounts.filter((a) => a.position !== 0).length;
    return {
      accountsCount: accounts.length,
      totalEquity,
      activePositions,
      netPnl,
      tradesCount: ledger.length,
      chainValid,
      dailyPnlTarget,
      copierMode,
      payoutsUsd: totalPayouts,
      expensesUsd: totalExpenses,
      netFirmRoiUsd: totalPayouts - totalExpenses,
    };
  }, [accounts, ledger, payouts, chainValid, dailyPnlTarget, copierMode]);

  const fetchTeamState = async () => {
    try {
      const resp = await apiFetch('/api/agents/state');
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      setRoster(Array.isArray(data.roster) ? data.roster : []);
      setAgentStates(data.agentStates || {});
      setReports(Array.isArray(data.reports) ? data.reports : []);
      if (Array.isArray(data.meetings)) {
        setMeetings(data.meetings);
        setSelectedMeetingId((prev) =>
          data.meetings.some((m: ExecutiveMeeting) => m.id === prev) ? prev : data.meetings[0]?.id || ''
        );
      }
      setHealthScan(data.healthScan || null);
      setAutopilotEnabled(Boolean(data.autopilotEnabled));
      if (
        data.autopilotIntervalMin === 5 ||
        data.autopilotIntervalMin === 15 ||
        data.autopilotIntervalMin === 30 ||
        data.autopilotIntervalMin === 60
      ) {
        setAutopilotIntervalMin(data.autopilotIntervalMin);
      }
      setAutopilotUseAi(Boolean(data.autopilotUseAi));
      setLastAutopilotRunAt(data.lastAutopilotRunAt || null);
      setNextScheduledRunAt(data.nextScheduledRunAt || null);
      setGeminiConfigured(Boolean(data.geminiConfigured));
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to reach AI Organization server.');
    } finally {
      setLoadingInitial(false);
    }
  };

  useEffect(() => {
    void fetchTeamState();
    const timer = window.setInterval(() => void fetchTeamState(), 15000);
    return () => window.clearInterval(timer);
  }, []);

  // Push fresh workspace metrics into server autopilot context when mounted or changed
  useEffect(() => {
    void apiFetch('/api/agents/autopilot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceSnapshot }),
    }).catch(() => undefined);
  }, [workspaceSnapshot]);

  const handleUpdateAutopilot = async (patch: {
    autopilotEnabled?: boolean;
    autopilotIntervalMin?: 5 | 15 | 30 | 60;
    autopilotUseAi?: boolean;
  }) => {
    if (patch.autopilotEnabled !== undefined) setAutopilotEnabled(patch.autopilotEnabled);
    if (patch.autopilotIntervalMin !== undefined) setAutopilotIntervalMin(patch.autopilotIntervalMin);
    if (patch.autopilotUseAi !== undefined) setAutopilotUseAi(patch.autopilotUseAi);

    try {
      const resp = await apiFetch('/api/agents/autopilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...patch, workspaceSnapshot }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Failed to update autopilot configuration');
      }
      if (data.healthScan) setHealthScan(data.healthScan);
      setStatusBanner(
        (patch.autopilotEnabled ?? autopilotEnabled)
          ? `24/7 Overnight Autopilot active (checking every ${patch.autopilotIntervalMin ?? autopilotIntervalMin}m).`
          : '24/7 Overnight Autopilot paused.'
      );
      setStatusError(null);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Autopilot update failed');
    }
  };

  const handleRunSingleAgent = async (agentId: string, promptOverride?: string) => {
    setRunningAgentIds((prev) => ({ ...prev, [agentId]: true }));
    setStatusError(null);
    setStatusBanner(null);
    try {
      const resp = await apiFetch('/api/agents/run-single', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId,
          prompt: promptOverride,
          workspaceSnapshot,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Agent failed (HTTP ${resp.status})`);
      }
      if (data.deliverable) {
        setReports((prev) => [data.deliverable, ...prev].slice(0, 60));
      }
      if (data.agentState) {
        setAgentStates((prev) => ({ ...prev, [agentId]: data.agentState }));
      }
      setSelectedAgentId(agentId);
      setRightPaneTab('agent');
      if (promptOverride) setCustomAgentPrompt('');
      setStatusBanner(`${data.deliverable?.agentName || agentId} completed deliverable in ${data.deliverable?.latencyMs || 0}ms.`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Agent execution error');
    } finally {
      setRunningAgentIds((prev) => ({ ...prev, [agentId]: false }));
    }
  };

  const handleRunTeam = async (scopeArg?: string, directiveArg?: string) => {
    const chosenScope = scopeArg || teamScope;
    const isDept = chosenScope.startsWith('department:');
    const payload = {
      scope: isDept ? 'department' : chosenScope,
      department: isDept ? chosenScope.split(':')[1] : undefined,
      directive: directiveArg ?? teamDirective,
      workspaceSnapshot,
    };

    setTeamRunning(true);
    setStatusError(null);
    setStatusBanner(null);
    try {
      const resp = await apiFetch('/api/agents/run-team', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Team cycle failed (HTTP ${resp.status})`);
      }
      await fetchTeamState();
      setRightPaneTab('feed');
      const failedCount = Array.isArray(data.failedAgents) ? data.failedAgents.length : 0;
      setStatusBanner(
        failedCount > 0
          ? `Completed ${data.count || 0} deliverables (${failedCount} agent(s) deferred due to temporary AI demand—retry anytime).`
          : `Completed ${data.count || 0} multi-agent deliverables and saved to Wake-Up Feed.`
      );
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Team execution error');
    } finally {
      setTeamRunning(false);
    }
  };

  const handleClearReports = async () => {
    await apiFetch('/api/agents/clear-reports', { method: 'POST' });
    setReports([]);
    setStatusBanner('Cleared archived deliverables.');
  };

  const handleExportMarkdown = () => {
    if (reports.length === 0) return;
    const lines: string[] = [
      `# ProGuard AI Executive & Engineering Briefings`,
      `Exported: ${new Date().toISOString()}`,
      `Autopilot: ${autopilotEnabled ? `Enabled (${autopilotIntervalMin}m)` : 'Paused'}`,
      ``,
    ];
    for (const r of reports) {
      lines.push(`## [${r.priority.toUpperCase()}] ${r.agentName} — ${r.roleTitle}`);
      lines.push(`Time: ${r.createdAt} · Trigger: ${r.trigger} · Impact: ${r.estimatedImpact}`);
      lines.push(``);
      lines.push(`**Summary:** ${r.summary}`);
      lines.push(``);
      lines.push(`**Key Decisions:**`);
      for (const d of r.decisions) lines.push(`- ${d}`);
      lines.push(``);
      lines.push(`**Technical / Design / Campaign Spec:**`);
      lines.push(r.technicalOrDesignSpec);
      lines.push(``);
      lines.push(`**Next Actions:**`);
      for (const a of r.nextActions) lines.push(`- [ ] ${a}`);
      lines.push(`\n---\n`);
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proguard-ai-team-briefings-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const filteredRoster = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return roster.filter((a) => {
      if (deptFilter !== 'all' && a.department !== deptFilter) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.roleTitle.toLowerCase().includes(q) ||
        a.specialty.toLowerCase().includes(q) ||
        a.departmentLabel.toLowerCase().includes(q)
      );
    });
  }, [roster, deptFilter, searchQuery]);

  const selectedAgent = useMemo(
    () => roster.find((a) => a.id === selectedAgentId) || roster[0] || null,
    [roster, selectedAgentId]
  );

  const selectedAgentReports = useMemo(
    () => reports.filter((r) => r.agentId === selectedAgent?.id),
    [reports, selectedAgent]
  );

  const selectedMeeting = useMemo(
    () => meetings.find((m) => m.id === selectedMeetingId) || meetings[0] || null,
    [meetings, selectedMeetingId]
  );

  const handleArrangeMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    setMeetingBusy(true);
    setStatusError(null);
    try {
      const agendaList = newMeetingAgenda
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean);
      const iso = new Date(newMeetingWhen).toISOString();
      const resp = await apiFetch('/api/agents/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newMeetingTitle,
          scheduledForIso: iso,
          durationMin: newMeetingDuration,
          organizerEmail: userEmail,
          attendeeIds: newMeetingAttendees.length > 0 ? newMeetingAttendees : ['ceo', 'cfo'],
          agendaItems: agendaList,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Failed to arrange meeting (HTTP ${resp.status})`);
      }
      if (Array.isArray(data.meetings)) setMeetings(data.meetings);
      if (data.meeting?.id) setSelectedMeetingId(data.meeting.id);
      setShowArrangeForm(false);
      setRightPaneTab('meeting');
      setStatusBanner(`Arranged executive meeting "${data.meeting?.title}" with CEO & CFO.`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Unable to schedule meeting');
    } finally {
      setMeetingBusy(false);
    }
  };

  const handleMeetingConverse = async (promptOverride?: string) => {
    if (!selectedMeeting || meetingBusy) return;
    const text = (promptOverride ?? meetingMessage).trim();
    setMeetingBusy(true);
    setStatusError(null);
    try {
      const resp = await apiFetch(`/api/agents/meetings/${encodeURIComponent(selectedMeeting.id)}/converse`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          workspaceSnapshot,
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || `Boardroom discussion failed (HTTP ${resp.status})`);
      }
      setMeetings((prev) => prev.map((m) => (m.id === data.meeting.id ? data.meeting : m)));
      if (!promptOverride) setMeetingMessage('');
      setLastFollowUpPrompt(data.followUpQuestion || null);
      setStatusBanner(`CEO Aurelia Vance & CFO Henrik Solberg responded (${data.latencyMs || 0}ms).`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Executive meeting reply failed');
    } finally {
      setMeetingBusy(false);
    }
  };

  const handleUpdateMeetingStatus = async (status: 'scheduled' | 'in_session' | 'completed') => {
    if (!selectedMeeting) return;
    try {
      const resp = await apiFetch(`/api/agents/meetings/${encodeURIComponent(selectedMeeting.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await resp.json();
      if (resp.ok && data.meeting) {
        setMeetings((prev) => prev.map((m) => (m.id === data.meeting.id ? data.meeting : m)));
      }
    } catch {
      // ignore transient patch error
    }
  };

  const handleDownloadIcsInvite = (mtg: ExecutiveMeeting) => {
    const start = new Date(mtg.scheduledForIso);
    const end = new Date(start.getTime() + mtg.durationMin * 60_000);
    const fmtIcs = (d: Date) =>
      d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
    const agendaDesc = mtg.agendaItems.map((item, idx) => `${idx + 1}. ${item}`).join('\\n');
    const ics = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//ProGuard//Executive Boardroom//EN',
      'METHOD:REQUEST',
      'BEGIN:VEVENT',
      `UID:${mtg.id}@proguard.ai`,
      `DTSTAMP:${fmtIcs(new Date())}`,
      `DTSTART:${fmtIcs(start)}`,
      `DTEND:${fmtIcs(end)}`,
      `SUMMARY:${mtg.title}`,
      `ORGANIZER;CN=Founder:mailto:${mtg.organizerEmail || userEmail}`,
      'ATTENDEE;CN="Aurelia Vance (CEO)";ROLE=REQ-PARTICIPANT:mailto:ceo@proguard.ai',
      'ATTENDEE;CN="Henrik Solberg (CFO)";ROLE=REQ-PARTICIPANT:mailto:cfo@proguard.ai',
      `DESCRIPTION:ProGuard Executive Meeting\\n\\nAgenda:\\n${agendaDesc}`,
      'LOCATION:ProGuard Executive Boardroom',
      'STATUS:CONFIRMED',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n');
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${mtg.id}.ics`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportMeetingMinutes = (mtg: ExecutiveMeeting) => {
    const lines: string[] = [
      `# ${mtg.title}`,
      `Scheduled: ${formatDateTime12h(mtg.scheduledForIso, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })} ${tzAbbr} (${mtg.durationMin} min)`,
      `Organizer: ${mtg.organizerEmail}`,
      `Status: ${mtg.status.toUpperCase()}`,
      ``,
      `## Agenda`,
      ...mtg.agendaItems.map((item, idx) => `${idx + 1}. ${item}`),
      ``,
      `## Agreed Board Resolutions`,
      ...(mtg.resolutions.length > 0 ? mtg.resolutions.map((r) => `- ${r}`) : ['- No resolutions logged yet.']),
      ``,
      `## Boardroom Transcript`,
      ...(mtg.transcript.length > 0
        ? mtg.transcript.map(
            (t) =>
              `**${t.speakerName} (${t.speakerTitle})** [${formatTimeWithTz(t.createdAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })}]:\n${t.message}\n`
          )
        : ['No dialogue turns recorded yet.']),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${mtg.id}-minutes.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalCompletedTasks = useMemo(
    () => Object.values(agentStates).reduce((s, st) => s + (st.tasksCompleted || 0), 0),
    [agentStates]
  );

  return (
    <div className="space-y-6">
      {/* Top Operations & Overnight Autopilot Strip */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <h2 className="text-lg font-semibold text-slate-900 dark:text-white tracking-tight">
              20-Agent Autonomous Executive, Engineering &amp; Design Team
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Your dedicated C-Suite (CEO, CFO, COO), 8 Staff Software Engineers, Principal App Designer, Quant Analysts, and 5 Growth/Support agents running scheduled audits and executing directives while you sleep or trade.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setRightPaneTab('meeting');
                setShowArrangeForm(false);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 min-h-[40px] whitespace-nowrap shrink-0"
            >
              <Users className="w-3.5 h-3.5" />
              <span>CEO &amp; CFO Meeting ({meetings.length})</span>
            </button>

            <button
              type="button"
              onClick={() => void handleUpdateAutopilot({ autopilotEnabled: !autopilotEnabled })}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold min-h-[40px] whitespace-nowrap shrink-0 transition-colors ${
                autopilotEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] text-slate-700 dark:text-slate-300'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>{autopilotEnabled ? '24/7 Autopilot: On' : '24/7 Autopilot: Paused'}</span>
            </button>

            <select
              aria-label="Autopilot cadence interval"
              value={autopilotIntervalMin}
              onChange={(e) =>
                void handleUpdateAutopilot({
                  autopilotIntervalMin: Number(e.target.value) as 5 | 15 | 30 | 60,
                })
              }
              className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs font-mono text-slate-900 dark:text-white min-h-[40px]"
            >
              <option value={5}>Sweep every 5m</option>
              <option value={15}>Sweep every 15m</option>
              <option value={30}>Sweep every 30m</option>
              <option value={60}>Sweep every 60m</option>
            </select>

            <button
              type="button"
              disabled={teamRunning}
              onClick={() =>
                void handleRunTeam(
                  'department:product_design',
                  'Principal App Designer & Design Systems Lead: inspect ProGuard typography, dark/light contrast, KPI hierarchy, Risk Console & Copier ergonomics, and log crisp UI/UX design deliverables.'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 min-h-[40px] whitespace-nowrap shrink-0"
            >
              <Palette className="w-3.5 h-3.5" />
              <span>{teamRunning ? 'Designing...' : 'Run Design Studio'}</span>
            </button>

            <button
              type="button"
              disabled={teamRunning}
              onClick={() => void handleRunTeam('overnight_sweep', '')}
              className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px] whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{teamRunning ? 'Running Sweep...' : 'Run Overnight Sweep (8 Leads)'}</span>
            </button>

            <button
              type="button"
              disabled={teamRunning}
              onClick={() => void handleRunTeam('all_20', '')}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:opacity-90 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px] whitespace-nowrap shrink-0"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>{teamRunning ? 'Executing...' : 'Run All 20 Agents'}</span>
            </button>
          </div>
        </div>

        {/* 4-Column Tabular Operations Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
          <div className="py-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Workforce</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {roster.length || 20} Agents · 4 Divisions
            </div>
          </div>
          <div className="py-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Deliverables Logged</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {reports.length} Briefings · {totalCompletedTasks} Runs
            </div>
          </div>
          <div className="py-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">24/7 Server Watchdog Scan</div>
            <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
              {healthScan ? healthScan.headline : 'Checking telemetry...'}
            </div>
          </div>
          <div className="py-1">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Schedule Window</div>
            <div className="text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300 mt-1">
              Last:{' '}
              {lastAutopilotRunAt
                ? formatTimeWithTz(lastAutopilotRunAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })
                : 'Awaiting 1st tick'}{' '}
              · Next:{' '}
              {nextScheduledRunAt
                ? formatTimeWithTz(nextScheduledRunAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })
                : '--'}
            </div>
          </div>
        </div>

        {!geminiConfigured && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3.5 py-2.5 text-xs text-amber-700 dark:text-amber-300 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>
              GEMINI_API_KEY is not configured in server secrets. Deterministic health scans still run 24/7; attach GEMINI_API_KEY in Settings &gt; Secrets to execute Gemini 4 deliverables.
            </span>
          </div>
        )}

        {statusError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{statusError}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusError(null)}
              className="rounded-md border border-rose-500/30 px-2 py-1 text-[11px] font-semibold hover:bg-rose-500/10 whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {statusBanner && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusBanner}</span>
          </div>
        )}
      </div>

      {/* Executive Delegation Bar */}
      <div className="pg-surface p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              Delegate Goal or Overnight Mandate
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Assign software architecture, UI/UX redesign, CFO audit, or marketing work across departments.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autopilotUseAi}
              onChange={(e) => void handleUpdateAutopilot({ autopilotUseAi: e.target.checked })}
              className="rounded border-zinc-300 dark:border-zinc-700"
            />
            <span>Auto-generate Gemini briefings on overnight ticks</span>
          </label>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleRunTeam();
          }}
          className="flex flex-col md:flex-row gap-2.5"
        >
          <select
            aria-label="Target team or department"
            value={teamScope}
            onChange={(e) => setTeamScope(e.target.value)}
            className="md:w-64 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs font-medium text-slate-900 dark:text-white min-h-[40px]"
          >
            <option value="c_suite_sync">C-Suite + Leads (5 Key Agents)</option>
            <option value="overnight_sweep">Overnight Guard Team (8 Leads)</option>
            <option value="all_20">Entire Company (All 20 Agents)</option>
            <option value="department:executive">Executive Suite (3)</option>
            <option value="department:engineering">Software Engineering (8)</option>
            <option value="department:product_design">App Design &amp; Quant (4)</option>
            <option value="department:growth_ops">Marketing &amp; Operations (5)</option>
          </select>

          <input
            type="text"
            value={teamDirective}
            onChange={(e) => setTeamDirective(e.target.value)}
            placeholder="e.g. Audit our 24 broker adapters, tighten drawdown safety, and draft today's trader onboarding campaign..."
            className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs text-slate-900 dark:text-white min-h-[40px]"
          />

          <button
            type="submit"
            disabled={teamRunning}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white min-h-[40px] whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{teamRunning ? 'Dispatching...' : 'Dispatch Directive'}</span>
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          {QUICK_DIRECTIVES.map((qd) => (
            <button
              key={qd.label}
              type="button"
              disabled={teamRunning}
              onClick={() => {
                setTeamScope(qd.scope);
                setTeamDirective(qd.prompt);
                void handleRunTeam(qd.scope, qd.prompt);
              }}
              className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] hover:border-emerald-500/50 hover:text-sky-600 dark:hover:text-sky-300 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 transition-colors whitespace-nowrap shrink-0"
            >
              {qd.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main 12-Column Workspace: Left = 20-Agent Org Roster, Right = Inspector & Wake-Up Briefings */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 7 Cols: Search, Division Tabs, and All 20 Agents */}
        <div className="xl:col-span-7 pg-surface overflow-hidden">
          <div className="p-4 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-zinc-100 dark:bg-[#18181C] rounded-lg">
              {([
                ['all', 'All (20)'],
                ['executive', 'Executive (3)'],
                ['engineering', 'Engineering (8)'],
                ['product_design', 'Design & Quant (4)'],
                ['growth_ops', 'Marketing & Ops (5)'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDeptFilter(key)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    deptFilter === key
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[200px] flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search role or skill..."
                className="w-full rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          {loadingInitial ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              Loading 20-agent AI organization...
            </div>
          ) : filteredRoster.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
              No agents match your current filter.
            </div>
          ) : (
            <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06]">
              {filteredRoster.map((agent) => {
                const st = agentStates[agent.id];
                const isSelected = selectedAgent?.id === agent.id;
                const isRunning = Boolean(runningAgentIds[agent.id]);
                const DeptIcon = DEPT_META[agent.department].icon;
                return (
                  <div
                    key={agent.id}
                    className={`p-4 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      isSelected
                        ? 'bg-sky-500/5 dark:bg-emerald-500/10'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-900/40'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAgentId(agent.id);
                        setRightPaneTab('agent');
                      }}
                      className="text-left flex-1 min-w-0 space-y-1"
                    >
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-300">
                          {String(agent.codeNumber).padStart(2, '0')}.
                        </span>
                        <DeptIcon className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>{agent.departmentLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {st?.tasksCompleted || 0} runs
                        </span>
                        {st?.status === 'error' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-rose-600 dark:text-rose-400 font-medium">Error</span>
                          </>
                        )}
                      </div>

                      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white">
                          {agent.name}
                        </span>
                        <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          {agent.roleTitle}
                        </span>
                      </div>

                      <p className="text-xs text-slate-600 dark:text-slate-400 line-clamp-1">
                        {st?.lastHeadline || agent.specialty}
                      </p>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedAgentId(agent.id);
                          setRightPaneTab('agent');
                        }}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        Inspect
                      </button>
                      <button
                        type="button"
                        disabled={isRunning || teamRunning}
                        onClick={() => void handleRunSingleAgent(agent.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 dark:bg-slate-800 hover:opacity-90 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                      >
                        {isRunning ? (
                          <RefreshCw className="w-3 h-3 animate-spin" />
                        ) : (
                          <Play className="w-3 h-3" />
                        )}
                        <span>{isRunning ? 'Working...' : 'Run'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right 5 Cols: Executive Boardroom Meeting, Agent Command & Overnight Briefing Feed */}
        <div className="xl:col-span-5 pg-surface overflow-hidden">
          <div className="p-3 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-[#18181C] rounded-lg">
              <button
                type="button"
                onClick={() => setRightPaneTab('meeting')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  rightPaneTab === 'meeting'
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                CEO &amp; CFO Meeting ({meetings.length})
              </button>
              <button
                type="button"
                onClick={() => setRightPaneTab('agent')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  rightPaneTab === 'agent'
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Agent Workspace
              </button>
              <button
                type="button"
                onClick={() => setRightPaneTab('feed')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  rightPaneTab === 'feed'
                    ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Wake-Up Feed ({reports.length})
              </button>
            </div>

            {rightPaneTab !== 'meeting' && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={reports.length === 0}
                  onClick={handleExportMarkdown}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export .md</span>
                </button>
                {reports.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleClearReports()}
                    aria-label="Clear archived briefings"
                    className="rounded-lg border border-slate-200 dark:border-slate-700 p-1.5 text-slate-500 hover:text-rose-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>

          {rightPaneTab === 'meeting' && (
            <div className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <select
                    aria-label="Select arranged executive meeting"
                    value={selectedMeeting?.id || ''}
                    onChange={(e) => setSelectedMeetingId(e.target.value)}
                    className="flex-1 min-w-0 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-1.5 text-xs font-medium text-slate-900 dark:text-white"
                  >
                    {meetings.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} ({m.status.replace('_', ' ')})
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => setShowArrangeForm((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showArrangeForm ? 'Cancel' : 'Arrange Meeting'}</span>
                </button>
              </div>

              {showArrangeForm && (
                <form
                  onSubmit={(e) => void handleArrangeMeeting(e)}
                  className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3 text-xs"
                >
                  <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Schedule Executive Boardroom Session</span>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">Meeting Title</label>
                    <input
                      type="text"
                      required
                      value={newMeetingTitle}
                      onChange={(e) => setNewMeetingTitle(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400">Date &amp; Time</label>
                      <input
                        type="datetime-local"
                        required
                        value={newMeetingWhen}
                        onChange={(e) => setNewMeetingWhen(e.target.value)}
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] text-slate-500 dark:text-slate-400">Duration</label>
                      <select
                        value={newMeetingDuration}
                        onChange={(e) => setNewMeetingDuration(Number(e.target.value))}
                        className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs text-slate-900 dark:text-white"
                      >
                        <option value={15}>15 minutes</option>
                        <option value={30}>30 minutes</option>
                        <option value={45}>45 minutes</option>
                        <option value={60}>60 minutes</option>
                      </select>
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">Executive Attendees</label>
                    <div className="flex flex-wrap gap-3 pt-0.5">
                      {[
                        { id: 'ceo', label: 'Aurelia Vance (CEO)' },
                        { id: 'cfo', label: 'Henrik Solberg (CFO)' },
                        { id: 'coo', label: 'Nadia Takahashi (COO)' },
                        { id: 'principal-architect', label: 'Kieran Hale (Architect)' },
                      ].map((att) => {
                        const checked = newMeetingAttendees.includes(att.id);
                        return (
                          <label key={att.id} className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-300">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setNewMeetingAttendees((prev) =>
                                  e.target.checked ? [...prev, att.id] : prev.filter((x) => x !== att.id)
                                );
                              }}
                              className="rounded border-zinc-300 dark:border-zinc-700"
                            />
                            <span>{att.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400">Agenda Items (one per line)</label>
                    <textarea
                      rows={3}
                      value={newMeetingAgenda}
                      onChange={(e) => setNewMeetingAgenda(e.target.value)}
                      className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs text-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={meetingBusy}
                      className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Confirm &amp; Arrange Meeting</span>
                    </button>
                  </div>
                </form>
              )}

              {selectedMeeting ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-slate-50/60 dark:bg-slate-900/40 p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[11px] font-mono uppercase tracking-wide text-emerald-600 dark:text-emerald-400 font-semibold">
                          {selectedMeeting.status === 'completed'
                            ? 'Completed Session'
                            : selectedMeeting.status === 'in_session'
                            ? 'Live Boardroom In Session'
                            : 'Confirmed · Scheduled'}
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5">
                          {selectedMeeting.title}
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleUpdateMeetingStatus(
                            selectedMeeting.status === 'completed' ? 'in_session' : 'completed'
                          )
                        }
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        {selectedMeeting.status === 'completed' ? 'Reopen' : 'Mark Completed'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                      <div>
                        When: {formatDateTime12h(selectedMeeting.scheduledForIso, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })} {tzAbbr} ({selectedMeeting.durationMin}m)
                      </div>
                      <div>Organizer: {selectedMeeting.organizerEmail}</div>
                    </div>

                    <div className="text-[11px] text-slate-600 dark:text-slate-300">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Attendees:</span>{' '}
                      Founder ·{' '}
                      {selectedMeeting.attendeeIds
                        .map((id) => roster.find((a) => a.id === id)?.name || id.toUpperCase())
                        .join(' · ')}
                    </div>

                    <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800/70 space-y-1">
                      <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">Meeting Agenda</div>
                      <ol className="list-decimal pl-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                        {selectedMeeting.agendaItems.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ol>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-800/70">
                      <button
                        type="button"
                        onClick={() => handleDownloadIcsInvite(selectedMeeting)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] hover:bg-slate-100 dark:hover:bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                      >
                        <Calendar className="w-3 h-3 text-emerald-500" />
                        <span>Download Calendar Invite (.ics)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleExportMeetingMinutes(selectedMeeting)}
                        className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-[#18181C] hover:bg-slate-100 dark:hover:bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200"
                      >
                        <Download className="w-3 h-3 text-emerald-500" />
                        <span>Export Minutes (.md)</span>
                      </button>
                    </div>
                  </div>

                  {/* Quick-Convene Prompts */}
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      {
                        label: 'Convene & Open Briefing',
                        prompt:
                          'Convene the meeting now. Aurelia (CEO) and Henrik (CFO), review our agenda, live ProGuard metrics, and give me your opening executive status and top 2 decisions.',
                      },
                      {
                        label: 'Review Payout ROI & Pricing',
                        prompt:
                          'Henrik (CFO) and Aurelia (CEO), break down our payout ROI vs challenge fees, gross margin, and whether we should adjust SaaS pricing or broker partnerships.',
                      },
                      {
                        label: 'Lock Next 7-Day Roadmap',
                        prompt:
                          'Agree on our #1 engineering priority, #1 UI/UX improvement, and #1 growth campaign for the next 7 days and log binding resolutions.',
                      },
                    ].map((qp) => (
                      <button
                        key={qp.label}
                        type="button"
                        disabled={meetingBusy}
                        onClick={() => void handleMeetingConverse(qp.prompt)}
                        className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] hover:border-emerald-500/50 hover:text-sky-600 dark:hover:text-sky-300 disabled:opacity-50 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 transition-colors"
                      >
                        {qp.label}
                      </button>
                    ))}
                  </div>

                  {/* Agreed Board Resolutions */}
                  {selectedMeeting.resolutions.length > 0 && (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-3.5 space-y-1.5 text-xs">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Agreed CEO &amp; CFO Resolutions ({selectedMeeting.resolutions.length})</span>
                      </div>
                      <ul className="list-disc pl-4 space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                        {selectedMeeting.resolutions.map((resItem, idx) => (
                          <li key={idx}>{resItem}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Boardroom Transcript */}
                  <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
                    {selectedMeeting.transcript.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] p-5 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
                        <MessageSquare className="w-5 h-5 mx-auto text-emerald-500" />
                        <p>
                          Your CEO (Aurelia Vance) &amp; CFO (Henrik Solberg) meeting is arranged and ready. Click <strong>Convene &amp; Open Briefing</strong> above or type your opening question below to start the live session.
                        </p>
                      </div>
                    ) : (
                      selectedMeeting.transcript.map((turn) => {
                        const roleAccent =
                          turn.speakerRole === 'ceo'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : turn.speakerRole === 'cfo'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : turn.speakerRole === 'founder'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-600 dark:text-slate-300';
                        return (
                          <div
                            key={turn.id}
                            className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#18181C]/50 p-3 space-y-1 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className={`font-semibold ${roleAccent}`}>
                                {turn.speakerName} · {turn.speakerTitle}
                              </span>
                              <span className="font-mono tabular-nums text-slate-400">
                                {formatTimeWithTz(turn.createdAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })}
                              </span>
                            </div>
                            <p className="text-slate-800 dark:text-slate-200 leading-relaxed">{turn.message}</p>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {lastFollowUpPrompt && (
                    <div className="text-[11px] text-emerald-600 dark:text-emerald-400 bg-sky-500/5 border border-emerald-500/20 rounded-lg px-3 py-2">
                      <strong>Pending Board Question:</strong> {lastFollowUpPrompt}
                    </div>
                  )}

                  {/* Founder Boardroom Message Input */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleMeetingConverse();
                    }}
                    className="flex gap-2 pt-2 border-t border-slate-100 dark:border-slate-800"
                  >
                    <input
                      type="text"
                      value={meetingMessage}
                      onChange={(e) => setMeetingMessage(e.target.value)}
                      placeholder="Speak to CEO Aurelia & CFO Henrik..."
                      className="flex-1 rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={meetingBusy}
                      className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                    >
                      {meetingBusy ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                      <span>{meetingBusy ? 'In Session...' : 'Convene / Ask'}</span>
                    </button>
                  </form>
                </div>
              ) : null}
            </div>
          )}

          {rightPaneTab === 'agent' && selectedAgent && (
            <div className="p-5 space-y-4">
              <div className="space-y-1">
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Agent {String(selectedAgent.codeNumber).padStart(2, '0')} · {selectedAgent.departmentLabel} · Primary Outputs: {selectedAgent.primaryOutputs.join(' / ')}
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  {selectedAgent.name} — {selectedAgent.roleTitle}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {selectedAgent.specialty}
                </p>
              </div>

              <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-1">
                <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  <span>24/7 Autonomous Mandate</span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {selectedAgent.overnightMandate}
                </p>
              </div>

              {agentStates[selectedAgent.id]?.lastError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-700 dark:text-rose-300">
                  Last run error: {agentStates[selectedAgent.id]?.lastError}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleRunSingleAgent(selectedAgent.id, customAgentPrompt);
                }}
                className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800"
              >
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                  Assign Custom Task to {selectedAgent.name}
                </label>
                <textarea
                  rows={3}
                  value={customAgentPrompt}
                  onChange={(e) => setCustomAgentPrompt(e.target.value)}
                  placeholder={selectedAgent.defaultTaskPrompt}
                  className="w-full rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-xs text-slate-900 dark:text-white"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Leave blank to run default role audit.
                  </span>
                  <button
                    type="submit"
                    disabled={Boolean(runningAgentIds[selectedAgent.id]) || teamRunning}
                    className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {runningAgentIds[selectedAgent.id] ? 'Generating...' : 'Execute Task'}
                    </span>
                  </button>
                </div>
              </form>

              <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Recent Deliverables by {selectedAgent.name} ({selectedAgentReports.length})
                </div>

                {selectedAgentReports.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] p-5 text-center text-xs text-slate-500 dark:text-slate-400">
                    No deliverables generated yet for {selectedAgent.name}. Click &ldquo;Execute Task&rdquo; above to run an immediate Gemini analysis with live telemetry.
                  </div>
                ) : (
                  <div className="space-y-4 max-h-[540px] overflow-y-auto pr-1">
                    {selectedAgentReports.map((rep) => (
                      <DeliverableBlock key={rep.id} deliverable={rep} />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {rightPaneTab === 'feed' && (
            <div className="p-5 space-y-4">
              {healthScan && (
                <div className="pb-3 border-b border-slate-100 dark:border-slate-800 space-y-1.5">
                  <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Live Server Watchdog &amp; Telemetry Findings</span>
                  </div>
                  <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc pl-4">
                    {healthScan.findings.map((f, idx) => (
                      <li key={idx}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}

              {reports.length === 0 ? (
                <div className="rounded-lg border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No overnight or team deliverables logged yet. Click &ldquo;Run Overnight Sweep (8 Leads)&rdquo; or &ldquo;Morning CEO &amp; CFO Brief&rdquo; to populate your wake-up briefings.
                </div>
              ) : (
                <div className="space-y-4 max-h-[680px] overflow-y-auto pr-1">
                  {reports.map((rep) => (
                    <DeliverableBlock key={rep.id} deliverable={rep} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const DeliverableBlock: React.FC<{ deliverable: AgentDeliverable }> = ({ deliverable }) => {
  const timePrefs = useTimePrefs();
  const priorityText =
    deliverable.priority === 'critical'
      ? 'text-rose-600 dark:text-rose-400 font-semibold'
      : deliverable.priority === 'high'
      ? 'text-amber-600 dark:text-amber-400 font-semibold'
      : 'text-emerald-600 dark:text-emerald-400 font-medium';

  return (
    <div className="border-b border-zinc-900/[0.08] dark:border-white/[0.08] pb-4 last:border-b-0 space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
        <div>
          <span className="font-semibold text-slate-900 dark:text-white">{deliverable.agentName}</span>
          <span aria-hidden="true"> · </span>
          <span>{deliverable.roleTitle}</span>
          <span aria-hidden="true"> · </span>
          <span className={priorityText}>{deliverable.priority.toUpperCase()}</span>
        </div>
        <div className="font-mono tabular-nums">
          {formatTimeWithTz(deliverable.createdAt, { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat })} · {deliverable.latencyMs}ms
        </div>
      </div>

      <p className="text-slate-800 dark:text-slate-200 leading-relaxed font-medium">
        {deliverable.summary}
      </p>

      <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
        Impact: {deliverable.estimatedImpact} · Trigger: {deliverable.trigger}
      </div>

      {deliverable.decisions.length > 0 && (
        <div className="space-y-1">
          <div className="font-semibold text-slate-700 dark:text-slate-300">Key Decisions</div>
          <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-400">
            {deliverable.decisions.map((d, idx) => (
              <li key={idx}>{d}</li>
            ))}
          </ul>
        </div>
      )}

      {deliverable.technicalOrDesignSpec && (
        <div className="space-y-1">
          <div className="font-semibold text-slate-700 dark:text-slate-300">Deliverable Specification</div>
          <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#18181C] p-3 text-slate-800 dark:text-slate-200">
            {deliverable.technicalOrDesignSpec}
          </pre>
        </div>
      )}

      {deliverable.nextActions.length > 0 && (
        <div className="space-y-1">
          <div className="font-semibold text-slate-700 dark:text-slate-300">Next Autonomous Actions</div>
          <ul className="list-disc pl-4 space-y-0.5 text-slate-600 dark:text-slate-400">
            {deliverable.nextActions.map((a, idx) => (
              <li key={idx}>{a}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
