import {
  applySecurityHeaders,
  getPublicConfig,
  signPayloadHmac,
  verifyPayloadHmac,
} from './worker-env.js';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
type AuthenticatorTransport = 'ble' | 'hybrid' | 'internal' | 'nfc' | 'usb';
import { Hono } from 'hono';
import { buildAnalyticsScript } from './analytics-script.js';
import {
  buildGoogleClickConversionPayload,
  buildMetaPurchasePayload,
  dispatchAdFeedbackEvent,
} from './ad-feedback.js';
import {
  buildGoogleAdsOAuthUrl,
  buildMetaOAuthUrl,
  exchangeGoogleAdsOAuthCode,
  exchangeMetaOAuthCode,
  hasPlatformGoogleAdsDevToken,
  isGoogleAdsOAuthConfigured,
  isMetaOAuthConfigured,
  refreshGoogleAdsAccessToken,
} from './ad-oauth.js';
import {
  base64UrlToBytes,
  buildOtpAuthUri,
  bytesToBase64Url,
  computePkceChallenge,
  generateTotpSecretBase32,
  randomBase64Url,
  verifyTotpCode,
} from './auth-crypto.js';
import {
  isCloudflareAccessEnabled,
  isProductionEnv,
  verifyCloudflareAccessJwt,
} from './cf-access.js';
import { buildWeeklyDigestEmail, isoWeekKey } from './digest.js';
import { isEmailTransportConfigured, sendDigestEmail, sendSignInCodeEmail } from './email.js';
import { getMcpDiscoveryInfo, handleMcpRequest } from './mcp.js';
import { renderDocsHtml, renderSitemapXml, renderVsComparisonHtml } from './growth-pages.js';
import { renderPrivacyHtml, renderShopifyHelpHtml, renderTermsHtml } from './legal-pages.js';
import {
  buildOAuthAuthorizeUrl,
  exchangeOAuthCode,
  getOAuthProvidersInfo,
  type OAuthProvider,
} from './oauth.js';
import {
  bulkRegisterSlugs,
  claimDomainInRegistry,
  claimSlugInRegistry,
  clearWorkspaceSlugsInRegistry,
  isReservedPlatformHost,
  lookupDomainWorkspace,
  lookupPartnerPortalToken,
  lookupReportToken,
  lookupSlugWorkspace,
  lookupWebhookWorkspace,
  normalizeHostname,
  registerPartnerPortalToken,
  registerReportToken,
  registerWebhookToken,
  releaseDomainInRegistry,
  releaseSlugInRegistry,
  unregisterPartnerPortalToken,
  unregisterWebhookToken,
  verifyWorkspaceAgentToken,
} from './registry.js';
import {
  buildShopifyOAuthAuthorizeUrl,
  createShopifyDiscountCode,
  exchangeShopifyAccessToken,
  fetchRecentShopifyOrders,
  fetchShopifyShopInfo,
  getShopifyOAuthCreds,
  isShopifyOAuthConfigured,
  isShopifySandboxEnabled,
  refreshShopifyAccessToken,
  registerShopifyWebhooks,
  registerShopifyWebPixel,
  resolveShopifyApiBase,
  resolveShopifyPublicBase,
  validateShopDomain,
  verifyShopifyOAuthHmac,
} from './shopify-api.js';
import { buildShopifyCustomPixelScript } from './shopify.js';
import {
  createStripeBillingCheckout,
  createStripeBillingPortal,
  createStripePromoCode,
  createStripeWebhookEndpoint,
  isStripeSandboxMode,
  listStripeCheckoutSessions,
  listStripePaidInvoices,
  resolveStripeApiBase,
  resolveStripeBillingKey,
  retrieveStripeCheckoutSession,
  verifyStripeAccount,
} from './stripe-api.js';
import { verifyStripeSignature } from './stripe.js';
import type {
  AuthMode,
  SessionUser,
  ShortLinkRecord,
  ShopifyIntegrationConfig,
  StripeIntegrationConfig,
} from './types.js';
import {
  escapeHtml,
  isPrivateOrLoopbackHost,
  isSafeHttpUrl,
  normalizeSlug,
  sanitizeWorkspaceSlug,
  sha256Hex,
  timingSafeEqualHex,
} from './utils.js';
import { LinkWorkspaceDO, type BrelEnv } from './workspace-do.js';

export { LinkWorkspaceDO };
export type { BrelEnv };

const SESSION_COOKIE = 'brel_session';
const OAUTH_STATE_COOKIE = 'brel_oauth_state';
const SHOPIFY_STATE_COOKIE = 'brel_shopify_state';
const AUTH_STORE_DO = '__auth_store__';
const DEFAULT_DEV_SECRET = 'brel-local-dev-secret-change-in-prod';
const VERIFIED_SESSION_MAX_AGE = 7 * 86400;
const PRE_MFA_SESSION_MAX_AGE = 15 * 60;

function readAppHost(env: BrelEnv): string {
  return normalizeHostname(env.APP_HOST || 'getbrel.com') || 'getbrel.com';
}

function readShortHost(env: BrelEnv): string {
  return normalizeHostname(env.SHORT_HOST || '') || '';
}

function readDisplayShortHost(env: BrelEnv): string {
  return readShortHost(env) || 'brel.cc';
}

function readCnameTarget(env: BrelEnv): string {
  return (typeof env.CUSTOM_DOMAIN_CNAME_TARGET === 'string' && env.CUSTOM_DOMAIN_CNAME_TARGET.trim()) || 'cname.brel.cc';
}

function isLocalDevHost(host: string): boolean {
  return (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.ts.net') ||
    host.endsWith('.workers.dev')
  );
}

function readSigningSecret(env: BrelEnv): string | null {
  const s = typeof env.APP_SIGNING_SECRET === 'string' ? env.APP_SIGNING_SECRET.trim() : '';
  if (s.length > 0) return s;
  return isProductionEnv(env) ? null : DEFAULT_DEV_SECRET;
}

export function getAuthMode(env: BrelEnv): AuthMode {
  if (isCloudflareAccessEnabled(env)) {
    return 'cloudflare-access';
  }
  if (isProductionEnv(env) && !readSigningSecret(env)) {
    return 'misconfigured';
  }
  return 'app-auth';
}

function readEdgeColo(request: Request): string {
  const cf = (request as Request & { cf?: { colo?: string } }).cf;
  return typeof cf?.colo === 'string' && cf.colo.length > 0 ? cf.colo : 'local';
}

function readExternalOrigin(request: Request): string {
  const url = new URL(request.url);
  const proto = request.headers.get('X-Forwarded-Proto') || url.protocol.replace(':', '');
  const host = request.headers.get('X-Forwarded-Host') || request.headers.get('Host') || url.host;
  return `${proto}://${host}`;
}

function isHttpsRequest(request: Request): boolean {
  return (
    new URL(request.url).protocol === 'https:' ||
    request.headers.get('X-Forwarded-Proto') === 'https'
  );
}

function readClientIp(request: Request): string {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'local'
  );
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

function buildCookieHeader(name: string, value: string, maxAge: number, isHttps: boolean): string {
  return [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
    ...(isHttps ? ['Secure'] : []),
  ].join('; ');
}

function cloneDoResponse(doRes: Response): Response {
  return new Response(doRes.body, {
    status: doRes.status,
    statusText: doRes.statusText,
    headers: new Headers(doRes.headers),
  });
}

function copyCfHeaders(incomingReq: Request): Headers {
  const headers = new Headers(incomingReq.headers);
  const cf = (
    incomingReq as Request & {
      cf?: { colo?: string; country?: string; region?: string; city?: string; continent?: string };
    }
  ).cf;
  if (cf?.colo) headers.set('X-CF-Colo', String(cf.colo));
  if (cf?.country) headers.set('X-CF-Country', String(cf.country));
  if (cf?.region) headers.set('X-CF-Region', String(cf.region));
  if (cf?.city) headers.set('X-CF-City', String(cf.city));
  if (cf?.continent) headers.set('X-CF-Continent', String(cf.continent));
  const proto =
    incomingReq.headers.get('X-Forwarded-Proto') ||
    new URL(incomingReq.url).protocol.replace(':', '');
  headers.set('X-Forwarded-Proto', proto);
  return headers;
}

function readEncryptionKeyHeaders(env: BrelEnv): { primary: string; prev: string } {
  return {
    primary: typeof env.DATA_ENCRYPTION_KEY === 'string' ? env.DATA_ENCRYPTION_KEY.trim() : '',
    prev: typeof env.DATA_ENCRYPTION_KEY_PREV === 'string' ? env.DATA_ENCRYPTION_KEY_PREV.trim() : '',
  };
}

function applyInternalSecretHeaders(headers: Headers, env: BrelEnv): void {
  const secret = readSigningSecret(env);
  if (secret) headers.set('X-Brel-Signing-Secret', secret);
  const encKeys = readEncryptionKeyHeaders(env);
  if (encKeys.primary) headers.set('X-Brel-Encryption-Key', encKeys.primary);
  if (encKeys.prev) headers.set('X-Brel-Encryption-Key-Prev', encKeys.prev);
}

async function forwardToWorkspace(
  env: BrelEnv,
  workspaceSlug: string,
  internalPath: string,
  init?: RequestInit,
  incomingReq?: Request,
): Promise<Response> {
  if (!env.WORKSPACES) {
    return Response.json(
      { ok: false, code: 'DO_NOT_BOUND', message: 'Durable Object WORKSPACES binding is missing.' },
      { status: 503 },
    );
  }
  const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(workspaceSlug));
  const targetUrl = `https://workspace.internal${internalPath}`;

  if (incomingReq && !init) {
    const headers = copyCfHeaders(incomingReq);
    applyInternalSecretHeaders(headers, env);
    const hasBody = incomingReq.method !== 'GET' && incomingReq.method !== 'HEAD';
    const body = hasBody ? await incomingReq.arrayBuffer() : undefined;
    const req = new Request(targetUrl, {
      method: incomingReq.method,
      headers,
      body,
      redirect: 'manual',
    });
    return cloneDoResponse(await stub.fetch(req));
  }

  const headers = new Headers(init?.headers);
  applyInternalSecretHeaders(headers, env);
  return cloneDoResponse(
    await stub.fetch(new Request(targetUrl, { ...init, headers, redirect: 'manual' })),
  );
}

async function authStoreFetch(
  env: BrelEnv,
  internalPath: string,
  init?: RequestInit,
): Promise<Response> {
  if (!env.WORKSPACES) {
    return Response.json({ ok: false, message: 'WORKSPACES binding missing.' }, { status: 503 });
  }
  const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(AUTH_STORE_DO));
  const headers = new Headers(init?.headers);
  const secret = readSigningSecret(env) ?? '';
  headers.set('X-Brel-Signing-Secret', secret);
  const encKeys = readEncryptionKeyHeaders(env);
  if (encKeys.primary) headers.set('X-Brel-Encryption-Key', encKeys.primary);
  if (encKeys.prev) headers.set('X-Brel-Encryption-Key-Prev', encKeys.prev);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return cloneDoResponse(
    await stub.fetch(
      new Request(`https://auth.internal${internalPath}`, {
        ...init,
        headers,
        redirect: 'manual',
      }),
    ),
  );
}

async function enforceRateLimit(
  env: BrelEnv,
  key: string,
  limit: number,
  windowMs: number,
): Promise<Response | null> {
  const res = await authStoreFetch(env, '/auth-store/rate-limit', {
    method: 'POST',
    body: JSON.stringify({ key, limit, windowMs }),
  });
  if (res.status === 429) {
    return res;
  }
  return null;
}

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  '10minutemail.com',
  '10minutemail.net',
  'guerrillamail.com',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'mailinator.com',
  'maildrop.cc',
  'mintemail.com',
  'mohmal.com',
  'sharklasers.com',
  'temp-mail.org',
  'tempmail.com',
  'tempmail.email',
  'throwaway.email',
  'trashmail.com',
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
]);

function generateSixDigitCode(): string {
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
  let value = limit;
  while (value >= limit) {
    crypto.getRandomValues(buf);
    value = buf[0] ?? 0;
  }
  return String(value % 1_000_000).padStart(6, '0');
}

function isDisposableEmail(email: unknown): boolean {
  if (typeof email !== 'string') return false;
  const at = email.lastIndexOf('@');
  if (at === -1) return false;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return DISPOSABLE_EMAIL_DOMAINS.has(domain);
}

async function verifyTurnstileToken(
  env: BrelEnv,
  token: unknown,
  remoteIp: string,
): Promise<boolean> {
  const secret = env.TURNSTILE_SECRET_KEY?.trim() || '';
  if (!secret) return true;
  if (typeof token !== 'string' || !token.trim()) return false;
  try {
    const form = new URLSearchParams({
      secret,
      response: token.trim(),
    });
    if (remoteIp && remoteIp !== 'unknown') {
      form.set('remoteip', remoteIp);
    }
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!res.ok) return false;
    const data = (await res.json().catch(() => ({}))) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
}

interface ResolvedSession {
  authMode: AuthMode;
  user: SessionUser;
  sessionId: string;
  token: string;
}

async function requireSession(request: Request, env: BrelEnv): Promise<ResolvedSession | null> {
  const authMode = getAuthMode(env);
  if (authMode === 'misconfigured') return null;

  if (authMode === 'cloudflare-access') {
    const identity = await verifyCloudflareAccessJwt(request, env);
    if (!identity || identity.kind !== 'user') return null;
    return {
      authMode,
      sessionId: `cf_${identity.id}`,
      token: '',
      user: {
        id: identity.id,
        email: identity.email,
        name: identity.name,
        workspaceSlug: identity.workspaceSlug,
        mfaVerified: true,
        mfaEnrolled: true,
        amr: ['cloudflare-access'],
        providers: ['cloudflare-access'],
      },
    };
  }

  const cookies = parseCookies(request.headers.get('Cookie'));
  const token = cookies[SESSION_COOKIE]?.trim();
  if (!token) return null;

  const res = await authStoreFetch(env, '/auth-store/sessions/verify', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    ok: boolean;
    sessionId: string;
    user: SessionUser;
  };
  if (!data.ok || !data.user) return null;
  return { authMode, user: data.user, sessionId: data.sessionId, token };
}

async function requireAuthSession(
  request: Request,
  env: BrelEnv,
): Promise<{ ok: true; session: ResolvedSession } | { ok: false; response: Response }> {
  const session = await requireSession(request, env);
  if (!session) {
    return {
      ok: false,
      response: Response.json(
        { ok: false, code: 'UNAUTHORIZED', message: 'Authentication required.' },
        { status: 401 },
      ),
    };
  }
  if (session.user.requireMfaAlways && !session.user.mfaVerified) {
    return {
      ok: false,
      response: Response.json(
        {
          ok: false,
          code: 'MFA_REQUIRED',
          stepUp: false,
          mfaEnrolled: session.user.mfaEnrolled,
          message: 'Complete 2-step verification to access your account.',
        },
        { status: 403 },
      ),
    };
  }
  return { ok: true, session };
}

async function requireStepUpSession(
  request: Request,
  env: BrelEnv,
): Promise<{ ok: true; session: ResolvedSession } | { ok: false; response: Response }> {
  const auth = await requireAuthSession(request, env);
  if (!auth.ok) return auth;
  if (!auth.session.user.mfaVerified) {
    return {
      ok: false,
      response: Response.json(
        {
          ok: false,
          code: 'MFA_REQUIRED',
          stepUp: true,
          mfaEnrolled: auth.session.user.mfaEnrolled,
          message: 'Complete a quick 2-step check to continue.',
        },
        { status: 403 },
      ),
    };
  }
  return auth;
}

const requireVerifiedSession = requireAuthSession;

async function fetchWorkspaceLinks(env: BrelEnv, workspaceSlug: string): Promise<ShortLinkRecord[]> {
  const res = await forwardToWorkspace(env, workspaceSlug, '/links');
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as { links?: ShortLinkRecord[] };
  return Array.isArray(data.links) ? data.links : [];
}

function unauthorizedJson(message = 'Authentication required.'): Response {
  return Response.json({ ok: false, code: 'UNAUTHORIZED', message }, { status: 401 });
}

function normalizeStateCookieValue(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '');
}

async function signStateCookie(secret: string, state: string): Promise<string> {
  const sig = await signPayloadHmac(secret, `state:${state}`);
  return `${state}.${sig}`;
}

async function verifyStateCookie(
  secret: string,
  cookieValue: string | undefined,
  expectedState: string,
): Promise<boolean> {
  if (!cookieValue || !expectedState) return false;
  const clean = normalizeStateCookieValue(cookieValue);
  const dot = clean.lastIndexOf('.');
  if (dot <= 0) return false;
  const state = clean.slice(0, dot);
  const sig = clean.slice(dot + 1);
  if (!timingSafeEqualHex(await signPayloadHmac(secret, `state:${state}`), sig)) {
    return false;
  }
  return state === expectedState;
}

function getRpConfig(request: Request): { rpID: string; expectedOrigin: string } {
  const expectedOrigin = readExternalOrigin(request);
  const rpID = new URL(expectedOrigin).hostname;
  return { rpID, expectedOrigin };
}

function getSessionMeta(request: Request) {
  return {
    ip: readClientIp(request),
    userAgent: (request.headers.get('User-Agent') ?? '').slice(0, 200),
  };
}

const app = new Hono<{ Bindings: BrelEnv }>();

async function serveSpaIndex(env: BrelEnv, req: Request): Promise<Response> {
  if (!env.ASSETS) {
    return new Response('Brel assets not bound.', { status: 500 });
  }
  const indexUrl = new URL('/index.html', req.url);
  const res = await env.ASSETS.fetch(new Request(indexUrl.toString(), { method: 'GET', headers: req.headers }));
  const cloned = new Response(res.body, {
    status: res.ok ? 200 : res.status,
    headers: new Headers(res.headers),
  });
  applySecurityHeaders(cloned.headers);
  return cloned;
}

