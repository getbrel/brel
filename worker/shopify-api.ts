import { isProductionEnv } from './cf-access.js';
import { timingSafeEqualHex } from './utils.js';
import type { BrelEnv } from './workspace-do.js';

const SHOPIFY_API_VERSION = '2026-10';
const REAL_SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
const SANDBOX_SHOP_RE = /^(localhost(:\d+)?|127\.0\.0\.1(:\d+)?|sandbox(-store)?\.myshopify\.com|[a-z0-9-]+\.myshopify\.local)$/;

export function normalizeShopDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, '')
    .split('/')[0] ?? '';
}

export function isSandboxShopDomain(shopDomain: string): boolean {
  const clean = normalizeShopDomain(shopDomain);
  return SANDBOX_SHOP_RE.test(clean);
}

export function validateShopDomain(raw: string, allowSandbox: boolean): string | null {
  const clean = normalizeShopDomain(raw);
  if (!clean) return null;
  if (allowSandbox && SANDBOX_SHOP_RE.test(clean)) return clean;
  if (REAL_SHOP_RE.test(clean)) return clean;
  return null;
}

export function isShopifySandboxEnabled(env: BrelEnv): boolean {
  return !isProductionEnv(env) && Boolean(env.SHOPIFY_API_BASE?.trim());
}

export function resolveShopifyApiBase(env: BrelEnv, shopDomain: string): string {
  const clean = normalizeShopDomain(shopDomain);
  if (!isProductionEnv(env) && env.SHOPIFY_API_BASE?.trim() && isSandboxShopDomain(clean)) {
    return env.SHOPIFY_API_BASE.trim().replace(/\/+$/, '');
  }
  return `https://${clean}`;
}

export function resolveShopifyPublicBase(env: BrelEnv, shopDomain: string): string {
  const clean = normalizeShopDomain(shopDomain);
  if (!isProductionEnv(env) && isSandboxShopDomain(clean)) {
    const pub = env.SHOPIFY_PUBLIC_BASE?.trim() || env.SHOPIFY_API_BASE?.trim();
    if (pub) return pub.replace(/\/+$/, '');
  }
  return `https://${clean}`;
}

export function isShopifyOAuthConfigured(env: BrelEnv): boolean {
  const hasReal = Boolean(env.SHOPIFY_API_KEY?.trim() && env.SHOPIFY_API_SECRET?.trim());
  return hasReal || isShopifySandboxEnabled(env);
}

export function getShopifyOAuthCreds(env: BrelEnv): { clientId: string; clientSecret: string } {
  const sandbox = isShopifySandboxEnabled(env);
  return {
    clientId: env.SHOPIFY_API_KEY?.trim() || (sandbox ? 'sandbox_shopify_key' : ''),
    clientSecret: env.SHOPIFY_API_SECRET?.trim() || (sandbox ? 'sandbox_shopify_secret' : ''),
  };
}

/**
 * Verifies Shopify OAuth callback query parameter HMAC-SHA256 signature.
 */
