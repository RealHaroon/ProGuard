import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch } from '../services/apiClient';
import {
  AlertTriangle,
  ArrowRight,
  Bot,
  Command,
  Keyboard,
  Lock,
  Mic,
  MicOff,
  Moon,
  Radio,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Square,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { analyzeJournal } from '../engine/copierAndDiscipline';
import { calcUsage } from '../engine/riskEngine';
import { formatTimeWithTz, useTimePrefs } from '../engine/timeFormat';
import { FirmRuleRecord, LedgerEntryRecord, PayoutRecord, TradingAccount } from '../engine/types';

export interface CopilotNavOption {
  key: string;
  label: string;
}

interface CopilotReply {
  answer: string;
  citedMetrics: string[];
  recommendedAction: string;
  riskStatus: 'safe' | 'caution' | 'critical';
}

interface AICopilotModalProps {
  open: boolean;
  onClose: () => void;
  accounts: TradingAccount[];
  ledger: LedgerEntryRecord[];
  payouts: PayoutRecord[];
  firmRules: FirmRuleRecord[];
  navItems: CopilotNavOption[];
  darkMode: boolean;
  streaming: boolean;
  onSelectTab: (key: string) => void;
  onToggleTheme: () => void;
  onToggleStream: () => void;
  onLockoutMinutes: (minutes: number) => void;
  onFlattenAll: () => void;
}

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => BrowserSpeechRecognition;

const SUGGESTED_QUESTIONS = [
  'Which setup and trading hour is generating the highest net edge vs. drawdown?',
  'Check every active account: what is my worst drawdown risk right now?',
  'How many contracts can I safely copy across my funded accounts right now?',
  'Audit my prop firm payout ROI vs. challenge fees and recommend next steps.',
];

function formatDurationSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const b64 = res.includes(',') ? res.split(',').pop() || '' : res;
      resolve(b64);
    };
    reader.onerror = () => reject(new Error('Failed to read recorded voice audio.'));
    reader.readAsDataURL(blob);
  });
}

