import { useSyncExternalStore } from 'react';

/**
 * Global TradingView-style Timezone & 12h/24h Clock Preferences + Formatting Helpers.
 * Works safely in both browser UI (reactive via useSyncExternalStore + localStorage)
 * and Node.js server runtime (`server.ts`, `server/newsAgents.ts`).
 */

export type TimeFormatMode = '12h' | '24h';

export interface TimePrefs {
  timeZone: string;
  timeFormat: TimeFormatMode;
}

export interface TimezoneOption {
  id: string;
  label: string;
  region: string;
  keywords: string;
}

export const TRADINGVIEW_TIMEZONES: TimezoneOption[] = [
  { id: 'America/New_York', label: 'New York / Exchange (ET)', region: 'United States · NYSE / CME', keywords: 'usa america nyc est edt et exchange' },
  { id: 'America/Chicago', label: 'Chicago (CT)', region: 'United States · CME Globex', keywords: 'usa america chicago cme cst cdt ct' },
  { id: 'America/Los_Angeles', label: 'Los Angeles (PT)', region: 'United States · Pacific', keywords: 'usa america california pst pdt pt' },
  { id: 'America/Toronto', label: 'Toronto (ET)', region: 'Canada', keywords: 'canada toronto est edt' },
  { id: 'America/Sao_Paulo', label: 'Sao Paulo (BRT)', region: 'Brazil', keywords: 'brazil brasil sao paulo brt' },
  { id: 'UTC', label: 'UTC', region: 'Coordinated Universal Time', keywords: 'utc gmt universal zulu' },
  { id: 'Europe/London', label: 'London (GMT/BST)', region: 'United Kingdom', keywords: 'uk london britain england gmt bst' },
  { id: 'Europe/Berlin', label: 'Frankfurt / Berlin (CET)', region: 'Germany & EU', keywords: 'germany frankfurt berlin europe cet cest' },
  { id: 'Europe/Paris', label: 'Paris (CET)', region: 'France', keywords: 'france paris cet cest' },
  { id: 'Europe/Zurich', label: 'Zurich (CET)', region: 'Switzerland', keywords: 'switzerland zurich cet' },
  { id: 'Europe/Madrid', label: 'Madrid (CET)', region: 'Spain', keywords: 'spain madrid cet' },
  { id: 'Europe/Istanbul', label: 'Istanbul (TRT)', region: 'Turkey', keywords: 'turkey turkiye istanbul trt' },
  { id: 'Africa/Johannesburg', label: 'Johannesburg (SAST)', region: 'South Africa', keywords: 'south africa johannesburg sast' },
  { id: 'Africa/Lagos', label: 'Lagos (WAT)', region: 'Nigeria', keywords: 'nigeria lagos wat' },
  { id: 'Asia/Dubai', label: 'Dubai (GST)', region: 'UAE · Middle East', keywords: 'uae dubai abu dhabi middle east gst' },
  { id: 'Asia/Riyadh', label: 'Riyadh (AST)', region: 'Saudi Arabia', keywords: 'saudi arabia riyadh ast' },
  { id: 'Asia/Karachi', label: 'Karachi (PKT)', region: 'Pakistan', keywords: 'pakistan karachi lahore islamabad pkt' },
  { id: 'Asia/Kolkata', label: 'Mumbai / New Delhi (IST)', region: 'India', keywords: 'india mumbai delhi kolkata bangalore chennai ist' },
  { id: 'Asia/Dhaka', label: 'Dhaka (BST)', region: 'Bangladesh', keywords: 'bangladesh dhaka bst' },
  { id: 'Asia/Bangkok', label: 'Bangkok / Jakarta (ICT)', region: 'Thailand & Indonesia', keywords: 'thailand bangkok indonesia vietnam ict' },
  { id: 'Asia/Singapore', label: 'Singapore (SGT)', region: 'Singapore', keywords: 'singapore sg sgt' },
  { id: 'Asia/Hong_Kong', label: 'Hong Kong (HKT)', region: 'Hong Kong', keywords: 'hong kong hkt hkex' },
  { id: 'Asia/Shanghai', label: 'Shanghai / Beijing (CST)', region: 'China', keywords: 'china shanghai beijing cst' },
  { id: 'Asia/Seoul', label: 'Seoul (KST)', region: 'South Korea', keywords: 'south korea seoul kst' },
  { id: 'Asia/Tokyo', label: 'Tokyo (JST)', region: 'Japan', keywords: 'japan tokyo jst tse' },
  { id: 'Australia/Sydney', label: 'Sydney (AEST/AEDT)', region: 'Australia', keywords: 'australia sydney melbourne aest aedt asx' },
  { id: 'Pacific/Auckland', label: 'Auckland (NZST)', region: 'New Zealand', keywords: 'new zealand auckland nzst' },
];

