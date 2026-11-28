import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export const DEMO_MODE = process.env.PROGUARD_DEMO_MODE !== 'false';

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'online-journey-57cdj';
const OWNER_UID = (process.env.PROGUARD_OWNER_UID || '').trim();
const OWNER_EMAIL = (process.env.PROGUARD_OWNER_EMAIL || '').trim().toLowerCase();
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

interface FirebaseClaims {
  aud?: string;
  iss?: string;
  sub?: string;
  user_id?: string;
  email?: string;
  email_verified?: boolean;
  exp?: number;
  iat?: number;
}

interface TokenHeader {
  alg?: string;
  kid?: string;
}

let certCache: { values: Record<string, string>; expiresAtMs: number } | null = null;

function decodePart<T>(part: string): T {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as T;
}

async function getGoogleCertificates(): Promise<Record<string, string>> {
  if (certCache && certCache.expiresAtMs > Date.now()) return certCache.values;

  const response = await fetch(GOOGLE_CERTS_URL, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Firebase certificate fetch failed (${response.status})`);
  const values = (await response.json()) as Record<string, string>;
  const maxAge = Number(response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1] || 300);
  certCache = { values, expiresAtMs: Date.now() + Math.max(60, maxAge) * 1000 };
  return values;
}

async function verifyFirebaseToken(token: string): Promise<FirebaseClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed Firebase token');
  const [encodedHeader, encodedPayload, encodedSignature] = parts;
  const header = decodePart<TokenHeader>(encodedHeader);
  const claims = decodePart<FirebaseClaims>(encodedPayload);
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported Firebase token');

  const cert = (await getGoogleCertificates())[header.kid];
  if (!cert) throw new Error('Unknown Firebase signing key');
  const validSignature = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${encodedHeader}.${encodedPayload}`),
    cert,
    Buffer.from(encodedSignature, 'base64url')
  );
  if (!validSignature) throw new Error('Invalid Firebase token signature');

  const now = Math.floor(Date.now() / 1000);
  const uid = claims.sub || claims.user_id || '';
  if (claims.aud !== FIREBASE_PROJECT_ID) throw new Error('Firebase audience mismatch');
  if (claims.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Firebase issuer mismatch');
  }
  if (!claims.exp || claims.exp <= now) throw new Error('Firebase token expired');
  if (!claims.iat || claims.iat > now + 60) throw new Error('Invalid Firebase issue time');
  if (!uid || uid.length > 128) throw new Error('Invalid Firebase subject');
  if (claims.email_verified !== true) throw new Error('Verified email required');
  return { ...claims, sub: uid };
}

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

export async function requireDemoOwner(req: Request, res: Response, next: NextFunction) {
  if (isPublicApiRequest(req)) return next();
  if (!OWNER_UID && !OWNER_EMAIL) {
    return res.status(503).json({
      ok: false,
      error: 'Demo owner is not configured. Set PROGUARD_OWNER_UID or PROGUARD_OWNER_EMAIL.',
    });
  }

  const authorization = req.header('authorization') || '';
  const token = authorization.startsWith('Bearer ') ? authorization.slice(7).trim() : '';
  if (!token) return res.status(401).json({ ok: false, error: 'Owner authentication required.' });

  try {
    const claims = await verifyFirebaseToken(token);
    const matchesUid = OWNER_UID ? claims.sub === OWNER_UID : true;
    const matchesEmail = OWNER_EMAIL ? claims.email?.toLowerCase() === OWNER_EMAIL : true;
    if (!matchesUid || !matchesEmail) {
      return res.status(403).json({ ok: false, error: 'This account is not the configured demo owner.' });
    }
    res.locals.owner = { uid: claims.sub, email: claims.email || '' };
    next();
  } catch {
    res.status(401).json({ ok: false, error: 'Owner authentication failed.' });
  }
}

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
