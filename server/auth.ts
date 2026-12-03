import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import {
  createApiTokenRecord,
  deleteSetting,
  findApiTokenByHash,
  getSetting,
  setSetting,
  touchApiTokenLastUsed,
} from './db.ts';
import type { ApiTokenRecord } from './types.ts';

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

function hashPasswordScrypt(password: string, salt?: string): string {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return `${actualSalt}:${derived}`;
}

function verifyPasswordScrypt(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function constantTimeEquals(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function getAuthConfig(): { enabled: boolean; source: 'env' | 'db' | 'none' } {
  if (process.env.APP_PASSWORD && process.env.APP_PASSWORD.trim().length > 0) {
    return { enabled: true, source: 'env' };
  }
  const dbHash = getSetting('password_hash');
  if (dbHash) {
    return { enabled: true, source: 'db' };
  }
  return { enabled: false, source: 'none' };
}

export function verifyMasterPassword(candidate: string): boolean {
  if (typeof candidate !== 'string' || !candidate) return false;
  const envPass = process.env.APP_PASSWORD?.trim();
  if (envPass) {
    return constantTimeEquals(candidate, envPass);
  }
  const dbHash = getSetting('password_hash');
  if (dbHash) {
    return verifyPasswordScrypt(candidate, dbHash);
  }
  return false;
}

export function setDbPassword(newPassword: string): void {
  const hashed = hashPasswordScrypt(newPassword);
  setSetting('password_hash', hashed);
}

export function clearDbPassword(): void {
  deleteSetting('password_hash');
}

// --- Per-IP Login Brute-Force Rate Limiter ---
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOGIN_MAX_FAILURES = 10;
const LOGIN_TRACKER_MAX_KEYS = 2000;

const loginFailuresByIp = new Map<string, number[]>();

export function getClientIp(req: Request): string {
  const ip = typeof req.ip === 'string' && req.ip.trim() ? req.ip.trim() : req.socket?.remoteAddress || 'unknown';
  return ip.toLowerCase();
}

function pruneLoginTracker(now: number): void {
  if (loginFailuresByIp.size < LOGIN_TRACKER_MAX_KEYS) return;
  for (const [key, timestamps] of loginFailuresByIp) {
    const recent = timestamps.filter((ts) => now - ts < LOGIN_WINDOW_MS);
    if (recent.length === 0) {
      loginFailuresByIp.delete(key);
    } else {
      loginFailuresByIp.set(key, recent);
    }
  }
  while (loginFailuresByIp.size >= LOGIN_TRACKER_MAX_KEYS) {
    const oldestKey = loginFailuresByIp.keys().next().value;
    if (!oldestKey) break;
    loginFailuresByIp.delete(oldestKey);
  }
}

export function checkLoginRateLimit(ip: string, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
  const existing = loginFailuresByIp.get(ip);
  if (!existing || existing.length === 0) {
    return { allowed: true, retryAfterSec: 0 };
  }
  const recent = existing.filter((ts) => now - ts < LOGIN_WINDOW_MS);
  if (recent.length === 0) {
    loginFailuresByIp.delete(ip);
    return { allowed: true, retryAfterSec: 0 };
  }
  if (recent.length !== existing.length) {
    loginFailuresByIp.set(ip, recent);
  }
  if (recent.length >= LOGIN_MAX_FAILURES) {
    const oldestInWindow = recent[0];
    const retryAfterMs = Math.max(1000, LOGIN_WINDOW_MS - (now - oldestInWindow));
    return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedLogin(ip: string, now = Date.now()): void {
  pruneLoginTracker(now);
  const existing = loginFailuresByIp.get(ip) || [];
  const recent = existing.filter((ts) => now - ts < LOGIN_WINDOW_MS);
  recent.push(now);
  loginFailuresByIp.set(ip, recent);
}

export function clearLoginFailures(ip: string): void {
  loginFailuresByIp.delete(ip);
}

export const SESSION_COOKIE_NAME = 'dropkeep_session';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function getPasswordFingerprint(): string {
  const envPass = process.env.APP_PASSWORD?.trim();
  if (envPass) {
    return crypto.createHash('sha256').update(`env:${envPass}`).digest('hex').slice(0, 16);
  }
  const dbHash = getSetting('password_hash');
  if (dbHash) {
    return crypto.createHash('sha256').update(`db:${dbHash}`).digest('hex').slice(0, 16);
  }
  return '';
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (req.secure || forwardedProto === 'https') return true;

  const origin = String(req.headers.origin || '').trim().toLowerCase();
  if (origin.startsWith('https://')) return true;

  const referer = String(req.headers.referer || '').trim().toLowerCase();
  if (referer.startsWith('https://')) return true;

  const appUrl = String(process.env.APP_URL || '').trim().toLowerCase();
  if (appUrl.startsWith('https://')) return true;

  return false;
}

export function getSessionCookie(req: Request): string {
  const raw = req.headers.cookie;
  if (!raw || typeof raw !== 'string') return '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === SESSION_COOKIE_NAME) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return part.slice(idx + 1).trim();
      }
    }
  }
  return '';
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  // Omit Max-Age / Expires so the browser stores this as a session cookie
  // (survives page reloads & tabs, clears automatically on browser restart).
  res.append('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.append('Set-Cookie', parts.join('; '));
}

export function createSessionToken(): string {
  const payload = JSON.stringify({
    iat: Date.now(),
    exp: Date.now() + TOKEN_TTL_MS,
    pf: getPasswordFingerprint(),
    nonce: crypto.randomBytes(8).toString('hex'),
  });
  const encoded = Buffer.from(payload).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySessionToken(token: string): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return false;
  }
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      exp?: number;
      pf?: string;
    };
    if (typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
      return false;
    }
    const activeFp = getPasswordFingerprint();
    if (activeFp && parsed.pf !== activeFp) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

// --- Persistent API Tokens (for browser extensions, Android apps, scripts) ---
export const API_TOKEN_PREFIX = 'dk_';
const API_TOKEN_TOUCH_INTERVAL_MS = 60 * 1000;

function hashApiToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function createApiToken(name: string): { token: ApiTokenRecord; rawToken: string } {
  const secretPart = crypto.randomBytes(32).toString('base64url');
  const rawToken = `${API_TOKEN_PREFIX}${secretPart}`;
  const tokenPrefix = rawToken.slice(0, 10);
  const tokenHash = hashApiToken(rawToken);
  const token = createApiTokenRecord({ name, tokenPrefix, tokenHash });
  return { token, rawToken };
}

export function verifyApiToken(rawToken: string): ApiTokenRecord | null {
  if (
    typeof rawToken !== 'string' ||
    !rawToken.startsWith(API_TOKEN_PREFIX) ||
    rawToken.length < 24 ||
    rawToken.length > 256
  ) {
    return null;
  }

  const candidateHash = hashApiToken(rawToken);
  const record = findApiTokenByHash(candidateHash);
  if (!record) return null;

  const candidateBuf = Buffer.from(candidateHash, 'hex');
  const storedBuf = Buffer.from(record.token_hash, 'hex');
  if (candidateBuf.length !== storedBuf.length || !crypto.timingSafeEqual(candidateBuf, storedBuf)) {
    return null;
  }

  const now = Date.now();
  const lastUsedMs = record.last_used_at ? Date.parse(record.last_used_at) : Number.NaN;
  if (!Number.isFinite(lastUsedMs) || now - lastUsedMs >= API_TOKEN_TOUCH_INTERVAL_MS) {
    try {
      touchApiTokenLastUsed(record.id);
    } catch {
      // non-fatal audit timestamp update
    }
  }

  return {
    id: record.id,
    name: record.name,
    token_prefix: record.token_prefix,
    created_at: record.created_at,
    last_used_at: record.last_used_at,
  };
}

export function verifyAuthToken(token: string): 'session' | 'api_token' | 'none' {
  if (!token || typeof token !== 'string') return 'none';
  if (token.startsWith(API_TOKEN_PREFIX)) {
    return verifyApiToken(token) ? 'api_token' : 'none';
  }
  return verifySessionToken(token) ? 'session' : 'none';
}

export function extractAuthFromRequest(req: Request): { token: string; via: 'bearer' | 'cookie' | 'none' } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, via: 'bearer' };
  }
  const cookieToken = getSessionCookie(req);
  if (cookieToken) {
    return { token: cookieToken, via: 'cookie' };
  }
  return { token: '', via: 'none' };
}

