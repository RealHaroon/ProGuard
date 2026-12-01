import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';

export function verifyInternalBearer(authorization: string, configuredSecret: string): boolean {
  const configured = configuredSecret.length >= 32 && !/(REPLACE|CHANGEME|MY_)/i.test(configuredSecret);
  if (!configured || !authorization.startsWith('Bearer ')) return false;
  const candidate = authorization.slice(7).trim();
  if (!candidate) return false;
  const expected = crypto.createHash('sha256').update(configuredSecret, 'utf8').digest();
  const received = crypto.createHash('sha256').update(candidate, 'utf8').digest();
  return crypto.timingSafeEqual(expected, received);
}

export function createInternalAuthMiddleware(configuredSecret: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (configuredSecret.length < 32 || /(REPLACE|CHANGEME|MY_)/i.test(configuredSecret)) {
      return res.status(503).json({ ok: false, error: 'Internal operations authentication is not configured.' });
    }
    if (!verifyInternalBearer(req.header('authorization') || '', configuredSecret)) {
      return res.status(401).json({ ok: false, error: 'Internal operations authentication failed.' });
    }
    next();
  };
}