export async function verifyShopifyOAuthHmac(
  searchParams: URLSearchParams,
  apiSecret: string,
): Promise<boolean> {
  const provided = searchParams.get('hmac')?.trim().toLowerCase() ?? '';
  if (!provided || !/^[0-9a-f]{64}$/.test(provided) || !apiSecret) {
    return false;
  }

  const pairs: string[] = [];
  const entries = Array.from(searchParams.entries()).sort(([a], [b]) => a.localeCompare(b));
  for (const [k, v] of entries) {
    if (k === 'hmac' || k === 'signature') continue;
    pairs.push(`${k}=${v}`);
  }
  const message = pairs.join('&');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(apiSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
  const expectedHex = Array.from(sig, (b) => b.toString(16).padStart(2, '0')).join('');
  return timingSafeEqualHex(expectedHex, provided);
}

export function buildShopifyOAuthAuthorizeUrl(params: {
  publicBase: string;
  clientId: string;
  scopes: string;
  redirectUri: string;
  state: string;
}): string {
  const qs = new URLSearchParams({
    client_id: params.clientId,
    scope: params.scopes,
    redirect_uri: params.redirectUri,
    state: params.state,
  });
  return `${params.publicBase}/admin/oauth/authorize?${qs.toString()}`;
}

export interface ShopifyTokenBundle {
  accessToken: string;
  scope: string;
  expiresAt?: number;
  refreshToken?: string;
  refreshTokenExpiresAt?: number;
}

function parseShopifyTokenResponse(
  data: {
    access_token?: string;
    scope?: string;
    expires_in?: number;
    refresh_token?: string;
    refresh_token_expires_in?: number;
    error_description?: string;
    error?: string;
  },
  status: number,
  ok: boolean,
): ShopifyTokenBundle {
  if (!ok || !data.access_token) {
    throw new Error(data.error_description || data.error || `Shopify OAuth exchange failed (${status})`);
  }
  const now = Date.now();
  return {
    accessToken: data.access_token,
    scope: data.scope || '',
    expiresAt:
      typeof data.expires_in === 'number' && Number.isFinite(data.expires_in) && data.expires_in > 0
        ? now + data.expires_in * 1000
        : undefined,
    refreshToken:
      typeof data.refresh_token === 'string' && data.refresh_token.trim()
        ? data.refresh_token.trim()
        : undefined,
    refreshTokenExpiresAt:
      typeof data.refresh_token_expires_in === 'number' &&
      Number.isFinite(data.refresh_token_expires_in) &&
      data.refresh_token_expires_in > 0
        ? now + data.refresh_token_expires_in * 1000
        : undefined,
  };
}

export async function exchangeShopifyAccessToken(
  apiBase: string,
  params: { clientId: string; clientSecret: string; code: string },
): Promise<ShopifyTokenBundle> {
  const form = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    code: params.code,
    expiring: '1',
  });
  const res = await fetch(`${apiBase}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    scope?: string;
    expires_in?: number;
    refresh_token?: string;
    refresh_token_expires_in?: number;
    error_description?: string;
    error?: string;
  };
  return parseShopifyTokenResponse(data, res.status, res.ok);
}

export async function refreshShopifyAccessToken(
  apiBase: string,
  params: { clientId: string; clientSecret: string; refreshToken: string },
): Promise<ShopifyTokenBundle> {
  const form = new URLSearchParams({
    client_id: params.clientId,
    client_secret: params.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: params.refreshToken,
  });
  const res = await fetch(`${apiBase}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: form.toString(),
  });
  const data = (await res.json().catch(() => ({}))) as {
    access_token?: string;
    scope?: string;
    expires_in?: number;
    refresh_token?: string;
    refresh_token_expires_in?: number;
    error_description?: string;
    error?: string;
  };
  return parseShopifyTokenResponse(data, res.status, res.ok);
}

export async function shopifyGraphql<T>(
  apiBase: string,
  accessToken: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(`${apiBase}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-Shopify-Access-Token': accessToken,
    },
    body: JSON.stringify({ query, variables }),
  });
  const rawText = await res.text();
  let json: { data?: T; errors?: unknown } = {};
  try {
    json = rawText ? (JSON.parse(rawText) as { data?: T; errors?: unknown }) : {};
  } catch {
    json = {};
  }
  const hasErrors = Array.isArray(json.errors)
    ? json.errors.length > 0
    : Boolean(json.errors);
  if (!res.ok || hasErrors) {
    let msg = '';
    if (Array.isArray(json.errors)) {
      msg = json.errors
        .map((e) => (typeof e === 'string' ? e : (e as { message?: string })?.message || ''))
        .filter(Boolean)
        .join('; ');
    } else if (typeof json.errors === 'string') {
      msg = json.errors;
    } else if (json.errors && typeof json.errors === 'object') {
      msg = JSON.stringify(json.errors);
    } else if (!res.ok && rawText.trim()) {
      msg = rawText.trim().slice(0, 200);
    }
    throw new Error(msg ? `Shopify API (${res.status}): ${msg}` : `Shopify GraphQL API error (${res.status})`);
  }
  if (!json.data) {
    throw new Error('Shopify GraphQL returned empty data.');
  }
  return json.data;
}

export async function fetchShopifyShopInfo(
  apiBase: string,
  accessToken: string,
): Promise<{ name: string; myshopifyDomain: string; currencyCode: string }> {
  const data = await shopifyGraphql<{
    shop?: { name?: string; myshopifyDomain?: string; currencyCode?: string };
  }>(apiBase, accessToken, `query { shop { name myshopifyDomain currencyCode } }`);
  if (!data.shop?.myshopifyDomain) {
    throw new Error('Could not verify Shopify shop profile.');
  }
  return {
    name: data.shop.name || data.shop.myshopifyDomain,
    myshopifyDomain: data.shop.myshopifyDomain,
    currencyCode: data.shop.currencyCode || 'USD',
  };
}

const WEBHOOK_TOPICS = ['ORDERS_CREATE', 'ORDERS_PAID', 'REFUNDS_CREATE'] as const;

export async function registerShopifyWebhooks(
  apiBase: string,
  accessToken: string,
  callbackUrl: string,
): Promise<{ registered: string[]; errors: string[] }> {
  const registered: string[] = [];
  const errors: string[] = [];
  for (const topic of WEBHOOK_TOPICS) {
    const label = topic.toLowerCase().replace('_', '/');
    try {
      const data = await shopifyGraphql<{
        webhookSubscriptionCreate?: {
          webhookSubscription?: { id?: string; topic?: string };
          userErrors?: Array<{ message?: string }>;
        };
      }>(
        apiBase,
        accessToken,
        `mutation CreateHook($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
          webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
            webhookSubscription { id topic }
            userErrors { field message }
          }
        }`,
        { topic, webhookSubscription: { uri: callbackUrl, format: 'JSON' } },
      );
      if (data.webhookSubscriptionCreate?.webhookSubscription?.id) {
        registered.push(label);
      } else {
        const userErrors = data.webhookSubscriptionCreate?.userErrors ?? [];
        const messages = userErrors.map((e) => e.message).filter((m): m is string => Boolean(m));
        if (messages.some((m) => /already.*taken/i.test(m))) {
          registered.push(label);
        } else {
          errors.push(`${topic}: ${messages.join('; ') || 'Unknown webhook error'}`);
        }
      }
    } catch (err) {
      errors.push(`${topic}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return { registered, errors };
}