// ─── 3-HOST ROUTER (getbrel.com · brel.cc · BYO BRAND DOMAINS) ───────────────
app.use('*', async (c, next) => {
  const path = c.req.path;
  const rawHost = c.req.header('X-Forwarded-Host') || c.req.header('Host') || new URL(c.req.url).hostname;
  const host = normalizeHostname(rawHost);
  const appHost = readAppHost(c.env);
  const shortHost = readShortHost(c.env);
  const search = new URL(c.req.url).search;

  const isStaticAsset =
    path.startsWith('/assets/') ||
    path.startsWith('/icons/') ||
    path === '/favicon.svg' ||
    path === '/manifest.webmanifest' ||
    path === '/sw.js';

  // Canonical redirect: www.getbrel.com -> getbrel.com
  if (host === `www.${appHost}`) {
    return new Response(null, {
      status: 301,
      headers: {
        Location: `https://${appHost}${path}${search}`,
        'Cache-Control': 'public, max-age=300',
      },
    });
  }

  // Fallback origin guard: cname.brel.cc -> redirect to app host, never expose /api/*
  const cnameTargetHost = normalizeHostname(readCnameTarget(c.env));
  if (cnameTargetHost && host === cnameTargetHost) {
    if (path.startsWith('/api/') || path.startsWith('/webhooks/') || path.startsWith('/mcp')) {
      return c.json({ ok: false, code: 'NOT_FOUND', message: 'Not found on fallback origin.' }, 404);
    }
    if (isStaticAsset) return next();
    return new Response(null, {
      status: 302,
      headers: {
        Location: `https://${appHost}/?ref=${encodeURIComponent(host)}`,
        'Cache-Control': 'no-store',
      },
    });
  }

function isPublicAppDocPath(path: string): boolean {
  const clean = path.replace(/\/+$/, '');
  return (
    clean === '/privacy' ||
    clean === '/terms' ||
    clean === '/docs' ||
    clean === '/vs/rewardful' ||
    clean === '/vs/tolt' ||
    clean === '/vs/dub'
  );
}

// Plane 2: Global Short-Link Host (brel.cc) — redirects only, zero admin/API surface
  if (shortHost && host === shortHost) {
    if (
      path.startsWith('/api/') ||
      path.startsWith('/webhooks/') ||
      path.startsWith('/mcp') ||
      path === '/login' ||
      path === '/signup'
    ) {
      return c.json({ ok: false, code: 'NOT_FOUND', message: 'Not found on short-link domain.' }, 404);
    }
    if (isPublicAppDocPath(path)) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: `https://${appHost}${path.replace(/\/+$/, '')}`,
          'Cache-Control': 'public, max-age=300',
        },
      });
    }
    if (path === '/' || path === '') {
      return new Response(null, {
        status: 302,
        headers: {
          Location: `https://${appHost}/?ref=${encodeURIComponent(shortHost)}`,
          'Cache-Control': 'no-store',
        },
      });
    }
    if (isStaticAsset) return next();

    const cleanPath = path.startsWith('/r/') ? path.slice('/r/'.length) : path.slice(1);
    const isUnlock = cleanPath.endsWith('/unlock') && c.req.method === 'POST';
    const rawSlug = isUnlock ? cleanPath.slice(0, -'/unlock'.length) : cleanPath;
    const slug = normalizeSlug(rawSlug);
    if (slug && !rawSlug.includes('/')) {
      const ws = await lookupSlugWorkspace(c.env, slug);
      if (!ws) {
        return c.html(
          `<!doctype html><html><body style="font-family:sans-serif;padding:48px;text-align:center"><h2>404 — Short link <code>${escapeHtml(shortHost)}/${escapeHtml(slug)}</code> not found</h2><p><a href="https://${escapeHtml(appHost)}">Return to Brel</a></p></body></html>`,
          404,
        );
      }
      return forwardToWorkspace(
        c.env,
        ws,
        `/redirect/${encodeURIComponent(slug)}${isUnlock ? '/unlock' : ''}${search}`,
        undefined,
        c.req.raw,
      );
    }
    return c.text('Not found.', 404);
  }

  // Plane 3: Customer Brand Domains (go.yourbrand.com / brand.co via cname.brel.cc)
  if (!isLocalDevHost(host) && host !== appHost && host !== `www.${appHost}`) {
    if (
      isStaticAsset ||
      path === '/s/analytics.js' ||
      path === '/track.js' ||
      path.startsWith('/api/public/report/') ||
      path.startsWith('/api/public/partner/')
    ) {
      return next();
    }
    const ws = await lookupDomainWorkspace(c.env, host);
    if (ws) {
      if (
        path.startsWith('/api/') ||
        path.startsWith('/webhooks/') ||
        path.startsWith('/mcp') ||
        path === '/login' ||
        path === '/signup'
      ) {
        return c.json({ ok: false, code: 'NOT_FOUND', message: 'Not found on brand domain.' }, 404);
      }
      if (isPublicAppDocPath(path)) {
      return new Response(null, {
        status: 302,
        headers: {
          Location: `https://${appHost}${path.replace(/\/+$/, '')}`,
          'Cache-Control': 'public, max-age=300',
        },
      });
    }
    if (path === '/' || path === '') {
        const rootRes = await forwardToWorkspace(c.env, ws, `/custom-domain-root?host=${encodeURIComponent(host)}`);
        if (rootRes.status >= 300 && rootRes.status < 400) {
          return rootRes;
        }
        return next();
      }
      if (path.startsWith('/p/')) {
        return serveSpaIndex(c.env, c.req.raw);
      }
      if (path.startsWith('/stats/') || path.startsWith('/s/')) {
        const prefix = path.startsWith('/stats/') ? '/stats/' : '/s/';
        const tokenOrSlug = path.slice(prefix.length).replace(/\/+$/, '');
        if (tokenOrSlug) {
          const registered = await lookupReportToken(c.env, tokenOrSlug);
          if (registered) {
            return serveSpaIndex(c.env, c.req.raw);
          }
          const bySlugRes = await forwardToWorkspace(c.env, ws, `/public-report-by-slug/${encodeURIComponent(tokenOrSlug)}`);
          if (bySlugRes.ok) {
            const data = (await bySlugRes.json().catch(() => ({}))) as { token?: string };
            if (data.token) {
              return new Response(null, {
                status: 302,
                headers: { Location: `/stats/${encodeURIComponent(data.token)}`, 'Cache-Control': 'no-store' },
              });
            }
          }
        }
        return serveSpaIndex(c.env, c.req.raw);
      }
      const cleanPath = path.startsWith('/r/') ? path.slice('/r/'.length) : path.slice(1);
      if (cleanPath) {
        const isUnlock = cleanPath.endsWith('/unlock') && c.req.method === 'POST';
        const rawSlug = isUnlock ? cleanPath.slice(0, -'/unlock'.length) : cleanPath;
        const slug = normalizeSlug(rawSlug);
        if (slug && !rawSlug.includes('/')) {
          const headers = copyCfHeaders(c.req.raw);
          const secret = readSigningSecret(c.env);
          if (secret) headers.set('X-Brel-Signing-Secret', secret);
          headers.set('X-Brel-Custom-Host', host);
          const hasBody = c.req.method !== 'GET' && c.req.method !== 'HEAD';
          const body = hasBody ? await c.req.raw.arrayBuffer() : undefined;
          return forwardToWorkspace(
            c.env,
            ws,
            `/redirect/${encodeURIComponent(slug)}${isUnlock ? '/unlock' : ''}${search}`,
            { method: c.req.method, headers, body },
          );
        }
      }
    }
  }

  return next();
});

app.use('/api/*', async (c, next) => {
  const path = c.req.path;
  if (path !== '/api/health' && path !== '/api/config' && getAuthMode(c.env) === 'misconfigured') {
    const res = c.json(
      {
        ok: false,
        code: 'AUTH_NOT_CONFIGURED',
        message: 'Set APP_SIGNING_SECRET (or Cloudflare Access) before serving Brel in production.',
      },
      503,
    );
    applySecurityHeaders(res.headers);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }

  // CSRF Origin / Fetch-Metadata guard on browser-authenticated state-changing requests
  const method = c.req.method.toUpperCase();
  const isStateChange = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  const isPixelEndpoint =
    path.startsWith('/api/pixel/shopify/') ||
    path.startsWith('/api/pixel/site/');
  const hasBearer = /^Bearer\s+/i.test(c.req.header('Authorization') ?? '');

  if (isStateChange && !isPixelEndpoint && !hasBearer) {
    const secFetchSite = c.req.header('Sec-Fetch-Site')?.toLowerCase();
    const originHeader = c.req.header('Origin');
    const expectedOrigin = readExternalOrigin(c.req.raw);

    if (secFetchSite === 'cross-site') {
      const res = c.json(
        { ok: false, code: 'CSRF_REJECTED', message: 'Cross-site state-changing request rejected.' },
        403,
      );
      applySecurityHeaders(res.headers);
      res.headers.set('Cache-Control', 'no-store');
      return res;
    }

    if (originHeader) {
      let originOk = originHeader === expectedOrigin;
      if (!originOk) {
        try {
          const reqHost = new URL(originHeader).host;
          const expectedHost = new URL(expectedOrigin).host;
          originOk = reqHost === expectedHost;
        } catch {
          originOk = false;
        }
      }
      if (!originOk) {
        const res = c.json(
          { ok: false, code: 'CSRF_REJECTED', message: 'Request origin mismatch.' },
          403,
        );
        applySecurityHeaders(res.headers);
        res.headers.set('Cache-Control', 'no-store');
        return res;
      }
    }
  }

  await next();
  applySecurityHeaders(c.res.headers);
  c.res.headers.set('Cache-Control', 'no-store');
});

// ─── HEALTH & CONFIG ──────────────────────────────────────────────────────────
app.get('/api/health', (c) => {
  const envName =
    typeof c.env.APP_ENV === 'string' && c.env.APP_ENV.trim().length > 0
      ? c.env.APP_ENV.trim()
      : 'development';
  const authMode = getAuthMode(c.env);
  return c.json({
    ok: true,
    app: 'brel',
    env: envName,
    timestamp: new Date().toISOString(),
    colo: readEdgeColo(c.req.raw),
    workspacesBound: Boolean(c.env.WORKSPACES),
    authMode,
    mfaRequired: true,
    oauthProviders: getOAuthProvidersInfo(c.env),
    billingConfigured: Boolean(resolveStripeBillingKey(c.env)),
    sandboxMode: isStripeSandboxMode(c.env) || isShopifySandboxEnabled(c.env),
    accessProtected: authMode === 'cloudflare-access',
    personalEmailsAllowed: true,
    runtime: 'cloudflare-workers',
  });
});

app.get('/api/config', (c) => {
  const authMode = getAuthMode(c.env);
  return c.json({
    ...getPublicConfig(c.env, 'brel'),
    appName: 'Brel',
    appHost: readAppHost(c.env),
    shortHost: readShortHost(c.env),
    displayShortHost: readDisplayShortHost(c.env),
    cnameTarget: readCnameTarget(c.env),
    workspacesBound: Boolean(c.env.WORKSPACES),
    authMode,
    mfaRequired: false,
    stepUpMfa: true,
    oauthProviders: getOAuthProvidersInfo(c.env),
    billingConfigured: Boolean(resolveStripeBillingKey(c.env)),
    sandboxMode: isStripeSandboxMode(c.env) || isShopifySandboxEnabled(c.env),
    accessProtected: authMode === 'cloudflare-access',
    personalEmailsAllowed: true,
  });
});

// ─── AUTH: ME, REGISTER, PASSWORD LOGIN, OAUTH 2.0 PKCE, LOGOUT ───────────────
app.get('/api/auth/me', async (c) => {
  const authMode = getAuthMode(c.env);
  const session = await requireSession(c.req.raw, c.env);
  return c.json({
    ok: true,
    authenticated: Boolean(session),
    authMode,
    appName: 'Brel',
    appHost: readAppHost(c.env),
    shortHost: readShortHost(c.env),
    displayShortHost: readDisplayShortHost(c.env),
    cnameTarget: readCnameTarget(c.env),
    mfaRequired: false,
    stepUpMfa: true,
    mfaEnrolled: session?.user.mfaEnrolled ?? false,
    mfaVerified: session?.user.mfaVerified ?? false,
    requireMfaAlways: session?.user.requireMfaAlways ?? false,
    oauthProviders: getOAuthProvidersInfo(c.env),
    billingConfigured: Boolean(resolveStripeBillingKey(c.env)),
    turnstileSiteKey: c.env.TURNSTILE_SITE_KEY?.trim() || '',
    emailCodeEnabled: isEmailTransportConfigured(c.env),
    sandboxMode: isStripeSandboxMode(c.env) || isShopifySandboxEnabled(c.env),
    user: session?.user ?? null,
  });
});

