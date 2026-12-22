import { sha256Hex } from './utils.js';
import type { BrelEnv } from './workspace-do.js';

export type VerifiedAccessIdentity =
  | {
      kind: 'user';
      id: string;
      sub: string;
      email: string;
      name: string;
      workspaceSlug: string;
    }
  | {
      kind: 'service_token';
      commonName: string;
      sub: string;
    };

interface JwksResponse {
  keys?: JsonWebKeyWithKid[];
}

interface JsonWebKeyWithKid extends JsonWebKey {
  kid?: string;
}

const JWKS_TTL_MS = 5 * 60 * 1000;
const jwksCache = new Map<string, { fetchedAt: number; keys: JsonWebKeyWithKid[] }>();

export function isProductionEnv(env: BrelEnv): boolean {
  const raw = typeof env.APP_ENV === 'string' ? env.APP_ENV.trim().toLowerCase() : 'development';
  return raw !== 'development' && raw !== 'test';
}

export function isCloudflareAccessEnabled(env: BrelEnv): boolean {
  const domain = typeof env.CF_ACCESS_TEAM_DOMAIN === 'string' ? env.CF_ACCESS_TEAM_DOMAIN.trim() : '';
  const aud = typeof env.CF_ACCESS_AUD === 'string' ? env.CF_ACCESS_AUD.trim() : '';
  return domain.length > 0 && aud.length > 0;
}

export function normalizeTeamOrigin(raw: string): string {
  const clean = raw
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
  if (!clean) return '';
  if (clean.includes('.')) {
    return `https://${clean}`;
  }
  return `https://${clean}.cloudflareaccess.com`;
}

function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const padded = b64url.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseJsonSegment<T>(b64url: string): T | null {
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(b64url));
    return JSON.parse(json) as T;
  } catch {
    return null;
  }
}

function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function extractAccessJwt(request: Request): string | null {
  const hdr = request.headers.get('Cf-Access-Jwt-Assertion');
  if (hdr && hdr.trim()) return hdr.trim();
  const cookies = parseCookies(request.headers.get('Cookie'));
  const authCookie = cookies.CF_Authorization;
  return authCookie && authCookie.trim() ? authCookie.trim() : null;
}

async function fetchJwksKeys(teamOrigin: string, env: BrelEnv, forceRefresh = false): Promise<JsonWebKeyWithKid[]> {
  if (typeof env.CF_ACCESS_JWKS_JSON === 'string' && env.CF_ACCESS_JWKS_JSON.trim()) {
    try {
      const parsed = JSON.parse(env.CF_ACCESS_JWKS_JSON) as JwksResponse;
      return Array.isArray(parsed.keys) ? parsed.keys : [];
    } catch {
      return [];
    }
  }

  const cached = jwksCache.get(teamOrigin);
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS) {
    return cached.keys;
  }

  try {
    const res = await fetch(`${teamOrigin}/cdn-cgi/access/certs`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return cached?.keys ?? [];
    const data = (await res.json()) as JwksResponse;
    const keys = Array.isArray(data.keys) ? data.keys : [];
    jwksCache.set(teamOrigin, { fetchedAt: Date.now(), keys });
    return keys;
  } catch {
    return cached?.keys ?? [];
  }
}

export async function verifyCloudflareAccessJwt(
  request: Request,
  env: BrelEnv,
): Promise<VerifiedAccessIdentity | null> {
  if (!isCloudflareAccessEnabled(env)) {
    return null;
  }

  const token = extractAccessJwt(request);
  if (!token) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [rawHeader, rawPayload, rawSig] = parts as [string, string, string];

  const header = parseJsonSegment<{ alg?: string; kid?: string }>(rawHeader);
  const payload = parseJsonSegment<{
    iss?: string;
    aud?: string | string[];
    exp?: number;
    nbf?: number;
    iat?: number;
    sub?: string;
    email?: string;
    name?: string;
    common_name?: string;
  }>(rawPayload);

  if (!header || !payload) return null;
  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    return null;
  }

  const teamOrigin = normalizeTeamOrigin(env.CF_ACCESS_TEAM_DOMAIN ?? '');
  if (!teamOrigin || payload.iss !== teamOrigin) {
    return null;
  }

  const expectedAuds = (env.CF_ACCESS_AUD ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const tokenAuds = Array.isArray(payload.aud)
    ? payload.aud
    : typeof payload.aud === 'string'
      ? [payload.aud]
      : [];
  if (expectedAuds.length === 0 || !tokenAuds.some((a) => expectedAuds.includes(a))) {
    return null;
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) {
    return null;
  }
  if (payload.nbf !== undefined && (typeof payload.nbf !== 'number' || payload.nbf > nowSec + 60)) {
    return null;
  }
  if (payload.iat !== undefined && (typeof payload.iat !== 'number' || payload.iat > nowSec + 60)) {
    return null;
  }

  let keys = await fetchJwksKeys(teamOrigin, env, false);
  let jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk) {
    keys = await fetchJwksKeys(teamOrigin, env, true);
    jwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  }
  if (!jwk) return null;

  let sigBytes: Uint8Array<ArrayBuffer>;
  try {
    sigBytes = base64UrlToBytes(rawSig);
  } catch {
    return null;
  }

  try {
    const publicKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const signingInput = new TextEncoder().encode(`${rawHeader}.${rawPayload}`);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', publicKey, sigBytes, signingInput);
    if (!valid) return null;
  } catch {
    return null;
  }

  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';

  if (email) {
    const identityKey = sub || email;
    const hash = await sha256Hex(identityKey);
    const fallbackName = email.split('@')[0]?.replace(/[._-]+/g, ' ') || 'User';
    const cleanName =
      typeof payload.name === 'string' && payload.name.trim()
        ? payload.name.trim().slice(0, 60)
        : fallbackName.charAt(0).toUpperCase() + fallbackName.slice(1);
    return {
      kind: 'user',
      id: `usr_${hash.slice(0, 12)}`,
      sub: identityKey,
      email,
      name: cleanName,
      workspaceSlug: `u-${hash.slice(0, 16)}`,
    };
  }

  const commonName = typeof payload.common_name === 'string' ? payload.common_name.trim() : '';
  if (commonName) {
    return {
      kind: 'service_token',
      commonName,
      sub,
    };
  }

  return null;
}