export const AICopilotModal: React.FC<AICopilotModalProps> = ({
  open,
  onClose,
  accounts,
  ledger,
  payouts,
  firmRules,
  navItems,
  darkMode,
  streaming,
  onSelectTab,
  onToggleTheme,
  onToggleStream,
  onLockoutMinutes,
  onFlattenAll,
}) => {
  const timePrefs = useTimePrefs();
  const [mode, setMode] = useState<'copilot' | 'commands'>('copilot');
  const [inputMode, setInputMode] = useState<'typing' | 'voice'>('typing');
  const [question, setQuestion] = useState('');
  const [commandQuery, setCommandQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(null);
  const [history, setHistory] = useState<Array<{ id: string; q: string; reply: CopilotReply; ts: string; via: 'voice' | 'typing' }>>([]);

  // Voice Input & Output state
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(true);
  const [voiceListening, setVoiceListening] = useState(false);
  const [voiceCaptureMethod, setVoiceCaptureMethod] = useState<'dictation' | 'audio' | null>(null);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [recordingSec, setRecordingSec] = useState(0);
  const [speakingItemId, setSpeakingItemId] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const voiceTranscriptRef = useRef('');
  const voiceActionRef = useRef<'submit' | 'cancel'>('submit');
  const activeAudioRef = useRef<HTMLAudioElement | null>(null);
  const recordTimerRef = useRef<number | null>(null);

  const stopSpeaking = useCallback(() => {
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current.src = '';
      activeAudioRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingItemId(null);
  }, []);

  const cleanupVoiceCapture = useCallback(() => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      } catch {
        // Ignore cleanup errors
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // Ignore cleanup errors
      }
      mediaRecorderRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    setVoiceListening(false);
    setVoiceCaptureMethod(null);
    setRecordingSec(0);
  }, []);

  const handleClose = useCallback(() => {
    voiceActionRef.current = 'cancel';
    cleanupVoiceCapture();
    stopSpeaking();
    onClose();
  }, [cleanupVoiceCapture, onClose, stopSpeaking]);

  useEffect(() => {
    if (!open) {
      voiceActionRef.current = 'cancel';
      cleanupVoiceCapture();
      stopSpeaking();
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, handleClose, cleanupVoiceCapture, stopSpeaking]);

  const portfolioContext = useMemo(() => {
    const journalStats = analyzeJournal(ledger, 8);
    const totalPayouts = payouts.filter((p) => p.kind === 'payout').reduce((s, p) => s + p.amount, 0);
    const totalExpenses = payouts.filter((p) => p.kind === 'expense').reduce((s, p) => s + p.amount, 0);
    return {
      accounts: accounts.map((a) => {
        const u = calcUsage(a.rules, a.state);
        return {
          accountName: a.accountName,
          firm: a.firm,
          broker: a.broker,
          symbol: a.symbol,
          position: a.position,
          equity: Math.round(a.state.equity * 100) / 100,
          balance: Math.round(a.state.balance * 100) / 100,
          ddUsedPct: Math.round(u.worst * 1000) / 10,
          roomDollars: Math.round(u.roomDollars),
          maxContracts: a.maxContracts,
          status: a.status,
        };
      }),
      journalStats,
      payoutSummary: {
        totalPayoutsUsd: totalPayouts,
        totalFeesUsd: totalExpenses,
        netRoiUsd: totalPayouts - totalExpenses,
      },
      quarantinedFirms: firmRules.filter((r) => r.quarantined).map((r) => r.firm),
    };
  }, [accounts, ledger, payouts, firmRules]);

  const filteredNavs = useMemo(() => {
    const q = commandQuery.trim().toLowerCase();
    if (!q) return navItems;
    return navItems.filter((n) => n.label.toLowerCase().includes(q) || n.key.toLowerCase().includes(q));
  }, [navItems, commandQuery]);

  const speakWithBrowserFallback = useCallback(
    (text: string, itemId: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setSpeakingItemId(null);
        return;
      }
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.03;
      utterance.onend = () => setSpeakingItemId((prev) => (prev === itemId ? null : prev));
      utterance.onerror = () => setSpeakingItemId((prev) => (prev === itemId ? null : prev));
      setSpeakingItemId(itemId);
      window.speechSynthesis.speak(utterance);
    },
    []
  );

  const speakCopilotReply = useCallback(
    async (reply: CopilotReply, itemId: string) => {
      stopSpeaking();
      const spokenText = `${reply.answer} Next action: ${reply.recommendedAction}`;
      setSpeakingItemId(itemId);
      try {
        const resp = await apiFetch('/api/ai/speak', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: spokenText, voiceName: 'Kore' }),
        });
        if (!resp.ok) {
          speakWithBrowserFallback(spokenText, itemId);
          return;
        }
        const data = (await resp.json()) as { ok?: boolean; audioBase64?: string; mimeType?: string };
        if (!data.ok || !data.audioBase64) {
          speakWithBrowserFallback(spokenText, itemId);
          return;
        }
        const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
        activeAudioRef.current = audio;
        audio.onended = () => {
          activeAudioRef.current = null;
          setSpeakingItemId((prev) => (prev === itemId ? null : prev));
        };
        audio.onerror = () => {
          activeAudioRef.current = null;
          speakWithBrowserFallback(spokenText, itemId);
        };
        await audio.play();
      } catch {
        speakWithBrowserFallback(spokenText, itemId);
      }
    },
    [speakWithBrowserFallback, stopSpeaking]
  );

  const askCopilot = useCallback(
    async (textOverride?: string, via: 'voice' | 'typing' = 'typing') => {
      const q = (textOverride ?? question).trim();
      if (!q || loading) return;
      stopSpeaking();
      setLoading(true);
      setError(null);
      setLastFailedQuestion(null);
      try {
        const resp = await apiFetch('/api/ai/copilot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: q, context: portfolioContext }),
        });
        const data = await resp.json();
        if (!resp.ok || !data.ok) {
          throw new Error(data.error || `AI Copilot failed (HTTP ${resp.status})`);
        }
        const itemId = `cp-${Date.now()}`;
        const reply = data.reply as CopilotReply;
        setHistory((prev) => [
          {
            id: itemId,
            q,
            reply,
            ts: formatTimeWithTz(new Date(), { timeZone: timePrefs.timeZone, timeFormat: timePrefs.timeFormat }),
            via,
          },
          ...prev,
        ]);
        if (!textOverride) setQuestion('');
        if (voiceReplyEnabled || via === 'voice') {
          void speakCopilotReply(reply, itemId);
        }
      } catch (err) {
        setLastFailedQuestion(q);
        setError(err instanceof Error ? err.message : 'Unable to reach AI Copilot');
      } finally {
        setLoading(false);
      }
    },
    [loading, portfolioContext, question, speakCopilotReply, stopSpeaking, voiceReplyEnabled]
  );

  const startMediaRecorderVoice = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Microphone recording is not supported in this browser. Please type your question.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];
      const preferredTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      voiceActionRef.current = 'submit';
      setVoiceCaptureMethod('audio');
      setVoiceListening(true);
      setRecordingSec(0);
      setInterimTranscript('');

      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const shouldSubmit = voiceActionRef.current === 'submit';
        const chunks = [...audioChunksRef.current];
        const recordedMime = recorder.mimeType || 'audio/webm';
        cleanupVoiceCapture();
        if (!shouldSubmit || chunks.length === 0) return;

        void (async () => {
          setTranscribingAudio(true);
          setError(null);
          try {
            const blob = new Blob(chunks, { type: recordedMime });
            const audioBase64 = await blobToBase64(blob);
            const resp = await apiFetch('/api/ai/transcribe', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ audioBase64, mimeType: recordedMime }),
            });
            const data = (await resp.json()) as { ok?: boolean; transcript?: string; error?: string };
            if (!resp.ok || !data.ok || !data.transcript?.trim()) {
              throw new Error(data.error || 'Could not transcribe voice input.');
            }
            const cleanText = data.transcript.trim();
            setQuestion(cleanText);
            await askCopilot(cleanText, 'voice');
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Voice transcription failed.');
          } finally {
            setTranscribingAudio(false);
          }
        })();
      };

      recorder.start();
    } catch (err) {
      cleanupVoiceCapture();
      setError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission denied. Allow microphone access or type your question.'
          : 'Unable to access microphone. Please check audio permissions or type your question.'
      );
    }
  }, [askCopilot, cleanupVoiceCapture]);

  const startVoiceInput = useCallback(async () => {
    if (voiceListening || loading || transcribingAudio) return;
    stopSpeaking();
    setError(null);
    setInputMode('voice');
    voiceTranscriptRef.current = '';
    setInterimTranscript('');
    voiceActionRef.current = 'submit';

    const SpeechCtor = getSpeechRecognitionCtor();
    if (!SpeechCtor) {
      await startMediaRecorderVoice();
      return;
    }

    try {
      const recognition = new SpeechCtor();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-US';
      recognitionRef.current = recognition;
      setVoiceCaptureMethod('dictation');
      setVoiceListening(true);
      setRecordingSec(0);

      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);

      recognition.onresult = (event) => {
        let finalText = '';
        let interimText = '';
        for (let i = 0; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res[0]?.transcript || '';
          if (res.isFinal) finalText += `${text} `;
          else interimText += text;
        }
        const combined = `${finalText}${interimText}`.trim();
        voiceTranscriptRef.current = combined;
        setInterimTranscript(combined);
        if (combined) setQuestion(combined);
      };

      recognition.onerror = (ev) => {
        const errCode = ev?.error || '';
        if (errCode === 'aborted') return;
        if (errCode === 'not-allowed' || errCode === 'audio-capture') {
          cleanupVoiceCapture();
          setError('Microphone permission denied. Allow microphone access or switch to Typing.');
          return;
        }
        // Fallback to MediaRecorder + Gemini transcription when browser speech engine fails
        cleanupVoiceCapture();
        void startMediaRecorderVoice();
      };

      recognition.onend = () => {
        const transcript = voiceTranscriptRef.current.trim();
        const shouldSubmit = voiceActionRef.current === 'submit';
        cleanupVoiceCapture();
        setInterimTranscript('');
        if (shouldSubmit && transcript) {
          setQuestion(transcript);
          void askCopilot(transcript, 'voice');
        }
      };

      recognition.start();
    } catch {
      cleanupVoiceCapture();
      await startMediaRecorderVoice();
    }
  }, [askCopilot, cleanupVoiceCapture, loading, startMediaRecorderVoice, stopSpeaking, transcribingAudio, voiceListening]);

  const stopVoiceInput = useCallback(
    (action: 'submit' | 'cancel') => {
      voiceActionRef.current = action;
      if (recognitionRef.current) {
        try {
          if (action === 'cancel') {
            recognitionRef.current.abort();
            cleanupVoiceCapture();
            setInterimTranscript('');
          } else {
            recognitionRef.current.stop();
          }
        } catch {
          cleanupVoiceCapture();
        }
        return;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
        return;
      }
      cleanupVoiceCapture();
    },
    [cleanupVoiceCapture]
  );

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-8 sm:pt-14 px-4 pb-6 bg-slate-950/65 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="ProGuard AI Copilot and Quick Command Palette"
    >
      <div className="w-full max-w-2xl rounded-2xl border border-zinc-900/[0.08] dark:border-white/[0.08]/90 bg-white dark:bg-[#0E1420] shadow-2xl overflow-hidden flex flex-col max-h-[86vh]">
        {/* Modal Header */}
        <div className="px-4 py-3 border-b border-zinc-900/[0.08] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-[#18181C]">
            <button
              type="button"
              onClick={() => setMode('copilot')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'copilot'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
              <span>AI Portfolio Copilot</span>
            </button>
            <button
              type="button"
              onClick={() => setMode('commands')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                mode === 'commands'
                  ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Command className="w-3.5 h-3.5 text-emerald-500" />
              <span>Quick Actions &amp; Jump</span>
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {mode === 'copilot' && (
              <button
                type="button"
                onClick={() => {
                  if (voiceReplyEnabled) stopSpeaking();
                  setVoiceReplyEnabled((v) => !v);
                }}
                aria-label={voiceReplyEnabled ? 'Mute AI voice replies' : 'Enable AI voice replies'}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  voiceReplyEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {voiceReplyEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{voiceReplyEnabled ? 'Voice Reply On' : 'Voice Reply Off'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close AI Copilot"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {mode === 'copilot' ? (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Input Mode Segmented Switch: Typing | Voice */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-[#18181C]">
                <button
                  type="button"
                  onClick={() => {
                    if (voiceListening) stopVoiceInput('cancel');
                    setInputMode('typing');
                    window.setTimeout(() => inputRef.current?.focus(), 0);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    inputMode === 'typing'
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Keyboard className="w-3.5 h-3.5" />
                  <span>Type</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setInputMode('voice');
                    if (!voiceListening) void startVoiceInput();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    inputMode === 'voice'
                      ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-950 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Mic className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Voice</span>
                </button>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Speak or type any risk, sizing, or payout question
              </span>
            </div>

            {/* Unified Typing + Microphone Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void askCopilot(undefined, 'typing');
              }}
              className="flex items-center gap-2"
            >
              <input
                ref={inputRef}
                type="text"
                autoFocus
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                placeholder={
                  voiceListening
                    ? 'Listening to your voice question...'
                    : 'Type or click the mic to ask about drawdown, sizing, or payouts...'
                }
                className="flex-1 min-w-0 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] px-3.5 py-2.5 text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                disabled={loading || transcribingAudio}
                onClick={() => {
                  if (voiceListening) {
                    stopVoiceInput('submit');
                  } else {
                    void startVoiceInput();
                  }
                }}
                aria-label={voiceListening ? 'Stop voice recording and ask AI' : 'Start voice input'}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  voiceListening
                    ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-500'
                    : 'border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                } disabled:opacity-50`}
              >
                {voiceListening ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5 text-emerald-500" />}
                <span>{voiceListening ? 'Stop & Send' : 'Speak'}</span>
              </button>
              <button
                type="submit"
                disabled={loading || transcribingAudio || !question.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl pg-btn-primary disabled:opacity-50 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{loading ? 'Analyzing...' : 'Ask AI'}</span>
              </button>
            </form>

            {/* Live Voice Capture Bar */}
            {(voiceListening || transcribingAudio) && (
              <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <Mic className="w-4 h-4 text-emerald-500 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <span>
                        {transcribingAudio
                          ? 'Transcribing voice with Gemini...'
                          : voiceCaptureMethod === 'dictation'
                          ? 'Listening (Live Dictation)'
                          : 'Recording Voice Question'}
                      </span>
                      {voiceListening && (
                        <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {formatDurationSec(recordingSec)}
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                      {transcribingAudio
                        ? 'Converting speech into a portfolio query...'
                        : interimTranscript || 'Speak clearly — click "Stop & Send" when finished.'}
                    </p>
                  </div>
                </div>
                {voiceListening && (
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => stopVoiceInput('cancel')}
                      className="inline-flex items-center gap-1 rounded-lg border border-zinc-300 dark:border-zinc-700 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <MicOff className="w-3 h-3" />
                      <span>Cancel</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => stopVoiceInput('submit')}
                      className="inline-flex items-center gap-1 rounded-lg pg-btn-primary px-3 py-1.5 text-[11px] font-semibold text-white whitespace-nowrap"
                    >
                      <Send className="w-3 h-3" />
                      <span>Stop &amp; Ask AI</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Suggested Live Portfolio Queries
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {SUGGESTED_QUESTIONS.map((sq) => (
                  <button
                    key={sq}
                    type="button"
                    disabled={loading || voiceListening}
                    onClick={() => void askCopilot(sq, 'typing')}
                    className="text-left rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] bg-zinc-50 dark:bg-[#141418] hover:border-emerald-500/50 px-3 py-2 text-[11px] text-slate-700 dark:text-slate-300 transition-colors"
                  >
                    {sq}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{error}</span>
                </div>
                {lastFailedQuestion && (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void askCopilot(lastFailedQuestion, inputMode === 'voice' ? 'voice' : 'typing')}
                    className="rounded-md border border-rose-500/40 px-2.5 py-1 text-[11px] font-semibold hover:bg-rose-500/20 whitespace-nowrap shrink-0"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {history.length === 0 && !loading ? (
              <div className="rounded-xl border border-dashed border-zinc-900/[0.08] dark:border-white/[0.08] p-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-3">
                <Bot className="w-6 h-6 mx-auto text-emerald-500" />
                <p>
                  ProGuard AI Copilot reads your live {accounts.length} account(s), {ledger.length} hash-chained ledger entries, and firm rules to answer by text or voice.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setInputMode('typing');
                      inputRef.current?.focus();
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-300 dark:border-zinc-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Keyboard className="w-3.5 h-3.5" />
                    <span>Type a Question</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void startVoiceInput()}
                    className="inline-flex items-center gap-1.5 rounded-lg pg-btn-primary px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>Ask by Voice</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {history.map((item) => {
                  const statusTone =
                    item.reply.riskStatus === 'critical'
                      ? 'text-rose-600 dark:text-rose-400'
                      : item.reply.riskStatus === 'caution'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-emerald-600 dark:text-emerald-400';
                  const isSpeaking = speakingItemId === item.id;
                  return (
                    <div
                      key={item.id}
                      className="rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-2.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Q ({item.via === 'voice' ? 'Voice' : 'Typed'}): {item.q}
                        </span>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className={`font-mono uppercase tabular-nums ${statusTone}`}>
                            {item.reply.riskStatus} · {item.ts}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (isSpeaking) stopSpeaking();
                              else void speakCopilotReply(item.reply, item.id);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-zinc-300 dark:border-zinc-700 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                          >
                            {isSpeaking ? <Square className="w-3 h-3 text-rose-500" /> : <Volume2 className="w-3 h-3 text-emerald-500" />}
                            <span>{isSpeaking ? 'Stop Audio' : 'Listen'}</span>
                          </button>
                        </div>
                      </div>
                      <p className="text-slate-800 dark:text-slate-200 leading-relaxed">{item.reply.answer}</p>
                      {item.reply.citedMetrics.length > 0 && (
                        <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                          Metrics: {item.reply.citedMetrics.join(' · ')}
                        </div>
                      )}
                      <div className="pt-2 border-t border-zinc-900/[0.08] dark:border-white/[0.08] text-emerald-600 dark:text-emerald-400 font-medium">
                        Next Action: {item.reply.recommendedAction}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoFocus
                value={commandQuery}
                onChange={(e) => setCommandQuery(e.target.value)}
                placeholder="Type a workspace or quick trader action..."
                className="w-full rounded-xl border border-zinc-300 dark:border-zinc-700 bg-zinc-50 dark:bg-[#18181C] pl-9 pr-3 py-2.5 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Instant Desk Actions</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    onLockoutMinutes(15);
                    handleClose();
                  }}
                  className="flex items-center justify-between rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] px-3 py-2 text-left text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-amber-500" />
                    <span>Lock New Entries (15m Cool-Down)</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleStream();
                    handleClose();
                  }}
                  className="flex items-center justify-between rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] px-3 py-2 text-left text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2">
                    <Radio className="w-3.5 h-3.5 text-emerald-500" />
                    <span>{streaming ? 'Pause Live Price Feed' : 'Resume Live Price Feed'}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onToggleTheme();
                    handleClose();
                  }}
                  className="flex items-center justify-between rounded-lg border border-zinc-900/[0.08] dark:border-white/[0.08] px-3 py-2 text-left text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <span className="flex items-center gap-2">
                    {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
                    <span>Switch to {darkMode ? 'Light' : 'Dark'} Theme</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onFlattenAll();
                    handleClose();
                  }}
                  className="flex items-center justify-between rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-left text-rose-600 dark:text-rose-300 font-semibold hover:bg-rose-500/20"
                >
                  <span className="flex items-center gap-2">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Emergency Flatten All Accounts</span>
                  </span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Navigate Workspaces</div>
              <div className="divide-y divide-zinc-900/[0.06] dark:divide-white/[0.06] rounded-xl border border-zinc-900/[0.08] dark:border-white/[0.08] overflow-hidden">
                {filteredNavs.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.key);
                      handleClose();
                    }}
                    className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-900/60"
                  >
                    <span className="font-medium">{item.label}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
