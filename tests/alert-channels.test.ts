import assert from 'node:assert/strict';
import test from 'node:test';
import {
  redactPhoneNumber,
  validateAlertConfigPatch,
  validateAlertDispatch,
  validateWebhookUrl,
} from '../server/alertChannels.ts';

test('accepts supported webhooks and operator-allowlisted custom hosts', () => {
  assert.equal(validateWebhookUrl('https://hooks.slack.com/services/a/b/c')?.startsWith('https://hooks.slack.com/'), true);
  assert.equal(
    validateWebhookUrl('https://alerts.example.com/proguard', 'alerts.example.com'),
    'https://alerts.example.com/proguard'
  );
  assert.throws(() => validateWebhookUrl('http://hooks.slack.com/services/a'), /must use HTTPS/);
  assert.throws(() => validateWebhookUrl('https://127.0.0.1/hook'), /not allowed/);
  assert.throws(() => validateWebhookUrl('https://example.com@127.0.0.1/hook'), /credentials/);
});

test('validates and normalizes encrypted alert configuration inputs', () => {
  assert.deepEqual(validateAlertConfigPatch({
    webhookUrl: ' https://discord.com/api/webhooks/123/token ',
    telegramBotToken: '123456789:abcdefghijklmnopqrstuvwxyz_123456789',
    telegramChatId: '-1001234567890',
    smsPhoneNumber: '+15551234567',
    enableTwilioVoice: true,
  }), {
    webhookUrl: 'https://discord.com/api/webhooks/123/token',
    telegramBotToken: '123456789:abcdefghijklmnopqrstuvwxyz_123456789',
    telegramChatId: '-1001234567890',
    smsPhoneNumber: '+15551234567',
    enableTwilioVoice: true,
  });
  assert.throws(() => validateAlertConfigPatch({ telegramBotToken: 'bad' }), /token format/);
  assert.throws(() => validateAlertConfigPatch({ telegramChatId: '../other' }), /chat ID format/);
  assert.throws(() => validateAlertConfigPatch({ smsPhoneNumber: '555-1234' }), /E.164/);
});

test('bounds dispatch content and redacts phone numbers', () => {
  const request = validateAlertDispatch({
    severity: 'CRITICAL',
    accountName: 'A'.repeat(100),
    message: 'M'.repeat(500),
    escalationStage: 'sms',
  });
  assert.equal(request.severity, 'critical');
  assert.equal(request.accountName.length, 80);
  assert.equal(request.message.length, 320);
  assert.equal(redactPhoneNumber('+15551234567'), '••••4567');
  assert.throws(() => validateAlertDispatch({ severity: 'info', message: 'hello' }), /severity/);
  assert.throws(() => validateAlertDispatch({ severity: 'warning', message: '' }), /message is required/);
});