app.post('/api/auth/register', async (c) => {
  if (getAuthMode(c.env) !== 'app-auth') {
    return c.json({ ok: false, message: 'Registration is managed by Cloudflare Access.' }, 403);
  }
  const rl = await enforceRateLimit(c.env, `reg:${readClientIp(c.req.raw)}`, 20, 10 * 60_000);
  if (rl) return rl;

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
    name?: string;
    turnstileToken?: string;
  };
  if (isDisposableEmail(body.email)) {
    return c.json(
      {
        ok: false,
        code: 'DISPOSABLE_EMAIL_BLOCKED',
        message: 'Please use a personal or store email address rather than a disposable inbox.',
      },
      400,
    );
  }
  const humanOk = await verifyTurnstileToken(c.env, body.turnstileToken, readClientIp(c.req.raw));
  if (!humanOk) {
    return c.json(
      { ok: false, code: 'BOT_CHECK_FAILED', message: 'Please complete the quick security check and try again.' },
      400,
    );
  }
  const res = await authStoreFetch(c.env, '/auth-store/register', {
    method: 'POST',
    body: JSON.stringify({
      email: body.email,
      password: body.password,
      name: body.name,
      ...getSessionMeta(c.req.raw),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    user?: SessionUser;
    sessionToken?: string;
    message?: string;
    code?: string;
  };
  if (!res.ok || !data.sessionToken) {
    return c.json({ ok: false, code: data.code, message: data.message || 'Registration failed.' }, res.status as 400);
  }
  const out = c.json({ ok: true, user: data.user, mfaRequired: Boolean(data.user?.requireMfaAlways), mfaEnrolled: false }, 201);
  const maxAge = data.user?.requireMfaAlways ? PRE_MFA_SESSION_MAX_AGE : VERIFIED_SESSION_MAX_AGE;
  out.headers.set(
    'Set-Cookie',
    buildCookieHeader(SESSION_COOKIE, data.sessionToken, maxAge, isHttpsRequest(c.req.raw)),
  );
  return out;
});

app.post('/api/auth/login', async (c) => {
  if (getAuthMode(c.env) !== 'app-auth') {
    return c.json(
      { ok: false, code: 'AUTH_MANAGED_BY_ACCESS', message: 'Sign-in is enforced by Cloudflare Access.' },
      403,
    );
  }
  const rl = await enforceRateLimit(c.env, `login:${readClientIp(c.req.raw)}`, 30, 10 * 60_000);
  if (rl) return rl;

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
    demo?: boolean;
    turnstileToken?: string;
  };
  if (body.demo === true) {
    return c.json(
      { ok: false, code: 'DEMO_DISABLED', message: 'Demo workspace login is disabled. Create an account or sign in with OAuth/Passkey.' },
      400,
    );
  }
  if (!body.email || !body.password) {
    return c.json(
      { ok: false, code: 'CREDENTIALS_REQUIRED', message: 'Enter your email and password.' },
      400,
    );
  }
  const loginHumanOk = await verifyTurnstileToken(c.env, body.turnstileToken, readClientIp(c.req.raw));
  if (!loginHumanOk) {
    return c.json(
      { ok: false, code: 'BOT_CHECK_FAILED', message: 'Please complete the quick security check and try again.' },
      400,
    );
  }

  const res = await authStoreFetch(c.env, '/auth-store/login', {
    method: 'POST',
    body: JSON.stringify({
      email: body.email,
      password: body.password,
      ...getSessionMeta(c.req.raw),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    user?: SessionUser;
    sessionToken?: string;
    message?: string;
    code?: string;
  };
  if (!res.ok || !data.sessionToken) {
    return c.json({ ok: false, code: data.code, message: data.message || 'Invalid credentials.' }, res.status as 401);
  }
  const mustVerify = Boolean(data.user?.requireMfaAlways);
  const out = c.json({
    ok: true,
    user: data.user,
    mfaRequired: mustVerify,
    mfaEnrolled: Boolean(data.user?.mfaEnrolled),
  });
  out.headers.set(
    'Set-Cookie',
    buildCookieHeader(
      SESSION_COOKIE,
      data.sessionToken,
      mustVerify ? PRE_MFA_SESSION_MAX_AGE : VERIFIED_SESSION_MAX_AGE,
      isHttpsRequest(c.req.raw),
    ),
  );
  return out;
});

app.post('/api/auth/email-code/start', async (c) => {
  if (getAuthMode(c.env) !== 'app-auth') {
    return c.json({ ok: false, message: 'Sign-in is managed by Cloudflare Access.' }, 403);
  }
  const ip = readClientIp(c.req.raw);
  const ipRl = await enforceRateLimit(c.env, `otp-ip:${ip}`, 10, 10 * 60_000);
  if (ipRl) return ipRl;

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    name?: string;
    turnstileToken?: string;
  };
  const email = String(body.email ?? '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) {
    return c.json({ ok: false, code: 'INVALID_EMAIL', message: 'Enter a valid email address.' }, 400);
  }
  if (isDisposableEmail(email)) {
    return c.json(
      {
        ok: false,
        code: 'DISPOSABLE_EMAIL_BLOCKED',
        message: 'Please use a personal or store email address rather than a disposable inbox.',
      },
      400,
    );
  }
  const emailRl = await enforceRateLimit(c.env, `otp-em:${email}`, 5, 10 * 60_000);
  if (emailRl) return emailRl;

  const humanOk = await verifyTurnstileToken(c.env, body.turnstileToken, ip);
  if (!humanOk) {
    return c.json(
      { ok: false, code: 'BOT_CHECK_FAILED', message: 'Please complete the quick security check and try again.' },
      400,
    );
  }
  if (!isEmailTransportConfigured(c.env)) {
    return c.json(
      { ok: false, code: 'EMAIL_NOT_CONFIGURED', message: 'Email sign in codes are not available right now.' },
      503,
    );
  }
  const signingSecret = readSigningSecret(c.env);
  if (!signingSecret) {
    return c.json({ ok: false, code: 'AUTH_MISCONFIGURED', message: 'Authentication is temporarily unavailable.' }, 503);
  }

  const code = generateSixDigitCode();
  const codeHash = await sha256Hex(`${signingSecret}:email-otp:${email}:${code}`);
  const issueRes = await authStoreFetch(c.env, '/auth-store/email-otp/issue', {
    method: 'POST',
    body: JSON.stringify({
      email,
      name: typeof body.name === 'string' ? body.name.trim().slice(0, 60) : '',
      codeHash,
      ttlSeconds: 600,
    }),
  });
  if (!issueRes.ok) {
    const errData = (await issueRes.json().catch(() => ({}))) as { code?: string; message?: string };
    return c.json({ ok: false, code: errData.code, message: errData.message || 'Could not start sign in.' }, issueRes.status as 400);
  }

  try {
    await sendSignInCodeEmail(c.env, { to: email, code, appHost: readAppHost(c.env) });
  } catch (err) {
    console.error('email-code delivery failed:', err instanceof Error ? err.message : String(err));
    return c.json(
      {
        ok: false,
        code: 'EMAIL_DELIVERY_FAILED',
        message: 'Could not send the sign in code right now. Please try again or use Google or password.',
      },
      502,
    );
  }

  return c.json({ ok: true, expiresInSeconds: 600 });
});

app.post('/api/auth/email-code/verify', async (c) => {
  if (getAuthMode(c.env) !== 'app-auth') {
    return c.json({ ok: false, message: 'Sign-in is managed by Cloudflare Access.' }, 403);
  }
  const ip = readClientIp(c.req.raw);
  const rl = await enforceRateLimit(c.env, `otp-verify:${ip}`, 20, 10 * 60_000);
  if (rl) return rl;

  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    code?: string;
  };
  const email = String(body.email ?? '').trim().toLowerCase();
  const code = String(body.code ?? '').replace(/\s+/g, '');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !/^\d{6}$/.test(code)) {
    return c.json(
      { ok: false, code: 'INVALID_CODE_FORMAT', message: 'Enter your email and the 6 digit code.' },
      400,
    );
  }
  const signingSecret = readSigningSecret(c.env);
  if (!signingSecret) {
    return c.json({ ok: false, code: 'AUTH_MISCONFIGURED', message: 'Authentication is temporarily unavailable.' }, 503);
  }

  const codeHash = await sha256Hex(`${signingSecret}:email-otp:${email}:${code}`);
  const res = await authStoreFetch(c.env, '/auth-store/email-otp/verify', {
    method: 'POST',
    body: JSON.stringify({
      email,
      codeHash,
      ...getSessionMeta(c.req.raw),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    user?: SessionUser;
    sessionToken?: string;
    code?: string;
    message?: string;
  };
  if (!res.ok || !data.sessionToken) {
    return c.json(
      { ok: false, code: data.code, message: data.message || 'That code is invalid or expired.' },
      res.status as 400,
    );
  }

  const mustVerify = Boolean(data.user?.requireMfaAlways);
  const out = c.json({
    ok: true,
    user: data.user,
    mfaRequired: mustVerify,
    mfaEnrolled: Boolean(data.user?.mfaEnrolled),
  });
  out.headers.set(
    'Set-Cookie',
    buildCookieHeader(
      SESSION_COOKIE,
      data.sessionToken,
      mustVerify ? PRE_MFA_SESSION_MAX_AGE : VERIFIED_SESSION_MAX_AGE,
      isHttpsRequest(c.req.raw),
    ),
  );
  return out;
});

// OAuth 2.0 + OIDC Social Sign-Up (Google & GitHub) with PKCE S256 + state cookie + nonce
app.get('/api/auth/oauth/:provider/start', async (c) => {
  const provider = c.req.param('provider').toLowerCase() as OAuthProvider;
  if (provider !== 'google' && provider !== 'github') {
    return c.json({ ok: false, message: 'Unsupported OAuth provider.' }, 404);
  }
  const secret = readSigningSecret(c.env);
  if (!secret || getAuthMode(c.env) !== 'app-auth') {
    return c.redirect('/?auth_error=' + encodeURIComponent('OAuth is not available in this environment.'));
  }
  const providers = getOAuthProvidersInfo(c.env);
  if (!providers[provider]) {
    return c.redirect(
      '/?auth_error=' +
        encodeURIComponent(`${provider === 'google' ? 'Google' : 'GitHub'} OAuth is not configured on this server.`),
    );
  }

  const state = randomBase64Url(24);
  const nonce = randomBase64Url(24);
  const codeVerifier = randomBase64Url(48);
  const codeChallenge = await computePkceChallenge(codeVerifier);
  const redirectUri = `${readExternalOrigin(c.req.raw)}/api/auth/oauth/${provider}/callback`;

  await authStoreFetch(c.env, '/auth-store/challenges', {
    method: 'POST',
    body: JSON.stringify({
      id: state,
      kind: `oauth:${provider}`,
      ttlSeconds: 600,
      payload: { codeVerifier, nonce, redirectUri },
    }),
  });

  const authUrl = buildOAuthAuthorizeUrl(provider, c.env, {
    redirectUri,
    state,
    codeChallenge,
    nonce,
  });

  const cookieVal = await signStateCookie(secret, state);
  const res = new Response(null, {
    status: 302,
    headers: {
      Location: authUrl,
      'Set-Cookie': buildCookieHeader(OAUTH_STATE_COOKIE, cookieVal, 600, isHttpsRequest(c.req.raw)),
      'Cache-Control': 'no-store',
    },
  });
  return res;
});

app.get('/api/auth/oauth/:provider/callback', async (c) => {
  const provider = c.req.param('provider').toLowerCase() as OAuthProvider;
  const clearCookie = buildCookieHeader(OAUTH_STATE_COOKIE, '', 0, isHttpsRequest(c.req.raw));
  const failRedirect = (msg: string) =>
    new Response(null, {
      status: 302,
      headers: {
        Location: `/?auth_error=${encodeURIComponent(msg)}`,
        'Set-Cookie': clearCookie,
        'Cache-Control': 'no-store',
      },
    });

  if (provider !== 'google' && provider !== 'github') {
    return failRedirect('Unsupported OAuth provider.');
  }
  const secret = readSigningSecret(c.env);
  if (!secret) return failRedirect('Server signing secret missing.');

  const oauthError = c.req.query('error');
  if (oauthError) {
    return failRedirect(c.req.query('error_description') || `Sign-in canceled (${oauthError}).`);
  }
  const code = c.req.query('code') ?? '';
  const state = c.req.query('state') ?? '';
  if (!code || !state) {
    return failRedirect('Missing OAuth code or state parameter.');
  }

  const cookies = parseCookies(c.req.header('Cookie') ?? null);
  const validStateCookie = await verifyStateCookie(secret, cookies[OAUTH_STATE_COOKIE], state);
  if (!validStateCookie) {
    return failRedirect('OAuth state verification failed (possible CSRF). Please try again.');
  }

  const chRes = await authStoreFetch(c.env, '/auth-store/challenges/consume', {
    method: 'POST',
    body: JSON.stringify({ id: state, kind: `oauth:${provider}` }),
  });
  if (!chRes.ok) {
    return failRedirect('OAuth session expired or already used. Please try again.');
  }
  const chData = (await chRes.json()) as {
    payload?: { codeVerifier?: string; nonce?: string; redirectUri?: string };
  };
  const codeVerifier = chData.payload?.codeVerifier ?? '';
  const expectedNonce = chData.payload?.nonce ?? '';
  const redirectUri =
    chData.payload?.redirectUri || `${readExternalOrigin(c.req.raw)}/api/auth/oauth/${provider}/callback`;

  try {
    const identity = await exchangeOAuthCode(provider, c.env, {
      code,
      redirectUri,
      codeVerifier,
      expectedNonce,
    });

    const upsertRes = await authStoreFetch(c.env, '/auth-store/oauth-upsert', {
      method: 'POST',
      body: JSON.stringify({
        ...identity,
        ...getSessionMeta(c.req.raw),
      }),
    });
    const upsertData = (await upsertRes.json().catch(() => ({}))) as {
      ok?: boolean;
      user?: SessionUser;
      sessionToken?: string;
      message?: string;
    };
    if (!upsertRes.ok || !upsertData.sessionToken) {
      return failRedirect(upsertData.message || 'Could not complete social sign-in.');
    }

    const oauthMaxAge = upsertData.user?.requireMfaAlways ? PRE_MFA_SESSION_MAX_AGE : VERIFIED_SESSION_MAX_AGE;
    const headers = new Headers();
    headers.set('Location', '/');
    headers.set('Cache-Control', 'no-store');
    headers.append('Set-Cookie', clearCookie);
    headers.append(
      'Set-Cookie',
      buildCookieHeader(SESSION_COOKIE, upsertData.sessionToken, oauthMaxAge, isHttpsRequest(c.req.raw)),
    );
    return new Response(null, { status: 302, headers });
  } catch (err) {
    return failRedirect(err instanceof Error ? err.message : 'OAuth verification failed.');
  }
});

app.post('/api/auth/switch-workspace', async (c) => {
  const verified = await requireVerifiedSession(c.req.raw, c.env);
  if (!verified.ok) return verified.response;
  if (verified.session.authMode !== 'app-auth') {
    return c.json({ ok: false, message: 'Workspace isolation is enforced per Cloudflare Access identity.' }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { workspaceSlug?: string };
  const res = await authStoreFetch(c.env, '/auth-store/sessions/switch-workspace', {
    method: 'POST',
    body: JSON.stringify({ token: verified.session.token, workspaceSlug: body.workspaceSlug }),
  });
  return res;
});

app.post('/api/auth/logout', async (c) => {
  const cookies = parseCookies(c.req.header('Cookie') ?? null);
  const token = cookies[SESSION_COOKIE]?.trim();
  if (token && getAuthMode(c.env) === 'app-auth') {
    await authStoreFetch(c.env, '/auth-store/sessions/revoke', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  }
  const redirectUrl = isCloudflareAccessEnabled(c.env) ? '/cdn-cgi/access/logout' : null;
  const res = c.json({ ok: true, redirectUrl });
  res.headers.append('Set-Cookie', buildCookieHeader(SESSION_COOKIE, '', 0, isHttpsRequest(c.req.raw)));
  return res;
});

app.post('/api/auth/sessions/revoke-others', async (c) => {
  const verified = await requireVerifiedSession(c.req.raw, c.env);
  if (!verified.ok) return verified.response;
  return authStoreFetch(c.env, '/auth-store/sessions/revoke-others', {
    method: 'POST',
    body: JSON.stringify({
      userId: verified.session.user.id,
      keepSessionId: verified.session.sessionId,
    }),
  });
});

// ─── MANDATORY MFA: STATUS, TOTP (RFC 6238), RECOVERY CODES ──────────────────
app.get('/api/auth/mfa/status', async (c) => {
  const session = await requireSession(c.req.raw, c.env);
  if (!session) return unauthorizedJson();
  if (session.authMode === 'cloudflare-access') {
    return c.json({
      ok: true,
      totpEnabled: true,
      passkeys: [],
      recoveryCodesRemaining: 0,
      mfaEnrolled: true,
      providers: ['cloudflare-access'],
      activeSessions: [],
    });
  }
  return authStoreFetch(
    c.env,
    `/auth-store/mfa/status?userId=${encodeURIComponent(session.user.id)}&sessionId=${encodeURIComponent(session.sessionId)}`,
  );
});

app.post('/api/auth/mfa/policy', async (c) => {
  const auth = await requireAuthSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  if (auth.session.authMode !== 'app-auth') {
    return c.json({ ok: true, requireMfaAlways: true });
  }
  const body = (await c.req.json().catch(() => ({}))) as { requireMfaAlways?: boolean };
  if (body.requireMfaAlways === true && !auth.session.user.mfaVerified) {
    return c.json(
      { ok: false, code: 'MFA_REQUIRED', stepUp: true, mfaEnrolled: auth.session.user.mfaEnrolled, message: 'Complete a 2-step check before enabling always-on protection.' },
      403,
    );
  }
  return authStoreFetch(c.env, '/auth-store/mfa/policy', {
    method: 'POST',
    body: JSON.stringify({
      userId: auth.session.user.id,
      requireMfaAlways: body.requireMfaAlways === true,
    }),
  });
});

app.post('/api/auth/mfa/totp/setup', async (c) => {
  const session = await requireSession(c.req.raw, c.env);
  if (!session) return unauthorizedJson();
  if (session.user.mfaEnrolled && !session.user.mfaVerified) {
    return c.json(
      { ok: false, code: 'MFA_REQUIRED', message: 'Verify your existing MFA factor before enrolling a new one.' },
      403,
    );
  }
  const secret = generateTotpSecretBase32();
  const otpauthUri = buildOtpAuthUri({
    issuer: 'Brel',
    accountName: session.user.email,
    secret,
  });
  await authStoreFetch(c.env, '/auth-store/challenges', {
    method: 'POST',
    body: JSON.stringify({
      id: `totp_setup_${session.user.id}`,
      kind: 'totp_setup',
      userId: session.user.id,
      ttlSeconds: 600,
      payload: { secret },
    }),
  });
  return c.json({ ok: true, secret, otpauthUri });
});

app.post('/api/auth/mfa/totp/verify-setup', async (c) => {
  const session = await requireSession(c.req.raw, c.env);
  if (!session) return unauthorizedJson();
  if (session.user.mfaEnrolled && !session.user.mfaVerified) {
    return c.json(
      { ok: false, code: 'MFA_REQUIRED', message: 'Verify your existing MFA factor before enrolling a new one.' },
      403,
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as { code?: string };

  const chRes = await authStoreFetch(c.env, '/auth-store/challenges/consume', {
    method: 'POST',
    body: JSON.stringify({
      id: `totp_setup_${session.user.id}`,
      kind: 'totp_setup',
      userId: session.user.id,
    }),
  });
  if (!chRes.ok) {
    return c.json({ ok: false, message: 'Setup expired. Generate a new QR code and try again.' }, 400);
  }
  const chData = (await chRes.json()) as { payload?: { secret?: string } };
  const secret = chData.payload?.secret ?? '';
  const check = await verifyTotpCode(secret, String(body.code ?? ''), 0);
  if (!check.ok) {
    // Re-store challenge so the user can fix a typo without regenerating QR
    await authStoreFetch(c.env, '/auth-store/challenges', {
      method: 'POST',
      body: JSON.stringify({
        id: `totp_setup_${session.user.id}`,
        kind: 'totp_setup',
        userId: session.user.id,
        ttlSeconds: 600,
        payload: { secret },
      }),
    });
    return c.json({ ok: false, message: 'Invalid 6-digit code. Check your authenticator app and retry.' }, 400);
  }

  const enableRes = await authStoreFetch(c.env, '/auth-store/mfa/totp/enable', {
    method: 'POST',
    body: JSON.stringify({
      userId: session.user.id,
      secretBase32: secret,
      step: check.step ?? 0,
      oldToken: session.token,
      ...getSessionMeta(c.req.raw),
    }),
  });
  const data = (await enableRes.json().catch(() => ({}))) as {
    ok?: boolean;
    user?: SessionUser;
    sessionToken?: string;
    recoveryCodes?: string[];
    message?: string;
  };
  if (!enableRes.ok || !data.sessionToken) {
    return c.json({ ok: false, message: data.message || 'Could not enable authenticator app.' }, 500);
  }
  const out = c.json({ ok: true, user: data.user, recoveryCodes: data.recoveryCodes });
  out.headers.set(
    'Set-Cookie',
    buildCookieHeader(SESSION_COOKIE, data.sessionToken, VERIFIED_SESSION_MAX_AGE, isHttpsRequest(c.req.raw)),
  );
  return out;
});

app.post('/api/auth/mfa/totp/verify', async (c) => {
  const session = await requireSession(c.req.raw, c.env);
  if (!session) return unauthorizedJson();
  const rl = await enforceRateLimit(c.env, `mfa:${session.user.id}`, 12, 5 * 60_000);
  if (rl) return rl;

  const body = (await c.req.json().catch(() => ({}))) as { code?: string };
  const res = await authStoreFetch(c.env, '/auth-store/mfa/totp/verify', {
    method: 'POST',
    body: JSON.stringify({
      userId: session.user.id,
      code: String(body.code ?? ''),
      oldToken: session.token,
      ...getSessionMeta(c.req.raw),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    user?: SessionUser;
    sessionToken?: string;
    message?: string;
    code?: string;
  };
  if (!res.ok || !data.sessionToken) {
    return c.json({ ok: false, code: data.code, message: data.message || 'Invalid code.' }, res.status as 401);
  }
  const out = c.json({ ok: true, user: data.user });
  out.headers.set(
    'Set-Cookie',
    buildCookieHeader(SESSION_COOKIE, data.sessionToken, VERIFIED_SESSION_MAX_AGE, isHttpsRequest(c.req.raw)),
  );
  return out;
});

app.post('/api/auth/mfa/totp/disable', async (c) => {
  const verified = await requireVerifiedSession(c.req.raw, c.env);
  if (!verified.ok) return verified.response;
  return authStoreFetch(c.env, '/auth-store/mfa/totp/disable', {
    method: 'POST',
    body: JSON.stringify({ userId: verified.session.user.id }),
  });
});

app.post('/api/auth/mfa/recovery/verify', async (c) => {
  const session = await requireSession(c.req.raw, c.env);
  if (!session) return unauthorizedJson();
  const rl = await enforceRateLimit(c.env, `mfa:${session.user.id}`, 12, 5 * 60_000);
  if (rl) return rl;

  const body = (await c.req.json().catch(() => ({}))) as { code?: string };
  const res = await authStoreFetch(c.env, '/auth-store/mfa/recovery/verify', {
    method: 'POST',
    body: JSON.stringify({
      userId: session.user.id,
      code: String(body.code ?? ''),
      oldToken: session.token,
      ...getSessionMeta(c.req.raw),
    }),
  });
  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    user?: SessionUser;
    sessionToken?: string;
    recoveryCodesRemaining?: number;
    message?: string;
  };
  if (!res.ok || !data.sessionToken) {
    return c.json({ ok: false, message: data.message || 'Invalid recovery code.' }, res.status as 401);
  }
  const out = c.json({
    ok: true,
    user: data.user,
    recoveryCodesRemaining: data.recoveryCodesRemaining,
  });
  out.headers.set(
    'Set-Cookie',
    buildCookieHeader(SESSION_COOKIE, data.sessionToken, VERIFIED_SESSION_MAX_AGE, isHttpsRequest(c.req.raw)),
  );
  return out;
});

app.post('/api/auth/mfa/recovery/regenerate', async (c) => {
  const verified = await requireVerifiedSession(c.req.raw, c.env);
  if (!verified.ok) return verified.response;
  return authStoreFetch(c.env, '/auth-store/mfa/recovery/regenerate', {
    method: 'POST',
    body: JSON.stringify({ userId: verified.session.user.id }),
  });
});

// ─── PASSKEYS / WEBAUTHN FIDO2 (@simplewebauthn/server) ──────────────────────
app.post('/api/auth/passkey/register/options', async (c) => {
  const session = await requireSession(c.req.raw, c.env);
  if (!session) return unauthorizedJson();
  if (session.user.mfaEnrolled && !session.user.mfaVerified) {
    return c.json(
      { ok: false, code: 'MFA_REQUIRED', message: 'Verify your existing MFA factor before enrolling a new one.' },
      403,
    );
  }
  const { rpID } = getRpConfig(c.req.raw);

  const listRes = await authStoreFetch(
    c.env,
    `/auth-store/passkeys?userId=${encodeURIComponent(session.user.id)}`,
  );
  const listData = (await listRes.json().catch(() => ({ passkeys: [] }))) as {
    passkeys: Array<{ credentialId: string; transports?: AuthenticatorTransport[] }>;
  };

  const options = await generateRegistrationOptions({
    rpName: 'Brel',
    rpID,
    userID: new TextEncoder().encode(session.user.id),
    userName: session.user.email,
    userDisplayName: session.user.name,
    attestationType: 'none',
    excludeCredentials: (listData.passkeys ?? []).map((pk) => ({
      id: pk.credentialId,
      transports: pk.transports,
    })),
    authenticatorSelection: {
      residentKey: 'required',
      userVerification: 'required',
    },
  });

  await authStoreFetch(c.env, '/auth-store/challenges', {
    method: 'POST',
    body: JSON.stringify({
      id: `pk_reg_${session.user.id}`,
      kind: 'passkey_register',
      userId: session.user.id,
      ttlSeconds: 300,
      payload: { challenge: options.challenge },
    }),
  });
  return c.json({ ok: true, options });
});

app.post('/api/auth/passkey/register/verify', async (c) => {
  const session = await requireSession(c.req.raw, c.env);
  if (!session) return unauthorizedJson();
  if (session.user.mfaEnrolled && !session.user.mfaVerified) {
    return c.json(
      { ok: false, code: 'MFA_REQUIRED', message: 'Verify your existing MFA factor before enrolling a new one.' },
      403,
    );
  }
  const { rpID, expectedOrigin } = getRpConfig(c.req.raw);

  const body = (await c.req.json().catch(() => ({}))) as {
    response?: RegistrationResponseJSON;
    name?: string;
  };
  if (!body.response) {
    return c.json({ ok: false, message: 'Passkey response required.' }, 400);
  }

  const chRes = await authStoreFetch(c.env, '/auth-store/challenges/consume', {
    method: 'POST',
    body: JSON.stringify({
      id: `pk_reg_${session.user.id}`,
      kind: 'passkey_register',
      userId: session.user.id,
    }),
  });
  if (!chRes.ok) {
    return c.json({ ok: false, message: 'Passkey challenge expired. Please try again.' }, 400);
  }
  const chData = (await chRes.json()) as { payload?: { challenge?: string } };
  const expectedChallenge = chData.payload?.challenge ?? '';

  try {
    const verification = await verifyRegistrationResponse({
      response: body.response,
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!verification.verified || !verification.registrationInfo) {
      return c.json({ ok: false, message: 'Passkey verification failed.' }, 400);
    }

    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    const saveRes = await authStoreFetch(c.env, '/auth-store/passkeys', {
      method: 'POST',
      body: JSON.stringify({
        userId: session.user.id,
        credentialId: credential.id,
        publicKeyB64u: bytesToBase64Url(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ?? [],
        deviceType: credentialDeviceType,
        backedUp: credentialBackedUp,
        name: body.name || 'Device Passkey',
        oldToken: session.token,
        ...getSessionMeta(c.req.raw),
      }),
    });
    const saveData = (await saveRes.json().catch(() => ({}))) as {
      ok?: boolean;
      user?: SessionUser;
      sessionToken?: string;
      recoveryCodes?: string[];
      message?: string;
    };
    if (!saveRes.ok || !saveData.sessionToken) {
      return c.json({ ok: false, message: saveData.message || 'Could not save passkey.' }, 500);
    }

    const out = c.json({
      ok: true,
      user: saveData.user,
      ...(saveData.recoveryCodes ? { recoveryCodes: saveData.recoveryCodes } : {}),
    });
    out.headers.set(
      'Set-Cookie',
      buildCookieHeader(SESSION_COOKIE, saveData.sessionToken, VERIFIED_SESSION_MAX_AGE, isHttpsRequest(c.req.raw)),
    );
    return out;
  } catch (err) {
    return c.json(
      { ok: false, message: err instanceof Error ? err.message : 'Passkey verification error.' },
      400,
    );
  }
});

app.post('/api/auth/passkey/auth/options', async (c) => {
  const { rpID } = getRpConfig(c.req.raw);
  const session = await requireSession(c.req.raw, c.env);
  let allowCredentials: Array<{ id: string; transports?: AuthenticatorTransport[] }> | undefined;

  if (session) {
    const listRes = await authStoreFetch(
      c.env,
      `/auth-store/passkeys?userId=${encodeURIComponent(session.user.id)}`,
    );
    const listData = (await listRes.json().catch(() => ({ passkeys: [] }))) as {
      passkeys: Array<{ credentialId: string; transports?: AuthenticatorTransport[] }>;
    };
    if (listData.passkeys.length > 0) {
      allowCredentials = listData.passkeys.map((pk) => ({
        id: pk.credentialId,
        transports: pk.transports,
      }));
    }
  }

  const options = await generateAuthenticationOptions({
    rpID,
    userVerification: 'required',
    ...(allowCredentials ? { allowCredentials } : {}),
  });

  const challengeId = randomBase64Url(20);
  await authStoreFetch(c.env, '/auth-store/challenges', {
    method: 'POST',
    body: JSON.stringify({
      id: challengeId,
      kind: 'passkey_auth',
      userId: session?.user.id ?? '',
      ttlSeconds: 300,
      payload: { challenge: options.challenge },
    }),
  });
  return c.json({ ok: true, challengeId, options });
});

app.post('/api/auth/passkey/auth/verify', async (c) => {
  const { rpID, expectedOrigin } = getRpConfig(c.req.raw);
  const session = await requireSession(c.req.raw, c.env);
  const body = (await c.req.json().catch(() => ({}))) as {
    challengeId?: string;
    response?: AuthenticationResponseJSON;
  };
  if (!body.challengeId || !body.response?.id) {
    return c.json({ ok: false, message: 'Passkey assertion and challengeId required.' }, 400);
  }

  const chRes = await authStoreFetch(c.env, '/auth-store/challenges/consume', {
    method: 'POST',
    body: JSON.stringify({
      id: body.challengeId,
      kind: 'passkey_auth',
      userId: session?.user.id ?? '',
    }),
  });
  if (!chRes.ok) {
    return c.json({ ok: false, message: 'Passkey challenge expired. Please try again.' }, 400);
  }
  const chData = (await chRes.json()) as { payload?: { challenge?: string } };
  const expectedChallenge = chData.payload?.challenge ?? '';

  const pkRes = await authStoreFetch(
    c.env,
    `/auth-store/passkeys/by-credential/${encodeURIComponent(body.response.id)}`,
  );
  if (!pkRes.ok) {
    return c.json({ ok: false, message: 'Passkey not recognized for this account.' }, 401);
  }
  const pkData = (await pkRes.json()) as {
    passkey: {
      credentialId: string;
      userId: string;
      publicKeyB64u: string;
      counter: number;
      transports: AuthenticatorTransport[];
    };
  };
  if (session && pkData.passkey.userId !== session.user.id) {
    return c.json({ ok: false, message: 'Passkey belongs to a different account.' }, 403);
  }

  try {
    const verification = await verifyAuthenticationResponse({
      response: body.response,
      expectedChallenge,
      expectedOrigin,
      expectedRPID: rpID,
      requireUserVerification: true,
      credential: {
        id: pkData.passkey.credentialId,
        publicKey: base64UrlToBytes(pkData.passkey.publicKeyB64u),
        counter: pkData.passkey.counter,
        transports: pkData.passkey.transports,
      },
    });
    if (!verification.verified) {
      return c.json({ ok: false, message: 'Passkey signature verification failed.' }, 401);
    }

    const touchRes = await authStoreFetch(c.env, '/auth-store/passkeys/touch', {
      method: 'POST',
      body: JSON.stringify({
        credentialId: pkData.passkey.credentialId,
        newCounter: verification.authenticationInfo.newCounter,
        oldToken: session?.token || undefined,
        ...getSessionMeta(c.req.raw),
      }),
    });
    const touchData = (await touchRes.json().catch(() => ({}))) as {
      ok?: boolean;
      user?: SessionUser;
      sessionToken?: string;
    };
    if (!touchRes.ok || !touchData.sessionToken) {
      return c.json({ ok: false, message: 'Could not issue verified session.' }, 500);
    }

    const out = c.json({ ok: true, user: touchData.user });
    out.headers.set(
      'Set-Cookie',
      buildCookieHeader(SESSION_COOKIE, touchData.sessionToken, VERIFIED_SESSION_MAX_AGE, isHttpsRequest(c.req.raw)),
    );
    return out;
  } catch (err) {
    return c.json(
      { ok: false, message: err instanceof Error ? err.message : 'Passkey verification failed.' },
      401,
    );
  }
});

app.delete('/api/auth/passkey/:credentialId', async (c) => {
  const verified = await requireVerifiedSession(c.req.raw, c.env);
  if (!verified.ok) return verified.response;
  const credId = encodeURIComponent(c.req.param('credentialId'));
  return authStoreFetch(
    c.env,
    `/auth-store/passkeys/${credId}?userId=${encodeURIComponent(verified.session.user.id)}`,
    { method: 'DELETE' },
  );
});

// ─── METATAGS SCRAPER (AUTHENTICATED + MFA + SSRF GUARD) ──────────────────────
app.get('/api/metatags', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;

  const target = c.req.query('url') ?? '';
  if (!isSafeHttpUrl(target)) {
    return c.json({ ok: false, code: 'INVALID_URL', message: 'Provide a valid http(s) URL.' }, 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return c.json({ ok: false, code: 'INVALID_URL', message: 'Invalid URL.' }, 400);
  }

  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return c.json(
      { ok: false, code: 'BLOCKED_HOST', message: 'Private or loopback hosts cannot be scraped.' },
      400,
    );
  }

  try {
    let currentUrl = parsed;
    let res: Response | null = null;
    for (let hop = 0; hop <= 3; hop += 1) {
      if (!isSafeHttpUrl(currentUrl.toString()) || isPrivateOrLoopbackHost(currentUrl.hostname)) {
        return c.json(
          { ok: false, code: 'BLOCKED_HOST', message: 'Redirect to private or unsafe host is blocked.' },
          400,
        );
      }
      res = await fetch(currentUrl.toString(), {
        headers: {
          'User-Agent': 'BrelBot/1.0 (+https://getbrel.com)',
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'manual',
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('Location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl);
        if (!isSafeHttpUrl(nextUrl.toString()) || isPrivateOrLoopbackHost(nextUrl.hostname)) {
          return c.json(
            { ok: false, code: 'BLOCKED_HOST', message: 'Redirect to private or unsafe host is blocked.' },
            400,
          );
        }
        if (hop === 3) {
          res = null;
          break;
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    const contentType = (res?.headers.get('content-type') ?? '').toLowerCase();
    if (!res || !res.ok || (!contentType.includes('text/html') && !contentType.includes('application/xhtml+xml'))) {
      return c.json({
        ok: true,
        title: parsed.hostname,
        description: '',
        image: '',
        favicon: `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(parsed.hostname)}`,
      });
    }

    let title = '';
    let ogTitle = '';
    let ogDesc = '';
    let metaDesc = '';
    let ogImage = '';
    let inTitle = false;

    const rewritten = new HTMLRewriter()
      .on('title', {
        element() { inTitle = true; },
        text(text) {
          if (inTitle) {
            title += text.text;
            if (text.lastInTextNode) inTitle = false;
          }
        },
      })
      .on('meta', {
        element(el) {
          const prop = (el.getAttribute('property') ?? el.getAttribute('name') ?? '').toLowerCase();
          const content = (el.getAttribute('content') ?? '').trim();
          if (!content) return;
          if (prop === 'og:title' || prop === 'twitter:title') ogTitle = ogTitle || content;
          if (prop === 'og:description' || prop === 'twitter:description') ogDesc = ogDesc || content;
          if (prop === 'description') metaDesc = metaDesc || content;
          if (prop === 'og:image' || prop === 'twitter:image') ogImage = ogImage || content;
        },
      })
      .transform(res);

    await rewritten.arrayBuffer();

    let safeImage = '';
    if (ogImage) {
      try {
        const resolved = new URL(ogImage, parsed).toString();
        if (isSafeHttpUrl(resolved) && !isPrivateOrLoopbackHost(new URL(resolved).hostname)) {
          safeImage = resolved;
        }
      } catch {
        safeImage = '';
      }
    }

    return c.json({
      ok: true,
      title: (ogTitle || title || parsed.hostname).trim().slice(0, 180),
      description: (ogDesc || metaDesc).trim().slice(0, 320),
      image: safeImage,
      favicon: `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(parsed.hostname)}`,
    });
  } catch {
    return c.json({
      ok: true,
      title: parsed.hostname,
      description: '',
      image: '',
      favicon: `https://www.google.com/s2/favicons?sz=64&domain=${encodeURIComponent(parsed.hostname)}`,
    });
  }
});

// ─── AUTHENTICATED + MFA-VERIFIED WORKSPACE ROUTES ────────────────────────────
app.get('/api/links', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const search = new URL(c.req.url).search;
  return forwardToWorkspace(c.env, ws, `/links${search}`, undefined, c.req.raw);
});

app.post('/api/links', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  if (isProductionEnv(c.env)) {
    const linkRl = await enforceRateLimit(c.env, `link-create:${ws}`, 20, 60 * 60_000);
    if (linkRl) return linkRl;
  }

  const rawText = await c.req.raw.text();
  let parsedBody: Record<string, unknown>;
  try {
    parsedBody = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, code: 'INVALID_JSON', message: 'Invalid JSON body.' }, 400);
  }

  const requestedSlug = normalizeSlug(parsedBody.key);
  if (requestedSlug) {
    const claim = await claimSlugInRegistry(c.env, requestedSlug, ws);
    if (!claim.ok) {
      return c.json(
        { ok: false, code: 'KEY_EXISTS', message: claim.message || `Short slug "${requestedSlug}" is taken.` },
        409,
      );
    }
  }

  const res = await forwardToWorkspace(c.env, ws, '/links', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: rawText,
  });

  if (res.status >= 400) {
    if (requestedSlug && res.status !== 409) {
      await releaseSlugInRegistry(c.env, requestedSlug, ws);
    }
    return res;
  }

  const payload = (await res.clone().json().catch(() => ({}))) as { link?: ShortLinkRecord };
  if (payload.link && !requestedSlug) {
    await claimSlugInRegistry(c.env, payload.link.key, ws);
  }
  return res;
});

app.post('/api/links/bulk', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);

  const rawText = await c.req.raw.text();
  let parsed: Record<string, unknown> = {};
  try { parsed = JSON.parse(rawText) as Record<string, unknown>; } catch {}

  let slugsToRelease: string[] = [];
  if (parsed.action === 'delete' && Array.isArray(parsed.ids)) {
    const idSet = new Set(parsed.ids.map(String));
    const links = await fetchWorkspaceLinks(c.env, ws);
    slugsToRelease = links.filter((l) => idSet.has(l.id)).map((l) => l.key);
  }

  const res = await forwardToWorkspace(c.env, ws, '/links/bulk', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: rawText,
  });

  if (res.ok && slugsToRelease.length > 0) {
    await Promise.all(slugsToRelease.map((s) => releaseSlugInRegistry(c.env, s, ws)));
  }
  return res;
});

app.patch('/api/links/:id', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const id = c.req.param('id');

  const rawText = await c.req.raw.text();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return c.json({ ok: false, code: 'INVALID_JSON', message: 'Invalid JSON body.' }, 400);
  }

  const existingLinks = await fetchWorkspaceLinks(c.env, ws);
  const prev = existingLinks.find((l) => l.id === id);
  const nextSlug = parsed.key !== undefined ? normalizeSlug(parsed.key) : null;
  const slugChanged = Boolean(prev && nextSlug && nextSlug !== prev.key);

  if (slugChanged && nextSlug) {
    const claim = await claimSlugInRegistry(c.env, nextSlug, ws);
    if (!claim.ok) {
      return c.json(
        { ok: false, code: 'KEY_EXISTS', message: claim.message || `Short slug "${nextSlug}" is taken.` },
        409,
      );
    }
  }

  const res = await forwardToWorkspace(c.env, ws, `/links/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: rawText,
  });

  if (slugChanged && nextSlug) {
    if (res.ok && prev) await releaseSlugInRegistry(c.env, prev.key, ws);
    else if (res.status !== 409) await releaseSlugInRegistry(c.env, nextSlug, ws);
  }
  return res;
});

app.delete('/api/links/:id', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const id = c.req.param('id');

  const existingLinks = await fetchWorkspaceLinks(c.env, ws);
  const target = existingLinks.find((l) => l.id === id);

  const res = await forwardToWorkspace(c.env, ws, `/links/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (res.ok && target) await releaseSlugInRegistry(c.env, target.key, ws);
  return res;
});

app.all('/api/tags', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), '/tags', undefined, c.req.raw);
});

app.all('/api/tags/*', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const sub = new URL(c.req.url).pathname.slice('/api'.length);
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), sub, undefined, c.req.raw);
});

app.all('/api/folders', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), '/folders', undefined, c.req.raw);
});