function getRequestAllowedHosts(req: Request): Set<string> {
  const allowedHosts = new Set<string>();
  for (const candidate of [req.headers['x-forwarded-host'], req.headers.host]) {
    const host = String(candidate || '').split(',')[0].trim().toLowerCase();
    if (host) allowedHosts.add(host);
  }
  if (process.env.APP_URL) {
    try {
      allowedHosts.add(new URL(process.env.APP_URL).host.toLowerCase());
    } catch {
      // ignore invalid APP_URL
    }
  }
  return allowedHosts;
}

function isValidCookieMutationRequest(req: Request): boolean {
  if (SAFE_METHODS.has(req.method.toUpperCase())) return true;

  const allowedHosts = getRequestAllowedHosts(req);
  const originHeader = req.headers.origin;
  let originMatches = false;
  if (typeof originHeader === 'string' && originHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (allowedHosts.has(originHost)) {
        originMatches = true;
      } else {
        return false;
      }
    } catch {
      return false;
    }
  }

  const xrw = String(req.headers['x-requested-with'] || '').trim().toLowerCase();
  return originMatches || xrw === 'dropkeep' || xrw === 'xmlhttprequest';
}

// --- Safe CORS for Browser Extensions & External Clients ---
const EXTENSION_ORIGIN_RE = /^(chrome-extension|moz-extension|safari-web-extension):\/\/[a-zA-Z0-9._-]+$/;
const CORS_SETTING_KEY = 'cors_allowed_origins';
const MAX_CORS_ORIGINS = 30;

