import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

interface RequestMetric {
  count: number;
  errors: number;
  totalDurationMs: number;
  maxDurationMs: number;
}

interface JobMetric {
  runs: number;
  processed: number;
  failed: number;
  lastRunAt: string | null;
}

function requestId(value: unknown): string {
  const candidate = String(value || '').trim();
  return /^[A-Za-z0-9._:-]{8,128}$/.test(candidate) ? candidate : crypto.randomUUID();
}

export function structuredLog(
  severity: 'INFO' | 'WARN' | 'ERROR',
  event: string,
  fields: Record<string, unknown> = {}
): void {
  const record = JSON.stringify({
    timestamp: new Date().toISOString(),
    severity,
    event,
    ...fields,
  });
  if (severity === 'ERROR') console.error(record);
  else if (severity === 'WARN') console.warn(record);
  else console.log(record);
}

export class ServiceTelemetry {
  private readonly startedAt = new Date();
  private readonly requests = new Map<string, RequestMetric>();
  private readonly jobs = new Map<string, JobMetric>();
  private inFlight = 0;

  requestMiddleware = (req: Request, res: Response, next: NextFunction): void => {
    const id = requestId(req.header('x-request-id'));
    const started = process.hrtime.bigint();
    res.locals.requestId = id;
    res.setHeader('X-Request-Id', id);
    this.inFlight += 1;
    let recorded = false;
    const record = () => {
      if (recorded) return;
      recorded = true;
      this.inFlight = Math.max(0, this.inFlight - 1);
      const durationMs = Number(process.hrtime.bigint() - started) / 1_000_000;
      const statusClass = `${Math.floor(res.statusCode / 100)}xx`;
      const key = `${req.method}:${statusClass}`;
      const metric = this.requests.get(key) || {
        count: 0,
        errors: 0,
        totalDurationMs: 0,
        maxDurationMs: 0,
      };
      metric.count += 1;
      if (res.statusCode >= 500) metric.errors += 1;
      metric.totalDurationMs += durationMs;
      metric.maxDurationMs = Math.max(metric.maxDurationMs, durationMs);
      this.requests.set(key, metric);
      const ownerUid = typeof res.locals.auth?.uid === 'string' ? res.locals.auth.uid : '';
      structuredLog(res.statusCode >= 500 ? 'ERROR' : res.statusCode >= 400 ? 'WARN' : 'INFO', 'http_request', {
        requestId: id,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Math.round(durationMs * 100) / 100,
        ownerHash: ownerUid
          ? crypto.createHash('sha256').update(ownerUid, 'utf8').digest('hex').slice(0, 12)
          : undefined,
      });
    };
    res.once('finish', record);
    res.once('close', record);
    next();
  };

  recordJob(name: string, result: { processed: number; failed: number }): void {
    const metric = this.jobs.get(name) || {
      runs: 0,
      processed: 0,
      failed: 0,
      lastRunAt: null,
    };
    metric.runs += 1;
    metric.processed += result.processed;
    metric.failed += result.failed;
    metric.lastRunAt = new Date().toISOString();
    this.jobs.set(name, metric);
  }

  snapshot() {
    return {
      startedAt: this.startedAt.toISOString(),
      uptimeSeconds: Math.floor((Date.now() - this.startedAt.getTime()) / 1_000),
      inFlight: this.inFlight,
      memory: {
        rssBytes: process.memoryUsage().rss,
        heapUsedBytes: process.memoryUsage().heapUsed,
      },
      requests: Object.fromEntries([...this.requests].map(([key, metric]) => [key, {
        count: metric.count,
        errors: metric.errors,
        averageDurationMs: metric.count
          ? Math.round((metric.totalDurationMs / metric.count) * 100) / 100
          : 0,
        maxDurationMs: Math.round(metric.maxDurationMs * 100) / 100,
      }])),
      jobs: Object.fromEntries(this.jobs),
    };
  }
}
