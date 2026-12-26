import { describe, expect, it } from 'vitest';
import { computePkceChallenge, decryptSecret, encryptSecret, generateTotpCode, isCurrentSecretVersion } from './auth-crypto.ts';
import app, { LinkWorkspaceDO, runScheduledDigests, type BrelEnv } from './index.ts';
import {
  exchangeShopifyAccessToken,
  fetchRecentShopifyOrders,
  refreshShopifyAccessToken,
  registerShopifyWebhooks,
  registerShopifyWebPixel,
  shopifyGraphql,
  verifyShopifyOAuthHmac,
} from './shopify-api.ts';
import { buildShopifyCustomPixelScript } from './shopify.ts';
import { verifyStripeAccount } from './stripe-api.ts';
import { isPrivateOrLoopbackHost, isSafeHttpUrl, parseUserAgent, sha256Hex } from './utils.ts';

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createTestAccessKeyMaterial() {
  const keyPair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;

  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  const kid = 'test-access-kid-1';
  const jwksJson = JSON.stringify({
    keys: [
      {
        ...publicJwk,
        kid,
        alg: 'RS256',
        use: 'sig',
      },
    ],
  });

  async function signJwt(payload: Record<string, unknown>, overrideKid = kid): Promise<string> {
    const headerB64 = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: overrideKid }));
    const payloadB64 = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${headerB64}.${payloadB64}`;
    const sigBuffer = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      keyPair.privateKey,
      new TextEncoder().encode(signingInput),
    );
    return `${signingInput}.${base64UrlEncode(new Uint8Array(sigBuffer))}`;
  }

  return { jwksJson, signJwt, kid };
}

async function loginDevSession(env: BrelEnv, email = 'dev@brel.local'): Promise<string> {
  const password = 'StrongTestPassword!2026';
  let authRes = await app.request(
    '/api/auth/register',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, name: 'Test User' }),
    },
    env,
  );
  if (authRes.status === 409) {
    authRes = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      },
      env,
    );
  }
  expect([200, 201]).toContain(authRes.status);
  const preCookie = (authRes.headers.get('Set-Cookie') ?? '').match(/brel_session=[^;]+/)?.[0];
  expect(preCookie).toBeTruthy();

  const authJson = (await authRes.json()) as { user: { mfaEnrolled: boolean } };
  if (!authJson.user.mfaEnrolled) {
    const setupRes = await app.request(
      '/api/auth/mfa/totp/setup',
      { method: 'POST', headers: { Cookie: preCookie! } },
      env,
    );
    expect(setupRes.status).toBe(200);
    const { secret } = (await setupRes.json()) as { secret: string };
    const code = await generateTotpCode(secret);
    const verifyRes = await app.request(
      '/api/auth/mfa/totp/verify-setup',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: preCookie! },
        body: JSON.stringify({ code }),
      },
      env,
    );
    expect(verifyRes.status).toBe(200);
    const mfaCookie = (verifyRes.headers.get('Set-Cookie') ?? '').match(/brel_session=[^;]+/)?.[0];
    expect(mfaCookie).toBeTruthy();
    return mfaCookie!;
  }
  return preCookie!;
}

interface SqliteDb {
  prepare(sql: string): {
    all(...args: unknown[]): Record<string, SqlStorageValue>[];
    run(...args: unknown[]): void;
  };
}

const sqliteSpec = 'node:sqlite';
const { DatabaseSync } = (await import(sqliteSpec)) as {
  DatabaseSync: new (path: string) => SqliteDb;
};

function createMemoryWorkspaceEnv(secret = 'test-signing-secret', envOverrides: Partial<BrelEnv> = {}): BrelEnv {
  const namespaces = new Map<string, LinkWorkspaceDO>();

  function makeDo(name: string): LinkWorkspaceDO {
    const db = new DatabaseSync(':memory:');
    const sqlStorage = {
      exec(query: string, ...bindings: SqlStorageValue[]) {
        const stmt = db.prepare(query);
        const trimmed = query.trim().toUpperCase();
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
          const rows = stmt.all(...bindings);
          return {
            toArray: () => rows,
            one: () => rows[0]!,
          };
        }
        stmt.run(...bindings);
        return {
          toArray: () => [],
          one: () => ({}),
        };
      },
    };

    const fakeState = {
      id: { toString: () => name, name },
      storage: { sql: sqlStorage },
    } as unknown as DurableObjectState;

    return new LinkWorkspaceDO(fakeState, { ...envOverrides });
  }

  const fakeNamespace = {
    idFromName(name: string) {
      return name as unknown as DurableObjectId;
    },
    get(id: DurableObjectId) {
      const key = String(id);
      let instance = namespaces.get(key);
      if (!instance) {
        instance = makeDo(key);
        namespaces.set(key, instance);
      }
      return {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const req = input instanceof Request ? input : new Request(input, init);
          if (req.redirect !== 'manual') {
            throw new Error(`DO stub.fetch must use redirect: 'manual' (got ${req.redirect})`);
          }
          return instance!.fetch(req);
        },
      } as unknown as DurableObjectStub;
    },
  } as unknown as DurableObjectNamespace;

  return {
    APP_ENV: 'test',
    APP_NAME: 'Brel',
    APP_SIGNING_SECRET: secret,
    WORKSPACES: fakeNamespace,
    ...envOverrides,
  };
}

describe('Brel Utils & Security Guards', () => {
  it('validates http(s) URLs and rejects private SSRF hosts', () => {
    expect(isSafeHttpUrl('https://cloudflare.com/workers')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>')).toBe(false);

    expect(isPrivateOrLoopbackHost('localhost')).toBe(true);
    expect(isPrivateOrLoopbackHost('127.0.0.1')).toBe(true);
    expect(isPrivateOrLoopbackHost('0.0.0.0')).toBe(true);
    expect(isPrivateOrLoopbackHost('169.254.169.254')).toBe(true);
    expect(isPrivateOrLoopbackHost('10.0.2.15')).toBe(true);
    expect(isPrivateOrLoopbackHost('192.168.1.1')).toBe(true);
    expect(isPrivateOrLoopbackHost('[::1]')).toBe(true);
    expect(isPrivateOrLoopbackHost('::')).toBe(true);
    expect(isPrivateOrLoopbackHost('[::ffff:127.0.0.1]')).toBe(true);
    expect(isPrivateOrLoopbackHost('[fc00::1]')).toBe(true);
    expect(isPrivateOrLoopbackHost('[fe80::1]')).toBe(true);
    expect(isPrivateOrLoopbackHost('example.com')).toBe(false);
    expect(isPrivateOrLoopbackHost('fcbarcelona.com')).toBe(false);
    expect(isPrivateOrLoopbackHost('fdic.gov')).toBe(false);
  });

  it('parses user agents cleanly', () => {
    expect(parseUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1')).toMatchObject({
      device: 'Mobile',
      os: 'iOS',
      browser: 'Safari',
      isSocialBot: false,
    });
    expect(parseUserAgent('Twitterbot/1.0').isSocialBot).toBe(true);
  });
});

describe('Brel Worker & SQLite Durable Object API', () => {
  it('allows personal emails to register with PBKDF2 password, blocks workspace access until MFA is verified, and issues rotated session cookie', async () => {
    const env = createMemoryWorkspaceEnv();

    const health = await app.request('/api/health', {}, env);
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, app: 'brel', mfaRequired: true, personalEmailsAllowed: true });

    // Demo login must be rejected
    const demoRes = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ demo: true }),
      },
      env,
    );
    expect(demoRes.status).toBe(400);

    // Register personal email with strong password
    const regRes = await app.request(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@gmail.com', password: 'CorrectHorseBatteryStaple!9' }),
      },
      env,
    );
    expect(regRes.status).toBe(201);
    const preCookie = (regRes.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    expect(preCookie).toContain('brel_session=');

    // Day-0 frictionless activation: new user can access /api/links and create a link right away
    const day0Links = await app.request('/api/links', { headers: { Cookie: preCookie } }, env);
    expect(day0Links.status).toBe(200);

    // Step-Up 2FA protects sensitive mutations before MFA enrollment
    for (const [path, body] of [
      ['/api/domains', { hostname: 'go.stepup.local' }],
      ['/api/agent-keys', { name: 'Step-Up Key' }],
      ['/api/billing/checkout', { interval: 'yearly', plan: 'pro' }],
    ] as const) {
      const blocked = await app.request(
        path,
        { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: preCookie }, body: JSON.stringify(body) },
        env,
      );
      expect(blocked.status).toBe(403);
      expect(await blocked.json()).toMatchObject({ ok: false, code: 'MFA_REQUIRED', stepUp: true, mfaEnrolled: false });
    }

    // Enroll TOTP MFA
    const setupRes = await app.request(
      '/api/auth/mfa/totp/setup',
      { method: 'POST', headers: { Cookie: preCookie } },
      env,
    );
    const { secret } = (await setupRes.json()) as { secret: string };
    const code = await generateTotpCode(secret);
    const verifyRes = await app.request(
      '/api/auth/mfa/totp/verify-setup',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: preCookie },
        body: JSON.stringify({ code }),
      },
      env,
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as { recoveryCodes: string[]; user: { email: string; mfaVerified: boolean } };
    expect(verifyJson.recoveryCodes.length).toBe(10);
    expect(verifyJson.user.mfaVerified).toBe(true);
    const verifiedCookie = (verifyRes.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    expect(verifiedCookie).not.toBe(preCookie);

    // Pre-MFA cookie must now be invalidated (session rotation)
    const staleCheck = await app.request('/api/auth/me', { headers: { Cookie: preCookie } }, env);
    expect(await staleCheck.json()).toMatchObject({ authenticated: false });

    // Opt-in always-on 2-step sign-in policy enforces MFA on workspace reads after re-login
    const policyRes = await app.request(
      '/api/auth/mfa/policy',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: verifiedCookie },
        body: JSON.stringify({ requireMfaAlways: true }),
      },
      env,
    );
    expect(policyRes.status).toBe(200);
    expect(await policyRes.json()).toMatchObject({ ok: true, requireMfaAlways: true });

    // Re-login requires MFA step-up; replay of the same TOTP code is blocked; recovery code works once
    const reloginRes = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@gmail.com', password: 'CorrectHorseBatteryStaple!9' }),
      },
      env,
    );
    expect(reloginRes.status).toBe(200);
    const reloginCookie = (reloginRes.headers.get('Set-Cookie') ?? '').split(';')[0]!;

    // Pre-MFA re-login cookie must NOT be able to enroll a new TOTP secret or passkey
    const bypassTotpSetup = await app.request(
      '/api/auth/mfa/totp/setup',
      { method: 'POST', headers: { Cookie: reloginCookie } },
      env,
    );
    expect(bypassTotpSetup.status).toBe(403);
    expect(await bypassTotpSetup.json()).toMatchObject({ code: 'MFA_REQUIRED' });

    const bypassPasskeyReg = await app.request(
      '/api/auth/passkey/register/options',
      { method: 'POST', headers: { Cookie: reloginCookie } },
      env,
    );
    expect(bypassPasskeyReg.status).toBe(403);
    expect(await bypassPasskeyReg.json()).toMatchObject({ code: 'MFA_REQUIRED' });

    const replayRes = await app.request(
      '/api/auth/mfa/totp/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: reloginCookie },
        body: JSON.stringify({ code }),
      },
      env,
    );
    expect(replayRes.status).toBe(401);
    expect(await replayRes.json()).toMatchObject({ code: 'TOTP_REPLAYED' });

    const recCode = verifyJson.recoveryCodes[0]!;
    const recOk = await app.request(
      '/api/auth/mfa/recovery/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: reloginCookie },
        body: JSON.stringify({ code: recCode }),
      },
      env,
    );
    expect(recOk.status).toBe(200);

    // Re-using same recovery code must fail
    const recAgain = await app.request(
      '/api/auth/mfa/recovery/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: verifiedCookie },
        body: JSON.stringify({ code: recCode }),
      },
      env,
    );
    expect(recAgain.status).toBe(401);

    // Cannot disable last MFA factor
    const disableLast = await app.request(
      '/api/auth/mfa/totp/disable',
      { method: 'POST', headers: { Cookie: verifiedCookie } },
      env,
    );
    expect(disableLast.status).toBe(400);
    expect(await disableLast.json()).toMatchObject({ code: 'LAST_MFA_FACTOR' });

    // Verified cookie succeeds on /api/auth/me
    const meRes = await app.request('/api/auth/me', { headers: { Cookie: verifiedCookie } }, env);
    expect(await meRes.json()).toMatchObject({
      ok: true,
      authenticated: true,
      mfaVerified: true,
      user: { email: 'alice@gmail.com' },
    });
  });

  it('blocks SSRF targets on /api/metatags', async () => {
    const env = createMemoryWorkspaceEnv();
    const unauthRes = await app.request('/api/metatags?url=https%3A%2F%2Fexample.com', {}, env);
    expect(unauthRes.status).toBe(401);

    const sessionCookie = await loginDevSession(env);
    for (const bad of [
      'http://127.0.0.1:8787/api/health',
      'http://localhost:3000',
      'http://169.254.169.254/latest/meta-data',
      'http://10.0.0.5/admin',
      'javascript:alert(1)',
    ]) {
      const res = await app.request(
        `/api/metatags?url=${encodeURIComponent(bad)}`,
        { headers: { Cookie: sessionCookie } },
        env,
      );
      expect(res.status).toBe(400);
    }
  });

  it('supports link CRUD, geo/iOS routing, password gate, OG bot cloaking, and lead/sale attribution', async () => {
    const env = createMemoryWorkspaceEnv();

    // Unauthenticated API access must fail closed (401)
    const unauthLinksRes = await app.request('/api/links', {}, env);
    expect(unauthLinksRes.status).toBe(401);

    const sessionCookie = await loginDevSession(env);

    // Create tags & folders
    const tagRes = await app.request(
      '/api/tags',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ name: 'Campaign', color: '#f97316' }),
      },
      env,
    );
    expect(tagRes.status).toBe(201);
    const { tag } = (await tagRes.json()) as { tag: { id: string } };

    // Create smart link with Geo + iOS + UTM + Custom OG
    const createRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          key: 'promo',
          url: 'https://example.com/default',
          ios: 'https://apps.apple.com/promo',
          geo: { JP: 'https://example.jp/promo' },
          utmSource: 'newsletter',
          utmMedium: 'email',
          utmCampaign: 'winter',
          title: 'Custom Promo Card',
          description: 'Cloaked social summary',
          proxy: true,
          trackConversion: true,
          tagIds: [tag.id],
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const { link } = (await createRes.json()) as { link: { id: string; key: string } };

    // 1. Geo routing via __geo=JP override (includes 90-day brel_id click cookie & query param)
    const jpRedirect = await app.request('/r/promo?__geo=JP', {}, env);
    expect(jpRedirect.status).toBe(302);
    const jpClickId = jpRedirect.headers.get('X-Click-Id') ?? '';
    expect(jpClickId).toMatch(/^clk_/);
    const jpLoc = jpRedirect.headers.get('Location') ?? '';
    expect(jpLoc).toContain('https://example.jp/promo?');
    expect(jpLoc).toContain('utm_source=newsletter&utm_medium=email&utm_campaign=winter');
    expect(jpLoc).toContain(`brel_id=${jpClickId}`);
    const jpCookie = jpRedirect.headers.get('Set-Cookie') ?? '';
    expect(jpCookie).toContain(`brel_id=${jpClickId}`);
    expect(jpCookie).toContain('Max-Age=7776000');
    expect(jpRedirect.headers.get('X-Route-Reason')).toBe('geo:JP');

    // 2. Device routing via iOS UA
    const iosRedirect = await app.request(
      '/r/promo',
      { headers: { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' } },
      env,
    );
    expect(iosRedirect.status).toBe(302);
    expect(iosRedirect.headers.get('Location')).toContain('https://apps.apple.com/promo');
    expect(iosRedirect.headers.get('X-Route-Reason')).toBe('device:iOS');

    // 3. Social bot OG card preview
    const botRes = await app.request(
      '/r/promo',
      { headers: { 'User-Agent': 'Twitterbot/1.0' } },
      env,
    );
    expect(botRes.status).toBe(200);
    const botHtml = await botRes.text();
    expect(botHtml).toContain('property="og:title" content="Custom Promo Card"');

    // 4. Track Lead and Sale attribution
    const leadRes = await app.request(
      '/api/track/lead',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ slug: 'promo', customerId: 'cust_1', eventName: 'Trial' }),
      },
      env,
    );
    expect(leadRes.status).toBe(201);

    const saleRes = await app.request(
      '/api/track/sale',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ slug: 'promo', customerId: 'cust_1', amountCents: 9900 }),
      },
      env,
    );
    expect(saleRes.status).toBe(201);

    // 5. Verify link counters + events table for DuckDB ingestion
    const listRes = await app.request('/api/links', { headers: { Cookie: sessionCookie } }, env);
    const listBody = (await listRes.json()) as { links: Array<{ id: string; clicks: number; leads: number; sales: number; saleAmountCents: number }> };
    const updated = listBody.links.find((l) => l.id === link.id)!;
    expect(updated.clicks).toBe(2);
    expect(updated.leads).toBe(1);
    expect(updated.sales).toBe(1);
    expect(updated.saleAmountCents).toBe(9900);

    // 6. Password-protected link gate + unlock cookie
    const pwCreate = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          key: 'secret-doc',
          url: 'https://example.com/secret',
          password: 's3cr3t',
        }),
      },
      env,
    );
    expect(pwCreate.status).toBe(201);

    const locked = await app.request('/r/secret-doc', {}, env);
    expect(locked.status).toBe(401);

    const wrongForm = new FormData();
    wrongForm.set('password', 'wrong-pass');
    const wrongUnlock = await app.request(
      '/r/secret-doc/unlock',
      { method: 'POST', body: wrongForm },
      env,
    );
    expect(wrongUnlock.status).toBe(401);

    const form = new FormData();
    form.set('password', 's3cr3t');
    const unlock = await app.request(
      '/r/secret-doc/unlock',
      { method: 'POST', body: form },
      env,
    );
    expect(unlock.status).toBe(303);
    const unlockCookie = (unlock.headers.get('Set-Cookie') ?? '').split(';')[0]!;
    const rawPwHash = await sha256Hex('s3cr3t');
    expect(unlockCookie).not.toContain(rawPwHash);

    const unlocked = await app.request(
      '/r/secret-doc',
      { headers: { Cookie: unlockCookie } },
      env,
    );
    expect(unlocked.status).toBe(302);
    expect(unlocked.headers.get('Location')).toBe('https://example.com/secret');
  });

  it('seeds demo workspace with 1,000+ analytical events for DuckDB-WASM', async () => {
    const env = createMemoryWorkspaceEnv();
    const unauthSeed = await app.request('/api/seed', { method: 'POST' }, env);
    expect(unauthSeed.status).toBe(401);

    const sessionCookie = await loginDevSession(env);
    const seedRes = await app.request(
      '/api/seed',
      { method: 'POST', headers: { Cookie: sessionCookie } },
      env,
    );
    expect(seedRes.status).toBe(200);
    const seedJson = (await seedRes.json()) as { ok: boolean; links: number; events: number };
    expect(seedJson.ok).toBe(true);
    expect(seedJson.links).toBeGreaterThanOrEqual(8);
    expect(seedJson.events).toBeGreaterThan(1100);

    const eventsRes = await app.request(
      '/api/events?limit=2000',
      { headers: { Cookie: sessionCookie } },
      env,
    );
    expect(eventsRes.status).toBe(200);
    const eventsJson = (await eventsRes.json()) as { ok: boolean; count: number; events: unknown[] };
    expect(eventsJson.count).toBeGreaterThan(1100);

    // Zero-PII /api/sales endpoint rejects unauthenticated requests and never leaks raw emails
    const unauthSales = await app.request('/api/sales', {}, env);
    expect(unauthSales.status).toBe(401);

    const salesRes = await app.request(
      '/api/sales?limit=2000',
      { headers: { Cookie: sessionCookie } },
      env,
    );
    expect(salesRes.status).toBe(200);
    const salesJson = (await salesRes.json()) as {
      ok: boolean;
      count: number;
      sales: Array<{
        id: string;
        buyerKey: string;
        clickId: string;
        grossAmountCents: number;
        taxCents: number;
        netAmountCents: number;
        refundedCents: number;
        effectiveCents: number;
        attributionSource: string;
      }>;
    };
    expect(salesJson.ok).toBe(true);
    expect(salesJson.count).toBeGreaterThan(0);
    for (const s of salesJson.sales) {
      expect(s.buyerKey.includes('@')).toBe(false);
      expect(typeof s.grossAmountCents).toBe('number');
      expect(typeof s.taxCents).toBe('number');
      expect(typeof s.netAmountCents).toBe('number');
      expect(typeof s.refundedCents).toBe('number');
      expect(typeof s.effectiveCents).toBe('number');
      expect(typeof s.attributionSource).toBe('string');
      expect(typeof s.clickId).toBe('string');
    }
  });

  it('supports revocable agent API keys and spec-compliant MCP Streamable HTTP tools, resources, and prompts', async () => {
    const env = createMemoryWorkspaceEnv();

    // Seed workspace and verify unauthenticated MCP call fails
    await app.request('/api/seed', { method: 'POST' }, env);
    const unauthMcp = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      },
      env,
    );
    expect(unauthMcp.status).toBe(401);

    // Discovery GET /mcp
    const discRes = await app.request('/mcp', {}, env);
    expect(discRes.status).toBe(200);
    const discJson = (await discRes.json()) as { ok: boolean; tools: unknown[] };
    expect(discJson.ok).toBe(true);
    expect(discJson.tools.length).toBe(12);

    // Register & verify MFA for creator@gmail.com and mint an agent key
    const sessionCookie = await loginDevSession(env, 'creator@gmail.com');
    await app.request('/api/seed', { method: 'POST', headers: { Cookie: sessionCookie } }, env);

    const keyCreate = await app.request(
      '/api/agent-keys',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ name: 'Claude Desktop' }),
      },
      env,
    );
    expect(keyCreate.status).toBe(201);
    const keyPayload = (await keyCreate.json()) as {
      ok: boolean;
      key: { id: string; prefix: string };
      token: string;
    };
    expect(keyPayload.token).toMatch(/^lt_u-[a-f0-9]{16}_/);

    // Listing agent keys must never expose raw token
    const keyListRes = await app.request('/api/agent-keys', { headers: { Cookie: sessionCookie } }, env);
    const keyListJson = (await keyListRes.json()) as { keys: Array<{ id: string; prefix: string }> };
    expect(JSON.stringify(keyListJson)).not.toContain(keyPayload.token);

    const mcpRpc = async (method: string, params?: Record<string, unknown>, id = 10) => {
      const res = await app.request(
        '/mcp',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${keyPayload.token}`,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        },
        env,
      );
      return { res, json: (await res.json()) as { jsonrpc: string; result?: Record<string, unknown>; error?: unknown } };
    };

    const init = await mcpRpc('initialize', { protocolVersion: '2025-03-26', clientInfo: { name: 'test', version: '1' } }, 1);
    expect(init.res.status).toBe(200);
    expect((init.json.result as { serverInfo: { name: string } }).serverInfo.name).toBe('Brel');

    const tools = await mcpRpc('tools/list', {}, 2);
    expect((tools.json.result as { tools: unknown[] }).tools.length).toBe(12);

    const created = await mcpRpc(
      'tools/call',
      {
        name: 'create_link',
        arguments: {
          url: 'https://notion.so/summer-guide',
          slug: 'agent-guide',
          title: 'Summer Guide',
          folder: 'Creator Bio',
          source: 'claude',
        },
      },
      3,
    );
    expect(created.res.status).toBe(200);
    const sc = (created.json.result as { structuredContent: { shortUrl: string } }).structuredContent;
    expect(sc.shortUrl).toContain('/r/agent-guide');

    const listed = await mcpRpc('tools/call', { name: 'list_links', arguments: { search: 'agent-guide' } }, 4);
    expect((listed.json.result as { structuredContent: { count: number } }).structuredContent.count).toBe(1);

    const updated = await mcpRpc(
      'tools/call',
      {
        name: 'update_link',
        arguments: { slug_or_id: 'agent-guide', url: 'https://cal.com/updated-guide' },
      },
      5,
    );
    expect((updated.json.result as { structuredContent: { link: { url: string } } }).structuredContent.link.url).toBe(
      'https://cal.com/updated-guide',
    );

    const summary = await mcpRpc('tools/call', { name: 'get_engagement_summary', arguments: { interval: '30d' } }, 6);
    expect((summary.json.result as { structuredContent: { summary: { clicks: number } } }).structuredContent.summary.clicks).toBeGreaterThan(1000);

    const compared = await mcpRpc(
      'tools/call',
      { name: 'compare_links', arguments: { slugs: ['bio', 'youtube-new'], interval: '30d' } },
      7,
    );
    expect((compared.json.result as { structuredContent: { comparisons: unknown[] } }).structuredContent.comparisons.length).toBe(2);

    const qr = await mcpRpc('tools/call', { name: 'get_qr_code', arguments: { slug: 'agent-guide' } }, 8);
    expect((qr.json.result as { structuredContent: { qrUrl: string } }).structuredContent.qrUrl).toContain('/r/agent-guide?qr=1');

    const resRead = await mcpRpc('resources/read', { uri: 'brel://engagement/30d' }, 9);
    expect((resRead.json.result as { contents: Array<{ mimeType: string }> }).contents[0]!.mimeType).toBe('application/json');

    const promptGet = await mcpRpc('prompts/get', { name: 'weekly_engagement_digest', arguments: { interval: '7d' } }, 10);
    expect((promptGet.json.result as { messages: unknown[] }).messages.length).toBe(1);

    // Revoking key immediately blocks MCP requests with 401
    const revokeRes = await app.request(
      `/api/agent-keys/${keyPayload.key.id}`,
      { method: 'DELETE', headers: { Cookie: sessionCookie } },
      env,
    );
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await mcpRpc('tools/list', {}, 11);
    expect(afterRevoke.res.status).toBe(401);
  });

  it('enforces Cloudflare Access RS256 verification, fail-closed production, workspace isolation, global slug registry, and MCP Portal/Service Token auth', async () => {
    const { jwksJson, signJwt } = await createTestAccessKeyMaterial();
    const baseEnv = createMemoryWorkspaceEnv();

    // 1. Production without CF_ACCESS_* and without APP_SIGNING_SECRET must fail closed
    const misconfiguredProdEnv = {
      ...baseEnv,
      APP_ENV: 'production',
      APP_SIGNING_SECRET: '',
    } as BrelEnv;

    const misconfiguredLinks = await app.request('/api/links', {}, misconfiguredProdEnv);
    expect(misconfiguredLinks.status).toBe(503);
    const misconfiguredPayload = (await misconfiguredLinks.json()) as { code?: string };
    expect(misconfiguredPayload.code).toBe('AUTH_NOT_CONFIGURED');

    const disabledDevLogin = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@gmail.com' }),
      },
      misconfiguredProdEnv,
    );
    expect(disabledDevLogin.status).toBe(503);

    // 2. Production with Cloudflare Access configured
    const teamDomain = 'myteam.cloudflareaccess.com';
    const aud = 'test-aud-tag-123';
    const accessEnv = {
      ...baseEnv,
      APP_ENV: 'production',
      CF_ACCESS_TEAM_DOMAIN: teamDomain,
      CF_ACCESS_AUD: aud,
      CF_ACCESS_JWKS_JSON: jwksJson,
    } as BrelEnv;

    const accessModeDevLogin = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'alice@gmail.com' }),
      },
      accessEnv,
    );
    expect(accessModeDevLogin.status).toBe(403);

    const nowSec = Math.floor(Date.now() / 1000);
    const iss = 'https://myteam.cloudflareaccess.com';

    // Missing / malformed / wrong-aud / wrong-iss / expired tokens -> 401
    expect((await app.request('/api/links', {}, accessEnv)).status).toBe(401);
    expect(
      (
        await app.request(
          '/api/links',
          { headers: { 'Cf-Access-Jwt-Assertion': 'not.a.jwt' } },
          accessEnv,
        )
      ).status,
    ).toBe(401);

    const wrongAudJwt = await signJwt({
      iss,
      aud: ['wrong-aud'],
      sub: 'usr-alice',
      email: 'alice@gmail.com',
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 300,
    });
    expect(
      (
        await app.request(
          '/api/links',
          { headers: { 'Cf-Access-Jwt-Assertion': wrongAudJwt } },
          accessEnv,
        )
      ).status,
    ).toBe(401);

    const wrongIssJwt = await signJwt({
      iss: 'https://evil.cloudflareaccess.com',
      aud: [aud],
      sub: 'usr-alice',
      email: 'alice@gmail.com',
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 300,
    });
    expect(
      (
        await app.request(
          '/api/links',
          { headers: { 'Cf-Access-Jwt-Assertion': wrongIssJwt } },
          accessEnv,
        )
      ).status,
    ).toBe(401);

    const expiredJwt = await signJwt({
      iss,
      aud: [aud],
      sub: 'usr-alice',
      email: 'alice@gmail.com',
      iat: nowSec - 600,
      nbf: nowSec - 600,
      exp: nowSec - 60,
    });
    expect(
      (
        await app.request(
          '/api/links',
          { headers: { 'Cf-Access-Jwt-Assertion': expiredJwt } },
          accessEnv,
        )
      ).status,
    ).toBe(401);

    // 3. Valid Alice and Bob Access JWTs -> isolated workspaces + slug registry + no spoofing
    const aliceJwt = await signJwt({
      iss,
      aud: [aud],
      sub: 'usr-alice-sub',
      email: 'alice@gmail.com',
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 3600,
    });
    const bobJwt = await signJwt({
      iss,
      aud: [aud],
      sub: 'usr-bob-sub',
      email: 'bob@yahoo.com',
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 3600,
    });

    const aliceMeRes = await app.request(
      '/api/auth/me',
      { headers: { 'Cf-Access-Jwt-Assertion': aliceJwt } },
      accessEnv,
    );
    expect(aliceMeRes.status).toBe(200);
    const aliceMe = (await aliceMeRes.json()) as {
      authenticated: boolean;
      authMode: string;
      user: { workspaceSlug: string; email: string } | null;
    };
    expect(aliceMe.authenticated).toBe(true);
    expect(aliceMe.authMode).toBe('cloudflare-access');
    const aliceExpectedWs = `u-${(await sha256Hex('usr-alice-sub')).slice(0, 16)}`;
    expect(aliceMe.user?.workspaceSlug).toBe(aliceExpectedWs);

    // Alice creates a link with key 'alice-promo'
    const aliceCreateRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': aliceJwt,
        },
        body: JSON.stringify({
          key: 'alice-promo',
          url: 'https://example.com/alice-offer',
          title: 'Alice Offer',
        }),
      },
      accessEnv,
    );
    expect(aliceCreateRes.status).toBe(201);

    // Bob cannot see Alice's link even with ?w= or X-Workspace-Slug spoofing
    const bobSpoofQueryRes = await app.request(
      `/api/links?w=${aliceExpectedWs}`,
      {
        headers: {
          'Cf-Access-Jwt-Assertion': bobJwt,
          'X-Workspace-Slug': aliceExpectedWs,
        },
      },
      accessEnv,
    );
    expect(bobSpoofQueryRes.status).toBe(200);
    const bobLinks = (await bobSpoofQueryRes.json()) as { links: Array<{ key: string }> };
    expect(bobLinks.links.some((l) => l.key === 'alice-promo')).toBe(false);

    // Bob gets 409 trying to claim Alice's slug
    const bobConflictRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': bobJwt,
        },
        body: JSON.stringify({
          key: 'alice-promo',
          url: 'https://evil.example.com/phish',
        }),
      },
      accessEnv,
    );
    expect(bobConflictRes.status).toBe(409);

    // Anonymous visitor resolves /r/alice-promo cleanly via __global_registry__
    const anonRedirectRes = await app.request('/r/alice-promo', {}, accessEnv);
    expect(anonRedirectRes.status).toBe(302);
    expect(anonRedirectRes.headers.get('location')).toBe('https://example.com/alice-offer');

    // Dev switch-workspace endpoint is disabled in cloudflare-access mode
    const switchDisabledRes = await app.request(
      '/api/auth/switch-workspace',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': bobJwt,
        },
        body: JSON.stringify({ workspaceSlug: aliceExpectedWs }),
      },
      accessEnv,
    );
    expect(switchDisabledRes.status).toBe(403);

    // 4. Cloudflare MCP Server Portal (user Access JWT, no Bearer token needed)
    const portalCreateRes = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': aliceJwt,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'create_link',
            arguments: {
              url: 'https://example.com/portal-created',
              slug: 'portal-link',
              title: 'Portal Link',
            },
          },
        }),
      },
      accessEnv,
    );
    expect(portalCreateRes.status).toBe(200);
    const portalListRes = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': aliceJwt,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'list_links',
            arguments: { search: 'portal-link' },
          },
        }),
      },
      accessEnv,
    );
    expect(portalListRes.status).toBe(200);
    const portalListText = await portalListRes.text();
    expect(portalListText).toContain('portal-link');
    expect((await app.request('/r/portal-link', {}, accessEnv)).status).toBe(302);

    // 5. Cloudflare Service Token JWT + header-only Authorization: Bearer on /mcp
    const aliceKeyRes = await app.request(
      '/api/agent-keys',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': aliceJwt,
        },
        body: JSON.stringify({ name: 'CF Service Agent' }),
      },
      accessEnv,
    );
    expect(aliceKeyRes.status).toBe(201);
    const aliceKeyPayload = (await aliceKeyRes.json()) as { token: string };

    const serviceTokenJwt = await signJwt({
      iss,
      aud: [aud],
      common_name: 'brel-agent-service-token',
      iat: nowSec - 10,
      nbf: nowSec - 10,
      exp: nowSec + 3600,
    });

    // Rejects service token without Bearer header
    const svcNoBearer = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': serviceTokenJwt,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }),
      },
      accessEnv,
    );
    expect(svcNoBearer.status).toBe(401);

    // Rejects ?token= query param auth even with service token JWT
    const svcQueryToken = await app.request(
      `/mcp?token=${encodeURIComponent(aliceKeyPayload.token)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': serviceTokenJwt,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list', params: {} }),
      },
      accessEnv,
    );
    expect(svcQueryToken.status).toBe(401);

    // Accepts service token JWT + Authorization: Bearer header
    const svcValid = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Cf-Access-Jwt-Assertion': serviceTokenJwt,
          Authorization: `Bearer ${aliceKeyPayload.token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: { name: 'list_links', arguments: { search: 'alice-promo' } },
        }),
      },
      accessEnv,
    );
    expect(svcValid.status).toBe(200);
    expect(await svcValid.text()).toContain('alice-promo');
  });

  it('tracks click-to-purchase via 90-day brel_id cookie, direct checkout, promo code fallback, and Stripe webhooks (pre-tax, renewals, dedup, refunds, disputes)', async () => {
    const env = createMemoryWorkspaceEnv();
    const sessionCookie = await loginDevSession(env);

    async function signStripeWebhook(
      rawBody: string,
      secret: string,
      timestamp = Math.floor(Date.now() / 1000),
    ): Promise<string> {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const buf = await crypto.subtle.sign('HMAC', key, enc.encode(`${timestamp}.${rawBody}`));
      const v1 = Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
      return `t=${timestamp},v1=${v1}`;
    }

    // 1. First-party /s/analytics.js script (writes brel_id)
    const scriptRes = await app.request('/s/analytics.js', {}, env);
    expect(scriptRes.status).toBe(200);
    expect(scriptRes.headers.get('Content-Type')).toContain('javascript');
    const scriptBody = await scriptRes.text();
    expect(scriptBody).toContain('brel_id');
    expect(scriptBody).toContain('86400');
    expect(scriptBody).toContain('buy.stripe.com');
    expect(scriptBody).toContain('stripe-pricing-table');

    // 2. Direct redirect to Stripe Payment Link auto-appends brel_id & client_reference_id
    const plCreate = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          key: 'stripe-buy',
          url: 'https://buy.stripe.com/test_abc',
          trackConversion: true,
        }),
      },
      env,
    );
    expect(plCreate.status).toBe(201);
    const plTap = await app.request('/r/stripe-buy', {}, env);
    expect(plTap.status).toBe(302);
    const plClickId = plTap.headers.get('X-Click-Id')!;
    expect(plTap.headers.get('Location')).toContain(`brel_id=${plClickId}`);
    expect(plTap.headers.get('Location')).toContain(`client_reference_id=brel_id_${plClickId}`);
    expect(plTap.headers.get('Set-Cookie')).toContain(`brel_id=${plClickId}`);
    expect(plTap.headers.get('Set-Cookie')).toContain('Max-Age=7776000');

    // 3. Configure Stripe webhook secret & obtain workspace webhook path
    const whSecret = 'whsec_test_stripe_secret_2026';
    const cfgSaveRes = await app.request(
      '/api/integrations/stripe',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ webhookSecret: whSecret, cookieDays: 90 }),
      },
      env,
    );
    expect(cfgSaveRes.status).toBe(200);
    const cfgJson = (await cfgSaveRes.json()) as {
      ok: boolean;
      config: { webhookToken: string; configured: boolean; webhookUrl: string };
    };
    expect(cfgJson.config.configured).toBe(true);
    const webhookPath = `/webhooks/stripe/${cfgJson.config.webhookToken}`;

    async function postStripeEvent(evt: Record<string, unknown>, overrideSig?: string) {
      const rawBody = JSON.stringify(evt);
      const sig = overrideSig ?? (await signStripeWebhook(rawBody, whSecret));
      return app.request(
        webhookPath,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Stripe-Signature': sig,
          },
          body: rawBody,
        },
        env,
      );
    }

    // Reject tampered signature & expired timestamp (>300s)
    const badSigRes = await postStripeEvent(
      { id: 'evt_bad', type: 'checkout.session.completed', data: { object: {} } },
      't=1700000000,v1=deadbeef',
    );
    expect(badSigRes.status).toBe(401);

    const oldBody = JSON.stringify({ id: 'evt_old', type: 'customer.created', data: { object: {} } });
    const oldSig = await signStripeWebhook(oldBody, whSecret, Math.floor(Date.now() / 1000) - 600);
    const staleRes = await app.request(
      webhookPath,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': oldSig },
        body: oldBody,
      },
      env,
    );
    expect(staleRes.status).toBe(401);

    // 4. Flow 1: Signup -> Subscription -> Cross-Device Renewal (pre-tax & dedup)
    await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ key: 'saas-plan', url: 'https://saas.example.com', trackConversion: true }),
      },
      env,
    );
    const saasClickRes = await app.request('/r/saas-plan', {}, env);
    const saasClickId = saasClickRes.headers.get('X-Click-Id')!;

    const leadTrackRes = await app.request(
      '/api/track/lead',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          clickId: saasClickId,
          customerExternalId: 'usr_901',
          customerEmail: 'buyer@acme.com',
        }),
      },
      env,
    );
    expect(leadTrackRes.status).toBe(201);

    const custEvtRes = await postStripeEvent({
      id: 'evt_str_cust_1',
      type: 'customer.created',
      data: {
        object: {
          id: 'cus_str_901',
          object: 'customer',
          email: 'buyer@acme.com',
          metadata: { brelCustomerExternalId: 'usr_901' },
        },
      },
    });
    expect(custEvtRes.status).toBe(200);
    expect(((await custEvtRes.json()) as { attributed: boolean }).attributed).toBe(true);

    const checkoutSubRes = await postStripeEvent({
      id: 'evt_str_cs_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_sub_1',
          object: 'checkout.session',
          mode: 'subscription',
          payment_status: 'paid',
          customer: 'cus_str_901',
          invoice: 'in_init_1',
          currency: 'usd',
          amount_total: 10890,
          total_details: { amount_tax: 890 },
          metadata: { brelCustomerExternalId: 'usr_901' },
        },
      },
    });
    expect(checkoutSubRes.status).toBe(200);
    expect(((await checkoutSubRes.json()) as { netCents: number }).netCents).toBe(10000);

    // Same initial invoice arriving via invoice.paid must deduplicate & enrich charge ID
    const initInvDupRes = await postStripeEvent({
      id: 'evt_str_inv_init_dup',
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_init_1',
          object: 'invoice',
          customer: 'cus_str_901',
          charge: 'ch_init_1',
          payment_intent: 'pi_init_1',
          amount_paid: 10890,
          tax: 890,
          billing_reason: 'subscription_create',
        },
      },
    });
    expect(initInvDupRes.status).toBe(200);
    expect(((await initInvDupRes.json()) as { deduplicated: boolean }).deduplicated).toBe(true);

    // Month-2 renewal (NO click cookie, NO metadata — attributes via cus_str_901!)
    const renewInvRes = await postStripeEvent({
      id: 'evt_str_inv_renew_2',
      type: 'invoice.paid',
      data: {
        object: {
          id: 'in_renew_2',
          object: 'invoice',
          customer: 'cus_str_901',
          charge: 'ch_renew_2',
          payment_intent: 'pi_renew_2',
          amount_paid: 10890,
          tax: 890,
          currency: 'usd',
          billing_reason: 'subscription_cycle',
        },
      },
    });
    expect(renewInvRes.status).toBe(200);
    expect(((await renewInvRes.json()) as { netCents: number }).netCents).toBe(10000);

    // Duplicate Stripe event ID replay is ignored idempotently
    const replayRes = await postStripeEvent({
      id: 'evt_str_inv_renew_2',
      type: 'invoice.paid',
      data: { object: { id: 'in_renew_2' } },
    });
    expect(replayRes.status).toBe(200);
    expect(((await replayRes.json()) as { duplicate: boolean }).duplicate).toBe(true);

    // 5. Flow 2: Direct-to-Checkout (client_reference_id=brel_id_...)
    await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ key: 'one-time', url: 'https://shop.example.com', trackConversion: true }),
      },
      env,
    );
    const directTap = await app.request('/r/one-time', {}, env);
    const directClickId = directTap.headers.get('X-Click-Id')!;

    const directCheckoutRes = await postStripeEvent({
      id: 'evt_str_direct_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_direct_1',
          object: 'checkout.session',
          mode: 'payment',
          payment_status: 'paid',
          client_reference_id: `brel_id_${directClickId}`,
          payment_intent: 'pi_direct_1',
          currency: 'usd',
          amount_total: 5450,
          total_details: { amount_tax: 450 },
        },
      },
    });
    expect(directCheckoutRes.status).toBe(200);
    expect(((await directCheckoutRes.json()) as { netCents: number; slug: string })).toMatchObject({
      netCents: 5000,
      slug: 'one-time',
    });

    // 6. Flow 3: Promo-code fallback (no click cookie or customer external ID)
    await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          key: 'podcast',
          url: 'https://pod.example.com',
          promoCode: 'PODCAST20',
          trackConversion: true,
        }),
      },
      env,
    );
    const promoCheckoutRes = await postStripeEvent({
      id: 'evt_str_promo_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_promo_1',
          object: 'checkout.session',
          mode: 'payment',
          payment_status: 'paid',
          amount_total: 4000,
          total_details: {
            amount_tax: 0,
            breakdown: {
              discounts: [{ discount: { promotion_code: { code: 'podcast20' } } }],
            },
          },
        },
      },
    });
    expect(promoCheckoutRes.status).toBe(200);
    expect(((await promoCheckoutRes.json()) as { netCents: number; slug: string; attributionSource: string })).toMatchObject({
      netCents: 4000,
      slug: 'podcast',
      attributionSource: 'promo_code',
    });

    // 7. 7-day POST /api/track/sale invoiceId dedup
    const saleManual1 = await app.request(
      '/api/track/sale',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ slug: 'podcast', invoiceId: 'inv_manual_7d', amountCents: 1500 }),
      },
      env,
    );
    expect(saleManual1.status).toBe(201);
    const saleManual2 = await app.request(
      '/api/track/sale',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ slug: 'podcast', invoiceId: 'inv_manual_7d', amountCents: 1500 }),
      },
      env,
    );
    expect(saleManual2.status).toBe(200);
    expect(((await saleManual2.json()) as { deduplicated: boolean }).deduplicated).toBe(true);

    // 8. Refunds (partial 50% -> full refund on ch_renew_2)
    const partialRefundRes = await postStripeEvent({
      id: 'evt_str_ref_part',
      type: 'charge.refunded',
      data: {
        object: {
          id: 'ch_renew_2',
          object: 'charge',
          amount: 10890,
          amount_refunded: 5445,
          refunded: false,
        },
      },
    });
    expect(partialRefundRes.status).toBe(200);
    expect(((await partialRefundRes.json()) as { status: string; effectiveCents: number })).toMatchObject({
      status: 'partial_refund',
      effectiveCents: 5000,
    });

    const fullRefundRes = await postStripeEvent({
      id: 'evt_str_ref_full',
      type: 'charge.refunded',
      data: {
        object: {
          id: 'ch_renew_2',
          object: 'charge',
          amount: 10890,
          amount_refunded: 10890,
          refunded: true,
        },
      },
    });
    expect(fullRefundRes.status).toBe(200);
    expect(((await fullRefundRes.json()) as { status: string; effectiveCents: number })).toMatchObject({
      status: 'refunded',
      effectiveCents: 0,
    });

    // 9. Disputes (created pauses -> won restores -> lost zeros out)
    const disputeOpenRes = await postStripeEvent({
      id: 'evt_str_disp_open',
      type: 'charge.dispute.created',
      data: { object: { id: 'dp_1', payment_intent: 'pi_direct_1', status: 'needs_response' } },
    });
    expect(disputeOpenRes.status).toBe(200);
    expect(((await disputeOpenRes.json()) as { status: string; effectiveCents: number })).toMatchObject({
      status: 'disputed',
      effectiveCents: 0,
    });

    const linksDuringDispute = await app.request('/api/links', { headers: { Cookie: sessionCookie } }, env);
    const oneTimePaused = ((await linksDuringDispute.json()) as { links: Array<{ key: string; sales: number; saleAmountCents: number }> }).links.find(
      (l) => l.key === 'one-time',
    )!;
    expect(oneTimePaused.sales).toBe(0);
    expect(oneTimePaused.saleAmountCents).toBe(0);

    const disputeWonRes = await postStripeEvent({
      id: 'evt_str_disp_won',
      type: 'charge.dispute.closed',
      data: { object: { id: 'dp_1', payment_intent: 'pi_direct_1', status: 'won' } },
    });
    expect(disputeWonRes.status).toBe(200);
    expect(((await disputeWonRes.json()) as { status: string; effectiveCents: number })).toMatchObject({
      status: 'dispute_won',
      effectiveCents: 5000,
    });

    await postStripeEvent({
      id: 'evt_str_disp_open_2',
      type: 'charge.dispute.created',
      data: { object: { id: 'dp_2', charge: 'ch_init_1', status: 'needs_response' } },
    });
    const disputeLostRes = await postStripeEvent({
      id: 'evt_str_disp_lost_2',
      type: 'charge.dispute.closed',
      data: { object: { id: 'dp_2', charge: 'ch_init_1', status: 'lost' } },
    });
    expect(disputeLostRes.status).toBe(200);
    expect(((await disputeLostRes.json()) as { status: string; effectiveCents: number })).toMatchObject({
      status: 'dispute_lost',
      effectiveCents: 0,
    });

    // Final ledger verification
    const convRes = await app.request(
      '/api/integrations/stripe/conversions',
      { headers: { Cookie: sessionCookie } },
      env,
    );
    expect(convRes.status).toBe(200);
    const convJson = (await convRes.json()) as {
      summary: { netRevenueCents: number; activeSales: number; refundedSales: number; disputedSales: number; taxCents: number };
    };
    // Active sales remaining: one-time ($50) + podcast ($40 + $15) = $105 (10500 cents); saas-plan had 1 refunded ($100) + 1 dispute_lost ($100)
    expect(convJson.summary.netRevenueCents).toBe(10500);
    expect(convJson.summary.activeSales).toBe(3);
    expect(convJson.summary.refundedSales).toBe(1);
    expect(convJson.summary.disputedSales).toBe(1);
  });

  it('tracks Shopify storefront cart sync, Web Pixel checkout, HMAC webhooks (pre-tax, dedup, promo fallback, refunds), and shopify simulation', async () => {
    const env = createMemoryWorkspaceEnv();
    const sessionCookie = await loginDevSession(env);

    async function signShopifyWebhook(rawBody: string, secret: string): Promise<string> {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const buf = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
      return btoa(String.fromCharCode(...new Uint8Array(buf)));
    }

    // 1. /s/analytics.js includes Shopify cart attribute sync alongside Stripe decoration
    const scriptRes = await app.request('/s/analytics.js', {}, env);
    expect(scriptRes.status).toBe(200);
    const scriptText = await scriptRes.text();
    expect(scriptText).toContain('cart/update.js');
    expect(scriptText).toContain('syncShopifyCart');

    // 2. Create Shopify product link with Promo Code fallback
    const linkRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          key: 'shop-hoodie',
          url: 'https://coolbrand.myshopify.com/products/hoodie',
          trackConversion: true,
          promoCode: 'CREATOR15',
        }),
      },
      env,
    );
    expect(linkRes.status).toBe(201);

    const tapRes = await app.request('/r/shop-hoodie', {}, env);
    expect(tapRes.status).toBe(302);
    const clickId = tapRes.headers.get('X-Click-Id')!;
    expect(tapRes.headers.get('Location')).toContain(`brel_id=${clickId}`);

    // 3. Configure Shopify secret + store domain & fetch Custom Web Pixel code
    const shpSecret = 'shpss_test_secret_2026';
    const saveCfgRes = await app.request(
      '/api/integrations/shopify',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          shopDomain: 'coolbrand.myshopify.com',
          webhookSecret: shpSecret,
          cookieDays: 90,
        }),
      },
      env,
    );
    expect(saveCfgRes.status).toBe(200);
    const cfgJson = (await saveCfgRes.json()) as {
      config: {
        configured: boolean;
        webhookUrl: string;
        pixelUrl: string;
        customPixelCode: string;
      };
    };
    expect(cfgJson.config.configured).toBe(true);
    expect(cfgJson.config.customPixelCode).toContain('checkout_completed');
    const webhookPath = new URL(cfgJson.config.webhookUrl).pathname;
    const pixelPath = new URL(cfgJson.config.pixelUrl).pathname;

    // 4. Pixel CORS preflight succeeds for sandboxed Shopify checkout origin
    const preflightRes = await app.request(pixelPath, { method: 'OPTIONS' }, env);
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get('Access-Control-Allow-Origin')).toBe('*');

    // 5. Sandboxed Web Pixel checkout_started + checkout_completed (strips $12.90 tax off $141.90)
    const startRes = await app.request(
      pixelPath,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'checkout_started',
          clickId,
          checkoutToken: 'chk_tok_1',
          email: 'buyer@icloud.com',
        }),
      },
      env,
    );
    expect(startRes.status).toBe(200);
    expect(startRes.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const compRes = await app.request(
      pixelPath,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'checkout_completed',
          clickId,
          orderId: '5900112233',
          checkoutToken: 'chk_tok_1',
          customerExternalId: 'shopify_9001',
          email: 'buyer@icloud.com',
          subtotalAmount: '129.00',
          totalTaxAmount: '12.90',
          totalAmount: '141.90',
        }),
      },
      env,
    );
    expect(compRes.status).toBe(200);
    expect(((await compRes.json()) as { netCents: number; taxCents: number })).toMatchObject({
      netCents: 12900,
      taxCents: 1290,
    });

    // 6. Reject invalid HMAC on Shopify webhook (401)
    const badWhRes = await app.request(
      webhookPath,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Hmac-Sha256': 'aW52YWxpZA==',
        },
        body: JSON.stringify({ id: 5900112233, subtotal_price: '129.00' }),
      },
      env,
    );
    expect(badWhRes.status).toBe(401);

    // 7. Signed orders/paid webhook for SAME order deduplicates cleanly with Pixel
    const dupOrderBody = JSON.stringify({
      id: 5900112233,
      financial_status: 'paid',
      subtotal_price: '129.00',
      total_tax: '12.90',
      total_price: '141.90',
      note_attributes: [{ name: 'brel_id', value: clickId }],
      customer: { id: 9001, email: 'buyer@icloud.com' },
    });
    const dupOrderRes = await app.request(
      webhookPath,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Webhook-Id': 'wh_shp_dup_1',
          'X-Shopify-Hmac-Sha256': await signShopifyWebhook(dupOrderBody, shpSecret),
        },
        body: dupOrderBody,
      },
      env,
    );
    expect(dupOrderRes.status).toBe(200);
    expect(((await dupOrderRes.json()) as { deduplicated?: boolean })).toMatchObject({
      deduplicated: true,
    });

    // 8. Signed orders/paid webhook via discount_codes promo fallback (no cookie needed)
    const promoOrderBody = JSON.stringify({
      id: 5900112299,
      financial_status: 'paid',
      currency: 'USD',
      current_subtotal_price: '80.00',
      current_total_tax: '8.00',
      current_total_price: '88.00',
      discount_codes: [{ code: 'CREATOR15', amount: '12.00' }],
      customer: { id: 9002, email: 'promo@gmail.com', first_name: 'Sam', last_name: 'Lee' },
    });
    const promoOrderRes = await app.request(
      webhookPath,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Webhook-Id': 'wh_shp_promo_1',
          'X-Shopify-Hmac-Sha256': await signShopifyWebhook(promoOrderBody, shpSecret),
        },
        body: promoOrderBody,
      },
      env,
    );
    expect(promoOrderRes.status).toBe(200);
    expect(((await promoOrderRes.json()) as { netCents: number; attributionSource: string })).toMatchObject({
      netCents: 8000,
      attributionSource: 'promo_code',
    });

    // 9. Signed refunds/create on first Shopify order adjusts net revenue to $80
    const refundBody = JSON.stringify({
      id: 77001,
      order_id: 5900112233,
      refund_line_items: [{ subtotal: '129.00' }],
    });
    const refundRes = await app.request(
      webhookPath,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'refunds/create',
          'X-Shopify-Webhook-Id': 'wh_shp_ref_1',
          'X-Shopify-Hmac-Sha256': await signShopifyWebhook(refundBody, shpSecret),
        },
        body: refundBody,
      },
      env,
    );
    expect(refundRes.status).toBe(200);
    expect(((await refundRes.json()) as { status: string; effectiveCents: number })).toMatchObject({
      status: 'refunded',
      effectiveCents: 0,
    });

    // 10. Verify unified ledger reports Shopify pre-tax revenue ($80 net, 1 refunded)
    const convRes = await app.request('/api/integrations/stripe/conversions', { headers: { Cookie: sessionCookie } }, env);
    expect(convRes.status).toBe(200);
    const convJson = (await convRes.json()) as {
      summary: {
        netRevenueCents: number;
        shopifyRevenueCents: number;
        stripeRevenueCents: number;
        shopifySales: number;
        refundedSales: number;
      };
    };
    expect(convJson.summary).toMatchObject({
      netRevenueCents: 8000,
      shopifyRevenueCents: 8000,
      stripeRevenueCents: 0,
      shopifySales: 1,
      refundedSales: 1,
    });
  });

  it('logs MCP link mutations in agent_activity and supports undo + restore', async () => {
    const env = createMemoryWorkspaceEnv();
    const sessionCookie = await loginDevSession(env);

    const keyRes = await app.request(
      '/api/agent-keys',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({ name: 'Claude Desktop' }),
      },
      env,
    );
    expect(keyRes.status).toBe(201);
    const { token } = (await keyRes.json()) as { token: string };

    const mcpCreateRes = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'create_link',
            arguments: {
              url: 'https://example.com/grinder',
              slug: 'undo-test',
              title: 'Grinder Undo Test',
            },
          },
        }),
      },
      env,
    );
    expect(mcpCreateRes.status).toBe(200);

    const actRes = await app.request('/api/agent-activity', { headers: { Cookie: sessionCookie } }, env);
    expect(actRes.status).toBe(200);
    const actJson = (await actRes.json()) as {
      ok: boolean;
      activities: Array<{ id: string; actor: string; action: string; slug: string; undone: boolean }>;
    };
    expect(actJson.ok).toBe(true);
    const createdEntry = actJson.activities.find((a) => a.slug === 'undo-test');
    expect(createdEntry).toBeDefined();
    expect(createdEntry?.actor).toBe('Claude Desktop');
    expect(createdEntry?.action).toBe('create_link');
    expect(createdEntry?.undone).toBe(false);

    // Undo deletes the link
    const undoRes = await app.request(
      `/api/agent-activity/${createdEntry!.id}/undo`,
      { method: 'POST', headers: { Cookie: sessionCookie } },
      env,
    );
    expect(undoRes.status).toBe(200);
    const undoJson = (await undoRes.json()) as { activity: { undone: boolean } };
    expect(undoJson.activity.undone).toBe(true);

    const afterUndoLinks = (await (
      await app.request('/api/links', { headers: { Cookie: sessionCookie } }, env)
    ).json()) as { links: Array<{ key: string }> };
    expect(afterUndoLinks.links.some((l) => l.key === 'undo-test')).toBe(false);

    // Restore brings the link back
    const restoreRes = await app.request(
      `/api/agent-activity/${createdEntry!.id}/undo`,
      { method: 'POST', headers: { Cookie: sessionCookie } },
      env,
    );
    expect(restoreRes.status).toBe(200);
    const restoreJson = (await restoreRes.json()) as { activity: { undone: boolean } };
    expect(restoreJson.activity.undone).toBe(false);

    const afterRestoreLinks = (await (
      await app.request('/api/links', { headers: { Cookie: sessionCookie } }, env)
    ).json()) as { links: Array<{ key: string }> };
    expect(afterRestoreLinks.links.some((l) => l.key === 'undo-test')).toBe(true);
  });

  it('enforces CSRF Origin rejection, OAuth PKCE S256 state binding, and Shopify OAuth HMAC validation', async () => {
    const env = {
      ...createMemoryWorkspaceEnv(),
      OAUTH_SANDBOX_BASE: 'http://127.0.0.1:12113',
      SHOPIFY_API_KEY: 'test_key',
      SHOPIFY_API_SECRET: 'test_secret_xyz',
    } as BrelEnv;
    const sessionCookie = await loginDevSession(env, 'sec@gmail.com');

    // Cross-origin CSRF POST must be rejected
    const csrfRes = await app.request(
      'https://app.brel.local/api/links',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: sessionCookie,
          Origin: 'https://evil.example',
        },
        body: JSON.stringify({ url: 'https://example.com' }),
      },
      env,
    );
    expect(csrfRes.status).toBe(403);
    expect(await csrfRes.json()).toMatchObject({ code: 'CSRF_REJECTED' });

    // OAuth start generates S256 PKCE challenge + HttpOnly state cookie
    const oauthStart = await app.request(
      'https://app.brel.local/api/auth/oauth/google/start',
      {},
      env,
    );
    expect(oauthStart.status).toBe(302);
    const loc = new URL(oauthStart.headers.get('Location')!);
    expect(loc.searchParams.get('code_challenge_method')).toBe('S256');
    expect(loc.searchParams.get('code_challenge')?.length).toBeGreaterThan(20);
    expect(loc.searchParams.get('nonce')?.length).toBeGreaterThan(10);
    expect(oauthStart.headers.get('Set-Cookie')).toContain('brel_oauth_state=');
    expect(oauthStart.headers.get('Set-Cookie')).toContain('HttpOnly');

    // OAuth callback with tampered state must fail CSRF guard
    const tamperedCb = await app.request(
      `https://app.brel.local/api/auth/oauth/google/callback?code=abc&state=wrong-state`,
      { headers: { Cookie: (oauthStart.headers.get('Set-Cookie') ?? '').split(';')[0]! } },
      env,
    );
    expect(tamperedCb.status).toBe(302);
    expect(tamperedCb.headers.get('Location')).toContain('auth_error=');

    // PKCE challenge computation check
    const ch = await computePkceChallenge('verifier-123');
    expect(ch).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Shopify OAuth HMAC verifier rejects tampered query params
    const params = new URLSearchParams({
      code: 'shp_code_1',
      shop: 'demo.myshopify.com',
      state: 'st1',
      timestamp: '1700000000',
    });
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode('test_secret_xyz'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const msg = 'code=shp_code_1&shop=demo.myshopify.com&state=st1&timestamp=1700000000';
    const sig = Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg))), (b) => b.toString(16).padStart(2, '0')).join('');
    params.set('hmac', sig);
    expect(await verifyShopifyOAuthHmac(params, 'test_secret_xyz')).toBe(true);
    params.set('shop', 'attacker.myshopify.com');
    expect(await verifyShopifyOAuthHmac(params, 'test_secret_xyz')).toBe(false);

    // Pre-registration takeover defense: unverified password account without MFA gets password cleared on verified OAuth link
    const preReg = await app.request(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'victim@gmail.com', password: 'AttackerPassword!123' }),
      },
      env,
    );
    expect(preReg.status).toBe(201);

    const stub = env.WORKSPACES!.get(env.WORKSPACES!.idFromName('__auth_store__'));
    const linkRes = await stub.fetch(
      new Request('https://auth.internal/auth-store/oauth-upsert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Brel-Signing-Secret': env.APP_SIGNING_SECRET! },
        body: JSON.stringify({
          provider: 'google',
          providerSub: 'google-sub-victim',
          email: 'victim@gmail.com',
          emailVerified: true,
          name: 'Real Owner',
        }),
        redirect: 'manual',
      }),
    );
    expect(linkRes.status).toBe(200);

    const oldPwdAttempt = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'victim@gmail.com', password: 'AttackerPassword!123' }),
      },
      env,
    );
    expect(oldPwdAttempt.status).toBe(401);
  });

  it('supports custom brand domains CRUD, conflict check, Host root/expired redirects, and parent-domain cookie', async () => {
    const env = createMemoryWorkspaceEnv();
    const sessionA = await loginDevSession(env, 'brand-a@gmail.com');
    const sessionB = await loginDevSession(env, 'brand-b@gmail.com');

    // Add domain for workspace A
    const addRes = await app.request(
      '/api/domains',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA },
        body: JSON.stringify({
          hostname: 'go.vancecoffee.local',
          rootRedirect: 'https://vancecoffee.com',
          expiredRedirect: 'https://vancecoffee.com/shop',
        }),
      },
      env,
    );
    expect(addRes.status).toBe(201);
    const { domain } = (await addRes.json()) as { domain: { id: string; hostname: string; status: string; isDefault: boolean } };
    expect(domain.hostname).toBe('go.vancecoffee.local');
    expect(domain.isDefault).toBe(true);
    expect(domain.status).toBe('pending');

    // Cross-workspace conflict rejected with 409
    const conflictRes = await app.request(
      '/api/domains',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionB },
        body: JSON.stringify({ hostname: 'go.vancecoffee.local' }),
      },
      env,
    );
    expect(conflictRes.status).toBe(409);

    // Verify in dev mode -> active
    const verifyRes = await app.request(
      `/api/domains/${domain.id}/verify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA },
        body: JSON.stringify({ devVerify: true }),
      },
      env,
    );
    expect(verifyRes.status).toBe(200);
    const verifyJson = (await verifyRes.json()) as { domain: { status: string } };
    expect(verifyJson.domain.status).toBe('active');

    // Host header root redirect
    const rootRes = await app.request(
      'https://go.vancecoffee.local/',
      { headers: { Host: 'go.vancecoffee.local' } },
      env,
    );
    expect(rootRes.status).toBe(302);
    expect(rootRes.headers.get('Location')).toBe('https://vancecoffee.com');

    // Create active & expired links and test custom host routing + parent-domain cookie + expired safety net
    await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA },
        body: JSON.stringify({ key: 'brand-live', url: 'https://vancecoffee.com/fall', trackConversion: true }),
      },
      env,
    );
    await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionA },
        body: JSON.stringify({
          key: 'brand-old',
          url: 'https://vancecoffee.com/old',
          expiresAt: '2020-01-01T00:00:00.000Z',
        }),
      },
      env,
    );

    const liveRes = await app.request(
      'https://go.vancecoffee.local/brand-live',
      { headers: { Host: 'go.vancecoffee.local' } },
      env,
    );
    expect(liveRes.status).toBe(302);
    expect(liveRes.headers.get('Location')).toContain('https://vancecoffee.com/fall');
    expect(liveRes.headers.get('Set-Cookie')).toContain('Domain=.vancecoffee.local');

    const expRes = await app.request(
      'https://go.vancecoffee.local/brand-old',
      { headers: { Host: 'go.vancecoffee.local' } },
      env,
    );
    expect(expRes.status).toBe(302);
    expect(expRes.headers.get('Location')).toBe('https://vancecoffee.com/shop');
  });

  it('persists branded qrStyle and enforces sponsor report privacy, passcode lock, and disabled states', async () => {
    const env = createMemoryWorkspaceEnv();
    const session = await loginDevSession(env, 'creator-qr@gmail.com');

    const createRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({
          key: 'sponsor-vid',
          url: 'https://vancecoffee.com/grinder',
          title: 'DF64 Review',
          trackConversion: true,
          qrStyle: {
            fgColor: '#0F5132',
            bgColor: '#FFFFFF',
            logoMode: 'initials',
            logoText: 'VC',
            layout: 'card',
            brandTitle: 'Vance Coffee',
            caption: 'Scan for 15% off',
          },
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const { link } = (await createRes.json()) as {
      link: { id: string; qrStyle: { fgColor: string; logoText: string; caption: string } | null };
    };
    expect(link.qrStyle).toMatchObject({ fgColor: '#0F5132', logoText: 'VC', caption: 'Scan for 15% off' });

    // Record 1 click and 1 sale on the link
    const tap = await app.request('/r/sponsor-vid', {}, env);
    const clickId = tap.headers.get('X-Click-Id')!;
    await app.request(
      '/api/track/sale',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({ clickId, amount: 12900 }),
      },
      env,
    );

    // Save report: sales OFF, passcode ON
    const saveRep = await app.request(
      `/api/links/${link.id}/report`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({
          enabled: true,
          brandName: 'Vance Coffee Co.',
          campaignTitle: 'DF64 Grinder Review',
          showClicks: true,
          showSales: false,
          showOrders: true,
          passcode: 'GRIND26',
        }),
      },
      env,
    );
    expect(saveRep.status).toBe(200);
    const { report } = (await saveRep.json()) as { report: { token: string; hasPasscode: boolean } };
    expect(report.hasPasscode).toBe(true);

    // Public GET while locked leaks ZERO totals
    const lockedRes = await app.request(`/api/public/report/${report.token}`, {}, env);
    expect(lockedRes.status).toBe(200);
    const lockedJson = (await lockedRes.json()) as { locked?: boolean; totals?: unknown };
    expect(lockedJson.locked).toBe(true);
    expect(lockedJson.totals).toBeUndefined();

    // Wrong passcode -> 401
    const badUnlock = await app.request(
      `/api/public/report/${report.token}/unlock`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: 'WRONG' }),
      },
      env,
    );
    expect(badUnlock.status).toBe(401);

    // Right passcode -> unlocked, clicks=1, orders=1, salesCents=0 (masked!)
    const goodUnlock = await app.request(
      `/api/public/report/${report.token}/unlock`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: 'GRIND26' }),
      },
      env,
    );
    expect(goodUnlock.status).toBe(200);
    const unlockedJson = (await goodUnlock.json()) as {
      showSales: boolean;
      totals: { clicks: number; orders: number; salesCents: number };
    };
    expect(unlockedJson.showSales).toBe(false);
    expect(unlockedJson.totals).toMatchObject({ clicks: 1, orders: 1, salesCents: 0 });

    // Disable report -> returns disabled: true with zero stats
    await app.request(
      `/api/links/${link.id}/report`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({ enabled: false }),
      },
      env,
    );
    const disRes = await app.request(`/api/public/report/${report.token}`, {}, env);
    const disJson = (await disRes.json()) as { disabled?: boolean; totals?: unknown };
    expect(disJson.disabled).toBe(true);
    expect(disJson.totals).toBeUndefined();
  });

  it('routes A/B split tests with sticky cookie, attributes sales to variants, ranks by $/click, and locks winner', async () => {
    const env = createMemoryWorkspaceEnv();
    const session = await loginDevSession(env, 'ab-tester@gmail.com');

    const createRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({
          key: 'fall-ab',
          url: 'https://vancecoffee.com/single-kit',
          trackConversion: true,
          testVariants: [
            { label: 'Single Kit', url: 'https://vancecoffee.com/single-kit', percentage: 50 },
            { label: 'Starter Bundle', url: 'https://vancecoffee.com/starter-bundle', percentage: 50 },
          ],
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const { link } = (await createRes.json()) as { link: { id: string } };

    // First visit gets sticky brel_ab_fall-ab cookie
    const firstTap = await app.request('/r/fall-ab', {}, env);
    expect(firstTap.status).toBe(302);
    const firstLoc = firstTap.headers.get('Location')!;
    const setCookies = firstTap.headers.getSetCookie
      ? firstTap.headers.getSetCookie()
      : (firstTap.headers.get('Set-Cookie') ?? '').split(/,(?=\s*[a-zA-Z0-9_-]+=)/);
    const abCookie = setCookies.find((c) => c.trim().startsWith('brel_ab_fall-ab='));
    const ltIdCookie = setCookies.find((c) => c.trim().startsWith('brel_id='));
    expect(abCookie).toBeTruthy();
    expect(ltIdCookie).toBeTruthy();

    // Repeat visit with sticky cookie lands on exact same variant URL
    const abPair = abCookie!.split(';')[0]!.trim();
    const secondTap = await app.request('/r/fall-ab', { headers: { Cookie: abPair } }, env);
    expect(secondTap.status).toBe(302);
    expect(secondTap.headers.get('Location')!.split('?')[0]).toBe(firstLoc.split('?')[0]);

    // Explicitly force variant 1 (Starter Bundle) click and attribute $129 sale
    const varBTap = await app.request('/r/fall-ab', { headers: { Cookie: 'brel_ab_fall-ab=1' } }, env);
    const varBClickId = varBTap.headers.get('X-Click-Id')!;
    expect(varBTap.headers.get('Location')).toContain('starter-bundle');

    const saleRes = await app.request(
      '/api/track/sale',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({ clickId: varBClickId, amount: 12900 }),
      },
      env,
    );
    expect(saleRes.status).toBe(201);

    // Check ab-stats rolls sale onto variant 1 and ranks it as leadingIndex=1
    const statsRes = await app.request(`/api/links/${link.id}/ab-stats`, { headers: { Cookie: session } }, env);
    expect(statsRes.status).toBe(200);
    const stats = (await statsRes.json()) as {
      status: string;
      earlyData: boolean;
      leadingIndex: number | null;
      variants: Array<{ index: number; saleAmountCents: number; orders: number; epcCents: number }>;
    };
    expect(stats.status).toBe('running');
    expect(stats.earlyData).toBe(true);
    expect(stats.leadingIndex).toBe(1);
    const varB = stats.variants.find((v) => v.index === 1)!;
    expect(varB.orders).toBe(1);
    expect(varB.saleAmountCents).toBe(12900);
    expect(varB.epcCents).toBeGreaterThan(0);

    // Lock Page B (index 1) as winner -> fresh visitors always get starter-bundle (even with cookie=0)
    const winRes = await app.request(
      `/api/links/${link.id}/ab-winner`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({ winnerIndex: 1 }),
      },
      env,
    );
    expect(winRes.status).toBe(200);

    const afterWin = await app.request('/r/fall-ab', { headers: { Cookie: 'brel_ab_fall-ab=0' } }, env);
    expect(afterWin.status).toBe(302);
    expect(afterWin.headers.get('Location')).toContain('starter-bundle');
    expect(afterWin.headers.get('X-Route-Reason')).toBe('ab:winner');
  });

  it('routes 3 hosts cleanly (getbrel.com / brel.cc / BYO), protects /s/analytics.js & /track.js, and enforces 3-tier quotas', async () => {
    const env: BrelEnv = {
      ...createMemoryWorkspaceEnv(),
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
      ASSETS: {
        fetch: async () => new Response('<html><body>Brel SPA</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        }),
      } as unknown as Fetcher,
    };
    const session = await loginDevSession(env, 'brel-hosts@gmail.com');

    // Create link + public report + custom domain
    const linkRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({ key: 'launch', url: 'https://example.com/launch', trackConversion: true }),
      },
      env,
    );
    expect(linkRes.status).toBe(201);
    const { link } = (await linkRes.json()) as { link: { id: string } };

    const rptRes = await app.request(
      `/api/links/${link.id}/report`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({ enabled: true, brandName: 'Brel Brand', showClicks: true, showSales: false, showOrders: true }),
      },
      env,
    );
    expect(rptRes.status).toBe(200);
    const { report } = (await rptRes.json()) as { report: { token: string } };

    // Reserved platform host rejected
    const reservedRes = await app.request(
      '/api/domains',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({ hostname: 'brel.cc' }),
      },
      env,
    );
    expect(reservedRes.status).toBe(400);
    expect(await reservedRes.json()).toMatchObject({ code: 'RESERVED_DOMAIN' });

    const domRes = await app.request(
      '/api/domains',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: session },
        body: JSON.stringify({ hostname: 'go.brand.local' }),
      },
      env,
    );
    expect(domRes.status).toBe(201);

    // Canonical www redirect & fallback origin guard
    const wwwRedir = await app.request('/pricing?a=1', { headers: { Host: 'www.getbrel.com' } }, env);
    expect(wwwRedir.status).toBe(301);
    expect(wwwRedir.headers.get('Location')).toBe('https://getbrel.com/pricing?a=1');

    const cnameRedir = await app.request('/', { headers: { Host: 'cname.brel.cc' } }, env);
    expect(cnameRedir.status).toBe(302);
    expect(cnameRedir.headers.get('Location')).toBe('https://getbrel.com/?ref=cname.brel.cc');
    expect((await app.request('/api/links', { headers: { Host: 'cname.brel.cc' } }, env)).status).toBe(404);

    // Plane 2: brel.cc root -> 302 getbrel.com, /:slug -> redirect w/ brel_id, /api/* & /mcp -> 404
    const shortRoot = await app.request('/', { headers: { Host: 'brel.cc' } }, env);
    expect(shortRoot.status).toBe(302);
    expect(shortRoot.headers.get('Location')).toBe('https://getbrel.com/?ref=brel.cc');

    const shortTap = await app.request('/launch', { headers: { Host: 'brel.cc' } }, env);
    expect(shortTap.status).toBe(302);
    expect(shortTap.headers.get('Location')).toContain('brel_id=');

    expect((await app.request('/api/links', { headers: { Host: 'brel.cc' } }, env)).status).toBe(404);
    expect((await app.request('/mcp', { method: 'POST', headers: { Host: 'brel.cc' } }, env)).status).toBe(404);

    // Plane 3: go.brand.local /:slug -> first-party cookie, /api/links -> 404, public report JSON -> 200
    const byoTap = await app.request('/launch', { headers: { Host: 'go.brand.local' } }, env);
    expect(byoTap.status).toBe(302);
    expect(byoTap.headers.get('Set-Cookie') ?? '').toContain('Domain=.brand.local');
    expect((await app.request('/api/links', { headers: { Host: 'go.brand.local' } }, env)).status).toBe(404);
    expect((await app.request(`/api/public/report/${report.token}`, { headers: { Host: 'go.brand.local' } }, env)).status).toBe(200);

    // Route precedence: /s/analytics.js & /track.js return JS; /s/:token returns SPA HTML
    const sJs = await app.request('/s/analytics.js', { headers: { Host: 'getbrel.com' } }, env);
    expect(sJs.status).toBe(200);
    expect(sJs.headers.get('Content-Type')).toContain('javascript');

    const trackJs = await app.request('/track.js', { headers: { Host: 'getbrel.com' } }, env);
    expect(trackJs.status).toBe(200);
    expect(trackJs.headers.get('Content-Type')).toContain('javascript');

    const sReport = await app.request(`/s/${report.token}`, { headers: { Host: 'getbrel.com' } }, env);
    expect(sReport.status).toBe(200);
    expect(sReport.headers.get('Content-Type')).toContain('text/html');

    // 2-tier trial billing defaults (no free forever plan) & production Free domain quota enforcement
    const billRes = await app.request('/api/billing/status', { headers: { Cookie: session } }, env);
    expect(billRes.status).toBe(200);
    expect(await billRes.json()).toMatchObject({
      plan: 'free',
      linkLimit: 0,
      clickLimit: 0,
      domainLimit: 0,
      revenuePreviewDays: null,
    });

    const prodEnv = createMemoryWorkspaceEnv('prod-signing-secret', {
      APP_ENV: 'production',
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
    });
    const prodSession = await loginDevSession(prodEnv, 'prod-free@gmail.com');
    const prodDomRes = await app.request(
      '/api/domains',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: prodSession },
        body: JSON.stringify({ hostname: 'go.prodcheck.com' }),
      },
      prodEnv,
    );
    expect(prodDomRes.status).toBe(402);
    expect(await prodDomRes.json()).toMatchObject({ code: 'PLAN_UPGRADE_REQUIRED' });

    // Production link creation requires an active trial or paid plan
    const blockedLink = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: prodSession },
        body: JSON.stringify({ url: 'https://example.com/product', key: 'blockedlink' }),
      },
      prodEnv,
    );
    expect(blockedLink.status).toBe(402);
    expect(await blockedLink.json()).toMatchObject({ code: 'PLAN_UPGRADE_REQUIRED' });

    // Once workspace is trialing Pro, public URLs work and raw IPv4 URLs are rejected
    const prodMe = (await (await app.request('/api/auth/me', { headers: { Cookie: prodSession } }, prodEnv)).json()) as {
      user: { workspaceSlug: string };
    };
    const stub = prodEnv.WORKSPACES!.get(prodEnv.WORKSPACES!.idFromName(prodMe.user.workspaceSlug));
    await stub.fetch('https://do.local/billing/subscription', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'pro', status: 'trialing', interval: 'yearly' }),
      redirect: 'manual',
    });
    const ipLink = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: prodSession },
        body: JSON.stringify({ url: 'http://1.2.3.4/phish', key: 'iplinktest' }),
      },
      prodEnv,
    );
    expect(ipLink.status).toBe(400);
    expect(await ipLink.json()).toMatchObject({ code: 'UNSAFE_DESTINATION_URL' });
    const allowedLink = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: prodSession },
        body: JSON.stringify({ url: 'https://example.com/product', key: 'trialok' }),
      },
      prodEnv,
    );
    expect(allowedLink.status).toBe(201);

    // Disposable email domains blocked on register
    const burnerRes = await app.request(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'bot@mailinator.com', password: 'StrongPassword!1234' }),
      },
      prodEnv,
    );
    expect(burnerRes.status).toBe(400);
    expect(await burnerRes.json()).toMatchObject({ code: 'DISPOSABLE_EMAIL_BLOCKED' });

    // Confirm $0 14-day trial Checkout session sets status=trialing and plan=pro
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const targetUrl = String(input);
      if (targetUrl.includes('/v1/checkout/sessions/cs_trial_test')) {
        return new Response(
          JSON.stringify({
            id: 'cs_trial_test',
            status: 'complete',
            payment_status: 'no_payment_required',
            customer: 'cus_trial_123',
            subscription: 'sub_trial_123',
            metadata: {
              brelWorkspaceSlug: prodMe.user.workspaceSlug,
              brelPlan: 'pro',
              brelInterval: 'yearly',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return origFetch(input, init);
    }) as typeof fetch;
    try {
      const stripeEnv = { ...prodEnv, STRIPE_SECRET_KEY: 'sk_test_mock_key_123' };
      const confirmRes = await app.request(
        '/api/billing/confirm-session',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: prodSession },
          body: JSON.stringify({ sessionId: 'cs_trial_test' }),
        },
        stripeEnv,
      );
      expect(confirmRes.status).toBe(200);
      expect(await confirmRes.json()).toMatchObject({
        plan: 'pro',
        status: 'trialing',
        clickLimit: 25000,
        domainLimit: 1,
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('serves /privacy and /terms HTML on app host and redirects them from short host', async () => {
    const env = createMemoryWorkspaceEnv('prod-signing-secret', {
      APP_ENV: 'production',
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
    });

    const privRes = await app.request('https://getbrel.com/privacy', {}, env);
    expect(privRes.status).toBe(200);
    expect(privRes.headers.get('Content-Type')).toContain('text/html');
    const privHtml = await privRes.text();
    expect(privHtml).toContain('Ontario, Canada');
    expect(privHtml).not.toContain('1001855977');
    expect(privHtml).toContain('United States');
    expect(privHtml).toContain('Canada');
    expect(privHtml).not.toMatch(/Cloudflare|Durable Objects|HMAC|HttpOnly|WebAuthn|brel_id/i);
    expect(privHtml).toContain('support@getbrel.com');
    expect(privHtml).toContain('Google API Services User Data Policy');
    expect(privHtml).toContain('Microsoft Clarity');

    const termsRes = await app.request('https://getbrel.com/terms', {}, env);
    expect(termsRes.status).toBe(200);
    expect(termsRes.headers.get('Content-Type')).toContain('text/html');
    const termsHtml = await termsRes.text();
    expect(termsHtml).toContain('14-day');
    expect(termsHtml).toContain('$29/mo');
    expect(termsHtml).toContain('$288/yr');
    expect(termsHtml).toContain('$79/mo');
    expect(termsHtml).toContain('$780/yr');
    expect(termsHtml).toContain('all-time');
    expect(termsHtml).toContain('never pauses during traffic spikes');
    expect(termsHtml).toContain('Scale');
    expect(termsHtml).toContain('support@getbrel.com');
    expect(termsHtml.toLowerCase()).toContain('phishing');

    const shortPriv = await app.request('https://brel.cc/privacy', {}, env);
    expect(shortPriv.status).toBe(302);
    expect(shortPriv.headers.get('Location')).toBe('https://getbrel.com/privacy');

    const shortTerms = await app.request('https://brel.cc/terms', {}, env);
    expect(shortTerms.status).toBe(302);
    expect(shortTerms.headers.get('Location')).toBe('https://getbrel.com/terms');
  });

  it('supports passwordless 6-digit email sign-in codes with rate/attempt limits and single-use verification', async () => {
    const sent: Array<{ to: string; subject: string; text: string; html: string; code: string }> = [];
    const baseEnv = createMemoryWorkspaceEnv('otp-signing-secret', {
      APP_ENV: 'production',
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
    });
    const envNoEmail = { ...baseEnv };
    const env = {
      ...baseEnv,
      __TEST_SEND_EMAIL: async (msg: { to: string; subject: string; text: string; html: string; code: string }) => {
        sent.push(msg);
      },
    };

    // 1. /api/auth/me reflects email transport availability
    const meOff = (await (await app.request('https://getbrel.com/api/auth/me', {}, envNoEmail)).json()) as {
      emailCodeEnabled: boolean;
    };
    expect(meOff.emailCodeEnabled).toBe(false);

    const meOn = (await (await app.request('https://getbrel.com/api/auth/me', {}, env)).json()) as {
      emailCodeEnabled: boolean;
    };
    expect(meOn.emailCodeEnabled).toBe(true);

    // 2. Blocks disposable inbox domains
    const dispRes = await app.request(
      'https://getbrel.com/api/auth/email-code/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'bot@mailinator.com' }),
      },
      env,
    );
    expect(dispRes.status).toBe(400);
    expect(((await dispRes.json()) as { code: string }).code).toBe('DISPOSABLE_EMAIL_BLOCKED');
    expect(sent.length).toBe(0);

    // 3. Sends a 6-digit numeric code
    const start1 = await app.request(
      'https://getbrel.com/api/auth/email-code/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'shop@brand.example', name: 'Maya Chen' }),
      },
      env,
    );
    expect(start1.status).toBe(200);
    expect(sent.length).toBe(1);
    const code1 = sent[0]!.code;
    expect(code1).toMatch(/^\d{6}$/);
    expect(sent[0]!.to).toBe('shop@brand.example');
    expect(sent[0]!.subject).toContain(code1);

    // 4. Five wrong attempts invalidate the challenge
    const wrongCode = code1 === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i += 1) {
      const bad = await app.request(
        'https://getbrel.com/api/auth/email-code/verify',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
          body: JSON.stringify({ email: 'shop@brand.example', code: wrongCode }),
        },
        env,
      );
      expect(bad.status).toBe(400);
    }
    const fifthBad = await app.request(
      'https://getbrel.com/api/auth/email-code/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'shop@brand.example', code: wrongCode }),
      },
      env,
    );
    expect(fifthBad.status).toBe(429);
    expect(((await fifthBad.json()) as { code: string }).code).toBe('TOO_MANY_CODE_ATTEMPTS');

    // Old correct code is now dead after lockout
    const deadCorrect = await app.request(
      'https://getbrel.com/api/auth/email-code/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'shop@brand.example', code: code1 }),
      },
      env,
    );
    expect(deadCorrect.status).toBe(400);

    // 5. Fresh code creates verified user & session cookie
    const start2 = await app.request(
      'https://getbrel.com/api/auth/email-code/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'shop@brand.example', name: 'Maya Chen' }),
      },
      env,
    );
    expect(start2.status).toBe(200);
    const code2 = sent[1]!.code;
    const okRes = await app.request(
      'https://getbrel.com/api/auth/email-code/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'shop@brand.example', code: code2 }),
      },
      env,
    );
    expect(okRes.status).toBe(200);
    const cookieHeader = okRes.headers.get('Set-Cookie') ?? '';
    expect(cookieHeader).toContain('brel_session=');
    const okData = (await okRes.json()) as { ok: boolean; user: { id: string; name: string; workspaceSlug: string } };
    expect(okData.user.name).toBe('Maya Chen');

    const meAuthed = (await (
      await app.request('https://getbrel.com/api/auth/me', { headers: { Cookie: cookieHeader.split(';')[0]! } }, env)
    ).json()) as { authenticated: boolean; user: { id: string } };
    expect(meAuthed.authenticated).toBe(true);
    expect(meAuthed.user.id).toBe(okData.user.id);

    // 6. Code cannot be reused
    const reuseRes = await app.request(
      'https://getbrel.com/api/auth/email-code/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'shop@brand.example', code: code2 }),
      },
      env,
    );
    expect(reuseRes.status).toBe(400);

    // 7. Subsequent code signs back into the exact same user & workspace
    const start3 = await app.request(
      'https://getbrel.com/api/auth/email-code/start',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'shop@brand.example' }),
      },
      env,
    );
    expect(start3.status).toBe(200);
    const againRes = await app.request(
      'https://getbrel.com/api/auth/email-code/verify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://getbrel.com' },
        body: JSON.stringify({ email: 'shop@brand.example', code: sent[2]!.code }),
      },
      env,
    );
    expect(againRes.status).toBe(200);
    const againData = (await againRes.json()) as { user: { id: string; workspaceSlug: string } };
    expect(againData.user.id).toBe(okData.user.id);
    expect(againData.user.workspaceSlug).toBe(okData.user.workspaceSlug);
  });

  it('accepts read-only Stripe restricted keys when /v1/account returns 403 and still rejects 401 or non-rk 403', async () => {
    const origFetch = globalThis.fetch;
    try {
      // 1. Read-only rk_test_ key: /v1/account -> 403, /v1/checkout/sessions?limit=1 -> 200
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.endsWith('/v1/account')) {
          return new Response(JSON.stringify({ error: { message: 'Permission denied' } }), {
            status: 403,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (u.includes('/v1/checkout/sessions?limit=1')) {
          return new Response(JSON.stringify({ data: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('unexpected', { status: 500 });
      }) as typeof fetch;

      const testAcct = await verifyStripeAccount('https://api.stripe.com', 'rk_test_mock_readonly');
      expect(testAcct).toEqual({
        id: 'restricted_key',
        businessName: 'Stripe (Read-only)',
        email: '',
        livemode: false,
      });

      const liveAcct = await verifyStripeAccount('https://api.stripe.com', 'rk_live_mock_readonly');
      expect(liveAcct.livemode).toBe(true);

      // 2. Standard sk_ key returning 403 on /v1/account MUST still reject
      await expect(verifyStripeAccount('https://api.stripe.com', 'sk_test_denied')).rejects.toThrow(/Permission denied/);

      // 3. Invalid rk_ key returning 401 MUST still reject
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ error: { message: 'Invalid API Key provided' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await expect(verifyStripeAccount('https://api.stripe.com', 'rk_test_bad')).rejects.toThrow(/Invalid API Key/);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('encrypts webhook secrets with v3 HKDF+AAD, supports legacy v2 fallback, and rotates DATA_ENCRYPTION_KEY cleanly', async () => {
    // 1. Direct v3 round-trip and AAD context enforcement
    const dek1 = 'dek-primary-secret-key-0001';
    const dek2 = 'dek-rotated-secret-key-0002';
    const signingKey = 'legacy-app-signing-secret';
    const ct = await encryptSecret('whsec_super_secret_123', dek1, 'do:ws1:stripe_webhook_secret');
    expect(isCurrentSecretVersion(ct)).toBe(true);
    expect(ct).not.toContain('whsec_super_secret_123');
    expect(await decryptSecret(ct, dek1, [], 'do:ws1:stripe_webhook_secret')).toBe('whsec_super_secret_123');
    // Wrong AAD context MUST fail even with the correct key
    await expect(decryptSecret(ct, dek1, [], 'do:ws2:stripe_webhook_secret')).rejects.toThrow();

    // 2. Legacy v2 ciphertext encrypted with SHA-256(APP_SIGNING_SECRET:brel-field-v2)
    const legacyDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${signingKey}:brel-field-v2`));
    const legacyKey = await crypto.subtle.importKey('raw', legacyDigest, { name: 'AES-GCM' }, false, ['encrypt']);
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const legacyCtBuf = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      legacyKey,
      new TextEncoder().encode('rk_live_legacy_value'),
    );
    const legacyV2 = `v2:${base64UrlEncode(iv)}:${base64UrlEncode(new Uint8Array(legacyCtBuf))}`;
    expect(isCurrentSecretVersion(legacyV2)).toBe(false);
    expect(await decryptSecret(legacyV2, dek1, [signingKey], 'do:ws1:stripe_api_key')).toBe('rk_live_legacy_value');

    // 3. Key rotation: encrypt under dek1, decrypt via dek2 + fallback [dek1]
    expect(await decryptSecret(ct, dek2, [dek1], 'do:ws1:stripe_webhook_secret')).toBe('whsec_super_secret_123');

    // 4. Verify Worker/DO stores Stripe & Shopify webhook secrets encrypted (v3:) with safe prefix & rotates in-place
    const env = createMemoryWorkspaceEnv(signingKey, {
      APP_ENV: 'production',
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
      DATA_ENCRYPTION_KEY: dek1,
    });
    const stub = env.WORKSPACES!.get(env.WORKSPACES!.idFromName('ws-enc-test'));
    const saveStripe = await stub.fetch(
      new Request('https://workspace.internal/integrations/stripe', {
        method: 'PUT',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'X-Brel-Signing-Secret': signingKey,
          'X-Brel-Encryption-Key': dek1,
        },
        body: JSON.stringify({ webhookSecret: 'whsec_test_encrypted_98765' }),
      }),
    );
    expect(saveStripe.status).toBe(200);
    const stripeCfg = ((await saveStripe.json()) as { config: { configured: boolean; secretPrefix: string } }).config;
    expect(stripeCfg.configured).toBe(true);
    expect(stripeCfg.secretPrefix).not.toContain('v3:');
    expect(stripeCfg.secretPrefix).not.toContain('whsec_test_encrypted_98765');

    // Verify encrypted Stripe webhook secret still validates HMAC after rotating dek1 -> dek2
    const rotatedBody = JSON.stringify({ id: 'evt_rot_1', type: 'customer.created', data: { object: { id: 'cus_rot' } } });
    const ts = Math.floor(Date.now() / 1000);
    const hmacKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('whsec_test_encrypted_98765'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sigBuf = await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(`${ts}.${rotatedBody}`));
    const sigHex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');
    const webhookRes = await stub.fetch(
      new Request('https://workspace.internal/webhooks/stripe', {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'Stripe-Signature': `t=${ts},v1=${sigHex}`,
          'X-Brel-Signing-Secret': signingKey,
          'X-Brel-Encryption-Key': dek2,
          'X-Brel-Encryption-Key-Prev': dek1,
        },
        body: rotatedBody,
      }),
    );
    expect(webhookRes.status).toBe(200);

    // Same for Shopify webhook secret encryption
    const saveShopify = await stub.fetch(
      new Request('https://workspace.internal/integrations/shopify', {
        method: 'PUT',
        redirect: 'manual',
        headers: {
          'Content-Type': 'application/json',
          'X-Brel-Signing-Secret': signingKey,
          'X-Brel-Encryption-Key': dek2,
        },
        body: JSON.stringify({ webhookSecret: 'shp_secret_encrypted_54321' }),
      }),
    );
    expect(saveShopify.status).toBe(200);
    const shopifyCfg = ((await saveShopify.json()) as { config: { configured: boolean; secretPrefix: string } }).config;
    expect(shopifyCfg.configured).toBe(true);
    expect(shopifyCfg.secretPrefix).not.toContain('v3:');
    expect(shopifyCfg.secretPrefix).not.toContain('shp_secret_encrypted_54321');
  });

  it('verifies installed track.js script safely with SSRF checks and platform hints', async () => {
    const env = createMemoryWorkspaceEnv('test-verify-script-secret');

    const unauth = await app.request(
      '/api/integrations/verify-script',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: 'https://example.com' }) },
      env,
    );
    expect(unauth.status).toBe(401);

    const reg = await app.request(
      '/api/auth/register',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'script-owner@getbrel.com', password: 'StrongPassword!123', name: 'Script Owner' }),
      },
      env,
    );
    expect(reg.status).toBe(201);
    const cookie = (reg.headers.get('Set-Cookie') ?? '').split(';')[0]!;

    for (const badUrl of ['http://127.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://10.0.0.1/']) {
      const blocked = await app.request(
        '/api/integrations/verify-script',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ url: badUrl }),
        },
        env,
      );
      expect(blocked.status).toBe(400);
    }

    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = (async () =>
        new Response(
          '<!doctype html><html><head><script defer src="https://getbrel.com/track.js"></script></head><body><a href="https://buy.stripe.com/test_abc">Buy</a></body></html>',
          { status: 200, headers: { 'Content-Type': 'text/html' } },
        )) as typeof fetch;

      const foundRes = await app.request(
        '/api/integrations/verify-script',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ url: 'https://merchant.example' }),
        },
        env,
      );
      expect(foundRes.status).toBe(200);
      const foundData = (await foundRes.json()) as { ok: boolean; found: boolean; detectedPlatform: string };
      expect(foundData.ok).toBe(true);
      expect(foundData.found).toBe(true);
      expect(foundData.detectedPlatform).toBe('stripe');

      globalThis.fetch = (async () =>
        new Response('<!doctype html><html><head></head><body>Plain site</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' },
        })) as typeof fetch;

      const missingRes = await app.request(
        '/api/integrations/verify-script',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ url: 'https://merchant.example' }),
        },
        env,
      );
      expect(missingRes.status).toBe(200);
      const missingData = (await missingRes.json()) as { ok: boolean; found: boolean };
      expect(missingData.ok).toBe(true);
      expect(missingData.found).toBe(false);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('enforces 60 req/min rate limit per key on POST /mcp', async () => {
    const env = createMemoryWorkspaceEnv('test-mcp-rate-secret');
    const cookie = await loginDevSession(env, 'mcp-rate@getbrel.com');

    const keyRes = await app.request(
      '/api/agent-keys',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'Rate Test Key' }),
      },
      env,
    );
    expect(keyRes.status).toBe(201);
    const { token } = (await keyRes.json()) as { token: string };

    for (let i = 0; i < 60; i += 1) {
      const okRes = await app.request(
        '/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: i + 1, method: 'tools/list' }),
        },
        env,
      );
      expect(okRes.status).toBe(200);
    }

    const throttled = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ jsonrpc: '2.0', id: 61, method: 'tools/list' }),
      },
      env,
    );
    expect(throttled.status).toBe(429);
    const body = (await throttled.json()) as { error?: { code?: number } };
    expect(body.error?.code).toBe(-32002);
  });

  it('registerShopifyWebPixel creates a pixel, updates existing on TAKEN, and returns null on scope error', async () => {
    const origFetch = globalThis.fetch;
    try {
      // 1. Creates new pixel with exact pixelUrl and cookieDays settings
      const seenVars: Array<Record<string, unknown>> = [];
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { query?: string; variables?: Record<string, unknown> };
        if (payload.variables) seenVars.push(payload.variables);
        return new Response(
          JSON.stringify({ data: { webPixelCreate: { webPixel: { id: 'gid://shopify/WebPixel/101' }, userErrors: [] } } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const createdId = await registerShopifyWebPixel('https://demo.myshopify.com', 'shpat_test', {
        pixelUrl: 'https://getbrel.com/api/pixel/shopify/shpp_abc',
        cookieDays: 90,
      });
      expect(createdId).toBe('gid://shopify/WebPixel/101');
      const createSettings = JSON.parse(
        String(((seenVars[0]?.webPixel as Record<string, unknown>)?.settings) ?? '{}'),
      ) as { pixelUrl?: string; cookieDays?: string };
      expect(createSettings.pixelUrl).toBe('https://getbrel.com/api/pixel/shopify/shpp_abc');
      expect(createSettings.cookieDays).toBe('90');

      // 2. Falls back to lookup + webPixelUpdate when webPixelCreate reports TAKEN
      const calls: string[] = [];
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const payload = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        const q = payload.query ?? '';
        if (q.includes('webPixelCreate')) {
          calls.push('create');
          return new Response(
            JSON.stringify({
              data: {
                webPixelCreate: {
                  webPixel: null,
                  userErrors: [{ code: 'TAKEN', message: 'A web pixel already exists for this app.' }],
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (q.includes('webPixelUpdate')) {
          calls.push('update');
          return new Response(
            JSON.stringify({ data: { webPixelUpdate: { webPixel: { id: 'gid://shopify/WebPixel/202' }, userErrors: [] } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        calls.push('lookup');
        return new Response(
          JSON.stringify({ data: { webPixel: { id: 'gid://shopify/WebPixel/202' } } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const updatedId = await registerShopifyWebPixel('https://demo.myshopify.com', 'shpat_test', {
        pixelUrl: 'https://getbrel.com/api/pixel/shopify/shpp_xyz',
        cookieDays: 180,
      });
      expect(updatedId).toBe('gid://shopify/WebPixel/202');
      expect(calls).toEqual(['create', 'lookup', 'update']);

      // 3. Returns null gracefully when Shopify denies write_pixels scope
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({ errors: [{ message: 'Access denied for webPixelCreate field.' }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )) as typeof fetch;

      const deniedId = await registerShopifyWebPixel('https://demo.myshopify.com', 'shpat_test', {
        pixelUrl: 'https://getbrel.com/api/pixel/shopify/shpp_xyz',
        cookieDays: 90,
      });
      expect(deniedId).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('shopifyGraphql handles string, object, and array errors and registerShopifyWebhooks uses uri on 2026-10', async () => {
    const origFetch = globalThis.fetch;
    try {
      // 1. String errors (HTTP 404)
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ errors: 'Not Found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await expect(shopifyGraphql('https://demo.myshopify.com', 'shpat_test', '{ shop { name } }')).rejects.toThrow(
        /404.*Not Found/,
      );

      // 2. Object errors (HTTP 401)
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ errors: { base: ['Invalid token'] } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await expect(shopifyGraphql('https://demo.myshopify.com', 'shpat_test', '{ shop { name } }')).rejects.toThrow(
        /401.*Invalid token/,
      );

      // 3. Array errors (HTTP 200)
      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ errors: [{ message: 'Access denied' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })) as typeof fetch;
      await expect(shopifyGraphql('https://demo.myshopify.com', 'shpat_test', '{ shop { name } }')).rejects.toThrow(
        /200.*Access denied/,
      );

      // 4. registerShopifyWebhooks posts webhookSubscription.uri to 2026-10
      const requests: Array<{ url: string; body: { variables?: Record<string, unknown> } }> = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
          url: String(input),
          body: JSON.parse(String(init?.body ?? '{}')) as { variables?: Record<string, unknown> },
        });
        return new Response(
          JSON.stringify({
            data: {
              webhookSubscriptionCreate: {
                webhookSubscription: { id: 'gid://shopify/WebhookSubscription/1', topic: 'ORDERS_CREATE' },
                userErrors: [],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const callbackUrl = 'https://getbrel.com/webhooks/shopify/shpw_test';
      const webhookRes = await registerShopifyWebhooks('https://demo.myshopify.com', 'shpat_test', callbackUrl);
      expect(webhookRes.registered).toEqual(['orders/create', 'orders/paid', 'refunds/create']);
      expect(webhookRes.errors).toEqual([]);
      expect(requests[0]?.url).toBe('https://demo.myshopify.com/admin/api/2026-10/graphql.json');
      expect(requests[0]?.body.variables?.webhookSubscription).toEqual({ uri: callbackUrl, format: 'JSON' });

      // 5. registerShopifyWebhooks treats "already been taken" as registered and captures permission userErrors
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { variables?: { topic?: string } };
        const topic = body.variables?.topic ?? '';
        if (topic === 'ORDERS_CREATE') {
          return new Response(
            JSON.stringify({
              data: {
                webhookSubscriptionCreate: {
                  webhookSubscription: null,
                  userErrors: [{ field: ['webhookSubscription'], message: 'Address for this topic has already been taken' }],
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            data: {
              webhookSubscriptionCreate: {
                webhookSubscription: null,
                userErrors: [{ field: ['topic'], message: 'Protected customer data access required' }],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const userErrRes = await registerShopifyWebhooks('https://demo.myshopify.com', 'shpat_test', callbackUrl);
      expect(userErrRes.registered).toEqual(['orders/create']);
      expect(userErrRes.errors).toEqual([
        'ORDERS_PAID: Protected customer data access required',
        'REFUNDS_CREATE: Protected customer data access required',
      ]);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('handles Shopify expiring offline tokens, refresh grant, and encrypted DO storage', async () => {
    const origFetch = globalThis.fetch;
    try {
      const seen: Array<{ contentType: string; body: string }> = [];
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        seen.push({
          contentType: headers.get('Content-Type') ?? '',
          body: String(init?.body ?? ''),
        });
        if (String(init?.body ?? '').includes('grant_type=refresh_token')) {
          return new Response(
            JSON.stringify({
              access_token: 'shpat_rotated_access',
              scope: 'read_orders,write_pixels',
              expires_in: 3600,
              refresh_token: 'shprt_rotated_refresh',
              refresh_token_expires_in: 7776000,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            access_token: 'shpat_expiring_access',
            scope: 'read_orders,write_pixels',
            expires_in: 3600,
            refresh_token: 'shprt_initial_refresh',
            refresh_token_expires_in: 7776000,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const before = Date.now();
      const exchanged = await exchangeShopifyAccessToken('https://demo.myshopify.com', {
        clientId: 'cid',
        clientSecret: 'csec',
        code: 'code123',
      });
      expect(seen[0]?.contentType).toBe('application/x-www-form-urlencoded');
      expect(seen[0]?.body).toContain('expiring=1');
      expect(exchanged.accessToken).toBe('shpat_expiring_access');
      expect(exchanged.refreshToken).toBe('shprt_initial_refresh');
      expect(exchanged.expiresAt).toBeGreaterThanOrEqual(before + 3500 * 1000);
      expect(exchanged.refreshTokenExpiresAt).toBeGreaterThanOrEqual(before + 7775000 * 1000);

      const refreshed = await refreshShopifyAccessToken('https://demo.myshopify.com', {
        clientId: 'cid',
        clientSecret: 'csec',
        refreshToken: 'shprt_initial_refresh',
      });
      expect(seen[1]?.contentType).toBe('application/x-www-form-urlencoded');
      expect(seen[1]?.body).toContain('grant_type=refresh_token');
      expect(seen[1]?.body).toContain('refresh_token=shprt_initial_refresh');
      expect(refreshed.accessToken).toBe('shpat_rotated_access');
      expect(refreshed.refreshToken).toBe('shprt_rotated_refresh');

      // Verify DO persists refresh token encrypted (never exposed in config JSON), returns it via /secret-token, and deletes on DELETE
      const dek = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
      const signingKey = 'test-signing-key-for-shopify-refresh';
      const env = createMemoryWorkspaceEnv(signingKey, {
        APP_ENV: 'production',
        APP_HOST: 'getbrel.com',
        SHORT_HOST: 'brel.cc',
        DATA_ENCRYPTION_KEY: dek,
      });
      const stub = env.WORKSPACES!.get(env.WORKSPACES!.idFromName('ws-shopify-refresh'));
      const headers = {
        'Content-Type': 'application/json',
        'X-Brel-Signing-Secret': signingKey,
        'X-Brel-Encryption-Key': dek,
      };
      const saveRes = await stub.fetch(
        new Request('https://workspace.internal/integrations/shopify/credentials', {
          method: 'POST',
          redirect: 'manual',
          headers,
          body: JSON.stringify({
            shopDomain: 'demo.myshopify.com',
            shopName: 'Demo Shop',
            accessToken: 'shpat_expiring_access',
            refreshToken: 'shprt_secret_at_rest',
            accessTokenExpiresAt: exchanged.expiresAt,
            refreshTokenExpiresAt: exchanged.refreshTokenExpiresAt,
          }),
        }),
      );
      expect(saveRes.status).toBe(200);
      const saveJson = await saveRes.text();
      expect(saveJson).not.toContain('shprt_secret_at_rest');
      expect(saveJson).not.toContain('shpat_expiring_access');

      const tokRes = await stub.fetch(
        new Request('https://workspace.internal/integrations/shopify/secret-token', {
          method: 'GET',
          redirect: 'manual',
          headers,
        }),
      );
      expect(tokRes.status).toBe(200);
      const tokData = (await tokRes.json()) as {
        accessToken: string;
        refreshToken: string;
        accessTokenExpiresAt: number;
        refreshTokenExpiresAt: number;
      };
      expect(tokData.accessToken).toBe('shpat_expiring_access');
      expect(tokData.refreshToken).toBe('shprt_secret_at_rest');
      expect(tokData.accessTokenExpiresAt).toBe(Math.round(exchanged.expiresAt!));
      expect(tokData.refreshTokenExpiresAt).toBe(Math.round(exchanged.refreshTokenExpiresAt!));

      const delRes = await stub.fetch(
        new Request('https://workspace.internal/integrations/shopify', {
          method: 'DELETE',
          redirect: 'manual',
          headers,
        }),
      );
      expect(delRes.status).toBe(200);
      const tokAfterDel = await stub.fetch(
        new Request('https://workspace.internal/integrations/shopify/secret-token', {
          method: 'GET',
          redirect: 'manual',
          headers,
        }),
      );
      expect(tokAfterDel.status).toBe(404);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('requests Level 1 customer data only (no email, firstName, or lastName) in Shopify order sync and pixel scripts', async () => {
    const origFetch = globalThis.fetch;
    try {
      let capturedQuery = '';
      globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
        capturedQuery = body.query ?? '';
        return new Response(
          JSON.stringify({
            data: {
              orders: {
                edges: [
                  {
                    node: {
                      id: 'gid://shopify/Order/555',
                      legacyResourceId: '555',
                      name: '#1001',
                      currencyCode: 'USD',
                      taxesIncluded: false,
                      discountCodes: ['VIP10'],
                      customAttributes: [{ key: 'brel_id', value: 'clk_abc123' }],
                      customer: { id: 'gid://shopify/Customer/999' },
                      subtotalPriceSet: { shopMoney: { amount: '100.00', currencyCode: 'USD' } },
                      totalTaxSet: { shopMoney: { amount: '8.00', currencyCode: 'USD' } },
                      totalPriceSet: { shopMoney: { amount: '108.00', currencyCode: 'USD' } },
                    },
                  },
                ],
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const orders = await fetchRecentShopifyOrders('https://demo.myshopify.com', 'shpat_test', 10);
      expect(capturedQuery).toContain('customer { id }');
      expect(capturedQuery).not.toMatch(/\b(email|firstName|lastName)\b/);
      expect(orders).toHaveLength(1);
      expect(orders[0]).not.toHaveProperty('email');
      expect(orders[0]?.customer).toEqual({ id: '999' });

      const customPixel = buildShopifyCustomPixelScript({
        origin: 'https://getbrel.com',
        pixelToken: 'shpp_test',
        cookieDays: 90,
      });
      expect(customPixel).not.toContain('checkout.email');
      expect(customPixel).not.toContain('checkout?.email');
      expect(customPixel).toContain('checkout.order?.customer?.id');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('serves plain-English /help/shopify KB and logs structured errors with SHP- ref on invalid Shopify domain', async () => {
    const env = createMemoryWorkspaceEnv('test-shopify-help-secret', {
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
      SHOPIFY_API_KEY: 'shp_key_test',
      SHOPIFY_API_SECRET: 'shp_secret_test',
    });

    const helpRes = await app.request('https://getbrel.com/help/shopify', undefined, env);
    expect(helpRes.status).toBe(200);
    const helpHtml = await helpRes.text();
    expect(helpHtml).toContain('.myshopify.com');
    expect(helpHtml).toContain('Troubleshooting your Shopify connection');
    expect(helpHtml.toLowerCase()).not.toContain('1-click');
    expect(helpHtml.toLowerCase()).not.toContain('web pixel');
    expect(helpHtml.toLowerCase()).not.toContain('webhook');
    expect(helpHtml.toLowerCase()).not.toContain('oauth');

    const cookie = await loginDevSession(env, 'help-owner@getbrel.com');

    const origError = console.error;
    const capturedLogs: string[] = [];
    console.error = (...args: unknown[]) => {
      capturedLogs.push(args.map((a) => String(a)).join(' '));
    };
    try {
      const startRes = await app.request(
        'https://getbrel.com/api/integrations/shopify/oauth/start?shop=not-a-shopify-domain.com',
        { headers: { Cookie: cookie }, redirect: 'manual' },
        env,
      );
      expect(startRes.status).toBe(302);
      const loc = startRes.headers.get('location') ?? '';
      const locUrl = new URL(loc, 'https://getbrel.com');
      expect(locUrl.searchParams.get('tab')).toBe('conversions');
      expect(locUrl.searchParams.get('shopify_error')).toContain('.myshopify.com');
      const ref = locUrl.searchParams.get('shopify_ref') ?? '';
      expect(ref).toMatch(/^SHP-[A-Z0-9]+$/);
      expect(capturedLogs.some((l) => l.includes('oauth_start_invalid_shop') && l.includes(ref))).toBe(true);
    } finally {
      console.error = origError;
    }
  });

  it('inherits click geo/device on conversions and never fabricates San Francisco or US defaults', async () => {
    async function signShopifyWebhook(rawBody: string, secret: string): Promise<string> {
      const enc = new TextEncoder();
      const key = await crypto.subtle.importKey(
        'raw',
        enc.encode(secret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const buf = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
      return btoa(String.fromCharCode(...new Uint8Array(buf)));
    }

    const env = createMemoryWorkspaceEnv('test-geo-inherit-secret', {
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
    });
    const sessionCookie = await loginDevSession(env, 'geo-owner@getbrel.com');

    // Create a tracked Shopify link with a backup discount code
    const createLinkRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          key: 'geo-board',
          url: 'https://demo.myshopify.com/products/board',
          trackConversion: true,
          promoCode: 'GEO10',
        }),
      },
      env,
    );
    expect(createLinkRes.status).toBe(201);

    // Configure Shopify integration
    const shpSecret = 'shpss_geo_secret_2026';
    const saveCfgRes = await app.request(
      '/api/integrations/shopify',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
        body: JSON.stringify({
          shopDomain: 'demo.myshopify.com',
          webhookSecret: shpSecret,
          cookieDays: 90,
        }),
      },
      env,
    );
    expect(saveCfgRes.status).toBe(200);
    const cfgJson = (await saveCfgRes.json()) as {
      config: { webhookUrl: string; pixelUrl: string };
    };
    const webhookPath = new URL(cfgJson.config.webhookUrl).pathname;
    const pixelPath = new URL(cfgJson.config.pixelUrl).pathname;

    // 1. Click with real Mississauga / Linux Chrome headers
    const clickRes = await app.request(
      '/r/geo-board',
      {
        headers: {
          'X-CF-Country': 'CA',
          'X-CF-Region': 'CA-ON',
          'X-CF-City': 'Mississauga',
          'X-CF-Continent': 'NA',
          'X-CF-Colo': 'YYZ',
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/154.0.0.0 Safari/537.36',
        },
      },
      env,
    );
    expect(clickRes.status).toBe(302);
    const clickId = clickRes.headers.get('X-Click-Id') ?? '';
    expect(clickId).toMatch(/^clk_/);

    // Shopify pixel checkout_started (no CF headers)
    const pixelRes = await app.request(
      pixelPath,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'checkout_started',
          clickId,
          checkoutToken: 'chk_geo_1',
        }),
      },
      env,
    );
    expect(pixelRes.status).toBe(200);

    // Shopify webhook orders/paid for that click (no CF headers)
    const orderBody = JSON.stringify({
      id: 7700112233,
      financial_status: 'paid',
      currency: 'CAD',
      subtotal_price: '100.00',
      total_tax: '13.00',
      total_price: '113.00',
      note_attributes: [{ name: 'brel_id', value: clickId }],
      customer: { id: 4242 },
    });
    const orderRes = await app.request(
      webhookPath,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Webhook-Id': 'wh_geo_1',
          'X-Shopify-Hmac-Sha256': await signShopifyWebhook(orderBody, shpSecret),
        },
        body: orderBody,
      },
      env,
    );
    expect(orderRes.status).toBe(200);

    // 2. Discount-code-only Shopify webhook orders/paid (no prior click)
    const promoBody = JSON.stringify({
      id: 7700112244,
      financial_status: 'paid',
      currency: 'CAD',
      subtotal_price: '50.00',
      total_tax: '6.50',
      total_price: '56.50',
      discount_codes: [{ code: 'GEO10' }],
      customer: { id: 9898 },
    });
    const promoRes = await app.request(
      webhookPath,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Webhook-Id': 'wh_geo_2',
          'X-Shopify-Hmac-Sha256': await signShopifyWebhook(promoBody, shpSecret),
        },
        body: promoBody,
      },
      env,
    );
    expect(promoRes.status).toBe(200);

    // 3. Click with no CF geo headers and no __geo param
    const bareClickRes = await app.request('/r/geo-board', {}, env);
    expect(bareClickRes.status).toBe(302);
    const bareClickId = bareClickRes.headers.get('X-Click-Id') ?? '';

    const eventsRes = await app.request('/api/events?limit=20', { headers: { Cookie: sessionCookie } }, env);
    expect(eventsRes.status).toBe(200);
    const eventsJson = (await eventsRes.json()) as {
      events: Array<{
        id: string;
        eventType: string;
        eventName: string;
        country: string;
        region: string;
        city: string;
        device: string;
        os: string;
      }>;
    };

    const leadEv = eventsJson.events.find((e) => e.eventType === 'lead');
    expect(leadEv).toMatchObject({
      country: 'CA',
      region: 'CA-ON',
      city: 'Mississauga',
      device: 'Desktop',
      os: 'Linux',
    });

    const attributedSale = eventsJson.events.find((e) => e.eventType === 'sale' && e.city === 'Mississauga');
    expect(attributedSale).toMatchObject({
      country: 'CA',
      region: 'CA-ON',
      city: 'Mississauga',
      device: 'Desktop',
      os: 'Linux',
    });

    const promoSale = eventsJson.events.find((e) => e.eventType === 'sale' && e.id !== attributedSale?.id);
    expect(promoSale).toMatchObject({
      country: '',
      city: '',
      device: '',
      os: '',
    });

    const bareClick = eventsJson.events.find((e) => e.id === bareClickId);
    expect(bareClick).toMatchObject({
      country: '',
      city: '',
    });

    expect(eventsJson.events.some((e) => e.city === 'San Francisco')).toBe(false);
  });

  it('supports Phase 3 link/folder fees, repeat buyer sequencing, saved views, and weekly digest', async () => {
    const sentEmails: Array<{ to: string; subject: string; text: string; html: string }> = [];
    const env = createMemoryWorkspaceEnv('test-signing-secret', {
      __TEST_SEND_EMAIL: async (msg) => {
        sentEmails.push(msg);
      },
    });
    const cookie = await loginDevSession(env);

    // 1. Folder fee create & PATCH
    const folderRes = await app.request(
      '/api/folders',
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Creators', description: 'Paid posts', costCents: 30000 }),
      },
      env,
    );
    expect(folderRes.status).toBe(201);
    const folderJson = (await folderRes.json()) as { folder: { id: string; costCents: number | null } };
    expect(folderJson.folder.costCents).toBe(30000);

    const patchFolder = await app.request(
      `/api/folders/${folderJson.folder.id}`,
      {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ costCents: 45000 }),
      },
      env,
    );
    expect(patchFolder.status).toBe(200);
    expect(((await patchFolder.json()) as { folder: { costCents: number } }).folder.costCents).toBe(45000);

    // 2. Link fee create & PATCH
    const linkRes = await app.request(
      '/api/links',
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/p', key: 'creator-1', folderId: folderJson.folder.id, costCents: 15000, trackConversion: true }),
      },
      env,
    );
    expect(linkRes.status).toBe(201);
    const linkJson = (await linkRes.json()) as { link: { id: string; costCents: number | null } };
    expect(linkJson.link.costCents).toBe(15000);

    const patchLink = await app.request(
      `/api/links/${linkJson.link.id}`,
      {
        method: 'PATCH',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ costCents: 20000 }),
      },
      env,
    );
    expect(patchLink.status).toBe(200);
    expect(((await patchLink.json()) as { link: { costCents: number } }).link.costCents).toBe(20000);

    // 3. Buyer repeat sequence across tracked sales (refunded 1st order does not turn 2nd into repeat)
    const trackSale = (amountCents: number, customerExternalId: string) =>
      app.request(
        '/api/track/sale',
        {
          method: 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: amountCents,
            currency: 'usd',
            slug: 'creator-1',
            customerExternalId,
            eventName: 'Order',
          }),
        },
        env,
      );
    expect((await trackSale(5000, 'buyer_1')).status).toBe(201);
    expect((await trackSale(8000, 'buyer_1')).status).toBe(201);
    expect((await trackSale(6000, 'buyer_2')).status).toBe(201);

    const salesRes = await app.request('/api/sales', { headers: { Cookie: cookie } }, env);
    expect(salesRes.status).toBe(200);
    const salesJson = (await salesRes.json()) as {
      sales: Array<{ buyerKey: string; netAmountCents: number; buyerOrderNumber: number; isRepeatBuyer: boolean }>;
    };
    const b1Sales = salesJson.sales
      .filter((s) => s.buyerKey === 'buyer_1')
      .sort((a, b) => a.buyerOrderNumber - b.buyerOrderNumber);
    expect(b1Sales).toHaveLength(2);
    expect(b1Sales[0]).toMatchObject({ buyerOrderNumber: 1, isRepeatBuyer: false });
    expect(b1Sales[1]).toMatchObject({ buyerOrderNumber: 2, isRepeatBuyer: true });
    expect(salesJson.sales.find((s) => s.buyerKey === 'buyer_2')).toMatchObject({
      buyerOrderNumber: 1,
      isRepeatBuyer: false,
    });

    // 4. Saved Views CRUD
    const createView = await app.request(
      '/api/saved-views',
      {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Creators 7d', filters: { interval: '7d', folderId: folderJson.folder.id, bogus: 'ignored' } }),
      },
      env,
    );
    expect(createView.status).toBe(201);
    const viewJson = (await createView.json()) as { view: { id: string; name: string; filters: Record<string, string> } };
    expect(viewJson.view.filters).toEqual({ interval: '7d', folderId: folderJson.folder.id });

    const listViews = await app.request('/api/saved-views', { headers: { Cookie: cookie } }, env);
    expect(((await listViews.json()) as { views: unknown[] }).views).toHaveLength(1);

    const delView = await app.request(`/api/saved-views/${viewJson.view.id}`, { method: 'DELETE', headers: { Cookie: cookie } }, env);
    expect(delView.status).toBe(200);

    // 5. Digest settings, test send, and scheduled cron idempotency
    const saveDigest = await app.request(
      '/api/digest/settings',
      {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, email: 'owner@example.com' }),
      },
      env,
    );
    expect(saveDigest.status).toBe(200);
    const digestState = (await saveDigest.json()) as { enabled: boolean; email: string; preview: { netCents: number } };
    expect(digestState.enabled).toBe(true);
    expect(digestState.email).toBe('owner@example.com');
    expect(digestState.preview.netCents).toBe(19000);

    const sendTest = await app.request(
      '/api/digest/send-test',
      { method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: '{}' },
      env,
    );
    expect(sendTest.status).toBe(200);
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]!.to).toBe('owner@example.com');
    expect(sentEmails[0]!.subject).toContain('$190');

    const nowMon = Date.UTC(2026, 11, 28, 13, 0, 0);
    const run1 = await runScheduledDigests(env, nowMon);
    expect(run1).toEqual({ sent: 1, skipped: 0 });
    expect(sentEmails).toHaveLength(2);

    // Same week must be idempotent (never double-send)
    const run2 = await runScheduledDigests(env, nowMon + 3_600_000);
    expect(run2).toEqual({ sent: 0, skipped: 0 });
    expect(sentEmails).toHaveLength(2);
  });

  it('captures direct ad/UTM/AI visits via Shopify pixel & site pixel without short links, attributes repeat orders, and exposes beacon script', async () => {
    const env = createMemoryWorkspaceEnv('test-direct-capture-secret');
    const cookie = await loginDevSession(env, 'direct-v2@getbrel.com');

    // Fetch Shopify & Stripe integration configs to register pixel tokens
    const shpCfgRes = await app.request('/api/integrations/shopify', { headers: { Cookie: cookie } }, env);
    expect(shpCfgRes.status).toBe(200);
    const shpCfg = ((await shpCfgRes.json()) as { config: { pixelToken: string } }).config;

    const strCfgRes = await app.request('/api/integrations/stripe', { headers: { Cookie: cookie } }, env);
    expect(strCfgRes.status).toBe(200);
    const strCfg = ((await strCfgRes.json()) as { config: { sitePixelToken: string; sitePixelUrl: string } }).config;
    expect(strCfg.sitePixelToken).toMatch(/^site_/);
    expect(strCfg.sitePixelUrl).toContain(`/api/pixel/site/${strCfg.sitePixelToken}`);

    // /track.js includes direct capture + data-site beacon
    const trackRes = await app.request('/track.js', {}, env);
    expect(trackRes.status).toBe(200);
    const trackBody = await trackRes.text();
    expect(trackBody).toContain('/api/pixel/site/');
    expect(trackBody).toContain('fbclid');
    expect(trackBody).toContain('chatgpt.com');

    // 1. Shopify pixel direct Meta ad page_viewed (no brel_id short link)
    const linksBefore = ((await (await app.request('/api/links', { headers: { Cookie: cookie } }, env)).json()) as { links: unknown[] }).links.length;
    const directMetaRes = await app.request(
      `/api/pixel/shopify/${shpCfg.pixelToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'page_viewed',
          isDirect: true,
          clickId: 'dir_meta_test_01',
          url: 'https://shop.example/serum?utm_source=meta&utm_medium=paid_social&utm_campaign=spring_retarget&fbclid=IwAR_test',
          referer: 'https://www.facebook.com/',
        }),
      },
      env,
    );
    expect(directMetaRes.status).toBe(200);
    const directMetaJson = (await directMetaRes.json()) as { recorded: boolean; adPlatform: string; slug: string };
    expect(directMetaJson.recorded).toBe(true);
    expect(directMetaJson.adPlatform).toBe('meta');
    expect(directMetaJson.slug).toBe('direct:meta:spring_retarget');

    // No fake row created inside links table
    const linksAfter = ((await (await app.request('/api/links', { headers: { Cookie: cookie } }, env)).json()) as { links: unknown[] }).links.length;
    expect(linksAfter).toBe(linksBefore);

    // 2. First order attributed via direct click cookie
    const order1 = await app.request(
      `/api/pixel/shopify/${shpCfg.pixelToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'checkout_completed',
          clickId: 'dir_meta_test_01',
          orderId: 'shp_dir_ord_1',
          customerExternalId: 'shopify_99001',
          subtotalAmount: '85.00',
          totalTaxAmount: '6.80',
          totalAmount: '91.80',
          currency: 'USD',
        }),
      },
      env,
    );
    expect(order1.status).toBe(200);
    const o1Json = (await order1.json()) as { handled: boolean; slug: string; netCents: number };
    expect(o1Json.handled).toBe(true);
    expect(o1Json.slug).toBe('direct:meta:spring_retarget');
    expect(o1Json.netCents).toBe(8500);

    // 3. Repeat order by same customerExternalId (no cookie) still resolves to same direct Meta campaign
    const order2 = await app.request(
      `/api/pixel/shopify/${shpCfg.pixelToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'checkout_completed',
          orderId: 'shp_dir_ord_2',
          customerExternalId: 'shopify_99001',
          subtotalAmount: '50.00',
          totalTaxAmount: '4.00',
          totalAmount: '54.00',
          currency: 'USD',
        }),
      },
      env,
    );
    expect(order2.status).toBe(200);
    const o2Json = (await order2.json()) as { handled: boolean; slug: string; netCents: number };
    expect(o2Json.handled).toBe(true);
    expect(o2Json.slug).toBe('direct:meta:spring_retarget');
    expect(o2Json.netCents).toBe(5000);

    // 4. Site pixel captures gclid + AI referrer, deduplicates clickId, ignores plain visits, 404s unknown token
    const badTok = await app.request('/api/pixel/site/site_unknown_token', { method: 'POST', body: '{}' }, env);
    expect(badTok.status).toBe(404);

    const gclidRes = await app.request(
      `/api/pixel/site/${strCfg.sitePixelToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clickId: 'dir_goog_test_01',
          url: 'https://site.example/kit?gclid=CjwK_test_99',
        }),
      },
      env,
    );
    expect(((await gclidRes.json()) as { recorded: boolean; adPlatform: string }).recorded).toBe(true);

    const gclidDup = await app.request(
      `/api/pixel/site/${strCfg.sitePixelToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clickId: 'dir_goog_test_01',
          url: 'https://site.example/kit?gclid=CjwK_test_99',
        }),
      },
      env,
    );
    expect(((await gclidDup.json()) as { deduplicated?: boolean }).deduplicated).toBe(true);

    const aiRes = await app.request(
      `/api/pixel/site/${strCfg.sitePixelToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clickId: 'dir_ai_test_01',
          url: 'https://site.example/serum',
          referer: 'https://chatgpt.com/c/123',
        }),
      },
      env,
    );
    expect(((await aiRes.json()) as { adPlatform: string }).adPlatform).toBe('ai');

    const plainRes = await app.request(
      `/api/pixel/site/${strCfg.sitePixelToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://site.example/about', referer: 'https://site.example/' }),
      },
      env,
    );
    expect(((await plainRes.json()) as { recorded: boolean }).recorded).toBe(false);

    // 5. GET /events and GET /sales expose direct attribution fields
    const evs = ((await (await app.request('/api/events?limit=50', { headers: { Cookie: cookie } }, env)).json()) as {
      events: Array<{ slug: string; attributionSource?: string; adPlatform?: string; clickTokenType?: string }>;
    }).events;
    expect(evs.some((e) => e.slug === 'direct:meta:spring_retarget' && e.adPlatform === 'meta' && e.clickTokenType === 'fbclid')).toBe(true);
    expect(evs.some((e) => e.slug === 'direct:ai:chatgpt.com' && e.attributionSource === 'direct_ai')).toBe(true);

    const sls = ((await (await app.request('/api/sales?limit=20', { headers: { Cookie: cookie } }, env)).json()) as {
      sales: Array<{ slug: string; adPlatform?: string; effectiveCents: number; buyerOrderNumber: number }>;
    }).sales;
    const metaSales = sls.filter((s) => s.slug === 'direct:meta:spring_retarget');
    expect(metaSales).toHaveLength(2);
    expect(metaSales.every((s) => s.adPlatform === 'meta')).toBe(true);
    expect(metaSales.some((s) => s.buyerOrderNumber === 2)).toBe(true);
  });

  it('runs Brel v2 Step 1 partners, anti-hijack rules, refund clawback, portal, payouts, 1099 CSV, and MCP tools', async () => {
    const env = createMemoryWorkspaceEnv();
    const cookie = await loginDevSession(env, 'partners-owner@gmail.com');

    // 1. Create partner (0-day hold for immediate cleared test)
    const createRes = await app.request(
      '/api/partners',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          displayName: 'Maya Lin',
          handle: '@maya',
          email: 'maya@creator.example',
          country: 'US',
          url: 'https://shop.example/serum',
          slug: 'maya-v2',
          promoCode: 'MAYA15',
          commissionType: 'percent',
          commissionBps: 1500,
          holdDays: 0,
          payoutMethod: 'wise',
        }),
      },
      env,
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      partner: { id: string; portalToken: string; linkSlug: string; promoCode: string };
    };
    expect(created.partner.linkSlug).toBe('maya-v2');
    expect(created.partner.promoCode).toBe('MAYA15');

    // 2. Public creator portal works unauthenticated and exposes zero shopper PII
    const portalRes = await app.request(`/api/public/partner/${created.partner.portalToken}`, {}, env);
    expect(portalRes.status).toBe(200);
    const portalText = await portalRes.text();
    expect(portalText).not.toContain('shopper@');
    expect(portalText).toContain('Maya Lin');

    // 3. Configure Shopify secret + record click-matched order ($100 -> $15 cleared) & coupon-only order (flagged)
    const shopCfgRes = await app.request('/api/integrations/shopify', { headers: { Cookie: cookie } }, env);
    const shopCfg = ((await shopCfgRes.json()) as { config: { pixelToken: string; webhookToken: string } }).config;
    const whSecret = 'shp_wh_sec_test_partners_2026';
    await app.request(
      '/api/integrations/shopify',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ webhookSecret: whSecret }),
      },
      env,
    );
    const signShopify = async (raw: string) => {
      const key = await crypto.subtle.importKey(
        'raw',
        new TextEncoder().encode(whSecret),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign'],
      );
      const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)));
      return btoa(String.fromCharCode(...mac));
    };

    const tap = await app.request('/r/maya-v2', {}, env);
    expect(tap.status).toBe(302);
    const clickId = tap.headers.get('X-Click-Id')!;

    // Click-attributed order ($100 net)
    const order1Raw = JSON.stringify({
      id: 90101,
      subtotal_price: '100.00',
      total_tax: '0.00',
      total_price: '100.00',
      currency: 'USD',
      custom_attributes: [{ name: '_brel_id', value: clickId }],
      customer: { id: 77701 },
    });
    const o1Res = await app.request(
      `/webhooks/shopify/${shopCfg.webhookToken}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Hmac-Sha256': await signShopify(order1Raw),
        },
        body: order1Raw,
      },
      env,
    );
    expect(o1Res.status).toBe(200);

    // Organic code-only MAYA15 order ($80 net -> $12 passes through to cleared by default allow_code_only)
    const order2Raw = JSON.stringify({
      id: 90102,
      subtotal_price: '80.00',
      total_tax: '0.00',
      total_price: '80.00',
      currency: 'USD',
      discount_codes: [{ code: 'MAYA15' }],
      customer: { id: 77702 },
    });
    const o2Res = await app.request(
      `/webhooks/shopify/${shopCfg.webhookToken}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Hmac-Sha256': await signShopify(order2Raw),
        },
        body: order2Raw,
      },
      env,
    );
    expect(o2Res.status).toBe(200);

    // Record direct Meta Paid click, then apply MAYA15 at checkout ($80 net -> $12 held as paid_channel_hijack)
    const siteCfgRes = await app.request('/api/integrations/stripe', { headers: { Cookie: cookie } }, env);
    const siteCfg = ((await siteCfgRes.json()) as { config: { sitePixelToken: string } }).config;
    const metaClickRes = await app.request(
      `/api/pixel/site/${siteCfg.sitePixelToken}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clickId: 'dir_meta_hijack_01',
          url: 'https://shop.example/serum?fbclid=fb_test_123',
        }),
      },
      env,
    );
    expect(((await metaClickRes.json()) as { recorded: boolean }).recorded).toBe(true);

    const order3Raw = JSON.stringify({
      id: 90103,
      subtotal_price: '80.00',
      total_tax: '0.00',
      total_price: '80.00',
      currency: 'USD',
      custom_attributes: [{ name: '_brel_id', value: 'dir_meta_hijack_01' }],
      discount_codes: [{ code: 'MAYA15' }],
      customer: { id: 77703 },
    });
    const o3Res = await app.request(
      `/webhooks/shopify/${shopCfg.webhookToken}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Hmac-Sha256': await signShopify(order3Raw),
        },
        body: order3Raw,
      },
      env,
    );
    expect(o3Res.status).toBe(200);

    let dash = (await (await app.request('/api/partners', { headers: { Cookie: cookie } }, env)).json()) as {
      partners: Array<{ id: string; clearedCents: number; heldFraudCents: number; openFlagsCount: number; paidYtdCents: number; codeAttributionMode: string }>;
      flags: Array<{ id: string; reason: string; resolution: string; savedCents: number }>;
      summary: { cashProtectedCents: number; openFlagsCount: number };
    };
    const maya = dash.partners.find((p) => p.id === created.partner.id)!;
    expect(maya.codeAttributionMode).toBe('allow_code_only');
    expect(maya.clearedCents).toBe(2700);
    expect(maya.heldFraudCents).toBe(1200);
    expect(maya.openFlagsCount).toBe(1);
    expect(dash.flags[0]!.reason).toBe('paid_channel_hijack');

    // Creator portal never exposes held_fraud commissions
    const portalAfterHijack = (await (
      await app.request(`/api/public/partner/${created.partner.portalToken}`, {}, env)
    ).json()) as { recentCommissions: Array<{ status: string }> };
    expect(portalAfterHijack.recentCommissions.some((c) => c.status === 'held_fraud')).toBe(false);

    // Dismiss the paid_channel_hijack flag -> releases $12 commission (total cleared = $39)
    const flagId = dash.flags[0]!.id;
    const relRes = await app.request(
      `/api/partners/flags/${flagId}/resolve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ resolution: 'dismissed' }),
      },
      env,
    );
    expect(relRes.status).toBe(200);

    // Full Shopify refund on order 90101 -> claws back $15 automatically (total cleared = $24)
    const refRaw = JSON.stringify({
      id: 99001,
      order_id: 90101,
      transactions: [{ amount: '100.00', kind: 'refund' }],
    });
    const refRes = await app.request(
      `/webhooks/shopify/${shopCfg.webhookToken}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'refunds/create',
          'X-Shopify-Hmac-Sha256': await signShopify(refRaw),
        },
        body: refRaw,
      },
      env,
    );
    expect(refRes.status).toBe(200);

    dash = (await (await app.request('/api/partners', { headers: { Cookie: cookie } }, env)).json()) as typeof dash;
    expect(dash.partners.find((p) => p.id === created.partner.id)!.clearedCents).toBe(2400);
    expect(dash.flags.some((f) => f.reason === 'refund_clawback' && f.savedCents === 1500)).toBe(true);

    // Draft payout batch & mark paid + verify 1099 CSV download
    const batchRes = await app.request(
      '/api/payouts/batches',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ rail: 'wise', periodLabel: 'Dec 2026' }),
      },
      env,
    );
    expect(batchRes.status).toBe(201);
    const batchData = (await batchRes.json()) as { batch: { id: string; totalCents: number }; csv: string };
    expect(batchData.batch.totalCents).toBe(2400);
    expect(batchData.csv).toContain('24.00');

    const paidRes = await app.request(
      `/api/payouts/batches/${batchData.batch.id}/mark-paid`,
      { method: 'POST', headers: { Cookie: cookie } },
      env,
    );
    expect(paidRes.status).toBe(200);

    const taxCsvRes = await app.request('/api/payouts/1099-summary.csv?year=2026', { headers: { Cookie: cookie } }, env);
    expect(taxCsvRes.status).toBe(200);
    const taxCsv = await taxCsvRes.text();
    expect(taxCsv).toContain('Maya Lin');
    expect(taxCsv).toContain('24.00');

    // Strict require_click partner flags no-click coupon orders as coupon_no_click and dismissing releases it
    const strictRes = await app.request(
      '/api/partners',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          displayName: 'Kai Strict',
          handle: '@kai',
          email: 'kai@example.com',
          country: 'US',
          url: 'https://shop.example/serum',
          slug: 'kai-strict',
          promoCode: 'KAI10',
          codeAttributionMode: 'require_click',
          commissionType: 'percent',
          commissionBps: 1000,
          holdDays: 0,
          payoutMethod: 'wise',
        }),
      },
      env,
    );
    expect(strictRes.status).toBe(201);
    const strictCreated = (await strictRes.json()) as { partner: { id: string; codeAttributionMode: string } };
    expect(strictCreated.partner.codeAttributionMode).toBe('require_click');

    const order4Raw = JSON.stringify({
      id: 90104,
      subtotal_price: '50.00',
      total_tax: '0.00',
      total_price: '50.00',
      currency: 'USD',
      discount_codes: [{ code: 'KAI10' }],
      customer: { id: 77704 },
    });
    const o4Res = await app.request(
      `/webhooks/shopify/${shopCfg.webhookToken}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Shopify-Topic': 'orders/paid',
          'X-Shopify-Hmac-Sha256': await signShopify(order4Raw),
        },
        body: order4Raw,
      },
      env,
    );
    expect(o4Res.status).toBe(200);

    dash = (await (await app.request('/api/partners', { headers: { Cookie: cookie } }, env)).json()) as typeof dash;
    const kai = dash.partners.find((p) => p.id === strictCreated.partner.id)!;
    expect(kai.heldFraudCents).toBe(500);
    expect(kai.clearedCents).toBe(0);
    const strictFlag = dash.flags.find((f) => f.reason === 'coupon_no_click' && f.resolution === 'open');
    expect(strictFlag).toBeTruthy();

    const relStrict = await app.request(
      `/api/partners/flags/${strictFlag!.id}/resolve`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ resolution: 'dismissed' }),
      },
      env,
    );
    expect(relStrict.status).toBe(200);
    dash = (await (await app.request('/api/partners', { headers: { Cookie: cookie } }, env)).json()) as typeof dash;
    expect(dash.partners.find((p) => p.id === strictCreated.partner.id)!.clearedCents).toBe(500);

    // MCP partner tools work with agent bearer token
    const keyRes = await app.request(
      '/api/agent-keys',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'Claude Partner Test' }),
      },
      env,
    );
    const { token: agentToken } = (await keyRes.json()) as { token: string };
    const mcpCall = async (name: string, args: Record<string, unknown>) =>
      app.request(
        '/mcp',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${agentToken}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        },
        env,
      );

    const mcpCreate = await mcpCall('create_partner', {
      display_name: 'Devon MCP',
      handle: '@devonmcp',
      promo_code: 'DEVON10',
      commission_type: 'percent',
      commission_pct: 10,
      url: 'https://shop.example/bundle',
    });
    expect(mcpCreate.status).toBe(200);
    expect(await mcpCreate.text()).toContain('DEVON10');

    const mcpList = await mcpCall('list_partners', {});
    expect(await mcpList.text()).toContain('Devon MCP');

    const mcpFlags = await mcpCall('flag_check_hijacks', { include_resolved: true });
    expect(await mcpFlags.text()).toContain('refund_clawback');
    void shopCfg.pixelToken;
  });

  it('runs Brel v2 Step 2 encrypted ad-sync settings, ad-spend CSV import, and Google Ads CSV export', async () => {
    const env = createMemoryWorkspaceEnv();
    const cookie = await loginDevSession(env, 'adsync-owner@gmail.com');

    // Save encrypted Meta/Google credentials -> GET never returns raw tokens
    const putRes = await app.request(
      '/api/integrations/ad-feedback',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          metaEnabled: true,
          metaPixelId: '123456789012345',
          metaAccessToken: 'EAAG_super_secret_meta_token_value',
          googleEnabled: true,
          googleCustomerId: '123-456-7890',
          googleConversionActionId: '987654321',
          googleDeveloperToken: 'gdev_secret_token_9999',
          googleAccessToken: 'gacc_secret_token_8888',
        }),
      },
      env,
    );
    expect(putRes.status).toBe(200);
    const getText = await (await app.request('/api/integrations/ad-feedback', { headers: { Cookie: cookie } }, env)).text();
    expect(getText).not.toContain('EAAG_super_secret_meta_token_value');
    expect(getText).not.toContain('gdev_secret_token_9999');
    expect(getText).toContain('"metaAccessTokenConfigured":true');

    // Log ad spend manually and via CSV import
    const spdRes = await app.request(
      '/api/ad-spend',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          spendDate: '2026-12-20',
          platform: 'meta',
          campaignName: 'spring_retarget',
          spendCents: 15000,
        }),
      },
      env,
    );
    expect(spdRes.status).toBe(201);

    const csvRes = await app.request(
      '/api/ad-spend/import-csv',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          csv: 'date,platform,campaign,spend\n2026-12-21,google,serum_high_intent,95.50\n',
        }),
      },
      env,
    );
    expect(((await csvRes.json()) as { imported: number }).imported).toBe(1);

    // Google Ads Offline Conversion CSV download works with zero developer token
    const gCsvRes = await app.request('/api/integrations/google-ads/conversions.csv?name=Store+Sale', { headers: { Cookie: cookie } }, env);
    expect(gCsvRes.status).toBe(200);
    expect(await gCsvRes.text()).toContain('Parameters:TimeZone=UTC');
  });

  it('completes 1-click Meta and Google Ads OAuth callbacks with encrypted tokens and auto-discovery', async () => {
    const env = createMemoryWorkspaceEnv('test-secret-ad-oauth', {
      META_APP_ID: 'meta_app_test',
      META_APP_SECRET: 'meta_secret_test',
      GOOGLE_CLIENT_ID: 'google_client_test',
      GOOGLE_CLIENT_SECRET: 'google_secret_test',
      GOOGLE_ADS_DEVELOPER_TOKEN: 'platform_dev_tok_test',
    });
    const cookie = await loginDevSession(env, 'oneclick-owner@gmail.com');

    const origFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes('graph.facebook.com/v21.0/oauth/access_token')) {
        return new Response(JSON.stringify({ access_token: 'meta_ll_secret_token_abc' }), { status: 200 });
      }
      if (u.includes('graph.facebook.com/v21.0/me/adaccounts')) {
        return new Response(
          JSON.stringify({
            data: [{ id: 'act_1', name: 'Luma Skin Ads', adspixels: { data: [{ id: '9988776655', name: 'Main Store Pixel' }] } }],
          }),
          { status: 200 },
        );
      }
      if (u.includes('oauth2.googleapis.com/token')) {
        return new Response(
          JSON.stringify({
            access_token: 'gads_access_secret_xyz',
            refresh_token: 'gads_refresh_secret_xyz',
            expires_in: 3600,
          }),
          { status: 200 },
        );
      }
      if (u.includes('openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(JSON.stringify({ email: 'ads@lumaskin.example' }), { status: 200 });
      }
      if (u.includes('googleads.googleapis.com/v18/customers:listAccessibleCustomers')) {
        return new Response(JSON.stringify({ resourceNames: ['customers/1234567890'] }), { status: 200 });
      }
      return origFetch(input);
    }) as typeof fetch;

    try {
      // Meta 1-click start -> callback
      const metaStart = await app.request('https://getbrel.com/api/integrations/meta/oauth/start', { headers: { Cookie: cookie } }, env);
      expect(metaStart.status).toBe(302);
      const metaLoc = new URL(metaStart.headers.get('Location')!);
      const metaState = metaLoc.searchParams.get('state')!;
      const metaCookie = (metaStart.headers.get('Set-Cookie') ?? '').split(';')[0]!;
      const metaCb = await app.request(
        `https://getbrel.com/api/integrations/meta/oauth/callback?code=meta_code_1&state=${encodeURIComponent(metaState)}`,
        { headers: { Cookie: `${cookie}; ${metaCookie}` } },
        env,
      );
      expect(metaCb.status).toBe(302);
      expect(metaCb.headers.get('Location')).toBe('/?tab=ads&meta=connected');

      // Google Ads 1-click start -> callback (PKCE S256)
      const gStart = await app.request('https://getbrel.com/api/integrations/google-ads/oauth/start', { headers: { Cookie: cookie } }, env);
      expect(gStart.status).toBe(302);
      const gLoc = new URL(gStart.headers.get('Location')!);
      const gState = gLoc.searchParams.get('state')!;
      const gCookie = (gStart.headers.get('Set-Cookie') ?? '').split(';')[0]!;
      const gCb = await app.request(
        `https://getbrel.com/api/integrations/google-ads/oauth/callback?code=g_code_1&state=${encodeURIComponent(gState)}`,
        { headers: { Cookie: `${cookie}; ${gCookie}` } },
        env,
      );
      expect(gCb.status).toBe(302);
      expect(gCb.headers.get('Location')).toBe('/?tab=ads&google_ads=connected');

      // GET config exposes auto-discovered pixel/account and ZERO raw secrets
      const cfgText = await (await app.request('/api/integrations/ad-feedback', { headers: { Cookie: cookie } }, env)).text();
      expect(cfgText).not.toContain('meta_ll_secret_token_abc');
      expect(cfgText).not.toContain('gads_access_secret_xyz');
      expect(cfgText).not.toContain('gads_refresh_secret_xyz');
      expect(cfgText).not.toContain('platform_dev_tok_test');
      const cfgJson = JSON.parse(cfgText) as {
        config: {
          metaConnected: boolean;
          metaPixelId: string;
          metaPixels: Array<{ id: string; name: string }>;
          googleConnected: boolean;
          googleCustomerId: string;
          googleAccountName: string;
          googleHasDeveloperToken: boolean;
        };
      };
      expect(cfgJson.config.metaConnected).toBe(true);
      expect(cfgJson.config.metaPixelId).toBe('9988776655');
      expect(cfgJson.config.metaPixels[0]!.name).toBe('Main Store Pixel');
      expect(cfgJson.config.googleConnected).toBe(true);
      expect(cfgJson.config.googleCustomerId).toBe('1234567890');
      expect(cfgJson.config.googleAccountName).toBe('ads@lumaskin.example');
      expect(cfgJson.config.googleHasDeveloperToken).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('serves public /docs, /vs/* comparison pages, and /sitemap.xml with short-host redirects', async () => {
    const env = createMemoryWorkspaceEnv('growth-pages-secret', {
      APP_ENV: 'production',
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
    });

    for (const [path, needle] of [
      ['/docs', 'read-only Stripe Restricted Key'],
      ['/vs/rewardful', 'Where Rewardful wins'],
      ['/vs/tolt', 'Where Tolt wins'],
      ['/vs/dub', 'Where Dub Partners wins'],
    ] as const) {
      const res = await app.request(`https://getbrel.com${path}`, {}, env);
      expect(res.status).toBe(200);
      expect(res.headers.get('Content-Type')).toContain('text/html');
      const html = await res.text();
      expect(html).toContain(needle);
      expect(html).not.toMatch(/—|–|\bteam access\b/i);

      const redir = await app.request(`https://brel.cc${path}`, {}, env);
      expect(redir.status).toBe(302);
      expect(redir.headers.get('Location')).toBe(`https://getbrel.com${path}`);
    }

    const smRes = await app.request('https://getbrel.com/sitemap.xml', {}, env);
    expect(smRes.status).toBe(200);
    expect(smRes.headers.get('Content-Type')).toContain('application/xml');
    const xml = await smRes.text();
    expect(xml).toContain('https://getbrel.com/docs');
    expect(xml).toContain('https://getbrel.com/vs/rewardful');
    expect(xml).toContain('https://getbrel.com/vs/tolt');
    expect(xml).toContain('https://getbrel.com/vs/dub');
  });

  it('enforces production plan gating on partners and Studio-only ad sync endpoints', async () => {
    const prodEnv = createMemoryWorkspaceEnv('gate-check-secret', {
      APP_ENV: 'production',
      APP_HOST: 'getbrel.com',
      SHORT_HOST: 'brel.cc',
    });
    const cookie = await loginDevSession(prodEnv, 'gate-owner@gmail.com');
    const me = (await (await app.request('/api/auth/me', { headers: { Cookie: cookie } }, prodEnv)).json()) as {
      user: { workspaceSlug: string };
    };
    const stub = prodEnv.WORKSPACES!.get(prodEnv.WORKSPACES!.idFromName(me.user.workspaceSlug));

    // Free workspace cannot create partners
    const freePartner = await app.request(
      '/api/partners',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ displayName: 'Blocked Partner', promoCode: 'BLK10' }),
      },
      prodEnv,
    );
    expect(freePartner.status).toBe(402);
    expect(await freePartner.json()).toMatchObject({ code: 'PLAN_UPGRADE_REQUIRED' });

    // Upgrade to Pro -> can create partner, blocked on Studio ad sync and Google CSV, can still clear tokens
    await stub.fetch('https://do.local/billing/subscription', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'pro', status: 'active', interval: 'yearly' }),
      redirect: 'manual',
    });

    const proPartner = await app.request(
      '/api/partners',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ displayName: 'Maya Chen', promoCode: 'MAYA20' }),
      },
      prodEnv,
    );
    expect(proPartner.status).toBe(201);

    const proAdPut = await app.request(
      '/api/integrations/ad-feedback',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ metaEnabled: true, metaPixelId: '123456789' }),
      },
      prodEnv,
    );
    expect(proAdPut.status).toBe(402);
    expect(await proAdPut.json()).toMatchObject({ code: 'STUDIO_REQUIRED' });

    const proCsv = await app.request('/api/integrations/google-ads/conversions.csv', { headers: { Cookie: cookie } }, prodEnv);
    expect(proCsv.status).toBe(402);
    expect(await proCsv.json()).toMatchObject({ code: 'STUDIO_REQUIRED' });

    const proClear = await app.request(
      '/api/integrations/ad-feedback',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ clearMetaToken: true }),
      },
      prodEnv,
    );
    expect(proClear.status).toBe(200);

    // Upgrade to Studio -> ad sync and Google CSV return 200 and seats === 1
    await stub.fetch('https://do.local/billing/subscription', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'studio', status: 'active', interval: 'yearly' }),
      redirect: 'manual',
    });
    const studioBill = (await (
      await app.request('/api/billing/status', { headers: { Cookie: cookie } }, prodEnv)
    ).json()) as { plan: string; seats: number };
    expect(studioBill.plan).toBe('studio');
    expect(studioBill.seats).toBe(1);

    const studioAdPut = await app.request(
      '/api/integrations/ad-feedback',
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ metaEnabled: true, metaPixelId: '123456789' }),
      },
      prodEnv,
    );
    expect(studioAdPut.status).toBe(200);

    const studioCsv = await app.request('/api/integrations/google-ads/conversions.csv', { headers: { Cookie: cookie } }, prodEnv);
    expect(studioCsv.status).toBe(200);
  });
});