interface ShopifyOrderEdge {
  node?: {
    id?: string;
    legacyResourceId?: string;
    name?: string;
    createdAt?: string;
    currencyCode?: string;
    taxesIncluded?: boolean;
    discountCodes?: string[];
    customAttributes?: Array<{ key?: string; value?: string }>;
    customer?: { id?: string };
    subtotalPriceSet?: { shopMoney?: { amount?: string; currencyCode?: string } };
    totalTaxSet?: { shopMoney?: { amount?: string; currencyCode?: string } };
    totalPriceSet?: { shopMoney?: { amount?: string; currencyCode?: string } };
    customerJourneySummary?: { firstVisit?: { landingPage?: string; referrerUrl?: string } };
  };
}

/**
 * Queries recent Shopify orders via GraphQL Admin API and normalizes them into
 * the standard Shopify webhook order payload shape (Level 1 only — no customer PII).
 */
export async function fetchRecentShopifyOrders(
  apiBase: string,
  accessToken: string,
  limit = 25,
): Promise<Array<Record<string, unknown>>> {
  const data = await shopifyGraphql<{ orders?: { edges?: ShopifyOrderEdge[] } }>(
    apiBase,
    accessToken,
    `query RecentOrders($first: Int!) {
      orders(first: $first, sortKey: CREATED_AT, reverse: true) {
        edges {
          node {
            id
            legacyResourceId
            name
            createdAt
            currencyCode
            taxesIncluded
            discountCodes
            customAttributes { key value }
            customer { id }
            subtotalPriceSet { shopMoney { amount currencyCode } }
            totalTaxSet { shopMoney { amount currencyCode } }
            totalPriceSet { shopMoney { amount currencyCode } }
            customerJourneySummary { firstVisit { landingPage referrerUrl } }
          }
        }
      }
    }`,
    { first: Math.max(1, Math.min(50, limit)) },
  );

  const edges = data.orders?.edges ?? [];
  return edges
    .map((e) => e.node)
    .filter((n): n is NonNullable<ShopifyOrderEdge['node']> => Boolean(n))
    .map((n) => {
      const numericOrderId = n.legacyResourceId || String(n.id || '').split('/').pop() || '';
      const numericCustId = n.customer?.id ? String(n.customer.id).split('/').pop() || '' : '';
      return {
        id: numericOrderId,
        order_number: n.name || numericOrderId,
        currency: n.currencyCode || n.totalPriceSet?.shopMoney?.currencyCode || 'USD',
        taxes_included: Boolean(n.taxesIncluded),
        subtotal_price: n.subtotalPriceSet?.shopMoney?.amount ?? '0',
        total_tax: n.totalTaxSet?.shopMoney?.amount ?? '0',
        total_price: n.totalPriceSet?.shopMoney?.amount ?? '0',
        discount_codes: (n.discountCodes ?? []).map((code) => ({ code })),
        custom_attributes: (n.customAttributes ?? []).map((a) => ({
          name: a.key ?? '',
          value: a.value ?? '',
        })),
        landing_site: n.customerJourneySummary?.firstVisit?.landingPage ?? '',
        referring_site: n.customerJourneySummary?.firstVisit?.referrerUrl ?? '',
        customer: n.customer
          ? {
              id: numericCustId,
            }
          : null,
      };
    });
}

