export type ClockFormat = '12h' | '24h';

/** Pure clock formatting for risk and copier messages. */
export function formatHm(
  hhmm: string,
  includeSeconds = false,
  format: ClockFormat = '12h'
): string {
  const raw = String(hhmm || '').trim();
  const match = raw.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!match) return raw || '—';
  const hour = Number(match[1]);
  const minute = match[2];
  const second = match[3];
  if (!Number.isFinite(hour) || hour < 0 || hour > 23) return raw;
  if (format === '24h') {
    const prefix = `${String(hour).padStart(2, '0')}:${minute}`;
    return includeSeconds && second !== undefined ? `${prefix}:${second}` : prefix;
  }
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return includeSeconds && second !== undefined
    ? `${hour12}:${minute}:${second} ${period}`
    : `${hour12}:${minute} ${period}`;
}

export function formatHour(hour24: number, format: ClockFormat = '12h'): string {
  const hour = ((Math.floor(hour24) % 24) + 24) % 24;
  if (format === '24h') return `${String(hour).padStart(2, '0')}:00`;
  const period = hour >= 12 ? 'PM' : 'AM';
  const hour12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${hour12} ${period}`;
}