app.all('/api/folders/*', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const sub = new URL(c.req.url).pathname.slice('/api'.length);
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), sub, undefined, c.req.raw);
});

app.all('/api/utm-templates', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), '/utm-templates', undefined, c.req.raw);
});

app.all('/api/utm-templates/*', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const sub = new URL(c.req.url).pathname.slice('/api'.length);
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), sub, undefined, c.req.raw);
});

async function resolveConversionWorkspace(request: Request, env: BrelEnv): Promise<string | null> {
  const authHdr = request.headers.get('Authorization') ?? '';
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHdr);
  if (bearerMatch) {
    if (isCloudflareAccessEnabled(env)) {
      const cfId = await verifyCloudflareAccessJwt(request, env);
      if (!cfId) return null;
    }
    const verifiedKey = await verifyWorkspaceAgentToken(env, bearerMatch[1]!);
    return verifiedKey ? verifiedKey.workspaceSlug : null;
  }
  const verified = await requireVerifiedSession(request, env);
  if (!verified.ok) return null;
  return sanitizeWorkspaceSlug(verified.session.user.workspaceSlug);
}

app.post('/api/track/lead', async (c) => {
  const ws = await resolveConversionWorkspace(c.req.raw, c.env);
  if (!ws) return unauthorizedJson();
  return forwardToWorkspace(c.env, ws, '/track/lead', undefined, c.req.raw);
});

app.post('/api/track/sale', async (c) => {
  const ws = await resolveConversionWorkspace(c.req.raw, c.env);
  if (!ws) return unauthorizedJson();
  return forwardToWorkspace(c.env, ws, '/track/sale', undefined, c.req.raw);
});

app.get('/api/events', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const search = new URL(c.req.url).search;
  return forwardToWorkspace(c.env, ws, `/events${search}`, undefined, c.req.raw);
});

app.get('/api/sales', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const search = new URL(c.req.url).search;
  return forwardToWorkspace(c.env, ws, `/sales${search}`, undefined, c.req.raw);
});

app.get('/api/saved-views', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), '/saved-views', undefined, c.req.raw);
});

app.post('/api/saved-views', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), '/saved-views', undefined, c.req.raw);
});

app.delete('/api/saved-views/:id', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const id = encodeURIComponent(c.req.param('id'));
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), `/saved-views/${id}`, { method: 'DELETE' });
});

app.get('/api/digest/settings', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/digest/settings', { method: 'GET' });
  const data = (await res.json().catch(() => ({ ok: false }))) as Record<string, unknown>;
  return c.json({
    ...data,
    email: typeof data.email === 'string' && data.email ? data.email : auth.session.user.email,
    emailConfigured: isEmailTransportConfigured(c.env),
  }, res.status as 200);
});

app.put('/api/digest/settings', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const body = (await c.req.json().catch(() => ({}))) as { enabled?: boolean; email?: string };
  const email = (body.email ?? auth.session.user.email ?? '').trim().toLowerCase();
  const res = await forwardToWorkspace(c.env, ws, '/digest/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled: Boolean(body.enabled), email }),
  });
  const data = (await res.json().catch(() => ({ ok: false }))) as Record<string, unknown>;
  if (!res.ok) return c.json(data, res.status as 400);
  await authStoreFetch(c.env, '/auth-store/digest/sync', {
    method: 'POST',
    body: JSON.stringify({ workspaceSlug: ws, email: String(data.email ?? email), enabled: Boolean(data.enabled) }),
  });
  return c.json({
    ...data,
    email: typeof data.email === 'string' && data.email ? data.email : auth.session.user.email,
    emailConfigured: isEmailTransportConfigured(c.env),
  });
});

app.post('/api/digest/send-test', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const rl = await enforceRateLimit(c.env, `digest-test:${ws}`, 5, 60 * 60_000);
  if (rl) return rl;
  if (!isEmailTransportConfigured(c.env)) {
    return c.json(
      { ok: false, message: 'Email delivery is not set up on this server yet.' },
      400,
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as { email?: string };
  const previewRes = await forwardToWorkspace(c.env, ws, '/digest/preview', { method: 'POST' });
  const previewData = (await previewRes.json().catch(() => ({}))) as {
    email?: string;
    preview?: import('./types.js').DigestPreview;
  };
  if (!previewRes.ok || !previewData.preview) {
    return c.json({ ok: false, message: 'Could not build your weekly summary.' }, 500);
  }
  const to = (body.email || previewData.email || auth.session.user.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) {
    return c.json({ ok: false, message: 'Enter a valid email address.' }, 400);
  }
  const appHost = c.env.APP_HOST || new URL(c.req.url).host;
  const msg = buildWeeklyDigestEmail({
    preview: previewData.preview,
    workspaceName: auth.session.user.name || 'your store',
    appHost,
  });
  await sendDigestEmail(c.env, { to, ...msg, appHost });
  return c.json({ ok: true, sentTo: to, subject: msg.subject });
});

app.get('/api/analytics/summary', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), '/analytics/summary', undefined, c.req.raw);
});

app.post('/api/seed', async (c) => {
  if (isProductionEnv(c.env)) {
    return c.json({ ok: false, message: 'Sample seeding is disabled in production.' }, 403);
  }
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const host = c.req.header('X-Forwarded-Host') || c.req.header('Host') || new URL(c.req.url).host;
  const res = await forwardToWorkspace(c.env, ws, `/seed?domain=${encodeURIComponent(host)}`, { method: 'POST' });
  if (res.ok) {
    const seedData = (await res.clone().json().catch(() => ({}))) as {
      portalTokens?: Array<{ partnerId: string; token: string }>;
    };
    const links = await fetchWorkspaceLinks(c.env, ws);
    await bulkRegisterSlugs(c.env, ws, links.map((l) => l.key), false);
    if (Array.isArray(seedData.portalTokens)) {
      await Promise.all(
        seedData.portalTokens.map((pt) =>
          registerPartnerPortalToken(c.env, pt.token, ws, pt.partnerId),
        ),
      );
    }
  }
  return res;
});

app.post('/api/reset', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/reset', { method: 'POST' });
  if (res.ok) await clearWorkspaceSlugsInRegistry(c.env, ws);
  return res;
});

app.all('/api/agent-keys', async (c) => {
  const auth =
    c.req.method === 'POST'
      ? await requireStepUpSession(c.req.raw, c.env)
      : await requireAuthSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, `/agent-keys?workspace=${encodeURIComponent(ws)}`, undefined, c.req.raw);
});

app.all('/api/agent-keys/*', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const sub = new URL(c.req.url).pathname.slice('/api'.length);
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), sub, undefined, c.req.raw);
});

app.get('/api/agent-activity', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  return forwardToWorkspace(c.env, sanitizeWorkspaceSlug(auth.session.user.workspaceSlug), '/agent-activity');
});

app.post('/api/agent-activity/:id/undo', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const id = encodeURIComponent(c.req.param('id'));
  const res = await forwardToWorkspace(c.env, ws, `/agent-activity/${id}/undo`, { method: 'POST' });
  if (!res.ok) return res;
  const payload = (await res.json()) as { ok: boolean; slug?: string; slugAction?: 'claim' | 'release' | 'none' };
  if (payload.slug && payload.slugAction === 'release') await releaseSlugInRegistry(c.env, payload.slug, ws);
  else if (payload.slug && payload.slugAction === 'claim') await claimSlugInRegistry(c.env, payload.slug, ws);
  return Response.json(payload);
});

// ─── STRIPE BILLING (REAL SUBSCRIPTION CHECKOUT + PORTAL + WEBHOOK) ──────────
app.get('/api/billing/status', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/billing/status');
  if (!res.ok) return res;
  const data = (await res.json()) as Record<string, unknown>;
  return c.json({
    ...data,
    billingConfigured: Boolean(resolveStripeBillingKey(c.env)),
    sandboxMode: isStripeSandboxMode(c.env),
  });
});

app.post('/api/billing/checkout', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const billingKey = resolveStripeBillingKey(c.env);
  if (!billingKey) {
    return c.json(
      { ok: false, message: 'STRIPE_SECRET_KEY is not configured on this server for subscription billing.' },
      503,
    );
  }
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const body = (await c.req.json().catch(() => ({}))) as {
    plan?: 'pro' | 'studio';
    interval?: 'monthly' | 'yearly';
  };
  const plan = body.plan === 'studio' ? 'studio' : 'pro';
  const interval = body.interval === 'yearly' ? 'yearly' : 'monthly';
  const origin = readExternalOrigin(c.req.raw);
  const priceId =
    plan === 'studio'
      ? interval === 'yearly'
        ? c.env.STRIPE_STUDIO_PRICE_YEARLY?.trim()
        : c.env.STRIPE_STUDIO_PRICE_MONTHLY?.trim()
      : interval === 'yearly'
        ? c.env.STRIPE_PRO_PRICE_YEARLY?.trim()
        : c.env.STRIPE_PRO_PRICE_MONTHLY?.trim();

  const statusRes = await forwardToWorkspace(c.env, ws, '/billing/status');
  const statusData = (await statusRes.json().catch(() => ({}))) as {
    stripeCustomerId?: string;
    stripeSubscriptionId?: string;
  };

  try {
    const session = await createStripeBillingCheckout(resolveStripeApiBase(c.env), billingKey, {
      workspaceSlug: ws,
      userId: auth.session.user.id,
      customerEmail: auth.session.user.email,
      plan,
      interval,
      successUrl: `${origin}/?tab=billing&billing=success&session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${origin}/?tab=billing&billing=canceled`,
      priceId: priceId || undefined,
      existingCustomerId: statusData.stripeCustomerId || undefined,
      trialPeriodDays: statusData.stripeSubscriptionId ? undefined : 14,
    });
    return c.json({ ok: true, sessionId: session.id, checkoutUrl: session.url });
  } catch (err) {
    return c.json({ ok: false, message: err instanceof Error ? err.message : 'Checkout failed.' }, 502);
  }
});