const STORAGE_TZ_KEY = 'proguard_timezone';
const STORAGE_FMT_KEY = 'proguard_time_format';

export function getBrowserLocalTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) return tz;
  } catch {
    // ignore
  }
  return 'America/New_York';
}

function isValidTimeZone(tz: string): boolean {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

function loadInitialPrefs(): TimePrefs {
  let timeZone = 'America/New_York';
  let timeFormat: TimeFormatMode = '12h';

  if (typeof window !== 'undefined') {
    const localTz = getBrowserLocalTimeZone();
    timeZone = isValidTimeZone(localTz) ? localTz : 'America/New_York';
    try {
      const savedTz = window.localStorage.getItem(STORAGE_TZ_KEY);
      if (savedTz && isValidTimeZone(savedTz)) {
        timeZone = savedTz;
      }
      const savedFmt = window.localStorage.getItem(STORAGE_FMT_KEY);
      if (savedFmt === '12h' || savedFmt === '24h') {
        timeFormat = savedFmt;
      }
    } catch {
      // ignore storage failure
    }
  }
  return { timeZone, timeFormat };
}

const DEFAULT_TIME_PREFS: TimePrefs = { timeZone: 'America/New_York', timeFormat: '12h' };
let currentPrefs: TimePrefs = loadInitialPrefs();
const listeners = new Set<() => void>();

export function getTimePrefs(): TimePrefs {
  return currentPrefs ?? DEFAULT_TIME_PREFS;
}

export function setTimePrefs(partial: Partial<TimePrefs>): TimePrefs {
  const base = currentPrefs ?? DEFAULT_TIME_PREFS;
  const nextTz = partial.timeZone && isValidTimeZone(partial.timeZone) ? partial.timeZone : base.timeZone;
  const nextFmt: TimeFormatMode =
    partial.timeFormat === '12h' || partial.timeFormat === '24h' ? partial.timeFormat : base.timeFormat;

  if (nextTz === base.timeZone && nextFmt === base.timeFormat) {
    return base;
  }
  currentPrefs = { timeZone: nextTz, timeFormat: nextFmt };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_TZ_KEY, nextTz);
      window.localStorage.setItem(STORAGE_FMT_KEY, nextFmt);
    } catch {
      // ignore
    }
  }
  listeners.forEach((fn) => fn());
  return currentPrefs;
}

function subscribeTimePrefs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTimePrefs(): TimePrefs {
  const timePrefs = useSyncExternalStore(subscribeTimePrefs, getTimePrefs, () => DEFAULT_TIME_PREFS);
  return timePrefs ?? currentPrefs ?? DEFAULT_TIME_PREFS;
}

