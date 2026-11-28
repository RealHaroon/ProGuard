import crypto from 'node:crypto';
import type { Express } from 'express';
import { validateOrderInput } from '../requestValidation.ts';

export interface TradingViewWebhookEvent {
  type: 'webhook_order';
  order: {
    id: string;
    symbol: string;
    action: 'buy' | 'sell' | 'exit_long' | 'exit_short';
    qty: number;
    stopTicks: number | null;
    tickValue: number;
    receivedAt: string;
  };
}

function timingSafeMatch(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

export function registerTradingViewRoutes(
  app: Express,
  publish: (event: TradingViewWebhookEvent) => void
): void {
  let webhookSecret = process.env.TRADINGVIEW_WEBHOOK_SECRET
    || `pg_tv_${crypto.randomBytes(24).toString('hex')}`;

  app.post('/api/webhook/tradingview', (req, res) => {
    const payload = req.body || {};
    if (!timingSafeMatch(String(payload.secret || ''), webhookSecret)) {
      return res.status(401).json({ status: 'rejected', reason: 'Invalid webhook secret.' });
    }
    const validActions = ['buy', 'sell', 'exit_long', 'exit_short'] as const;
    if (!validActions.includes(payload.action)) {
      return res.status(400).json({ status: 'rejected', reason: 'Invalid webhook action.' });
    }
    const validated = validateOrderInput({
      orderId: payload.id,
      symbol: payload.symbol,
      side: payload.action === 'sell' || payload.action === 'exit_long' ? 'sell' : 'buy',
      qty: payload.qty,
      copierMode: 'cloud',
    });
    const stopTicks = payload.stop_ticks === undefined || payload.stop_ticks === null
      ? null
      : payload.stop_ticks;
    const tickValue = payload.tick_value ?? 5;
    if (
      !validated.ok
      || (stopTicks !== null && (!Number.isInteger(stopTicks) || stopTicks < 1 || stopTicks > 10_000))
      || typeof tickValue !== 'number'
      || !Number.isFinite(tickValue)
      || tickValue <= 0
      || tickValue > 10_000
    ) {
      return res.status(400).json({ status: 'rejected', reason: 'Invalid order values.' });
    }

    const event: TradingViewWebhookEvent = {
      type: 'webhook_order',
      order: {
        id: validated.value.orderId,
        symbol: validated.value.symbol,
        action: payload.action,
        qty: validated.value.qty,
        stopTicks,
        tickValue,
        receivedAt: new Date().toISOString(),
      },
    };
    publish(event);
    res.json({ status: 'queued_through_risk_gate', order: event.order });
  });

  app.post('/api/webhook/rotate-secret', (req, res) => {
    const { newSecret } = req.body || {};
    if (typeof newSecret === 'string' && newSecret.trim().length >= 32) {
      webhookSecret = newSecret.trim();
      return res.json({ ok: true, maskedSecret: `${webhookSecret.slice(0, 4)}••••` });
    }
    webhookSecret = `pg_tv_${crypto.randomBytes(24).toString('hex')}`;
    res.json({ ok: true, secret: webhookSecret });
  });
}
