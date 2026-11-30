export function isFuturesPaperSessionOpen(at: Date): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(at);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value || '';
  const weekday = value('weekday');
  const minutes = Number(value('hour')) * 60 + Number(value('minute'));
  if (!Number.isFinite(minutes) || weekday === 'Sat') return false;
  if (weekday === 'Sun') return minutes >= 18 * 60;
  if (weekday === 'Fri') return minutes < 17 * 60;
  return minutes < 17 * 60 || minutes >= 18 * 60;
}