/** Returns short timezone label like "IST", "EST", "GMT", "JST", or "UTC+5:30". */
export function getTimeZoneAbbr(timeZone = currentPrefs.timeZone, atDate: Date = new Date()): string {
  if (timeZone === 'UTC') return 'UTC';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'short',
    }).formatToParts(atDate);
    const val = parts.find((p) => p.type === 'timeZoneName')?.value || timeZone;
    // Normalize verbose GMT+5:30 -> IST if Asia/Kolkata, else keep concise
    if (timeZone === 'Asia/Kolkata' && val.startsWith('GMT')) return 'IST';
    if (timeZone === 'Asia/Dubai' && val.startsWith('GMT')) return 'GST';
    if (timeZone === 'Asia/Singapore' && val.startsWith('GMT')) return 'SGT';
    if (timeZone === 'Asia/Karachi' && val.startsWith('GMT')) return 'PKT';
    if (timeZone === 'Asia/Riyadh' && val.startsWith('GMT')) return 'AST';
    if (timeZone === 'Asia/Tokyo' && val.startsWith('GMT')) return 'JST';
    return val.replace(/^GMT/, 'UTC');
  } catch {
    return timeZone;
  }
}

/** Returns TradingView-style offset label like "UTC+5:30" or "UTC-5". */
export function getTimeZoneOffsetLabel(timeZone = currentPrefs.timeZone, atDate: Date = new Date()): string {
  if (timeZone === 'UTC') return 'UTC+0';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    }).formatToParts(atDate);
    const raw = parts.find((p) => p.type === 'timeZoneName')?.value || 'GMT';
    if (raw === 'GMT') return 'UTC+0';
    return raw.replace(/^GMT/, 'UTC');
  } catch {
    return 'UTC';
  }
}

/** Formats `"HH:MM"` or `"HH:MM:SS"` clock time in active 12h or 24h format (no timezone conversion). */
export function formatHm12h(
  hhmm: string,
  includeSeconds = false,
  formatOverride?: TimeFormatMode
): string {
  const raw = String(hhmm || '').trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return raw || '—';
  const h24 = Number(match[1]);
  const min = match[2];
  const sec = match[3];
  if (!Number.isFinite(h24) || h24 < 0 || h24 > 23) return raw;

  const fmt = formatOverride ?? currentPrefs.timeFormat;
  if (fmt === '24h') {
    const hStr = String(h24).padStart(2, '0');
    return includeSeconds && sec !== undefined ? `${hStr}:${min}:${sec}` : `${hStr}:${min}`;
  }
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  if (includeSeconds && sec !== undefined) {
    return `${h12}:${min}:${sec} ${period}`;
  }
  return `${h12}:${min} ${period}`;
}

