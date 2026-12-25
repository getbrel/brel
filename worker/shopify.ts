import { timingSafeEqualHex } from './utils.js';

export interface ShopifyAttributionHints {
  clickId: string | null;
  customerExternalId: string | null;
  email: string | null;
  name: string | null;
  promoCodes: string[];
  shopifyOrderId: string;
  checkoutToken: string;
  currency: string;
  metadata: Record<string, string>;
}

const CLICK_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

function readStr(val: unknown, maxLen = 200): string | null {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return String(val);
  }
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePromo(val: unknown): string | null {
  const s = readStr(val, 64);
  if (!s) return null;
  const upper = s.toUpperCase();
  return /^[A-Z0-9_-]{2,40}$/.test(upper) ? upper : null;
}

function extractClickIdFromUrl(rawUrl: unknown): string | null {
  const s = readStr(rawUrl, 1000);
  if (!s) return null;
  try {
    const parsed = s.startsWith('http://') || s.startsWith('https://')
      ? new URL(s)
      : new URL(s, 'https://shop.invalid');
    for (const key of ['brel_id']) {
      const val = parsed.searchParams.get(key);
      if (val && CLICK_ID_RE.test(val)) {
        return val;
      }
    }
  } catch {
    // Ignore malformed landing URLs
  }
  return null;
}

/**
 * Parses decimal currency strings (e.g. "129.00") to integer cents without
 * floating-point precision drift.
 */
export function parseMoneyToCents(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Math.max(0, Math.round(raw * 100));
  }
  if (typeof raw !== 'string') return 0;
  const match = /^([+-]?)(\d+)(?:\.(\d{1,2})\d*)?$/.exec(raw.trim());
  if (!match || match[1] === '-') return 0;
  const dollars = Number(match[2] ?? '0');
  const cents = Number((match[3] ?? '').padEnd(2, '0'));
  const total = dollars * 100 + cents;
  return Number.isFinite(total) ? Math.max(0, total) : 0;
}

/**
 * Verifies Shopify webhook `X-Shopify-Hmac-Sha256` base64 HMAC-SHA256 digest.
 */