app.post('/api/billing/confirm-session', async (c) => {
  const auth = await requireAuthSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const billingKey = resolveStripeBillingKey(c.env);
  if (!billingKey) return c.json({ ok: false, message: 'Billing key not configured.' }, 503);

  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const body = (await c.req.json().catch(() => ({}))) as { sessionId?: string };
  if (!body.sessionId) return c.json({ ok: false, message: 'sessionId required.' }, 400);

  try {
    const session = await retrieveStripeCheckoutSession(resolveStripeApiBase(c.env), billingKey, body.sessionId);
    const meta = (session.metadata ?? {}) as Record<string, string>;
    const metaWs = meta.brelWorkspaceSlug;
    if (metaWs && metaWs !== ws) {
      return c.json({ ok: false, message: 'Checkout session belongs to another workspace.' }, 403);
    }
    const paid =
      session.payment_status === 'paid' ||
      session.payment_status === 'no_payment_required' ||
      session.status === 'complete';
    if (!paid) {
      return c.json({ ok: false, message: 'Checkout session is not yet paid.' }, 409);
    }
    const rawPlan = (meta.brelPlan || 'pro').toLowerCase();
    const plan = rawPlan === 'studio' ? 'studio' : 'pro';
    const interval = meta.brelInterval === 'yearly' ? 'yearly' : 'monthly';
    const subStatus = session.payment_status === 'no_payment_required' ? 'trialing' : 'active';
    const customerId = typeof session.customer === 'string' ? session.customer : '';
    const subscriptionId = typeof session.subscription === 'string' ? session.subscription : '';
    const periodEnd = new Date(
      Date.now() + (subStatus === 'trialing' ? 14 : interval === 'yearly' ? 365 : 30) * 86400_000,
    ).toISOString();

    await forwardToWorkspace(c.env, ws, '/billing/subscription', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan,
        status: subStatus,
        interval,
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        currentPeriodEnd: periodEnd,
      }),
    });
    const res = await forwardToWorkspace(c.env, ws, '/billing/status');
    const data = (await res.json()) as Record<string, unknown>;
    return c.json({ ...data, billingConfigured: true, sandboxMode: isStripeSandboxMode(c.env) });
  } catch (err) {
    return c.json({ ok: false, message: err instanceof Error ? err.message : 'Could not verify session.' }, 502);
  }
});

app.post('/api/billing/portal', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const billingKey = resolveStripeBillingKey(c.env);
  if (!billingKey) return c.json({ ok: false, message: 'Billing key not configured.' }, 503);

  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const statusRes = await forwardToWorkspace(c.env, ws, '/billing/status');
  const statusData = (await statusRes.json().catch(() => ({}))) as { stripeCustomerId?: string };
  if (!statusData.stripeCustomerId) {
    return c.json({ ok: false, message: 'No Stripe billing customer found yet.' }, 404);
  }

  try {
    const portal = await createStripeBillingPortal(
      resolveStripeApiBase(c.env),
      billingKey,
      statusData.stripeCustomerId,
      `${readExternalOrigin(c.req.raw)}/?tab=billing`,
    );
    return c.json({ ok: true, portalUrl: portal.url });
  } catch (err) {
    return c.json({ ok: false, message: err instanceof Error ? err.message : 'Billing portal failed.' }, 502);
  }
});

app.post('/webhooks/stripe-billing', async (c) => {
  const secret =
    c.env.STRIPE_BILLING_WEBHOOK_SECRET?.trim() || c.env.STRIPE_WEBHOOK_SECRET?.trim() || '';
  if (!secret) {
    return c.json({ ok: false, message: 'STRIPE_BILLING_WEBHOOK_SECRET not configured.' }, 503);
  }
  const rawBody = await c.req.raw.text();
  const sig = c.req.header('Stripe-Signature') ?? null;
  const verified = await verifyStripeSignature(rawBody, sig, secret);
  if (!verified.ok) {
    return c.json({ ok: false, message: verified.reason || 'Invalid Stripe signature.' }, 401);
  }

  let event: { type?: string; data?: { object?: Record<string, unknown> } };
  try {
    event = JSON.parse(rawBody) as typeof event;
  } catch {
    return c.json({ ok: false, message: 'Invalid JSON.' }, 400);
  }
  const obj = event.data?.object ?? {};
  const meta = (obj.metadata ?? {}) as Record<string, string>;
  const metaWs = meta.brelWorkspaceSlug;
  const ws = metaWs ? sanitizeWorkspaceSlug(metaWs) : '';
  if (!ws) return c.json({ ok: true, ignored: true });

  const metaPlan = (meta.brelPlan || 'pro').toLowerCase() === 'studio' ? 'studio' : 'pro';
  const metaInterval = meta.brelInterval === 'yearly' ? 'yearly' : 'monthly';

  if (event.type === 'checkout.session.completed') {
    const isTrial = obj.payment_status === 'no_payment_required';
    await forwardToWorkspace(c.env, ws, '/billing/subscription', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan: metaPlan,
        status: isTrial ? 'trialing' : 'active',
        interval: metaInterval,
        stripeCustomerId: typeof obj.customer === 'string' ? obj.customer : '',
        stripeSubscriptionId: typeof obj.subscription === 'string' ? obj.subscription : '',
        currentPeriodEnd: new Date(
          Date.now() + (isTrial ? 14 : metaInterval === 'yearly' ? 365 : 30) * 86400_000,
        ).toISOString(),
      }),
    });
  } else if (event.type === 'customer.subscription.deleted' || event.type === 'customer.subscription.updated') {
    const status = typeof obj.status === 'string' ? obj.status : 'active';
    const isInactive =
      event.type === 'customer.subscription.deleted' ||
      status === 'canceled' ||
      status === 'unpaid' ||
      status === 'incomplete_expired';
    await forwardToWorkspace(c.env, ws, '/billing/subscription', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        plan: isInactive ? 'free' : metaPlan,
        status: isInactive ? 'canceled' : status,
        interval: metaInterval,
        stripeCustomerId: typeof obj.customer === 'string' ? obj.customer : '',
        stripeSubscriptionId: typeof obj.id === 'string' ? obj.id : '',
      }),
    });
  }

  return c.json({ ok: true });
});

// ─── REAL STRIPE REST API INTEGRATION & CONVERSION LEDGER ─────────────────────
function enrichStripeConfig(origin: string, config: StripeIntegrationConfig): StripeIntegrationConfig {
  return {
    ...config,
    webhookUrl: `${origin}/webhooks/stripe/${encodeURIComponent(config.webhookToken)}`,
    scriptUrl: `${origin}/s/analytics.js`,
    ...(config.sitePixelToken
      ? { sitePixelUrl: `${origin}/api/pixel/site/${encodeURIComponent(config.sitePixelToken)}` }
      : {}),
  };
}

app.get('/api/integrations/stripe', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/stripe');
  if (!res.ok) return res;
  const payload = (await res.json()) as { ok: boolean; config: StripeIntegrationConfig };
  await Promise.all([
    registerWebhookToken(c.env, payload.config.webhookToken, ws),
    payload.config.sitePixelToken ? registerWebhookToken(c.env, payload.config.sitePixelToken, ws) : Promise.resolve(),
  ]);
  return c.json({ ok: true, config: enrichStripeConfig(readExternalOrigin(c.req.raw), payload.config) });
});

app.put('/api/integrations/stripe', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/stripe', undefined, c.req.raw);
  if (!res.ok) return res;
  const payload = (await res.json()) as { ok: boolean; config: StripeIntegrationConfig };
  await Promise.all([
    registerWebhookToken(c.env, payload.config.webhookToken, ws),
    payload.config.sitePixelToken ? registerWebhookToken(c.env, payload.config.sitePixelToken, ws) : Promise.resolve(),
  ]);
  return c.json({ ok: true, config: enrichStripeConfig(readExternalOrigin(c.req.raw), payload.config) });
});

app.post('/api/integrations/stripe/connect', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const body = (await c.req.json().catch(() => ({}))) as {
    apiKey?: string;
    registerWebhook?: boolean;
    webhookSecret?: string;
  };
  const apiKey = String(body.apiKey ?? '').trim();
  if (!apiKey || (!apiKey.startsWith('sk_') && !apiKey.startsWith('rk_'))) {
    return c.json({ ok: false, message: 'Provide a valid Stripe secret or restricted key (sk_test_ / sk_live_ / rk_).' }, 400);
  }

  const baseUrl = resolveStripeApiBase(c.env);
  try {
    const account = await verifyStripeAccount(baseUrl, apiKey);
    const cfgRes = await forwardToWorkspace(c.env, ws, '/integrations/stripe');
    const cfgPayload = (await cfgRes.json()) as { config: StripeIntegrationConfig };
    const webhookToken = cfgPayload.config.webhookToken;
    await registerWebhookToken(c.env, webhookToken, ws);
    const origin = readExternalOrigin(c.req.raw);
    const webhookUrl = `${origin}/webhooks/stripe/${encodeURIComponent(webhookToken)}`;

    let webhookEndpointId = '';
    let webhookSecret = body.webhookSecret?.trim() || '';
    if (body.registerWebhook !== false) {
      try {
        const ep = await createStripeWebhookEndpoint(baseUrl, apiKey, webhookUrl);
        webhookEndpointId = ep.id;
        if (ep.secret) webhookSecret = ep.secret;
      } catch {
        // Restricted keys without webhook_endpoints write scope still save the account connection.
      }
    }

    const saveRes = await forwardToWorkspace(c.env, ws, '/integrations/stripe/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        apiKey,
        accountId: account.id,
        accountName: account.businessName,
        livemode: account.livemode,
        webhookEndpointId,
        ...(webhookSecret ? { webhookSecret } : {}),
      }),
    });
    const saved = (await saveRes.json()) as { config: StripeIntegrationConfig };
    if (saved.config.sitePixelToken) {
      await registerWebhookToken(c.env, saved.config.sitePixelToken, ws);
    }
    return c.json({ ok: true, config: enrichStripeConfig(origin, saved.config) });
  } catch (err) {
    return c.json({ ok: false, message: err instanceof Error ? err.message : 'Stripe verification failed.' }, 400);
  }
});

app.post('/api/integrations/stripe/sync', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const keyRes = await forwardToWorkspace(c.env, ws, '/integrations/stripe/secret-key');
  if (!keyRes.ok) {
    return c.json({ ok: false, message: 'Connect a Stripe API key first before syncing.' }, 400);
  }
  const { apiKey } = (await keyRes.json()) as { apiKey: string };
  const baseUrl = resolveStripeApiBase(c.env);
  try {
    const [sessions, invoices] = await Promise.all([
      listStripeCheckoutSessions(baseUrl, apiKey, 25),
      listStripePaidInvoices(baseUrl, apiKey, 25),
    ]);
    return forwardToWorkspace(c.env, ws, '/integrations/stripe/ingest-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessions, invoices }),
    });
  } catch (err) {
    return c.json({ ok: false, message: err instanceof Error ? err.message : 'Stripe sync failed.' }, 502);
  }
});

app.delete('/api/integrations/stripe', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/stripe', { method: 'DELETE' });
  const data = (await res.json()) as { config: StripeIntegrationConfig };
  return c.json({ ok: true, config: enrichStripeConfig(readExternalOrigin(c.req.raw), data.config) });
});

app.post('/api/integrations/stripe/rotate-url', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/stripe/rotate-url', { method: 'POST' });
  if (!res.ok) return res;
  const payload = (await res.json()) as {
    oldToken?: string;
    newToken: string;
    config: StripeIntegrationConfig;
  };
  if (payload.oldToken) await unregisterWebhookToken(c.env, payload.oldToken, ws);
  await registerWebhookToken(c.env, payload.newToken, ws);
  return c.json({ ok: true, config: enrichStripeConfig(readExternalOrigin(c.req.raw), payload.config) });
});

app.get('/api/integrations/stripe/conversions', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  return forwardToWorkspace(
    c.env,
    sanitizeWorkspaceSlug(auth.session.user.workspaceSlug),
    '/integrations/stripe/conversions',
  );
});

function extractTagAttributeUrls(
  sample: string,
  lower: string,
  tagName: string,
  attrName: string,
  baseUrl: string,
): URL[] {
  const urls: URL[] = [];
  const openToken = `<${tagName}`;
  const attrLower = attrName.toLowerCase();
  let pos = 0;

  while (pos < lower.length) {
    const start = lower.indexOf(openToken, pos);
    if (start === -1) break;
    const afterTag = lower[start + openToken.length] ?? '';
    if (afterTag !== '' && !/[\s>/]/.test(afterTag)) {
      pos = start + openToken.length;
      continue;
    }
    const end = sample.indexOf('>', start + openToken.length);
    if (end === -1) break;
    const attrs = sample.slice(start + openToken.length, end);
    const attrsLower = attrs.toLowerCase();

    let attrPos = 0;
    while (attrPos < attrsLower.length) {
      const idx = attrsLower.indexOf(attrLower, attrPos);
      if (idx === -1) break;
      const before = idx > 0 ? attrsLower[idx - 1]! : ' ';
      if (/[a-z0-9_-]/.test(before)) {
        attrPos = idx + attrLower.length;
        continue;
      }
      let cursor = idx + attrLower.length;
      while (cursor < attrs.length && /\s/.test(attrs[cursor]!)) cursor += 1;
      if (attrs[cursor] !== '=') {
        attrPos = cursor;
        continue;
      }
      cursor += 1;
      while (cursor < attrs.length && /\s/.test(attrs[cursor]!)) cursor += 1;
      let rawVal = '';
      const quote = attrs[cursor];
      if (quote === '"' || quote === "'") {
        const closeQuote = attrs.indexOf(quote, cursor + 1);
        rawVal = closeQuote === -1 ? attrs.slice(cursor + 1) : attrs.slice(cursor + 1, closeQuote);
        attrPos = closeQuote === -1 ? attrs.length : closeQuote + 1;
      } else {
        let stop = cursor;
        while (stop < attrs.length && !/[\s>]/.test(attrs[stop]!)) stop += 1;
        rawVal = attrs.slice(cursor, stop);
        attrPos = stop;
      }
      const trimmed = rawVal.trim();
      if (!trimmed) continue;
      try {
        urls.push(new URL(trimmed, baseUrl));
      } catch {
        // Ignore malformed attribute URLs
      }
    }
    pos = end + 1;
  }

  return urls;
}

function scanHtmlForTrackScript(
  html: string,
  baseUrl: string,
): { found: boolean; scriptSrc: string | null; hasShopify: boolean; hasStripeLinks: boolean } {
  const sample = html.slice(0, 262_144);
  const lower = sample.toLowerCase();
  let found = false;
  let scriptSrc: string | null = null;
  let hasShopify = lower.includes('shopify.theme') || lower.includes('shopify-checkout');
  let hasStripeLinks = lower.includes('<stripe-pricing-table');

  for (const u of extractTagAttributeUrls(sample, lower, 'script', 'src', baseUrl)) {
    if (!found && (u.pathname === '/track.js' || u.pathname === '/s/analytics.js')) {
      found = true;
      scriptSrc = u.toString();
    }
    if (u.hostname === 'cdn.shopify.com') {
      hasShopify = true;
    }
  }

  for (const u of extractTagAttributeUrls(sample, lower, 'a', 'href', baseUrl)) {
    if (
      u.hostname === 'buy.stripe.com' ||
      u.hostname.endsWith('.buy.stripe.com') ||
      u.hostname === 'checkout.stripe.com'
    ) {
      hasStripeLinks = true;
      break;
    }
  }

  return { found, scriptSrc, hasShopify, hasStripeLinks };
}

