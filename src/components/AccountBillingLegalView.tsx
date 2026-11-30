import React, { useRef, useState } from 'react';
import { CreditCard, Download, LogIn, LogOut, Mail, Scale, ShieldCheck, Smartphone, UserCheck } from 'lucide-react';
import { User } from 'firebase/auth';
import { resetPassword, registerWithEmail, signInWithEmail } from '../firebase';
import { AuditLogRecord, BillingCycle, PlanTier, UserProfileRecord } from '../engine/types';
import { formatTimeWithTz, useTimePrefs } from '../engine/timeFormat';
import { apiFetch } from '../services/apiClient';
import { DEMO_MODE } from '../config/runtime';
import { PWAInstallButton } from './PWAInstallButton';

interface AccountBillingLegalViewProps {
  user: User | null;
  profile: UserProfileRecord;
  auditLogs: AuditLogRecord[];
  headHash: string;
  onSignIn: () => void;
  onSignOut: () => void;
  onAcceptLegal: (version: string) => void;
}

const PLANS: Array<{
  id: PlanTier;
  name: string;
  audience: string;
  monthly: number;
  annual: number;
  accountsLimit: string;
  latencyTier: string;
  features: string;
}> = [
  {
    id: 'free',
    name: 'Free Guard',
    audience: 'Start protecting 1 simulated or eval account for free',
    monthly: 0,
    annual: 0,
    accountsLimit: '1 prop account',
    latencyTier: 'Client & server watchdog + 85% auto-flatten',
    features: '70/80/85/92 Risk Alerts, SHA-256 Ledger, PWA App',
  },
  {
    id: 'starter',
    name: 'Starter Eval',
    audience: 'For traders passing their first evaluation',
    monthly: 29,
    annual: 24,
    accountsLimit: 'Up to 3 prop accounts',
    latencyTier: 'Standard cloud engine + 85% auto-flatten',
    features: 'Rulebook Guard, Safe Sizer, SHA-256 Ledger',
  },
  {
    id: 'funded_pro',
    name: 'Funded Pro',
    audience: 'For active multi-firm funded traders',
    monthly: 79,
    annual: 64,
    accountsLimit: 'Up to 15 prop accounts',
    latencyTier: 'Low-latency parallel flatten + TradingView webhook gate',
    features: 'AI Rule Reviewer, AI Weekly Coach, Consent Share Links',
  },
  {
    id: 'desk',
    name: 'Prop Desk',
    audience: 'For scaling full-time trading operations',
    monthly: 149,
    annual: 119,
    accountsLimit: 'Unlimited accounts & followers',
    latencyTier: 'Dedicated co-located execution worker + SLA audit export',
    features: 'Priority Tradovate/Rithmic routing, Protection Guarantee SLA',
  },
];