export async function verifyShopifyHmac(
  rawBody: string,
  hmacHeader: string | null,
  secret: string,
): Promise<{ ok: boolean; reason?: string }> {
  if (!hmacHeader || !secret) {
    return { ok: false, reason: 'Missing X-Shopify-Hmac-Sha256 header or Shopify webhook secret.' };
  }

  let providedHex = '';
  try {
    const binary = atob(hmacHeader.trim());
    providedHex = Array.from(binary, (ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  } catch {
    return { ok: false, reason: 'Malformed X-Shopify-Hmac-Sha256 base64 header.' };
  }

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(rawBody));
  const expectedHex = Array.from(new Uint8Array(sigBuf), (b) => b.toString(16).padStart(2, '0')).join('');

  return timingSafeEqualHex(expectedHex, providedHex)
    ? { ok: true }
    : { ok: false, reason: 'Shopify X-Shopify-Hmac-Sha256 signature mismatch.' };
}

/**
 * Extracts click ID, customer identity, promo codes, and order ID from a
 * Shopify `orders/create`, `orders/paid`, or Customer Events payload.
 */
export function extractShopifyAttributionHints(order: Record<string, unknown>): ShopifyAttributionHints {
  let clickId: string | null = null;
  let customExternalId: string | null = null;
  const metadata: Record<string, string> = {};

  const attrSources = [order.note_attributes, order.custom_attributes, order.attributes];
  for (const source of attrSources) {
    if (!Array.isArray(source)) continue;
    for (const entry of source) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      const attrName = (readStr(rec.name, 80) ?? readStr(rec.key, 80) ?? '').toLowerCase();
      const attrVal = readStr(rec.value, 200);
      if (!attrName || !attrVal) continue;
      metadata[attrName.slice(0, 64)] = attrVal;

      if (
        !clickId &&
        ['brel_id', '_brel_id', 'brel_click_id', 'click_id'].includes(attrName) &&
        CLICK_ID_RE.test(attrVal)
      ) {
        clickId = attrVal;
      }
      if (
        !customExternalId &&
        ['brel_customer_id', 'customer_external_id', 'customerexternalid'].includes(attrName)
      ) {
        customExternalId = attrVal;
      }
    }
  }

  if (!clickId) {
    const directClick = readStr(order.clickId, 120) ?? readStr(order.brel_id, 120);
    if (directClick && CLICK_ID_RE.test(directClick)) {
      clickId = directClick;
    }
  }

  if (!clickId) {
    clickId =
      extractClickIdFromUrl(order.landing_site) ??
      extractClickIdFromUrl(order.referring_site) ??
      extractClickIdFromUrl(order.landing_site_ref);
  }

  const custObj =
    order.customer && typeof order.customer === 'object'
      ? (order.customer as Record<string, unknown>)
      : null;
  const shopifyCustId = readStr(custObj?.id, 100);
  const topLevelCustExt = readStr(order.customerExternalId, 120);
  const customerExternalId = customExternalId ?? topLevelCustExt ?? (shopifyCustId ? `shopify_${shopifyCustId}` : null);

  const email =
    readStr(custObj?.email, 160) ??
    readStr(order.contact_email, 160) ??
    readStr(order.email, 160);

  const firstName = readStr(custObj?.first_name, 60) ?? '';
  const lastName = readStr(custObj?.last_name, 60) ?? '';
  const fullName = `${firstName} ${lastName}`.trim() || null;

  const promoSet = new Set<string>();
  if (Array.isArray(order.discount_codes)) {
    for (const d of order.discount_codes) {
      if (d && typeof d === 'object') {
        const c = normalizePromo((d as Record<string, unknown>).code);
        if (c) promoSet.add(c);
      } else if (typeof d === 'string') {
        const c = normalizePromo(d);
        if (c) promoSet.add(c);
      }
    }
  }
  if (Array.isArray(order.discount_applications)) {
    for (const app of order.discount_applications) {
      if (app && typeof app === 'object') {
        const rec = app as Record<string, unknown>;
        const c = normalizePromo(rec.code) ?? normalizePromo(rec.title);
        if (c) promoSet.add(c);
      }
    }
  }

  const shopifyOrderId = readStr(order.id, 120) ?? readStr(order.order_number, 64) ?? '';
  const checkoutToken = readStr(order.checkout_token, 120) ?? readStr(order.token, 120) ?? '';
  const currency = (readStr(order.currency, 12) ?? 'usd').toLowerCase();

  return {
    clickId,
    customerExternalId,
    email,
    name: fullName,
    promoCodes: Array.from(promoSet),
    shopifyOrderId,
    checkoutToken,
    currency,
    metadata,
  };
}

/**
 * Extracts pre-tax cents from a Shopify order (`current_subtotal_price` / `subtotal_price`).
 * Excludes taxes and shipping accurately whether prices are tax-inclusive or tax-exclusive.
 */
export function computeShopifyPreTaxCents(order: Record<string, unknown>): {
  grossCents: number;
  taxCents: number;
  netCents: number;
} {
  const taxCents = parseMoneyToCents(order.current_total_tax ?? order.total_tax);
  const subtotalCents = parseMoneyToCents(order.current_subtotal_price ?? order.subtotal_price);
  const totalCents = parseMoneyToCents(order.current_total_price ?? order.total_price);

  if (subtotalCents > 0) {
    const netCents =
      order.taxes_included === true ? Math.max(0, subtotalCents - taxCents) : subtotalCents;
    const grossCents = totalCents > 0 ? totalCents : netCents + taxCents;
    return { grossCents, taxCents, netCents };
  }

  const grossCents = totalCents;
  const netCents = Math.max(0, grossCents - taxCents);
  return { grossCents, taxCents, netCents };
}

/**
 * Extracts pre-tax refund cents from a Shopify `refunds/create` webhook payload.
 */