app.post('/api/integrations/verify-script', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;

  const limited = await enforceRateLimit(c.env, `verify-script:${auth.session.user.id}`, 15, 60_000);
  if (limited) return limited;

  const body = (await c.req.json().catch(() => ({}))) as { url?: unknown };
  const rawInput = typeof body.url === 'string' ? body.url.trim() : '';
  if (!rawInput) {
    return c.json({ ok: false, code: 'INVALID_URL', message: 'Enter a website URL to check.' }, 400);
  }
  const candidate = /^https?:\/\//i.test(rawInput) ? rawInput : `https://${rawInput}`;
  if (!isSafeHttpUrl(candidate)) {
    return c.json({ ok: false, code: 'INVALID_URL', message: 'Provide a valid http(s) URL.' }, 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return c.json({ ok: false, code: 'INVALID_URL', message: 'Invalid website URL.' }, 400);
  }
  if (isPrivateOrLoopbackHost(parsed.hostname)) {
    return c.json(
      { ok: false, code: 'BLOCKED_HOST', message: 'Private or loopback hosts cannot be verified.' },
      400,
    );
  }

  let currentUrl = parsed;
  try {
    let res: Response | null = null;
    for (let hop = 0; hop <= 3; hop += 1) {
      if (!isSafeHttpUrl(currentUrl.toString()) || isPrivateOrLoopbackHost(currentUrl.hostname)) {
        return c.json(
          { ok: false, code: 'BLOCKED_HOST', message: 'Redirect to a private or unsafe host is blocked.' },
          400,
        );
      }
      res = await fetch(currentUrl.toString(), {
        headers: {
          'User-Agent': 'BrelBot/1.0 (+https://getbrel.com)',
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'manual',
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('Location');
        if (!location) break;
        const nextUrl = new URL(location, currentUrl);
        if (!isSafeHttpUrl(nextUrl.toString()) || isPrivateOrLoopbackHost(nextUrl.hostname)) {
          return c.json(
            { ok: false, code: 'BLOCKED_HOST', message: 'Redirect to a private or unsafe host is blocked.' },
            400,
          );
        }
        if (hop === 3) {
          res = null;
          break;
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }

    if (!res || !res.ok) {
      const code = res?.status ?? 0;
      return c.json({
        ok: true,
        found: false,
        scriptSrc: null,
        detectedPlatform: 'generic',
        statusCode: code,
        checkedUrl: currentUrl.toString(),
        message:
          code > 0
            ? `We got HTTP ${code} from ${currentUrl.hostname}. Make sure the page is publicly accessible (no password page) and try again.`
            : `We could not follow redirects for ${parsed.hostname}. Double-check the URL and try again.`,
      });
    }

    const html = await res.text();
    const scan = scanHtmlForTrackScript(html, currentUrl.toString());
    const detectedPlatform: 'shopify' | 'stripe' | 'generic' = scan.hasShopify
      ? 'shopify'
      : scan.hasStripeLinks
        ? 'stripe'
        : 'generic';

    return c.json({
      ok: true,
      found: scan.found,
      scriptSrc: scan.scriptSrc,
      detectedPlatform,
      statusCode: res.status,
      checkedUrl: currentUrl.toString(),
      message: scan.found
        ? `Found Brel tracking script on ${currentUrl.hostname}${detectedPlatform !== 'generic' ? ` (${detectedPlatform === 'shopify' ? 'Shopify' : 'Stripe'} detected)` : ''}. You're ready to track clicks across pages.`
        : `We checked ${currentUrl.hostname} but didn't find track.js in the page HTML yet. Paste the 1-line snippet inside <head>, publish your site, and check again.`,
    });
  } catch {
    return c.json({
      ok: true,
      found: false,
      scriptSrc: null,
      detectedPlatform: 'generic',
      statusCode: 0,
      checkedUrl: currentUrl.toString(),
      message: `We couldn't reach ${parsed.hostname}. Double-check the URL and make sure the site is live.`,
    });
  }
});

const serveAnalyticsScript = (request: Request) => {
  const body = buildAnalyticsScript(readExternalOrigin(request));
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};

app.get('/s/analytics.js', (c) => serveAnalyticsScript(c.req.raw));
app.get('/track.js', (c) => serveAnalyticsScript(c.req.raw));

app.post('/webhooks/stripe/:token', async (c) => {
  const token = c.req.param('token').trim();
  const ws = await lookupWebhookWorkspace(c.env, token);
  if (!ws) {
    return c.json({ ok: false, code: 'NOT_FOUND', message: 'Unknown Stripe webhook endpoint.' }, 404);
  }
  const rawBytes = await c.req.raw.arrayBuffer();
  const headers = new Headers();
  const sig = c.req.header('Stripe-Signature');
  if (sig) headers.set('Stripe-Signature', sig);
  headers.set('Content-Type', c.req.header('Content-Type') || 'application/json');

  const res = await forwardToWorkspace(c.env, ws, '/webhooks/stripe', {
    method: 'POST',
    headers,
    body: rawBytes,
  });
  if (res.ok) {
    const data = (await res.clone().json().catch(() => ({}))) as { saleRecordId?: string };
    if (data.saleRecordId) {
      const task = dispatchAdFeedbackForSale(c.env, ws, data.saleRecordId);
      try {
        c.executionCtx.waitUntil(task);
      } catch {
        void task.catch(() => {});
      }
    }
  }
  applySecurityHeaders(res.headers);
  res.headers.set('Cache-Control', 'no-store');
  return res;
});

// ─── REAL SHOPIFY OAUTH 2.0, GRAPHQL ADMIN API & WEBHOOKS ─────────────────────
function enrichShopifyConfig(origin: string, config: ShopifyIntegrationConfig): ShopifyIntegrationConfig {
  return {
    ...config,
    webhookUrl: `${origin}/webhooks/shopify/${encodeURIComponent(config.webhookToken)}`,
    pixelUrl: `${origin}/api/pixel/shopify/${encodeURIComponent(config.pixelToken)}`,
    customPixelCode: buildShopifyCustomPixelScript({
      origin,
      pixelToken: config.pixelToken,
      cookieDays: config.cookieDays,
    }),
  };
}

function withPixelCors(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type');
  headers.set('Cache-Control', 'no-store');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

app.get('/api/integrations/shopify', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/shopify');
  if (!res.ok) return res;
  const payload = (await res.json()) as { config: ShopifyIntegrationConfig };
  await Promise.all([
    registerWebhookToken(c.env, payload.config.webhookToken, ws),
    registerWebhookToken(c.env, payload.config.pixelToken, ws),
  ]);
  return c.json({ ok: true, config: enrichShopifyConfig(readExternalOrigin(c.req.raw), payload.config) });
});

app.put('/api/integrations/shopify', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/shopify', undefined, c.req.raw);
  if (!res.ok) return res;
  const payload = (await res.json()) as { config: ShopifyIntegrationConfig };
  await Promise.all([
    registerWebhookToken(c.env, payload.config.webhookToken, ws),
    registerWebhookToken(c.env, payload.config.pixelToken, ws),
  ]);
  return c.json({ ok: true, config: enrichShopifyConfig(readExternalOrigin(c.req.raw), payload.config) });
});

function logShopifyDevError(
  stage: string,
  details: {
    workspace?: string;
    shopDomain?: string;
    detail: string;
    webhookErrors?: string[];
    webPixelMissing?: boolean;
  },
): string {
  const ref = `SHP-${randomBase64Url(6).replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'ERR001'}`;
  console.error(
    JSON.stringify({
      level: 'error',
      component: 'shopify_integration',
      ref,
      stage,
      workspace: details.workspace || '',
      shopDomain: details.shopDomain || '',
      detail: details.detail,
      webhookErrors: details.webhookErrors,
      webPixelMissing: details.webPixelMissing,
      ts: new Date().toISOString(),
    }),
  );
  return ref;
}

app.get('/api/integrations/shopify/oauth/start', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  if (!isShopifyOAuthConfigured(c.env)) {
    const ref = logShopifyDevError('oauth_start_unconfigured', {
      workspace: ws,
      detail: 'Missing SHOPIFY_API_KEY/SHOPIFY_API_SECRET credentials on server.',
    });
    return c.redirect(
      `/?tab=conversions&shopify_error=${encodeURIComponent('Shopify connections are temporarily unavailable. Please try again shortly or contact support.')}&shopify_ref=${encodeURIComponent(ref)}`,
    );
  }
  const secret = readSigningSecret(c.env);
  if (!secret) {
    const ref = logShopifyDevError('oauth_start_no_signing_secret', {
      workspace: ws,
      detail: 'Signing secret missing.',
    });
    return c.json({ ok: false, message: 'Shopify connections are temporarily unavailable.', ref }, 503);
  }

  const allowSandbox = isShopifySandboxEnabled(c.env);
  const rawShopInput = c.req.query('shop') ?? '';
  const shopDomain = validateShopDomain(rawShopInput, allowSandbox);
  if (!shopDomain) {
    const ref = logShopifyDevError('oauth_start_invalid_shop', {
      workspace: ws,
      shopDomain: rawShopInput.slice(0, 120),
      detail: 'Invalid Shopify domain entered.',
    });
    return c.redirect(
      `/?tab=conversions&shopify_error=${encodeURIComponent('Enter your Shopify store address ending in .myshopify.com (for example, your-store.myshopify.com).')}&shopify_ref=${encodeURIComponent(ref)}`,
    );
  }
  const state = randomBase64Url(24);
  const origin = readExternalOrigin(c.req.raw);
  const redirectUri = `${origin}/api/integrations/shopify/oauth/callback`;
  const { clientId } = getShopifyOAuthCreds(c.env);

  await authStoreFetch(c.env, '/auth-store/challenges', {
    method: 'POST',
    body: JSON.stringify({
      id: state,
      kind: 'shopify_oauth',
      userId: auth.session.user.id,
      ttlSeconds: 600,
      payload: { workspaceSlug: ws, shopDomain, redirectUri },
    }),
  });

  const authUrl = buildShopifyOAuthAuthorizeUrl({
    publicBase: resolveShopifyPublicBase(c.env, shopDomain),
    clientId,
    scopes: 'read_orders,read_customers,write_pixels,read_customer_events',
    redirectUri,
    state,
  });

  const cookieVal = await signStateCookie(secret, state);
  return new Response(null, {
    status: 302,
    headers: {
      Location: authUrl,
      'Set-Cookie': buildCookieHeader(SHOPIFY_STATE_COOKIE, cookieVal, 600, isHttpsRequest(c.req.raw)),
      'Cache-Control': 'no-store',
    },
  });
});

app.get('/api/integrations/shopify/oauth/callback', async (c) => {
  const clearCookie = buildCookieHeader(SHOPIFY_STATE_COOKIE, '', 0, isHttpsRequest(c.req.raw));
  const fail = (
    userMessage: string,
    stage: string,
    devDetail: string,
    meta?: { workspace?: string; shopDomain?: string },
  ) => {
    const ref = logShopifyDevError(stage, {
      workspace: meta?.workspace,
      shopDomain: meta?.shopDomain,
      detail: devDetail,
    });
    return new Response(null, {
      status: 302,
      headers: {
        Location: `/?tab=conversions&shopify_error=${encodeURIComponent(userMessage)}&shopify_ref=${encodeURIComponent(ref)}`,
        'Set-Cookie': clearCookie,
        'Cache-Control': 'no-store',
      },
    });
  };

  const secret = readSigningSecret(c.env);
  if (!secret) {
    return fail(
      'Shopify connections are temporarily unavailable. Please try again shortly or contact support.',
      'oauth_callback_no_signing_secret',
      'Signing secret missing.',
    );
  }

  const url = new URL(c.req.url);
  const code = url.searchParams.get('code') ?? '';
  const state = url.searchParams.get('state') ?? '';
  const rawShop = url.searchParams.get('shop') ?? '';
  const allowSandbox = isShopifySandboxEnabled(c.env);
  const shopDomain = validateShopDomain(rawShop, allowSandbox);

  if (!code || !state || !shopDomain) {
    return fail(
      'Your Shopify sign-in expired or was cancelled. Click Connect Shopify to try again.',
      'oauth_callback_invalid_params',
      `Invalid callback params (hasCode=${Boolean(code)}, hasState=${Boolean(state)}, shopValid=${Boolean(shopDomain)}).`,
      { shopDomain: rawShop.slice(0, 120) },
    );
  }

  const cookies = parseCookies(c.req.header('Cookie') ?? null);
  const stateCookieOk = await verifyStateCookie(secret, cookies[SHOPIFY_STATE_COOKIE], state);
  if (!stateCookieOk) {
    return fail(
      'Your Shopify sign-in expired or was cancelled. Click Connect Shopify to try again.',
      'oauth_callback_state_mismatch',
      'Shopify state cookie mismatch.',
      { shopDomain },
    );
  }

  const { clientId, clientSecret } = getShopifyOAuthCreds(c.env);
  const hmacOk = await verifyShopifyOAuthHmac(url.searchParams, clientSecret);
  if (!hmacOk) {
    return fail(
      "We couldn't verify the response from Shopify. Please try connecting your store again.",
      'oauth_callback_hmac_failed',
      'Shopify HMAC verification failed.',
      { shopDomain },
    );
  }

  const chRes = await authStoreFetch(c.env, '/auth-store/challenges/consume', {
    method: 'POST',
    body: JSON.stringify({ id: state, kind: 'shopify_oauth' }),
  });
  if (!chRes.ok) {
    return fail(
      'Your Shopify sign-in expired or was cancelled. Click Connect Shopify to try again.',
      'oauth_callback_challenge_expired',
      'Shopify OAuth challenge expired or already used.',
      { shopDomain },
    );
  }

  const chData = (await chRes.json()) as {
    payload?: { workspaceSlug?: string; shopDomain?: string };
  };
  const ws = sanitizeWorkspaceSlug(chData.payload?.workspaceSlug ?? '');
  if (!ws || chData.payload?.shopDomain !== shopDomain) {
    return fail(
      "We couldn't verify the response from Shopify. Please try connecting your store again.",
      'oauth_callback_shop_mismatch',
      `Store domain mismatch (expected=${chData.payload?.shopDomain ?? ''}, got=${shopDomain}).`,
      { workspace: ws, shopDomain },
    );
  }

  try {
    const apiBase = resolveShopifyApiBase(c.env, shopDomain);
    const { accessToken, refreshToken, expiresAt, refreshTokenExpiresAt } =
      await exchangeShopifyAccessToken(apiBase, {
        clientId,
        clientSecret,
        code,
      });
    const shopInfo = await fetchShopifyShopInfo(apiBase, accessToken);
    const cfgRes = await forwardToWorkspace(c.env, ws, '/integrations/shopify');
    const cfgPayload = (await cfgRes.json()) as { config: ShopifyIntegrationConfig };
    await Promise.all([
      registerWebhookToken(c.env, cfgPayload.config.webhookToken, ws),
      registerWebhookToken(c.env, cfgPayload.config.pixelToken, ws),
    ]);
    const origin = readExternalOrigin(c.req.raw);
    const callbackUrl = `${origin}/webhooks/shopify/${encodeURIComponent(cfgPayload.config.webhookToken)}`;
    const pixelUrl = `${origin}/api/pixel/shopify/${encodeURIComponent(cfgPayload.config.pixelToken)}`;
    const { registered: registeredWebhooks, errors: webhookErrors } =
      await registerShopifyWebhooks(apiBase, accessToken, callbackUrl);
    const webPixelId = await registerShopifyWebPixel(apiBase, accessToken, {
      pixelUrl,
      cookieDays: cfgPayload.config.cookieDays,
      existingWebPixelId: cfgPayload.config.webPixelId,
    });

    await forwardToWorkspace(c.env, ws, '/integrations/shopify/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopDomain,
        shopName: shopInfo.name,
        accessToken,
        refreshToken,
        accessTokenExpiresAt: expiresAt,
        refreshTokenExpiresAt,
        webhookSecret: clientSecret,
        registeredWebhooks,
        webhookErrors,
        webPixelId: webPixelId ?? undefined,
      }),
    });

    if (!webPixelId || webhookErrors.length > 0) {
      logShopifyDevError('oauth_callback_partial_setup', {
        workspace: ws,
        shopDomain,
        detail: 'Store connected with incomplete automatic tracking setup.',
        webhookErrors,
        webPixelMissing: !webPixelId,
      });
    }

    return new Response(null, {
      status: 302,
      headers: {
        Location: '/?tab=conversions&shopify=connected',
        'Set-Cookie': clearCookie,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return fail(
      "We couldn't finish connecting your Shopify store. Please try again, or check the Shopify troubleshooting guide.",
      'oauth_callback_exception',
      err instanceof Error ? err.message : String(err),
      { workspace: ws, shopDomain },
    );
  }
});

app.post('/api/integrations/shopify/connect', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const body = (await c.req.json().catch(() => ({}))) as {
    shopDomain?: string;
    accessToken?: string;
    webhookSecret?: string;
    registerWebhooks?: boolean;
  };
  const shopDomain = validateShopDomain(body.shopDomain ?? '', isShopifySandboxEnabled(c.env));
  const accessToken = String(body.accessToken ?? '').trim();
  if (!shopDomain) {
    return c.json({ ok: false, message: 'Enter a valid Shopify domain (e.g. your-store.myshopify.com).' }, 400);
  }
  if (!accessToken) {
    return c.json({ ok: false, message: 'Enter a Shopify Admin API access token (shpat_…).' }, 400);
  }

  try {
    const apiBase = resolveShopifyApiBase(c.env, shopDomain);
    const shopInfo = await fetchShopifyShopInfo(apiBase, accessToken);
    const cfgRes = await forwardToWorkspace(c.env, ws, '/integrations/shopify');
    const cfgPayload = (await cfgRes.json()) as { config: ShopifyIntegrationConfig };
    await Promise.all([
      registerWebhookToken(c.env, cfgPayload.config.webhookToken, ws),
      registerWebhookToken(c.env, cfgPayload.config.pixelToken, ws),
    ]);
    const origin = readExternalOrigin(c.req.raw);
    const callbackUrl = `${origin}/webhooks/shopify/${encodeURIComponent(cfgPayload.config.webhookToken)}`;
    const pixelUrl = `${origin}/api/pixel/shopify/${encodeURIComponent(cfgPayload.config.pixelToken)}`;
    const webhookResult =
      body.registerWebhooks !== false
        ? await registerShopifyWebhooks(apiBase, accessToken, callbackUrl)
        : { registered: [], errors: [] };
    const webPixelId =
      body.registerWebhooks !== false
        ? await registerShopifyWebPixel(apiBase, accessToken, {
            pixelUrl,
            cookieDays: cfgPayload.config.cookieDays,
            existingWebPixelId: cfgPayload.config.webPixelId,
          })
        : null;

    const saveRes = await forwardToWorkspace(c.env, ws, '/integrations/shopify/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopDomain,
        shopName: shopInfo.name,
        accessToken,
        clearRefreshToken: true,
        webhookSecret: body.webhookSecret?.trim() || getShopifyOAuthCreds(c.env).clientSecret || undefined,
        registeredWebhooks: webhookResult.registered,
        webhookErrors: webhookResult.errors,
        webPixelId: webPixelId ?? undefined,
      }),
    });
    const saved = (await saveRes.json()) as { config: ShopifyIntegrationConfig };
    return c.json({ ok: true, config: enrichShopifyConfig(origin, saved.config) });
  } catch (err) {
    return c.json({ ok: false, message: err instanceof Error ? err.message : 'Shopify verification failed.' }, 400);
  }
});

app.post('/api/integrations/shopify/sync', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const tokenRes = await forwardToWorkspace(c.env, ws, '/integrations/shopify/secret-token');
  if (!tokenRes.ok) {
    return c.json({ ok: false, message: 'Connect a Shopify store first before syncing.' }, 400);
  }
  const {
    accessToken: initialAccessToken,
    refreshToken,
    accessTokenExpiresAt,
    shopDomain,
  } = (await tokenRes.json()) as {
    accessToken: string;
    refreshToken?: string;
    accessTokenExpiresAt?: number;
    shopDomain: string;
  };
  const apiBase = resolveShopifyApiBase(c.env, shopDomain);
  let activeAccessToken = initialAccessToken;
  let refreshedThisRequest = false;

  const tryRefreshToken = async (): Promise<boolean> => {
    if (!refreshToken || refreshedThisRequest) return false;
    const { clientId, clientSecret } = getShopifyOAuthCreds(c.env);
    if (!clientId || !clientSecret) return false;
    refreshedThisRequest = true;
    const rotated = await refreshShopifyAccessToken(apiBase, {
      clientId,
      clientSecret,
      refreshToken,
    });
    activeAccessToken = rotated.accessToken;
    await forwardToWorkspace(c.env, ws, '/integrations/shopify/credentials', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accessToken: rotated.accessToken,
        refreshToken: rotated.refreshToken ?? refreshToken,
        accessTokenExpiresAt: rotated.expiresAt,
        refreshTokenExpiresAt: rotated.refreshTokenExpiresAt,
      }),
    });
    return true;
  };

  try {
    if (refreshToken && accessTokenExpiresAt && Date.now() >= accessTokenExpiresAt - 120_000) {
      await tryRefreshToken();
    }
    let orders: Array<Record<string, unknown>>;
    try {
      orders = await fetchRecentShopifyOrders(apiBase, activeAccessToken, 25);
    } catch (fetchErr) {
      const msg = fetchErr instanceof Error ? fetchErr.message : '';
      if (refreshToken && !refreshedThisRequest && /\b401\b|unauthorized/i.test(msg)) {
        const refreshed = await tryRefreshToken();
        if (!refreshed) throw fetchErr;
        orders = await fetchRecentShopifyOrders(apiBase, activeAccessToken, 25);
      } else {
        throw fetchErr;
      }
    }
    return forwardToWorkspace(c.env, ws, '/integrations/shopify/ingest-sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orders }),
    });
  } catch (err) {
    const ref = logShopifyDevError('sync_orders', {
      workspace: ws,
      shopDomain,
      detail: err instanceof Error ? err.message : String(err),
    });
    return c.json(
      {
        ok: false,
        message: "We couldn't check for new Shopify orders right now. Try reconnecting your store or check the troubleshooting guide.",
        ref,
      },
      502,
    );
  }
});

app.delete('/api/integrations/shopify', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/shopify', { method: 'DELETE' });
  const data = (await res.json()) as { config: ShopifyIntegrationConfig };
  return c.json({ ok: true, config: enrichShopifyConfig(readExternalOrigin(c.req.raw), data.config) });
});

app.post('/api/integrations/shopify/rotate-url', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/shopify/rotate-url', { method: 'POST' });
  if (!res.ok) return res;
  const payload = (await res.json()) as {
    oldWebhookToken?: string;
    oldPixelToken?: string;
    config: ShopifyIntegrationConfig;
  };
  await Promise.all([
    payload.oldWebhookToken ? unregisterWebhookToken(c.env, payload.oldWebhookToken, ws) : Promise.resolve(),
    payload.oldPixelToken ? unregisterWebhookToken(c.env, payload.oldPixelToken, ws) : Promise.resolve(),
    registerWebhookToken(c.env, payload.config.webhookToken, ws),
    registerWebhookToken(c.env, payload.config.pixelToken, ws),
  ]);
  return c.json({ ok: true, config: enrichShopifyConfig(readExternalOrigin(c.req.raw), payload.config) });
});

app.options('/api/pixel/site/:token', () => {
  return withPixelCors(new Response(null, { status: 204 }));
});

app.post('/api/pixel/site/:token', async (c) => {
  const token = c.req.param('token').trim();
  const ws = await lookupWebhookWorkspace(c.env, token);
  if (!ws) {
    return withPixelCors(c.json({ ok: false, code: 'NOT_FOUND', message: 'Unknown site pixel endpoint.' }, 404));
  }
  const rawBytes = await c.req.raw.arrayBuffer();
  if (rawBytes.byteLength > 16_384) {
    return withPixelCors(c.json({ ok: false, code: 'PAYLOAD_TOO_LARGE', message: 'Payload exceeds 16KB limit.' }, 413));
  }
  const cfHeaders = copyCfHeaders(c.req.raw);
  const pixelHeaders = new Headers({ 'Content-Type': 'application/json' });
  for (const h of ['X-CF-Colo', 'X-CF-Country', 'X-CF-Region', 'X-CF-City', 'X-CF-Continent', 'User-Agent', 'Referer']) {
    const val = cfHeaders.get(h) ?? (h === 'Referer' ? c.req.header('Referer') : null);
    if (val) pixelHeaders.set(h, val);
  }
  const res = await forwardToWorkspace(c.env, ws, '/pixel/site', {
    method: 'POST',
    headers: pixelHeaders,
    body: rawBytes,
  });
  return withPixelCors(res);
});

app.options('/api/pixel/shopify/:token', () => {
  return withPixelCors(new Response(null, { status: 204 }));
});

app.post('/api/pixel/shopify/:token', async (c) => {
  const token = c.req.param('token').trim();
  const ws = await lookupWebhookWorkspace(c.env, token);
  if (!ws) {
    return withPixelCors(c.json({ ok: false, code: 'NOT_FOUND', message: 'Unknown Shopify pixel endpoint.' }, 404));
  }
  const rawBytes = await c.req.raw.arrayBuffer();
  const cfHeaders = copyCfHeaders(c.req.raw);
  const pixelHeaders = new Headers({ 'Content-Type': 'application/json' });
  for (const h of ['X-CF-Colo', 'X-CF-Country', 'X-CF-Region', 'X-CF-City', 'X-CF-Continent', 'User-Agent']) {
    const val = cfHeaders.get(h);
    if (val) pixelHeaders.set(h, val);
  }
  const res = await forwardToWorkspace(c.env, ws, '/pixel/shopify', {
    method: 'POST',
    headers: pixelHeaders,
    body: rawBytes,
  });
  return withPixelCors(res);
});