export const AccountBillingLegalView: React.FC<AccountBillingLegalViewProps> = ({
  user,
  profile,
  auditLogs,
  headHash,
  onSignIn,
  onSignOut,
  onAcceptLegal,
}) => {
  const timePrefs = useTimePrefs();
  const [cycle, setCycle] = useState<BillingCycle>(profile.billingCycle);
  const [legalDocTab, setLegalDocTab] = useState<'terms' | 'risk' | 'sla'>('sla');
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [nameInput, setNameInput] = useState('');
  const [authMsg, setAuthMsg] = useState('');
  const [billingMsg, setBillingMsg] = useState('');
  const [billingBusy, setBillingBusy] = useState(false);
  const checkoutKeys = useRef(new Map<string, string>());

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthMsg('');
    try {
      if (authMode === 'register') {
        await registerWithEmail(emailInput.trim(), passwordInput, nameInput);
        setAuthMsg('Account created! Verification email sent — please confirm your inbox to sync Firestore.');
      } else {
        await signInWithEmail(emailInput.trim(), passwordInput);
        setAuthMsg('Signed in cleanly.');
      }
    } catch (err) {
      setAuthMsg(err instanceof Error ? err.message : 'Authentication failed');
    }
  };

  const handleResetPassword = async () => {
    if (!emailInput.trim()) {
      setAuthMsg('Enter your email address first to receive a password reset link.');
      return;
    }
    try {
      await resetPassword(emailInput.trim());
      setAuthMsg(`Password reset email sent to ${emailInput.trim()}.`);
    } catch (err) {
      setAuthMsg(err instanceof Error ? err.message : 'Password reset failed');
    }
  };

  const handleSelectPlan = async (planTier: PlanTier) => {
    if (billingBusy) return;
    setBillingBusy(true);
    setBillingMsg('');
    const selection = `${planTier}:${cycle}`;
    const requestKey = checkoutKeys.current.get(selection) || `checkout:${crypto.randomUUID()}`;
    checkoutKeys.current.set(selection, requestKey);
    try {
      const resp = await apiFetch('/api/v2/billing/checkout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': requestKey,
        },
        body: JSON.stringify({ planTier, billingCycle: cycle }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        checkoutUrl?: string;
        preview?: boolean;
        message?: string;
        error?: string;
      };
      if (data.checkoutUrl) {
        window.location.assign(data.checkoutUrl);
        return;
      }
      if (data.preview) {
        checkoutKeys.current.delete(selection);
        setBillingMsg(data.message || 'Plan preview only. Your current demo plan remains unchanged.');
        return;
      }
      setBillingMsg(data.message || 'Checkout could not be started. Your entitlement was not changed.');
    } catch {
      setBillingMsg(DEMO_MODE
        ? 'Plan preview is temporarily unavailable. Your current demo plan was not changed.'
        : 'Billing Checkout is temporarily unavailable. Your entitlement was not changed.');
    } finally {
      setBillingBusy(false);
    }
  };

  const exportSlaProof = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      traderUid: user?.uid || 'local-session',
      planTier: profile.planTier,
      ledgerHeadHash: headHash,
      acceptedTermsVersion: profile.acceptedTermsVersion || 'unaccepted',
      auditTrail: auditLogs,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proguard-protection-sla-proof-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Spec 8.4: Auth & Cloud Sync + Spec 8.5: Mobile App Install */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 pg-surface p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-full bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-500 shrink-0">
                <UserCheck className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  {user ? user.displayName || user.email : 'Cloud Account & Cross-Device Sync'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {user
                    ? `${user.email} · Synced with Firebase Firestore (${profile.planTier.replace('_', ' ')})`
                    : 'Sign in with Google or Email/Password to persist accounts, SHA-256 ledger, and rules.'}
                </p>
              </div>
            </div>

            {user ? (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-2 rounded-lg border border-zinc-300 dark:border-zinc-700 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-2 rounded-lg pg-btn-primary px-4 py-2.5 text-xs font-semibold  whitespace-nowrap shrink-0"
              >
                <LogIn className="w-4 h-4" />
                <span>Sign in with Google</span>
              </button>
            )}
          </div>

          {!user && (
            <form onSubmit={(e) => void handleEmailAuth(e)} className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
                  <Mail className="w-3.5 h-3.5 text-emerald-500" />
                  {authMode === 'signin' ? 'Email & Password Sign In' : 'Create Trader Account'}
                </span>
                <button
                  type="button"
                  onClick={() => setAuthMode((m) => (m === 'signin' ? 'register' : 'signin'))}
                  className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium"
                >
                  {authMode === 'signin' ? 'Need an account? Register' : 'Already registered? Sign In'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {authMode === 'register' && (
                  <input
                    type="text"
                    placeholder="Display Name"
                    value={nameInput}
                    onChange={(e) => setNameInput(e.target.value)}
                    className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                  />
                )}
                <input
                  type="email"
                  placeholder="trader@example.com"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                  required
                />
                <input
                  type="password"
                  placeholder="Password (min 6 chars)"
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  className="rounded-lg border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3 py-2 text-slate-900 dark:text-white"
                  required
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="flex-1 rounded-lg bg-slate-900 dark:bg-slate-800 px-3 py-2 font-semibold text-white hover:opacity-90 whitespace-nowrap"
                  >
                    {authMode === 'signin' ? 'Sign In' : 'Create Account'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleResetPassword()}
                    className="text-slate-500 hover:text-slate-900 dark:hover:text-white whitespace-nowrap"
                  >
                    Reset
                  </button>
                </div>
              </div>
              {authMsg && <div className="text-emerald-600 dark:text-emerald-400 font-medium">{authMsg}</div>}
            </form>
          )}
        </div>

        <div className="lg:col-span-5 pg-surface p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Smartphone className="w-5 h-5 text-emerald-500 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Web &amp; Mobile App (PWA)</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Install standalone on iPhone, Android, or Desktop.
              </p>
            </div>
          </div>
          <PWAInstallButton />
        </div>
      </div>

      {/* Spec 8.4: Billing & Subscription Tiers */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-emerald-500" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Subscription Plans &amp; Account Limits
            </h3>
          </div>
          <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
            <button
              type="button"
              onClick={() => setCycle('monthly')}
              className={`px-3 py-1 rounded-md font-medium ${
                cycle === 'monthly' ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm' : 'text-slate-500'
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              onClick={() => setCycle('annual')}
              className={`px-3 py-1 rounded-md font-medium ${
                cycle === 'annual' ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm' : 'text-slate-500'
              }`}
            >
              Annual (Save 20%)
            </button>
          </div>
        </div>

        {billingMsg && (
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-sky-700 dark:text-sky-200">
            {billingMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {PLANS.map((plan) => {
            const active = profile.planTier === plan.id && profile.billingCycle === cycle;
            const price = cycle === 'annual' ? plan.annual : plan.monthly;
            return (
              <div
                key={plan.id}
                className={`rounded-xl border p-4 flex flex-col justify-between space-y-4 ${
                  active
                    ? 'border-emerald-500 bg-sky-500/5'
                    : 'border-zinc-900/[0.08] dark:border-white/[0.08]'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <h4 className="text-sm font-bold text-slate-900 dark:text-white">{plan.name}</h4>
                    <span className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                      ${price}
                      <span className="text-xs font-normal text-slate-500">/mo</span>
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{plan.audience}</p>
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                    <div>{plan.accountsLimit}</div>
                    <div>{plan.latencyTier}</div>
                    <div className="text-slate-500">{plan.features}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={active || billingBusy || (!DEMO_MODE && plan.id === 'free')}
                  onClick={() => void handleSelectPlan(plan.id)}
                  className={`w-full rounded-lg py-2 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-emerald-600/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                      : 'pg-btn-primary hover:opacity-90'
                  }`}
                >
                  {active
                    ? `Current ${DEMO_MODE ? 'Demo ' : ''}Plan`
                    : !DEMO_MODE && plan.id === 'free'
                      ? 'Free after cancellation'
                      : `${DEMO_MODE ? 'Preview' : 'Choose'} ${plan.name}`}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Spec 8.8: Legal Terms, Risk Disclosures & Protection Guarantee SLA */}
      <div className="pg-surface p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-emerald-500" />
            <h3 className="text-base font-semibold text-slate-900 dark:text-white">
              Legal Disclosures &amp; Protection Guarantee SLA
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-zinc-100 dark:bg-[#18181C] p-1 border border-zinc-900/[0.08] dark:border-white/[0.08] text-xs">
              {([
                ['sla', 'Protection SLA'],
                ['risk', 'Risk Disclosure'],
                ['terms', 'Terms of Service'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setLegalDocTab(key)}
                  className={`px-3 py-1 rounded-md font-medium whitespace-nowrap ${
                    legalDocTab === key
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={exportSlaProof}
              className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export SLA Proof</span>
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-slate-50 dark:bg-slate-950 p-4 text-xs text-slate-600 dark:text-slate-300 space-y-2 leading-relaxed">
          {legalDocTab === 'sla' && (
            <>
              <p className="font-semibold text-slate-900 dark:text-white">
                ProGuard Protection Guarantee SLA (Version 2026.1)
              </p>
              <p>
                Every tick check, auto-flatten command, and rule-quarantine decision is timestamped and recorded in your immutable audit log. If ProGuard fails to dispatch a flatten order within 250ms of a verified 85% limit breach while connected to a supported broker endpoint, the Protection Guarantee audit export provides cryptographic evidence for fee-credit review.
              </p>
            </>
          )}
          {legalDocTab === 'risk' && (
            <>
              <p className="font-semibold text-slate-900 dark:text-white">
                Futures, CFD &amp; Prop-Firm Independence Disclosure
              </p>
              <p>
                Prop firms calculate official drawdown and daily loss breaches on their own broker servers. Slippage, illiquidity, exchange halts, and external market feed gaps can cause fills past a target trigger. Monte Carlo pass probabilities are historical bootstrap estimates and do not guarantee future performance.
              </p>
            </>
          )}
          {legalDocTab === 'terms' && (
            <>
              <p className="font-semibold text-slate-900 dark:text-white">
                Software Terms of Service &amp; Credential Custody
              </p>
              <p>
                You remain solely responsible for verifying prop-firm copier policies and maintaining valid broker API credentials. ProGuard encrypts active session tokens in memory using AES-256-GCM and isolates your cloud ledger under owner-verified Firestore security rules.
              </p>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {profile.acceptedTermsVersion
              ? `Accepted Legal Terms v${profile.acceptedTermsVersion}`
              : 'Please record acceptance of v2026.1 terms for full Protection SLA coverage.'}
          </div>
          <button
            type="button"
            onClick={() => onAcceptLegal('2026.1')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{profile.acceptedTermsVersion === '2026.1' ? 'Terms Accepted (v2026.1)' : 'Accept Terms & Activate SLA'}</span>
          </button>
        </div>

        {/* Immutable Protection Audit Trail */}
        {auditLogs.length > 0 && (
          <div className="pt-3 border-t border-zinc-900/[0.08] dark:border-white/[0.08] space-y-2">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Immutable Protection &amp; SLA Audit Trail
            </div>
            <div className="max-h-44 overflow-y-auto divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] text-xs">
              {auditLogs.map((log) => (
                <div key={log.id} className="py-2 flex items-center justify-between gap-3">
                  <div className="truncate">
                    <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400 mr-2">
                      {log.category}
                    </span>
                    <span className="text-slate-700 dark:text-slate-300">{log.summary}</span>
                  </div>
                  <span className="font-mono text-slate-500 shrink-0">
                    {log.latencyUs !== undefined ? `${log.latencyUs} us · ` : ''}
                    {formatTimeWithTz(log.timestampIso, {
                      timeZone: timePrefs.timeZone,
                      timeFormat: timePrefs.timeFormat,
                      includeSeconds: true,
                    })}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
