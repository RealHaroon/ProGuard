import type { NextFunction, Request, Response } from 'express';
import { verifyFirebaseAdminToken, type VerifiedFirebaseUser } from './firebaseAdmin.ts';

export const DEMO_MODE = process.env.PROGUARD_DEMO_MODE !== 'false';

const OWNER_UID = (process.env.PROGUARD_OWNER_UID || '').trim();
const OWNER_EMAIL = (process.env.PROGUARD_OWNER_EMAIL || '').trim().toLowerCase();

const PUBLIC_API_ROUTES = [
  { method: 'GET', pattern: /^\/health$/ },
  { method: 'GET', pattern: /^\/stream$/ },
  { method: 'GET', pattern: /^\/calendar\/live$/ },
  { method: 'GET', pattern: /^\/bridge\/download$/ },
  { method: 'GET', pattern: /^\/share\/[^/]+$/ },
  { method: 'POST', pattern: /^\/webhook\/tradingview$/ },
];

export function isPublicApiRoute(method: string, path: string): boolean {
  return PUBLIC_API_ROUTES.some(
    ({ method: allowedMethod, pattern }) => method === allowedMethod && pattern.test(path)
  );
}

function isPublicApiRequest(req: Request): boolean {
  return isPublicApiRoute(req.method, req.path);
}

interface ApiAuthOptions {
  demoMode: boolean;
  ownerUid: string;
  ownerEmail: string;
  verifyToken(token: string): Promise<VerifiedFirebaseUser>;
  multiUserPathPattern?: RegExp;
}

export function createApiAuthMiddleware(options: ApiAuthOptions) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (isPublicApiRequest(req)) return next();
    const isMultiUserRoute = !options.demoMode
      && (options.multiUserPathPattern || /^\/v2\//).test(req.path);
    const requiresConfiguredOwner = !isMultiUserRoute;
    if (requiresConfiguredOwner && !options.ownerUid && !options.ownerEmail) {
      return res.status(503).json({
        ok: false,
        error: 'Legacy API owner is not configured. Set PROGUARD_OWNER_UID or PROGUARD_OWNER_EMAIL.',
      });
    }

    const authorization = req.header('authorization') || '';
    const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
    if (!token) return res.status(401).json({ ok: false, error: 'Authentication required.' });

    try {
      const identity = await options.verifyToken(token);
      const matchesUid = options.ownerUid ? identity.uid === options.ownerUid : true;
      const matchesEmail = options.ownerEmail
        ? identity.email.toLowerCase() === options.ownerEmail.toLowerCase()
        : true;
      if (requiresConfiguredOwner && (!matchesUid || !matchesEmail)) {
        return res.status(403).json({ ok: false, error: 'This account is not the configured demo owner.' });
      }
      res.locals.auth = identity;
      res.locals.owner = { uid: identity.uid, email: identity.email };
      next();
    } catch {
      res.status(401).json({ ok: false, error: 'Authentication failed.' });
    }
  };
}

export const requireDemoOwner = createApiAuthMiddleware({
  demoMode: DEMO_MODE,
  ownerUid: OWNER_UID,
  ownerEmail: OWNER_EMAIL,
  verifyToken: verifyFirebaseAdminToken,
  multiUserPathPattern: /^\/v2\//,
});

const rateBuckets = new Map<string, { count: number; resetAtMs: number }>();

export function apiRateLimit(req: Request, res: Response, next: NextFunction) {
  const now = Date.now();
  if (rateBuckets.size > 10_000) {
    for (const [bucketKey, bucketValue] of rateBuckets) {
      if (bucketValue.resetAtMs <= now) rateBuckets.delete(bucketKey);
    }
  }
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const current = rateBuckets.get(key);
  const bucket = !current || current.resetAtMs <= now
    ? { count: 0, resetAtMs: now + 60_000 }
    : current;
  bucket.count += 1;
  rateBuckets.set(key, bucket);
  res.setHeader('X-RateLimit-Limit', '180');
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, 180 - bucket.count)));
  if (bucket.count > 180) {
    return res.status(429).json({ ok: false, error: 'Too many requests. Try again shortly.' });
  }
  next();
}

export function rejectLiveBrokerInDemo(environment: unknown): string | null {
  if (!DEMO_MODE) return null;
  const value = String(environment || '');
  if (value === 'Simulated' || value === 'TradovateDemo' || value === 'RithmicPaper') return null;
  return `Demo Mode blocks broker environment '${value || 'unknown'}'. Use Simulated, TradovateDemo, or RithmicPaper.`;
}