app.post('/webhooks/shopify/:token', async (c) => {
  const token = c.req.param('token').trim();
  const ws = await lookupWebhookWorkspace(c.env, token);
  if (!ws) {
    return c.json({ ok: false, code: 'NOT_FOUND', message: 'Unknown Shopify webhook endpoint.' }, 404);
  }
  const rawBytes = await c.req.raw.arrayBuffer();
  const headers = new Headers();
  for (const h of ['X-Shopify-Hmac-Sha256', 'X-Shopify-Topic', 'X-Shopify-Shop-Domain', 'X-Shopify-Webhook-Id']) {
    const val = c.req.header(h);
    if (val) headers.set(h, val);
  }
  headers.set('Content-Type', c.req.header('Content-Type') || 'application/json');

  const res = await forwardToWorkspace(c.env, ws, '/webhooks/shopify', {
    method: 'POST',
    headers,
    body: rawBytes,
  });
  if (res.ok) {
    const data = (await res.clone().json().catch(() => ({}))) as { saleRecordId?: string };
    if (data.saleRecordId) {
      const task = dispatchAdFeedbackForSale(c.env, ws, data.saleRecordId);
      try {
        c.executionCtx.waitUntil(task);
      } catch {
        void task.catch(() => {});
      }
    }
  }
  applySecurityHeaders(res.headers);
  res.headers.set('Cache-Control', 'no-store');
  return res;
});

// ─── MODEL CONTEXT PROTOCOL (MCP) STREAMABLE HTTP SERVER (/mcp) ───────────────
function withMcpCors(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('Access-Control-Allow-Origin', '*');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id, Cf-Access-Jwt-Assertion');
  headers.set('Cache-Control', 'no-store');
  applySecurityHeaders(headers);
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

function mcpAuthError(status: number, code: number, message: string): Response {
  return withMcpCors(
    Response.json(
      { jsonrpc: '2.0', id: null, error: { code, message } },
      { status, headers: status === 401 ? { 'WWW-Authenticate': 'Bearer realm="Brel MCP"' } : undefined },
    ),
  );
}

app.options('/mcp', () => withMcpCors(new Response(null, { status: 204 })));

app.get('/mcp', (c) => {
  if ((c.req.header('Accept') ?? '').includes('text/event-stream')) {
    return withMcpCors(
      Response.json(
        { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Server-initiated SSE stream not offered; use POST /mcp.' } },
        { status: 405, headers: { Allow: 'GET, POST, DELETE, OPTIONS' } },
      ),
    );
  }
  return withMcpCors(Response.json(getMcpDiscoveryInfo(readExternalOrigin(c.req.raw))));
});

app.delete('/mcp', () => withMcpCors(new Response(null, { status: 204 })));

app.post('/mcp', async (c) => {
  const authMode = getAuthMode(c.env);
  if (authMode === 'misconfigured') {
    return mcpAuthError(503, -32000, 'Authentication must be configured in production.');
  }

  const url = new URL(c.req.url);
  const authHdr = c.req.header('Authorization') ?? '';
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHdr);
  const headerToken = bearerMatch?.[1]?.trim() ?? '';
  const queryToken = url.searchParams.get('token')?.trim() ?? '';

  let workspaceSlug: string | null = null;
  let actorLabel = 'Interactive MCP';
  let mcpRateSubject = 'anon';

  if (authMode === 'cloudflare-access') {
    const identity = await verifyCloudflareAccessJwt(c.req.raw, c.env);
    if (!identity) return mcpAuthError(401, -32001, 'Valid Cloudflare Access assertion required for /mcp.');
    if (identity.kind === 'user') {
      workspaceSlug = identity.workspaceSlug;
      actorLabel = `${identity.name} (MCP Portal)`;
      mcpRateSubject = `cf:${identity.email || identity.workspaceSlug}`;
    } else {
      if (!headerToken) return mcpAuthError(401, -32001, 'Service tokens must include Authorization: Bearer <agent_token>.');
      const verifiedKey = await verifyWorkspaceAgentToken(c.env, headerToken);
      if (!verifiedKey) return mcpAuthError(401, -32001, 'Invalid or revoked Brel agent key.');
      workspaceSlug = verifiedKey.workspaceSlug;
      actorLabel = verifiedKey.name;
      mcpRateSubject = `key:${await sha256Hex(headerToken)}`;
    }
  } else {
    const rawToken = headerToken || queryToken;
    if (rawToken) {
      const verifiedKey = await verifyWorkspaceAgentToken(c.env, rawToken);
      if (!verifiedKey) return mcpAuthError(401, -32001, 'Invalid or revoked Brel agent key.');
      workspaceSlug = verifiedKey.workspaceSlug;
      actorLabel = verifiedKey.name;
      mcpRateSubject = `key:${await sha256Hex(rawToken)}`;
    } else {
      const verified = await requireVerifiedSession(c.req.raw, c.env);
      if (!verified.ok) {
        return mcpAuthError(
          verified.response.status,
          -32001,
          verified.response.status === 403
            ? 'MFA verification required before calling /mcp.'
            : 'Unauthorized: Sign in or provide Authorization: Bearer <agent_token>.',
        );
      }
      workspaceSlug = sanitizeWorkspaceSlug(verified.session.user.workspaceSlug);
      actorLabel = 'Quick Ask / MCP Playground';
      mcpRateSubject = `usr:${verified.session.user.id}`;
    }
  }

  const mcpLimited = await enforceRateLimit(
    c.env,
    `mcp:${workspaceSlug}:${mcpRateSubject.slice(0, 32)}`,
    60,
    60_000,
  );
  if (mcpLimited) {
    const retryAfter = mcpLimited.headers.get('Retry-After');
    return withMcpCors(
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32002,
            message: 'MCP rate limit exceeded (60 requests per minute). Please retry shortly.',
          },
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            ...(retryAfter ? { 'Retry-After': retryAfter } : {}),
          },
        },
      ),
    );
  }

  const mcpRes = await handleMcpRequest(
    c.req.raw,
    c.env,
    workspaceSlug,
    readExternalOrigin(c.req.raw),
    actorLabel,
  );
  return withMcpCors(mcpRes);
});

// ─── PRO FEATURES: CUSTOM BRAND DOMAINS ───────────────────────────────────────
app.get('/api/domains', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, '/domains', undefined, c.req.raw);
});

app.post('/api/domains', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const hostname = normalizeHostname(body.hostname);
  if (!hostname) {
    return c.json({ ok: false, code: 'INVALID_DOMAIN', message: 'Enter a valid subdomain like go.yourstore.com.' }, 400);
  }
  if (isReservedPlatformHost(hostname, readAppHost(c.env), readShortHost(c.env))) {
    return c.json(
      { ok: false, code: 'RESERVED_DOMAIN', message: `${hostname} is reserved by Brel. Use your own domain like go.yourbrand.com.` },
      400,
    );
  }
  const claim = await claimDomainInRegistry(c.env, hostname, ws);
  if (!claim.ok) {
    return c.json(
      { ok: false, code: claim.conflict ? 'DOMAIN_EXISTS' : 'DOMAIN_ERROR', message: claim.message || 'Could not add domain.' },
      claim.conflict ? 409 : 400,
    );
  }
  const doRes = await forwardToWorkspace(c.env, ws, '/domains', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...body, hostname }),
  });
  if (!doRes.ok) {
    await releaseDomainInRegistry(c.env, hostname, ws);
  }
  return doRes;
});

app.patch('/api/domains/:id', async (c) => {
  const auth = await requireAuthSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, `/domains/${encodeURIComponent(c.req.param('id'))}`, undefined, c.req.raw);
});

app.post('/api/domains/:id/verify', async (c) => {
  const auth = await requireAuthSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, `/domains/${encodeURIComponent(c.req.param('id'))}/verify`, undefined, c.req.raw);
});

app.delete('/api/domains/:id', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const doRes = await forwardToWorkspace(c.env, ws, `/domains/${encodeURIComponent(c.req.param('id'))}`, {
    method: 'DELETE',
  });
  if (doRes.ok) {
    const data = (await doRes.clone().json().catch(() => ({}))) as { hostname?: string };
    if (data.hostname) {
      await releaseDomainInRegistry(c.env, data.hostname, ws);
    }
  }
  return doRes;
});

// ─── PRO FEATURES: SHAREABLE SPONSOR REPORTS ──────────────────────────────────
app.get('/api/links/:id/report', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, `/links/${encodeURIComponent(c.req.param('id'))}/report`, undefined, c.req.raw);
});

app.put('/api/links/:id/report', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const linkId = c.req.param('id');
  const doRes = await forwardToWorkspace(c.env, ws, `/links/${encodeURIComponent(linkId)}/report`, undefined, c.req.raw);
  if (doRes.ok) {
    const data = (await doRes.clone().json().catch(() => ({}))) as { report?: { token?: string; enabled?: boolean } };
    if (data.report?.token) {
      await registerReportToken(c.env, data.report.token, ws, linkId);
    }
  }
  return doRes;
});

app.get('/api/public/report/:token', async (c) => {
  const token = c.req.param('token').trim();
  if (!token) return c.json({ ok: false, code: 'NOT_FOUND', message: 'Report not found.' }, 404);
  const reg = await lookupReportToken(c.env, token);
  let ws = reg?.workspaceSlug ?? null;
  if (!ws && !isCloudflareAccessEnabled(c.env) && !isProductionEnv(c.env)) {
    const session = await requireSession(c.req.raw, c.env);
    if (session?.user.workspaceSlug) ws = sanitizeWorkspaceSlug(session.user.workspaceSlug);
  }
  if (!ws) return c.json({ ok: false, code: 'NOT_FOUND', message: 'Report not found.' }, 404);

  const secret = readSigningSecret(c.env);
  const cookies = parseCookies(c.req.header('Cookie') ?? null);
  const cleanTok = token.replace(/[^a-zA-Z0-9_-]/g, '');
  const unlockCookie = cookies[`brel_rpt_${cleanTok}`];
  const isUnlocked = secret ? await verifyStateCookie(secret, unlockCookie, `rpt:${token}`) : false;
  const interval = c.req.query('interval') || '30d';

  return forwardToWorkspace(
    c.env,
    ws,
    `/public-report/${encodeURIComponent(token)}?interval=${encodeURIComponent(interval)}`,
    {
      method: 'GET',
      headers: isUnlocked ? { 'X-Report-Unlocked': '1' } : {},
    },
  );
});

app.post('/api/public/report/:token/unlock', async (c) => {
  const token = c.req.param('token').trim();
  if (!token) return c.json({ ok: false, code: 'NOT_FOUND', message: 'Report not found.' }, 404);
  const reg = await lookupReportToken(c.env, token);
  let ws = reg?.workspaceSlug ?? null;
  if (!ws && !isCloudflareAccessEnabled(c.env) && !isProductionEnv(c.env)) {
    const session = await requireSession(c.req.raw, c.env);
    if (session?.user.workspaceSlug) ws = sanitizeWorkspaceSlug(session.user.workspaceSlug);
  }
  if (!ws) return c.json({ ok: false, code: 'NOT_FOUND', message: 'Report not found.' }, 404);

  const body = (await c.req.json().catch(() => ({}))) as { passcode?: string; interval?: string };
  const verifyRes = await forwardToWorkspace(c.env, ws, `/public-report/${encodeURIComponent(token)}/verify-passcode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ passcode: body.passcode ?? '' }),
  });
  if (!verifyRes.ok) {
    return verifyRes;
  }

  const interval = body.interval === '7d' || body.interval === 'all' ? body.interval : '30d';
  const reportRes = await forwardToWorkspace(
    c.env,
    ws,
    `/public-report/${encodeURIComponent(token)}?interval=${encodeURIComponent(interval)}`,
    { method: 'GET', headers: { 'X-Report-Unlocked': '1' } },
  );
  const payload = await reportRes.text();
  const res = new Response(payload, {
    status: reportRes.status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
  const secret = readSigningSecret(c.env);
  if (secret) {
    const unlockCookieName = `brel_rpt_${token.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    const signed = await signStateCookie(secret, `rpt:${token}`);
    res.headers.append('Set-Cookie', buildCookieHeader(unlockCookieName, signed, 86400, isHttpsRequest(c.req.raw)));
  }
  return res;
});

// Public legal pages (Stripe Live review, Google OAuth verification, & customer reference)
function serveLegalPage(html: string): Response {
  const res = new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'public, max-age=300',
    },
  });
  applySecurityHeaders(res.headers);
  return res;
}
app.get('/privacy', () => serveLegalPage(renderPrivacyHtml()));
app.get('/privacy/', () => serveLegalPage(renderPrivacyHtml()));
app.get('/terms', () => serveLegalPage(renderTermsHtml()));
app.get('/terms/', () => serveLegalPage(renderTermsHtml()));
app.get('/docs', () => serveLegalPage(renderDocsHtml()));
app.get('/docs/', () => serveLegalPage(renderDocsHtml()));
app.get('/vs/rewardful', () => serveLegalPage(renderVsComparisonHtml('rewardful')));
app.get('/vs/rewardful/', () => serveLegalPage(renderVsComparisonHtml('rewardful')));
app.get('/vs/tolt', () => serveLegalPage(renderVsComparisonHtml('tolt')));
app.get('/vs/tolt/', () => serveLegalPage(renderVsComparisonHtml('tolt')));
app.get('/vs/dub', () => serveLegalPage(renderVsComparisonHtml('dub')));
app.get('/vs/dub/', () => serveLegalPage(renderVsComparisonHtml('dub')));
app.get('/sitemap.xml', (c) => {
  const origin = new URL(c.req.url).origin;
  const appOrigin = origin.includes('127.0.0.1') || origin.includes('localhost') ? origin : `https://${readAppHost(c.env) || 'getbrel.com'}`;
  const res = new Response(renderSitemapXml(appOrigin), {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
  applySecurityHeaders(res.headers);
  return res;
});
app.get('/help/shopify', () => serveLegalPage(renderShopifyHelpHtml()));
app.get('/help/shopify/', () => serveLegalPage(renderShopifyHelpHtml()));

// Registered after /s/analytics.js so the script never collides with /s/:token reports
app.get('/s/:token', async (c) => serveSpaIndex(c.env, c.req.raw));
app.get('/stats/:token', async (c) => serveSpaIndex(c.env, c.req.raw));
app.get('/p/:token', async (c) => serveSpaIndex(c.env, c.req.raw));

// ─── BREL V2 STEP 1: PARTNERS, HIJACK FLAGS, PAYOUT BATCHES & CREATOR PORTAL ─
app.get('/api/partners', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, '/partners', undefined, c.req.raw);
});

app.post('/api/partners', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const doRes = await forwardToWorkspace(c.env, ws, '/partners', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...body,
      domain: body.domain || readDisplayShortHost(c.env),
    }),
  });
  if (!doRes.ok) return doRes;

  const data = (await doRes.json().catch(() => ({}))) as {
    ok?: boolean;
    partner?: { id: string; portalToken: string; promoCode: string; commissionType: string; commissionBps: number; displayName: string };
    slugCreated?: string;
  };
  if (data.slugCreated) {
    await claimSlugInRegistry(c.env, data.slugCreated, ws, false);
  }
  if (data.partner?.portalToken) {
    await registerPartnerPortalToken(c.env, data.partner.portalToken, ws, data.partner.id);
  }

  let storeCodeResult: { created: boolean; code: string; warning?: string } | null = null;
  if (body.provisionStoreCode === true && data.partner?.promoCode) {
    const percentOff = data.partner.commissionType === 'percent' ? Math.max(1, Math.round(data.partner.commissionBps / 100)) : 10;
    const shopifyRes = await forwardToWorkspace(c.env, ws, '/integrations/shopify/secrets', { method: 'GET' });
    const shopifyData = (await shopifyRes.json().catch(() => ({}))) as {
      config?: { shopDomain?: string; accessTokenConfigured?: boolean };
      accessToken?: string;
    };
    if (shopifyData.config?.shopDomain && shopifyData.accessToken) {
      const apiBase = resolveShopifyApiBase(c.env, shopifyData.config.shopDomain);
      storeCodeResult = await createShopifyDiscountCode(apiBase, shopifyData.accessToken, {
        code: data.partner.promoCode,
        percentOff,
        title: `Brel Partner ${data.partner.displayName}`,
      });
    } else {
      const stripeRes = await forwardToWorkspace(c.env, ws, '/integrations/stripe/secrets', { method: 'GET' });
      const stripeData = (await stripeRes.json().catch(() => ({}))) as { apiKey?: string };
      if (stripeData.apiKey) {
        storeCodeResult = await createStripePromoCode(resolveStripeApiBase(c.env), stripeData.apiKey, {
          code: data.partner.promoCode,
          percentOff,
          name: `Brel ${data.partner.displayName}`,
        });
      }
    }
  }

  return c.json({ ...data, storeCodeResult }, 201);
});

app.patch('/api/partners/:id', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(
    c.env,
    ws,
    `/partners/${encodeURIComponent(c.req.param('id'))}`,
    undefined,
    c.req.raw,
  );
});

app.delete('/api/partners/:id', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const doRes = await forwardToWorkspace(
    c.env,
    ws,
    `/partners/${encodeURIComponent(c.req.param('id'))}`,
    { method: 'DELETE' },
  );
  if (doRes.ok) {
    const data = (await doRes.clone().json().catch(() => ({}))) as { portalToken?: string };
    if (data.portalToken) {
      await unregisterPartnerPortalToken(c.env, data.portalToken, ws);
    }
  }
  return doRes;
});

app.post('/api/partners/flags/:id/resolve', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(
    c.env,
    ws,
    `/partners/flags/${encodeURIComponent(c.req.param('id'))}/resolve`,
    undefined,
    c.req.raw,
  );
});

app.post('/api/payouts/batches', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, '/payouts/batches', undefined, c.req.raw);
});

app.get('/api/payouts/batches/:id/csv', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const rail = c.req.query('rail') || '';
  const qs = rail ? `?rail=${encodeURIComponent(rail)}` : '';
  return forwardToWorkspace(
    c.env,
    ws,
    `/payouts/batches/${encodeURIComponent(c.req.param('id'))}/csv${qs}`,
    { method: 'GET' },
  );
});

app.post('/api/payouts/batches/:id/mark-paid', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(
    c.env,
    ws,
    `/payouts/batches/${encodeURIComponent(c.req.param('id'))}/mark-paid`,
    { method: 'POST' },
  );
});

app.get('/api/payouts/1099-summary.csv', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const year = c.req.query('year') || '';
  const qs = year ? `?year=${encodeURIComponent(year)}` : '';
  return forwardToWorkspace(c.env, ws, `/payouts/1099-summary.csv${qs}`, { method: 'GET' });
});

app.get('/api/public/partner/:token', async (c) => {
  const token = c.req.param('token').trim();
  if (!token) return c.json({ ok: false, code: 'NOT_FOUND', message: 'Creator portal not found.' }, 404);
  const reg = await lookupPartnerPortalToken(c.env, token);
  let ws = reg?.workspaceSlug ?? null;
  if (!ws && !isCloudflareAccessEnabled(c.env) && !isProductionEnv(c.env)) {
    const session = await requireSession(c.req.raw, c.env);
    if (session?.user.workspaceSlug) ws = sanitizeWorkspaceSlug(session.user.workspaceSlug);
  }
  if (!ws) return c.json({ ok: false, code: 'NOT_FOUND', message: 'Creator portal not found.' }, 404);
  return forwardToWorkspace(c.env, ws, `/public-partner/${encodeURIComponent(token)}`, { method: 'GET' });
});