/**
 * Automatically creates or updates the app's Shopify Web Pixel Extension on a
 * connected store so checkout attribution activates in 1 click without editing
 * theme.liquid or toggling Theme App Embeds.
 *
 * Returns the WebPixel GID on success, or `null` if the store/app lacks
 * `write_pixels` scope or the extension is not yet deployed.
 */
export async function registerShopifyWebPixel(
  apiBase: string,
  accessToken: string,
  params: { pixelUrl: string; cookieDays: number; existingWebPixelId?: string },
): Promise<string | null> {
  const settings = JSON.stringify({
    pixelUrl: params.pixelUrl,
    cookieDays: String(Math.max(1, Math.min(365, Math.round(params.cookieDays || 90)))),
  });

  const updatePixel = async (id: string): Promise<string | null> => {
    const data = await shopifyGraphql<{
      webPixelUpdate?: {
        webPixel?: { id?: string };
        userErrors?: Array<{ field?: string[]; message?: string; code?: string }>;
      };
    }>(
      apiBase,
      accessToken,
      `mutation BrelWebPixelUpdate($id: ID!, $webPixel: WebPixelInput!) {
        webPixelUpdate(id: $id, webPixel: $webPixel) {
          webPixel { id }
          userErrors { field message code }
        }
      }`,
      { id, webPixel: { settings } },
    );
    const updatedId = data.webPixelUpdate?.webPixel?.id;
    return updatedId || null;
  };

  try {
    if (params.existingWebPixelId) {
      try {
        const updated = await updatePixel(params.existingWebPixelId);
        if (updated) return updated;
      } catch {
        // Fall through to create / lookup in case stored pixel ID was deleted.
      }
    }

    const created = await shopifyGraphql<{
      webPixelCreate?: {
        webPixel?: { id?: string };
        userErrors?: Array<{ field?: string[]; message?: string; code?: string }>;
      };
    }>(
      apiBase,
      accessToken,
      `mutation BrelWebPixelCreate($webPixel: WebPixelInput!) {
        webPixelCreate(webPixel: $webPixel) {
          webPixel { id }
          userErrors { field message code }
        }
      }`,
      { webPixel: { settings } },
    );

    const createdId = created.webPixelCreate?.webPixel?.id;
    if (createdId) return createdId;

    const errors = created.webPixelCreate?.userErrors ?? [];
    if (errors.length > 0) {
      const lookup = await shopifyGraphql<{ webPixel?: { id?: string } | null }>(
        apiBase,
        accessToken,
        `query { webPixel { id } }`,
      );
      const existingId = lookup.webPixel?.id;
      if (existingId) {
        return await updatePixel(existingId);
      }
    }

    return null;
  } catch {
    // Missing write_pixels scope or undeployed extension should not block store connection.
    return null;
  }
}

export async function createShopifyDiscountCode(
  apiBase: string,
  accessToken: string,
  params: { code: string; percentOff: number; title: string },
): Promise<{ created: boolean; code: string; warning?: string }> {
  const cleanCode = params.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanCode) return { created: false, code: '', warning: 'Invalid discount code.' };
  const pct = Math.max(0.01, Math.min(1, params.percentOff / 100));
  try {
    const data = await shopifyGraphql<{
      discountCodeBasicCreate?: {
        codeDiscountNode?: { id?: string };
        userErrors?: Array<{ message?: string }>;
      };
    }>(
      apiBase,
      accessToken,
      `mutation CreatePartnerCode($basicCodeDiscount: DiscountCodeBasicInput!) {
        discountCodeBasicCreate(basicCodeDiscount: $basicCodeDiscount) {
          codeDiscountNode { id }
          userErrors { field message }
        }
      }`,
      {
        basicCodeDiscount: {
          title: params.title.slice(0, 80) || `Brel Partner ${cleanCode}`,
          code: cleanCode,
          startsAt: new Date().toISOString(),
          customerSelection: { all: true },
          customerGets: {
            value: { percentage: pct },
            items: { all: true },
          },
          appliesOncePerCustomer: false,
        },
      },
    );
    const errs = data.discountCodeBasicCreate?.userErrors ?? [];
    if (data.discountCodeBasicCreate?.codeDiscountNode?.id) {
      return { created: true, code: cleanCode };
    }
    const msg = errs.map((e) => e.message).filter(Boolean).join('; ');
    return { created: false, code: cleanCode, warning: msg || 'Create this code manually in Shopify Admin.' };
  } catch (err) {
    return {
      created: false,
      code: cleanCode,
      warning:
        err instanceof Error && /access denied|scope/i.test(err.message)
          ? 'Shopify connection does not have discount write access yet. Add this code manually in Shopify Admin.'
          : err instanceof Error
            ? err.message
            : 'Could not create Shopify discount code.',
    };
  }
}