export function normalizeCorsOrigin(raw: string): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || trimmed === '*' || trimmed.includes('*')) return null;

  if (EXTENSION_ORIGIN_RE.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (parsed.pathname !== '' && parsed.pathname !== '/') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function getEnvCorsOrigins(): string[] {
  const raw = process.env.CORS_ALLOWED_ORIGINS || '';
  if (!raw.trim()) return [];
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    const normalized = normalizeCorsOrigin(part);
    if (normalized) seen.add(normalized);
  }
  return Array.from(seen);
}

function getDbCorsOrigins(): string[] {
  const raw = getSetting(CORS_SETTING_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const normalized = normalizeCorsOrigin(item);
      if (normalized) seen.add(normalized);
    }
    return Array.from(seen);
  } catch {
    return [];
  }
}

export function getCorsSettings(): { origins: string[]; envOrigins: string[] } {
  return {
    origins: getDbCorsOrigins(),
    envOrigins: getEnvCorsOrigins(),
  };
}

export function saveDbCorsOrigins(rawOrigins: string[]): string[] {
  const normalizedList: string[] = [];
  const seen = new Set<string>();

  for (const rawItem of rawOrigins) {
    const trimmed = typeof rawItem === 'string' ? rawItem.trim() : '';
    if (!trimmed) continue;
    const normalized = normalizeCorsOrigin(trimmed);
    if (!normalized) {
      throw new Error(
        `Некорректный адрес источника: «${trimmed.slice(0, 80)}». Используйте формат https://example.com без «*» и путей.`
      );
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      normalizedList.push(normalized);
    }
  }

  if (normalizedList.length > MAX_CORS_ORIGINS) {
    throw new Error(`Слишком много разрешённых источников (максимум ${MAX_CORS_ORIGINS}).`);
  }

  if (normalizedList.length === 0) {
    deleteSetting(CORS_SETTING_KEY);
  } else {
    setSetting(CORS_SETTING_KEY, JSON.stringify(normalizedList));
  }
  return normalizedList;
}

function isAllowedCorsOrigin(req: Request, originHeader: string): boolean {
  const trimmed = originHeader.trim();
  if (!trimmed || trimmed === 'null' || trimmed === '*' || trimmed.includes('*')) {
    return false;
  }

  // Allow browser extensions (they authenticate via Bearer token; cookies are never allowed cross-origin)
  if (EXTENSION_ORIGIN_RE.test(trimmed)) {
    return true;
  }

  // Allow same-host origins
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      const allowedHosts = getRequestAllowedHosts(req);
      if (allowedHosts.has(parsed.host.toLowerCase())) {
        return true;
      }
      const normalized = parsed.origin.toLowerCase();
      const configured = new Set([...getEnvCorsOrigins(), ...getDbCorsOrigins()]);
      if (configured.has(normalized)) {
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

export function apiCorsMiddleware(req: Request, res: Response, next: NextFunction): void {
  const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
  res.vary('Origin');

  if (origin && isAllowedCorsOrigin(req, origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
    res.setHeader('Access-Control-Max-Age', '600');
  }

  if (req.method.toUpperCase() === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  next();
}

export function requireAuthMiddleware(req: Request, res: Response, next: NextFunction): void {
  const config = getAuthConfig();
  const { token, via } = extractAuthFromRequest(req);

  if (!config.enabled) {
    // Even in open mode, validate explicitly supplied API tokens so revoked tokens fail fast
    // and API token privilege restrictions still apply.
    if (via === 'bearer' && token.startsWith(API_TOKEN_PREFIX)) {
      if (!verifyApiToken(token)) {
        res.status(401).json({ error: 'API-токен недействителен или был отозван', authRequired: true });
        return;
      }
      res.locals.authKind = 'api_token';
      next();
      return;
    }
    res.locals.authKind = 'open';
    next();
    return;
  }

  const kind = verifyAuthToken(token);
  if (kind === 'none') {
    res.status(401).json({ error: 'Сессия истекла или недействительна', authRequired: true });
    return;
  }

  // Never accept persistent API tokens inside cookies; they must be sent via Authorization: Bearer
  if (via === 'cookie' && kind === 'api_token') {
    res.status(401).json({ error: 'API-токен должен передаваться через заголовок Authorization', authRequired: true });
    return;
  }

  if (via === 'cookie' && !isValidCookieMutationRequest(req)) {
    res.status(403).json({ error: 'Запрос отклонён проверкой источника' });
    return;
  }

  res.locals.authKind = kind;
  next();
}

export function requireWebSessionMiddleware(_req: Request, res: Response, next: NextFunction): void {
  if (res.locals.authKind === 'api_token') {
    res.status(403).json({
      error: 'Эта операция доступна только из веб-интерфейса Dropkeep, а не по API-токену',
    });
    return;
  }
  next();
}