// ─── BREL V2 STEP 2: AD FEEDBACK & AD SPEND ──────────────────────────────────
async function dispatchAdFeedbackForSale(env: BrelEnv, ws: string, saleId: string): Promise<void> {
  try {
    const [secRes, saleRes] = await Promise.all([
      forwardToWorkspace(env, ws, '/integrations/ad-feedback/secrets', { method: 'GET' }),
      forwardToWorkspace(env, ws, `/sales/${encodeURIComponent(saleId)}/ad-feedback-context`, { method: 'GET' }),
    ]);
    if (!secRes.ok || !saleRes.ok) return;
    const sec = (await secRes.json().catch(() => ({}))) as {
      config?: import('./types.js').AdFeedbackConfig;
      metaAccessToken?: string;
      googleDeveloperToken?: string;
      googleAccessToken?: string;
      googleRefreshToken?: string;
      googleAccessExpiresAt?: string;
    };
    const saleData = (await saleRes.json().catch(() => ({}))) as {
      sale?: { id: string; netCents: number; currency: string; fbclid: string; gclid: string; createdAt: string };
    };
    const cfg = sec.config;
    const sale = saleData.sale;
    if (!cfg || !sale) return;

    const testBase = !isProductionEnv(env) ? (env as { AD_FEEDBACK_TEST_BASE?: string }).AD_FEEDBACK_TEST_BASE : undefined;

    if (cfg.metaEnabled && cfg.metaPixelId && sec.metaAccessToken && sale.fbclid) {
      const payload = buildMetaPurchasePayload({
        saleId: sale.id,
        eventTimeSec: Math.floor((Date.parse(sale.createdAt) || Date.now()) / 1000),
        netCents: sale.netCents,
        currency: sale.currency,
        fbclid: sale.fbclid,
        includeHashedEmail: false,
      });
      const res = await dispatchAdFeedbackEvent({
        platform: 'meta',
        testBaseUrl: testBase,
        metaPixelId: cfg.metaPixelId,
        metaAccessToken: sec.metaAccessToken,
        payload,
      });
      await forwardToWorkspace(env, ws, '/ad-conversion-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: sale.id,
          platform: 'meta',
          eventId: `brel_sale_${sale.id}`,
          clickToken: sale.fbclid.slice(0, 64),
          valueCents: sale.netCents,
          currency: sale.currency,
          status: res.status,
          httpStatus: res.httpStatus,
          errorMessage: res.errorMessage,
        }),
      });
    }

    const platformDevToken = env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim() || sec.googleDeveloperToken || '';
    let activeGoogleToken = sec.googleAccessToken || '';
    if (
      cfg.googleEnabled &&
      sec.googleRefreshToken &&
      (!activeGoogleToken || (sec.googleAccessExpiresAt && Date.parse(sec.googleAccessExpiresAt) - 60_000 < Date.now()))
    ) {
      const refreshed = await refreshGoogleAdsAccessToken(env, sec.googleRefreshToken);
      if (refreshed) {
        activeGoogleToken = refreshed.accessToken;
        await forwardToWorkspace(env, ws, '/integrations/ad-feedback', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            googleAccessToken: refreshed.accessToken,
            googleAccessExpiresAt: refreshed.expiresAtIso,
          }),
        });
      }
    }

    if (cfg.googleEnabled && cfg.googleCustomerId && cfg.googleConversionActionId && activeGoogleToken && sale.gclid) {
      const payload = buildGoogleClickConversionPayload({
        customerId: cfg.googleCustomerId,
        conversionActionId: cfg.googleConversionActionId,
        gclid: sale.gclid,
        saleId: sale.id,
        netCents: sale.netCents,
        currency: sale.currency,
        conversionTimeIso: sale.createdAt,
      });
      const res = await dispatchAdFeedbackEvent({
        platform: 'google',
        testBaseUrl: testBase,
        googleCustomerId: cfg.googleCustomerId,
        googleDeveloperToken: platformDevToken,
        googleAccessToken: activeGoogleToken,
        payload,
      });
      await forwardToWorkspace(env, ws, '/ad-conversion-logs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: sale.id,
          platform: 'google',
          eventId: `brel_sale_${sale.id}`,
          clickToken: sale.gclid.slice(0, 64),
          valueCents: sale.netCents,
          currency: sale.currency,
          status: res.status,
          httpStatus: res.httpStatus,
          errorMessage: res.errorMessage,
        }),
      });
    }
  } catch {
    // Non-blocking ad feedback must never break webhooks.
  }
}

function enrichAdFeedbackConfig(env: BrelEnv, config: import('./types.js').AdFeedbackConfig) {
  return {
    ...config,
    metaOAuthConfigured: isMetaOAuthConfigured(env),
    googleOAuthConfigured: isGoogleAdsOAuthConfigured(env),
    googleHasDeveloperToken: hasPlatformGoogleAdsDevToken(env),
  };
}

app.get('/api/integrations/ad-feedback', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/ad-feedback', { method: 'GET' });
  if (!res.ok) return res;
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; config?: import('./types.js').AdFeedbackConfig };
  if (!data.config) return c.json(data);
  return c.json({ ok: true, config: enrichAdFeedbackConfig(c.env, data.config) });
});

app.put('/api/integrations/ad-feedback', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const modifiesSecrets = Boolean(
    (typeof body.metaAccessToken === 'string' && body.metaAccessToken.trim()) ||
      (typeof body.googleDeveloperToken === 'string' && body.googleDeveloperToken.trim()) ||
      (typeof body.googleAccessToken === 'string' && body.googleAccessToken.trim()) ||
      body.clearMetaToken === true ||
      body.clearGoogleTokens === true,
  );
  if (modifiesSecrets) {
    const stepUp = await requireStepUpSession(c.req.raw, c.env);
    if (!stepUp.ok) return stepUp.response;
  }
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/ad-feedback', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) return res;
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; config?: import('./types.js').AdFeedbackConfig };
  if (!data.config) return c.json(data);
  return c.json({ ok: true, config: enrichAdFeedbackConfig(c.env, data.config) });
});

// 1-Click Meta Ads OAuth
app.get('/api/integrations/meta/oauth/start', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return c.redirect('/?tab=ads&ad_error=Please+confirm+sign-in+before+connecting+Meta+Ads.');
  if (!isMetaOAuthConfigured(c.env)) {
    return c.redirect('/?tab=ads&ad_error=1-click+Meta+sign-in+is+not+turned+on+for+this+server+yet.');
  }
  const secret = readSigningSecret(c.env);
  if (!secret) return c.redirect('/?tab=ads&ad_error=Signing+secret+missing.');
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const state = randomBase64Url(18);
  const payload = `${state}.${ws}`;
  const sig = await signPayloadHmac(secret, `meta:${payload}`);
  const origin = readExternalOrigin(c.req.raw);
  const redirectUri = `${origin}/api/integrations/meta/oauth/callback`;
  const authUrl = buildMetaOAuthUrl(c.env, { redirectUri, state });
  const res = new Response(null, { status: 302, headers: { Location: authUrl, 'Cache-Control': 'no-store' } });
  res.headers.append('Set-Cookie', buildCookieHeader('brel_meta_state', `${payload}.${sig}`, 600, isHttpsRequest(c.req.raw)));
  return res;
});

app.get('/api/integrations/meta/oauth/callback', async (c) => {
  const fail = (msg: string) => c.redirect(`/?tab=ads&ad_error=${encodeURIComponent(msg)}`);
  const secret = readSigningSecret(c.env);
  const code = c.req.query('code')?.trim() ?? '';
  const state = c.req.query('state')?.trim() ?? '';
  if (!secret || !code || !state) return fail('Meta sign-in was canceled or missing details.');
  const cookies = parseCookies(c.req.header('Cookie') ?? null);
  const rawCookie = cookies.brel_meta_state || '';
  const parts = rawCookie.split('.');
  if (parts.length !== 3) return fail('Meta sign-in session expired. Try again.');
  const [cookieState, wsRaw, sig] = parts;
  const expectedSig = await signPayloadHmac(secret, `meta:${cookieState}.${wsRaw}`);
  if (cookieState !== state || !timingSafeEqualHex(expectedSig, sig || '')) {
    return fail('Meta sign-in check failed. Please try again.');
  }
  try {
    const origin = readExternalOrigin(c.req.raw);
    const redirectUri = `${origin}/api/integrations/meta/oauth/callback`;
    const exchanged = await exchangeMetaOAuthCode(c.env, { code, redirectUri });
    const firstPixel = exchanged.pixels[0]?.id ?? '';
    await forwardToWorkspace(c.env, sanitizeWorkspaceSlug(wsRaw!), '/integrations/ad-feedback', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        metaEnabled: Boolean(firstPixel),
        metaAccessToken: exchanged.accessToken,
        metaAccountName: exchanged.accountName,
        metaPixels: exchanged.pixels,
        ...(firstPixel ? { metaPixelId: firstPixel } : {}),
      }),
    });
    const res = new Response(null, { status: 302, headers: { Location: '/?tab=ads&meta=connected', 'Cache-Control': 'no-store' } });
    res.headers.append('Set-Cookie', buildCookieHeader('brel_meta_state', '', 0, isHttpsRequest(c.req.raw)));
    return res;
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Could not finish Meta sign-in.');
  }
});

app.post('/api/integrations/meta/disconnect', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/ad-feedback', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clearMetaToken: true }),
  });
  const data = (await res.json().catch(() => ({}))) as { config?: import('./types.js').AdFeedbackConfig };
  return c.json({ ok: true, ...(data.config ? { config: enrichAdFeedbackConfig(c.env, data.config) } : {}) });
});

// 1-Click Google Ads OAuth (PKCE S256) + Offline Conversion CSV
app.get('/api/integrations/google-ads/oauth/start', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return c.redirect('/?tab=ads&ad_error=Please+confirm+sign-in+before+connecting+Google+Ads.');
  if (!isGoogleAdsOAuthConfigured(c.env)) {
    return c.redirect('/?tab=ads&ad_error=1-click+Google+Ads+sign-in+is+not+turned+on+yet.+Use+the+CSV+download+below.');
  }
  const secret = readSigningSecret(c.env);
  if (!secret) return c.redirect('/?tab=ads&ad_error=Signing+secret+missing.');
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const state = randomBase64Url(16);
  const verifier = randomBase64Url(32);
  const codeChallenge = await computePkceChallenge(verifier);
  const payload = `${state}.${ws}.${verifier}`;
  const sig = await signPayloadHmac(secret, `gads:${payload}`);
  const origin = readExternalOrigin(c.req.raw);
  const redirectUri = `${origin}/api/integrations/google-ads/oauth/callback`;
  const authUrl = buildGoogleAdsOAuthUrl(c.env, { redirectUri, state, codeChallenge });
  const res = new Response(null, { status: 302, headers: { Location: authUrl, 'Cache-Control': 'no-store' } });
  res.headers.append('Set-Cookie', buildCookieHeader('brel_gads_state', `${payload}.${sig}`, 600, isHttpsRequest(c.req.raw)));
  return res;
});

app.get('/api/integrations/google-ads/oauth/callback', async (c) => {
  const fail = (msg: string) => c.redirect(`/?tab=ads&ad_error=${encodeURIComponent(msg)}`);
  const secret = readSigningSecret(c.env);
  const code = c.req.query('code')?.trim() ?? '';
  const state = c.req.query('state')?.trim() ?? '';
  if (!secret || !code || !state) return fail('Google Ads sign-in was canceled or missing details.');
  const cookies = parseCookies(c.req.header('Cookie') ?? null);
  const parts = (cookies.brel_gads_state || '').split('.');
  if (parts.length !== 4) return fail('Google Ads sign-in session expired. Try again.');
  const [cookieState, wsRaw, verifier, sig] = parts;
  const expectedSig = await signPayloadHmac(secret, `gads:${cookieState}.${wsRaw}.${verifier}`);
  if (cookieState !== state || !timingSafeEqualHex(expectedSig, sig || '')) {
    return fail('Google Ads sign-in check failed. Please try again.');
  }
  try {
    const origin = readExternalOrigin(c.req.raw);
    const redirectUri = `${origin}/api/integrations/google-ads/oauth/callback`;
    const exchanged = await exchangeGoogleAdsOAuthCode(c.env, { code, redirectUri, codeVerifier: verifier! });
    const firstCid = exchanged.accounts[0]?.customerId ?? '';
    await forwardToWorkspace(c.env, sanitizeWorkspaceSlug(wsRaw!), '/integrations/ad-feedback', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        googleEnabled: Boolean(firstCid && hasPlatformGoogleAdsDevToken(c.env)),
        googleAccessToken: exchanged.accessToken,
        ...(exchanged.refreshToken ? { googleRefreshToken: exchanged.refreshToken } : {}),
        googleAccessExpiresAt: exchanged.expiresAtIso,
        googleAccountName: exchanged.accountName,
        googleAccounts: exchanged.accounts,
        ...(firstCid ? { googleCustomerId: firstCid } : {}),
      }),
    });
    const res = new Response(null, { status: 302, headers: { Location: '/?tab=ads&google_ads=connected', 'Cache-Control': 'no-store' } });
    res.headers.append('Set-Cookie', buildCookieHeader('brel_gads_state', '', 0, isHttpsRequest(c.req.raw)));
    return res;
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Could not finish Google Ads sign-in.');
  }
});

app.post('/api/integrations/google-ads/disconnect', async (c) => {
  const auth = await requireStepUpSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const res = await forwardToWorkspace(c.env, ws, '/integrations/ad-feedback', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clearGoogleTokens: true }),
  });
  const data = (await res.json().catch(() => ({}))) as { config?: import('./types.js').AdFeedbackConfig };
  return c.json({ ok: true, ...(data.config ? { config: enrichAdFeedbackConfig(c.env, data.config) } : {}) });
});

app.get('/api/integrations/google-ads/conversions.csv', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const convName = c.req.query('name') || 'Brel Purchase';
  return forwardToWorkspace(c.env, ws, `/integrations/google-ads/conversions.csv?name=${encodeURIComponent(convName)}`, {
    method: 'GET',
  });
});

app.post('/api/integrations/ad-feedback/test', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  const body = (await c.req.json().catch(() => ({}))) as { platform?: string; testEventCode?: string };
  const platform = body.platform === 'google' ? 'google' : 'meta';
  const secRes = await forwardToWorkspace(c.env, ws, '/integrations/ad-feedback/secrets', { method: 'GET' });
  const sec = (await secRes.json().catch(() => ({}))) as {
    config?: import('./types.js').AdFeedbackConfig;
    metaAccessToken?: string;
    googleDeveloperToken?: string;
    googleAccessToken?: string;
  };
  const cfg = sec.config;
  if (!cfg) return c.json({ ok: false, message: 'Ad sync settings not found.' }, 404);
  const testBase = !isProductionEnv(c.env) ? (c.env as { AD_FEEDBACK_TEST_BASE?: string }).AD_FEEDBACK_TEST_BASE : undefined;
  const eventId = `brel_test_${Date.now()}`;
  const payload =
    platform === 'meta'
      ? buildMetaPurchasePayload({
          saleId: eventId,
          eventTimeSec: Math.floor(Date.now() / 1000),
          netCents: 100,
          currency: 'USD',
          fbclid: 'brel_test_fbclid',
          includeHashedEmail: false,
        })
      : buildGoogleClickConversionPayload({
          customerId: cfg.googleCustomerId || '0000000000',
          conversionActionId: cfg.googleConversionActionId || '0',
          gclid: 'brel_test_gclid',
          saleId: eventId,
          netCents: 100,
          currency: 'USD',
          conversionTimeIso: new Date().toISOString(),
        });
  const result = await dispatchAdFeedbackEvent({
    platform,
    testBaseUrl: testBase,
    metaPixelId: cfg.metaPixelId,
    metaAccessToken: sec.metaAccessToken,
    googleCustomerId: cfg.googleCustomerId,
    googleDeveloperToken: c.env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim() || sec.googleDeveloperToken,
    googleAccessToken: sec.googleAccessToken,
    payload,
    testEventCode: body.testEventCode,
  });
  await forwardToWorkspace(c.env, ws, '/ad-conversion-logs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      saleId: eventId,
      platform,
      eventId,
      clickToken: 'test_event',
      valueCents: 100,
      currency: 'USD',
      status: result.status,
      httpStatus: result.httpStatus,
      errorMessage: result.errorMessage,
    }),
  });
  return c.json({ ok: result.ok, result });
});

app.get('/api/ad-spend', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, '/ad-spend', { method: 'GET' });
});

app.post('/api/ad-spend', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, '/ad-spend', undefined, c.req.raw);
});

app.post('/api/ad-spend/import-csv', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, '/ad-spend/import-csv', undefined, c.req.raw);
});

app.delete('/api/ad-spend/:id', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, `/ad-spend/${encodeURIComponent(c.req.param('id'))}`, { method: 'DELETE' });
});

// ─── PRO FEATURES: A/B SPLIT TESTING ──────────────────────────────────────────
app.get('/api/links/:id/ab-stats', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, `/links/${encodeURIComponent(c.req.param('id'))}/ab-stats`, undefined, c.req.raw);
});

app.post('/api/links/:id/ab-winner', async (c) => {
  const auth = await requireVerifiedSession(c.req.raw, c.env);
  if (!auth.ok) return auth.response;
  const ws = sanitizeWorkspaceSlug(auth.session.user.workspaceSlug);
  return forwardToWorkspace(c.env, ws, `/links/${encodeURIComponent(c.req.param('id'))}/ab-winner`, undefined, c.req.raw);
});

// ─── PUBLIC EDGE SHORT-LINK REDIRECTS (/r/:slug & /r/:slug/unlock) ────────────
async function resolvePublicRedirectWorkspace(request: Request, env: BrelEnv, slug: string): Promise<string | null> {
  const registered = await lookupSlugWorkspace(env, slug);
  if (registered) return registered;
  if (!isCloudflareAccessEnabled(env) && !isProductionEnv(env)) {
    const session = await requireSession(request, env);
    if (session?.user.workspaceSlug) {
      return sanitizeWorkspaceSlug(session.user.workspaceSlug);
    }
  }
  return null;
}

app.all('/r/:slug', async (c) => {
  const slug = normalizeSlug(c.req.param('slug'));
  if (!slug) return c.text('Not found.', 404);
  const ws = await resolvePublicRedirectWorkspace(c.req.raw, c.env, slug);
  if (!ws) {
    return c.html(
      `<!doctype html><html><body style="font-family:sans-serif;padding:48px;text-align:center"><h2>404 — Short link <code>/${escapeHtml(slug)}</code> not found</h2><p><a href="/">Return to Brel</a></p></body></html>`,
      404,
    );
  }
  const search = new URL(c.req.url).search;
  return forwardToWorkspace(c.env, ws, `/redirect/${encodeURIComponent(slug)}${search}`, undefined, c.req.raw);
});

app.post('/r/:slug/unlock', async (c) => {
  const slug = normalizeSlug(c.req.param('slug'));
  if (!slug) return c.text('Not found.', 404);
  const ws = await resolvePublicRedirectWorkspace(c.req.raw, c.env, slug);
  if (!ws) {
    return c.html(
      `<!doctype html><html><body style="font-family:sans-serif;padding:48px;text-align:center"><h2>404 — Short link <code>/${escapeHtml(slug)}</code> not found</h2><p><a href="/">Return to Brel</a></p></body></html>`,
      404,
    );
  }
  const search = new URL(c.req.url).search;
  return forwardToWorkspace(c.env, ws, `/redirect/${encodeURIComponent(slug)}/unlock${search}`, undefined, c.req.raw);
});

app.notFound(async (c) => {
  if (c.req.path.startsWith('/api/')) {
    const res = c.json({ ok: false, code: 'NOT_FOUND', message: 'API route not found.' }, 404);
    applySecurityHeaders(res.headers);
    res.headers.set('Cache-Control', 'no-store');
    return res;
  }
  if (c.env.ASSETS) return c.env.ASSETS.fetch(c.req.raw);
  return c.json({ ok: false, code: 'NOT_FOUND', message: 'Not found.' }, 404);
});

export async function runScheduledDigests(
  env: BrelEnv,
  nowMs = Date.now(),
): Promise<{ sent: number; skipped: number }> {
  if (!isEmailTransportConfigured(env)) return { sent: 0, skipped: 0 };
  const week = isoWeekKey(nowMs);
  const dueRes = await authStoreFetch(env, `/auth-store/digest/due?week=${encodeURIComponent(week)}`, {
    method: 'GET',
  });
  if (!dueRes.ok) return { sent: 0, skipped: 0 };
  const dueData = (await dueRes.json().catch(() => ({}))) as {
    subscriptions?: Array<{ workspaceSlug: string; email: string }>;
  };
  const subs = dueData.subscriptions ?? [];
  const appHost = env.APP_HOST || 'getbrel.com';
  let sent = 0;
  let skipped = 0;

  for (const sub of subs) {
    try {
      const previewRes = await forwardToWorkspace(env, sub.workspaceSlug, '/digest/preview', { method: 'POST' });
      const previewData = (await previewRes.json().catch(() => ({}))) as {
        preview?: import('./types.js').DigestPreview;
      };
      if (!previewRes.ok || !previewData.preview) {
        skipped += 1;
        continue;
      }
      const msg = buildWeeklyDigestEmail({
        preview: previewData.preview,
        workspaceName: 'your store',
        appHost,
      });
      await sendDigestEmail(env, { to: sub.email, ...msg, appHost });
      await Promise.all([
        forwardToWorkspace(env, sub.workspaceSlug, '/digest/mark-sent', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ week }),
        }),
        authStoreFetch(env, '/auth-store/digest/mark-sent', {
          method: 'POST',
          body: JSON.stringify({ workspaceSlug: sub.workspaceSlug, week }),
        }),
      ]);
      sent += 1;
    } catch {
      skipped += 1;
    }
  }
  return { sent, skipped };
}

export default {
  fetch: app.fetch,
  request: app.request.bind(app) as typeof app.request,
  scheduled(_controller: ScheduledController, env: BrelEnv, ctx: ExecutionContext) {
    ctx.waitUntil(runScheduledDigests(env));
  },
};