/** Formats an hour integer `0..23` in active 12h (`6 PM`) or 24h (`18:00`) mode. */
export function formatHour12h(hour24: number, formatOverride?: TimeFormatMode): string {
  const h = ((Math.floor(hour24) % 24) + 24) % 24;
  const fmt = formatOverride ?? currentPrefs.timeFormat;
  if (fmt === '24h') {
    return `${String(h).padStart(2, '0')}:00`;
  }
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12} ${period}`;
}

/** Formats a Date / ISO string / epoch ms into clock time using global prefs (or overrides). */
export function formatTime12h(
  input: string | number | Date | null | undefined,
  opts?: { timeZone?: string; includeSeconds?: boolean; timeFormat?: TimeFormatMode }
): string {
  if (input === null || input === undefined || input === '') return '—';
  const dt = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(dt.getTime())) {
    return typeof input === 'string' ? input : '—';
  }
  const tz = opts?.timeZone ?? currentPrefs.timeZone;
  const fmt = opts?.timeFormat ?? currentPrefs.timeFormat;
  const is12h = fmt === '12h';
  return dt.toLocaleTimeString(is12h ? 'en-US' : 'en-GB', {
    hour: is12h ? 'numeric' : '2-digit',
    minute: '2-digit',
    ...(opts?.includeSeconds ? { second: '2-digit' } : {}),
    hour12: is12h,
    timeZone: tz,
  });
}

/** Formats a Date / ISO string / epoch ms into `"6:05 PM IST"` or `"18:05 IST"`. */
export function formatTimeWithTz(
  input: string | number | Date | null | undefined,
  opts?: { timeZone?: string; includeSeconds?: boolean; timeFormat?: TimeFormatMode }
): string {
  if (input === null || input === undefined || input === '') return '—';
  const dt = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(dt.getTime())) {
    return typeof input === 'string' ? input : '—';
  }
  const tz = opts?.timeZone ?? currentPrefs.timeZone;
  return `${formatTime12h(dt, opts)} ${getTimeZoneAbbr(tz, dt)}`;
}

/** Formats a Date / ISO string / epoch ms into `"Nov 24, 6:05 PM"` or `"Nov 24, 18:05"`. */
export function formatDateTime12h(
  input: string | number | Date | null | undefined,
  opts?: { timeZone?: string; includeSeconds?: boolean; timeFormat?: TimeFormatMode }
): string {
  if (input === null || input === undefined || input === '') return '—';
  const dt = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(dt.getTime())) {
    return typeof input === 'string' ? input : '—';
  }
  const tz = opts?.timeZone ?? currentPrefs.timeZone;
  const fmt = opts?.timeFormat ?? currentPrefs.timeFormat;
  const is12h = fmt === '12h';
  return dt.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: is12h ? 'numeric' : '2-digit',
    minute: '2-digit',
    ...(opts?.includeSeconds ? { second: '2-digit' } : {}),
    hour12: is12h,
    hourCycle: is12h ? 'h12' : 'h23',
    timeZone: tz,
  });
}

/**
 * Converts an Exchange New York (`America/New_York`) clock time string like `"09:30"`, `"16:55"`,
 * or `"09:32:15"` into a Date for today in NY, then formats it into the user's selected
 * timezone and 12h/24h preference.
 */
export function convertEtHmToDate(hhmmEt: string): Date | null {
  const match = String(hhmmEt || '').trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const targetH = Number(match[1]);
  const targetM = Number(match[2]);
  const targetS = Number(match[3] || 0);
  if (targetH < 0 || targetH > 23 || targetM < 0 || targetM > 59) return null;

  const now = new Date();
  // Determine today's date in America/New_York and current NY offset accurately
  const nyDateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [y, mo, d] = nyDateStr.split('-').map(Number);

  // Probe UTC epoch assuming UTC-5, then correct by exact difference against America/New_York formatting
  const approxUtc = new Date(Date.UTC(y, mo - 1, d, targetH + 5, targetM, targetS));
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(approxUtc);
  const getPart = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const actualH = getPart('hour');
  const actualM = getPart('minute');
  const actualDay = getPart('day');

  // Compute minute delta between actual formatted NY time and desired NY time
  let diffMin = targetH * 60 + targetM - (actualH * 60 + actualM);
  if (actualDay !== d) {
    // handle midnight wrap if probe crossed day boundary
    diffMin += actualDay < d ? 1440 : -1440;
  }
  return new Date(approxUtc.getTime() + diffMin * 60_000);
}

/** Converts an ET clock string `"09:30"` -> `"8:00 PM"` (if IST + 12h) or `"09:30"` (if NY + 24h). */
export function formatEtHmInPrefs(
  hhmmEt: string,
  opts?: { includeSeconds?: boolean; includeTz?: boolean; timeZone?: string; timeFormat?: TimeFormatMode }
): string {
  const dt = convertEtHmToDate(hhmmEt);
  if (!dt) return formatHm12h(hhmmEt, opts?.includeSeconds, opts?.timeFormat);
  const tz = opts?.timeZone ?? currentPrefs.timeZone;
  const formatted = formatTime12h(dt, {
    timeZone: tz,
    includeSeconds: opts?.includeSeconds,
    timeFormat: opts?.timeFormat,
  });
  return opts?.includeTz ? `${formatted} ${getTimeZoneAbbr(tz, dt)}` : formatted;
}

/** Formats an hour bucket index (UTC or converted to active timezone) for charts. */
export function getHourInTimeZone(isoOrDate: string | Date, timeZone = currentPrefs.timeZone): number {
  const dt = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(dt.getTime())) return 14;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(dt);
    return Number(parts.find((p) => p.type === 'hour')?.value ?? dt.getUTCHours()) % 24;
  } catch {
    return dt.getUTCHours();
  }
}