export function computeShopifyRefundCents(
  refund: Record<string, unknown>,
  originalNetCents: number,
  originalGrossCents: number,
): number {
  let lineSubtotal = 0;
  if (Array.isArray(refund.refund_line_items)) {
    for (const item of refund.refund_line_items) {
      if (item && typeof item === 'object') {
        lineSubtotal += parseMoneyToCents((item as Record<string, unknown>).subtotal);
      }
    }
  }
  if (lineSubtotal > 0) {
    return Math.min(originalNetCents, lineSubtotal);
  }

  let txnAmount = 0;
  if (Array.isArray(refund.transactions)) {
    for (const tx of refund.transactions) {
      if (!tx || typeof tx !== 'object') continue;
      const rec = tx as Record<string, unknown>;
      if (rec.kind === 'refund' && rec.status !== 'failure') {
        txnAmount += parseMoneyToCents(rec.amount);
      }
    }
  }

  if (txnAmount <= 0) {
    return originalNetCents;
  }
  if (originalGrossCents > 0 && txnAmount >= originalGrossCents) {
    return originalNetCents;
  }
  return Math.min(originalNetCents, txnAmount);
}

/**
 * Generates the paste-ready Shopify Customer Events Custom Web Pixel script
 * for `Settings -> Customer events -> Add custom pixel`.
 */
export function buildShopifyCustomPixelScript(params: {
  origin: string;
  pixelToken: string;
  cookieDays: number;
}): string {
  const endpoint = JSON.stringify(
    `${params.origin}/api/pixel/shopify/${encodeURIComponent(params.pixelToken)}`,
  );
  const maxAge = Math.max(1, Math.min(365, Math.round(params.cookieDays || 90))) * 86400;

  return `// Brel Shopify Custom Web Pixel (Settings -> Customer events -> Add custom pixel)
const BREL_PIXEL_URL = ${endpoint};
const COOKIE_MAX_AGE = ${maxAge};

async function readClickId() {
  const raw = await browser.cookie.get('brel_id');
  return raw && /^[a-zA-Z0-9_-]{4,80}$/.test(raw) ? raw : null;
}

analytics.subscribe('page_viewed', async (event) => {
  try {
    const pageUrl = new URL(event.context.document.location.href);
    const paramId = pageUrl.searchParams.get('brel_id');
    if (paramId && /^[a-zA-Z0-9_-]{4,80}$/.test(paramId)) {
      await browser.cookie.set(\`brel_id=\${paramId}; path=/; max-age=\${COOKIE_MAX_AGE}; SameSite=Lax\`);
      fetch(BREL_PIXEL_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'page_viewed',
          clickId: paramId,
          url: pageUrl.href,
        }),
        keepalive: true,
      }).catch(() => {});
    }
  } catch (err) {}
});

analytics.subscribe('checkout_started', async (event) => {
  try {
    const clickId = await readClickId();
    const checkout = event.data?.checkout;
    if (!clickId) return;
    fetch(BREL_PIXEL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventType: 'checkout_started',
        clickId,
        checkoutToken: checkout?.token || '',
        url: event.context.document.location.href,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch (err) {}
});

analytics.subscribe('checkout_completed', async (event) => {
  try {
    const checkout = event.data?.checkout || {};
    const cookieClickId = await readClickId();
    const attrs = Array.isArray(checkout.attributes) ? checkout.attributes : [];
    const attrMatch = attrs.find((a) => ['brel_id', '_brel_id'].includes(String(a?.key || '').toLowerCase()));
    const clickId = attrMatch?.value || cookieClickId;
    const discountCodes = Array.isArray(checkout.discountApplications)
      ? checkout.discountApplications.map((d) => d?.title).filter(Boolean)
      : [];

    if (!clickId && !discountCodes.length && !checkout.order?.customer?.id) return;

    fetch(BREL_PIXEL_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventType: 'checkout_completed',
        clickId,
        orderId: checkout.order?.id || checkout.token || event.id,
        checkoutToken: checkout.token || '',
        customerExternalId: checkout.order?.customer?.id ? \`shopify_\${checkout.order.customer.id}\` : '',
        currency: checkout.currencyCode || checkout.totalPrice?.currencyCode || 'USD',
        subtotalAmount: checkout.subtotalPrice?.amount || checkout.totalPrice?.amount || '0',
        totalTaxAmount: checkout.totalTax?.amount || '0',
        totalAmount: checkout.totalPrice?.amount || checkout.subtotalPrice?.amount || '0',
        discountCodes,
        attributes: attrs,
      }),
      keepalive: true,
    }).catch(() => {});
  } catch (err) {}
});`;
}
