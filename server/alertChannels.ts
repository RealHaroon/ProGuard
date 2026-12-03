export interface AlertConfigPatch {
  webhookUrl?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  smsPhoneNumber?: string;
  enableTwilioVoice?: boolean;
}

export interface AlertDispatchRequest {
  severity: 'warning' | 'emergency' | 'critical';
  accountName: string;
  message: string;
  escalationStage: 'push' | 'sms' | 'call' | null;
}

const BUILTIN_WEBHOOK_HOSTS = [
  'discord.com',
  'discordapp.com',
  'hooks.slack.com',
  'outlook.office.com',
  'webhook.office.com',
];

function configuredWebhookHosts(value: string | undefined): string[] {
  return String(value || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter((host) => /^[a-z0-9.-]{1,253}$/.test(host) && !host.startsWith('.') && !host.endsWith('.'));
}

function hostAllowed(hostname: string, extraHosts: string[]): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  return [...BUILTIN_WEBHOOK_HOSTS, ...extraHosts].some(
    (allowed) => host === allowed || host.endsWith(`.${allowed}`)
  );
}

export function validateWebhookUrl(value: string, extraHostsValue?: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.length > 2_048) throw new Error('Webhook URL is too long.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Webhook URL is invalid.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || (parsed.port && parsed.port !== '443')) {
    throw new Error('Webhook URL must use HTTPS without credentials or a custom port.');
  }
  if (!hostAllowed(parsed.hostname, configuredWebhookHosts(extraHostsValue))) {
    throw new Error('Webhook host is not allowed by the server configuration.');
  }
  return parsed.toString();
}

export function validateAlertConfigPatch(
  body: Record<string, unknown>,
  extraHostsValue?: string
): AlertConfigPatch {
  const patch: AlertConfigPatch = {};
  if (body.webhookUrl !== undefined) {
    if (typeof body.webhookUrl !== 'string') throw new Error('Webhook URL must be a string.');
    patch.webhookUrl = validateWebhookUrl(body.webhookUrl, extraHostsValue) || '';
  }
  if (body.telegramBotToken !== undefined) {
    if (typeof body.telegramBotToken !== 'string') throw new Error('Telegram bot token must be a string.');
    const token = body.telegramBotToken.trim();
    if (token && !/^\d{6,12}:[A-Za-z0-9_-]{20,80}$/.test(token)) {
      throw new Error('Telegram bot token format is invalid.');
    }
    patch.telegramBotToken = token;
  }
  if (body.telegramChatId !== undefined) {
    if (typeof body.telegramChatId !== 'string') throw new Error('Telegram chat ID must be a string.');
    const chatId = body.telegramChatId.trim();
    if (chatId && !/^(?:-?\d{1,20}|@[A-Za-z0-9_]{5,32})$/.test(chatId)) {
      throw new Error('Telegram chat ID format is invalid.');
    }
    patch.telegramChatId = chatId;
  }
  if (body.smsPhoneNumber !== undefined) {
    if (typeof body.smsPhoneNumber !== 'string') throw new Error('SMS phone number must be a string.');
    const phone = body.smsPhoneNumber.trim();
    if (phone && !/^\+[1-9]\d{7,14}$/.test(phone)) {
      throw new Error('SMS phone number must use E.164 format, for example +15551234567.');
    }
    patch.smsPhoneNumber = phone;
  }
  if (body.enableTwilioVoice !== undefined) {
    if (typeof body.enableTwilioVoice !== 'boolean') throw new Error('Voice-alert setting must be boolean.');
    patch.enableTwilioVoice = body.enableTwilioVoice;
  }
  return patch;
}

export function validateAlertDispatch(body: Record<string, unknown>): AlertDispatchRequest {
  const severity = String(body.severity || '').toLowerCase();
  if (!['warning', 'emergency', 'critical'].includes(severity)) {
    throw new Error('Alert severity must be warning, emergency, or critical.');
  }
  const accountName = String(body.accountName || '').trim().slice(0, 80);
  const message = String(body.message || '').trim().slice(0, 320);
  if (!message) throw new Error('Alert message is required.');
  const escalation = body.escalationStage == null ? null : String(body.escalationStage);
  if (escalation !== null && !['push', 'sms', 'call'].includes(escalation)) {
    throw new Error('Alert escalation stage is invalid.');
  }
  return {
    severity: severity as AlertDispatchRequest['severity'],
    accountName,
    message,
    escalationStage: escalation as AlertDispatchRequest['escalationStage'],
  };
}

export function redactPhoneNumber(value: string | null): string | null {
  if (!value) return null;
  return `••••${value.slice(-4)}`;
}
