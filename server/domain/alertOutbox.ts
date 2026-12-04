import crypto from 'node:crypto';
import type { AlertDispatchRequest } from '../alertChannels.ts';

export type AlertDeliveryStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'DEAD';
export type AlertDeliveryChannel = 'webhook' | 'telegram' | 'twilioSms' | 'twilioVoice';

export interface AlertDeliveryMessage {
  id: string;
  ownerUid: string;
  idempotencyKeyHash: string;
  payloadHash: string;
  request: AlertDispatchRequest;
  channels: AlertDeliveryChannel[];
  deliveredChannels: AlertDeliveryChannel[];
  rejectedChannels?: AlertDeliveryChannel[];
  configurationVersion: number;
  status: AlertDeliveryStatus;
  attempts: number;
  availableAt: string;
  leaseUntil: string | null;
  lastError: string | null;
  createdAt: string;
  updatedAt: string;
}

export const MAX_ALERT_ATTEMPTS = 5;

// Called after checking that the job is due and any prior lease has expired.
export function recoverExhaustedAlert(message: AlertDeliveryMessage, now: Date): AlertDeliveryMessage | null {
  if (message.attempts < MAX_ALERT_ATTEMPTS) return null;
  const finished = message.channels.every((channel) => message.deliveredChannels.includes(channel));
  return {
    ...message,
    status: finished ? 'COMPLETED' : 'DEAD',
    leaseUntil: null,
    lastError: finished ? null : 'Attempt limit reached before all channel confirmations were recorded.',
    updatedAt: now.toISOString(),
  };
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function validateAlertIdempotencyKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9:._-]{8,256}$/.test(key)) {
    throw new Error('A valid Idempotency-Key header is required.');
  }
  return key;
}

export function createAlertDeliveryMessage(input: {
  ownerUid: string;
  idempotencyKey: string;
  request: AlertDispatchRequest;
  channels: AlertDeliveryChannel[];
  configurationVersion: number;
  timestamp: string;
}): AlertDeliveryMessage {
  if (!input.ownerUid || input.ownerUid.length > 128 || input.ownerUid.includes('/')) {
    throw new Error('Invalid alert delivery owner.');
  }
  const idempotencyKey = validateAlertIdempotencyKey(input.idempotencyKey);
  const channels = [...new Set(input.channels)];
  if (channels.length === 0) throw new Error('No alert delivery channels are configured.');
  if (!Number.isSafeInteger(input.configurationVersion) || input.configurationVersion < 0) {
    throw new Error('Invalid alert configuration version.');
  }
  if (!Number.isFinite(Date.parse(input.timestamp))) throw new Error('Invalid alert delivery timestamp.');
  const idempotencyKeyHash = sha256(idempotencyKey);
  const payloadHash = sha256(JSON.stringify({
    request: input.request,
    channels,
    configurationVersion: input.configurationVersion,
  }));
  return {
    id: `alert:${idempotencyKeyHash}`,
    ownerUid: input.ownerUid,
    idempotencyKeyHash,
    payloadHash,
    request: structuredClone(input.request),
    channels,
    deliveredChannels: [],
    configurationVersion: input.configurationVersion,
    status: 'PENDING',
    attempts: 0,
    availableAt: input.timestamp,
    leaseUntil: null,
    lastError: null,
    createdAt: input.timestamp,
    updatedAt: input.timestamp,
  };
}
