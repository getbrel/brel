import { timingSafeEqualHex } from './utils.js';

export interface VerifiedStripeSignature {
  ok: boolean;
  reason?: string;
}

export interface StripeAttributionHints {
  customerExternalId: string | null;
  clickId: string | null;
  stripeCustomerId: string | null;
  email: string | null;
  name: string | null;
  promoCodes: string[];
  metadata: Record<string, string>;
}

const CLICK_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

function readNonEmptyString(val: unknown, maxLen = 200): string | null {
  if (typeof val !== 'string') return null;
  const trimmed = val.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePromoCandidate(val: unknown): string | null {
  const s = readNonEmptyString(val, 64);
  if (!s) return null;
  const upper = s.toUpperCase();
  return /^[A-Z0-9_-]{2,40}$/.test(upper) ? upper : null;
}

function extractPromoCodesFromDiscountNode(node: unknown, out: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  const rec = node as Record<string, unknown>;
  const direct = normalizePromoCandidate(rec.code) ?? normalizePromoCandidate(rec.name);
  if (direct) out.add(direct);

  if (typeof rec.promotion_code === 'string') {
    const c = normalizePromoCandidate(rec.promotion_code);
    if (c) out.add(c);
  } else if (rec.promotion_code && typeof rec.promotion_code === 'object') {
    const pc = rec.promotion_code as Record<string, unknown>;
    const c = normalizePromoCandidate(pc.code) ?? normalizePromoCandidate(pc.id);
    if (c) out.add(c);
  }

  if (typeof rec.coupon === 'string') {
    const c = normalizePromoCandidate(rec.coupon);
    if (c) out.add(c);
  } else if (rec.coupon && typeof rec.coupon === 'object') {
    const cp = rec.coupon as Record<string, unknown>;
    const c = normalizePromoCandidate(cp.name) ?? normalizePromoCandidate(cp.id);
    if (c) out.add(c);
  }

  if (rec.discount && typeof rec.discount === 'object') {
    extractPromoCodesFromDiscountNode(rec.discount, out);
  }
}

/**
 * Verifies a Stripe webhook `Stripe-Signature` header using HMAC-SHA256
 * and timestamp tolerance validation.
 */
export async function verifyStripeSignature(
  rawBody: string,
  sigHeader: string | null,
  secret: string,
  toleranceSeconds = 300,
): Promise<VerifiedStripeSignature> {
  if (!sigHeader || !secret) {
    return { ok: false, reason: 'Missing Stripe-Signature header or webhook secret.' };
  }

  let timestampStr = '';
  const v1List: string[] = [];

  for (const part of sigHeader.split(',')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const k = part.slice(0, eqIdx).trim();
    const v = part.slice(eqIdx + 1).trim();
    if (k === 't' && !timestampStr) {
      timestampStr = v;
    } else if (k === 'v1' && v) {
      v1List.push(v.toLowerCase());
    }
  }

  if (!timestampStr || v1List.length === 0 || !/^\d+$/.test(timestampStr)) {
    return { ok: false, reason: 'Malformed Stripe-Signature header.' };
  }

  const timestampSec = Number(timestampStr);
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestampSec) > toleranceSeconds) {
    return { ok: false, reason: 'Stripe webhook timestamp outside allowed tolerance window.' };
  }

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signedBuf = await crypto.subtle.sign('HMAC', key, enc.encode(`${timestampStr}.${rawBody}`));
  const expectedHex = Array.from(new Uint8Array(signedBuf), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');

  const matched = v1List.some((sig) => timingSafeEqualHex(expectedHex, sig));
  return matched
    ? { ok: true }
    : { ok: false, reason: 'Stripe-Signature HMAC mismatch.' };
}

/**
 * Extracts a click ID from Stripe `client_reference_id` prefixed with
 * `brel_id_`.
 */
export function extractClickIdFromClientReference(raw: unknown): string | null {
  const s = readNonEmptyString(raw, 120);
  if (!s) return null;
  const candidate = s.startsWith('brel_id_') ? s.slice('brel_id_'.length) : null;
  return candidate && CLICK_ID_RE.test(candidate) ? candidate : null;
}

/**
 * Extracts customer identity, click ID, promo codes, and sanitized metadata from a
 * Stripe event data object (Customer, Checkout Session, Invoice, or Charge).
 */
export function extractAttributionHints(obj: Record<string, unknown>): StripeAttributionHints {
  const rawMeta =
    obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)
      ? (obj.metadata as Record<string, unknown>)
      : {};

  const metadata: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawMeta).slice(0, 20)) {
    const str = readNonEmptyString(v, 200);
    if (k && str !== null) {
      metadata[k.slice(0, 64)] = str;
    }
  }

  const customerExternalId =
    readNonEmptyString(metadata.brelCustomerExternalId, 120) ??
    readNonEmptyString(metadata.customerExternalId, 120);

  const metaClickRaw =
    readNonEmptyString(metadata.brelClickId, 120) ??
    readNonEmptyString(metadata.clickId, 120);
  const clickIdFromMeta = metaClickRaw && CLICK_ID_RE.test(metaClickRaw) ? metaClickRaw : null;
  const clickId = extractClickIdFromClientReference(obj.client_reference_id) ?? clickIdFromMeta;

  let stripeCustomerId: string | null = null;
  if (obj.object === 'customer') {
    stripeCustomerId = readNonEmptyString(obj.id, 120);
  } else if (typeof obj.customer === 'string') {
    stripeCustomerId = readNonEmptyString(obj.customer, 120);
  } else if (obj.customer && typeof obj.customer === 'object') {
    stripeCustomerId = readNonEmptyString((obj.customer as Record<string, unknown>).id, 120);
  }

  const customerDetails =
    obj.customer_details && typeof obj.customer_details === 'object'
      ? (obj.customer_details as Record<string, unknown>)
      : null;

  const email =
    readNonEmptyString(customerDetails?.email, 160) ??
    readNonEmptyString(obj.customer_email, 160) ??
    readNonEmptyString(obj.email, 160) ??
    readNonEmptyString(obj.receipt_email, 160);

  const name =
    readNonEmptyString(customerDetails?.name, 120) ??
    readNonEmptyString(obj.customer_name, 120) ??
    readNonEmptyString(obj.name, 120);

  const promoSet = new Set<string>();
  for (const metaPromo of [metadata.brelPromoCode, metadata.promoCode, metadata.couponCode]) {
    const norm = normalizePromoCandidate(metaPromo);
    if (norm) promoSet.add(norm);
  }

  const totalDetails =
    obj.total_details && typeof obj.total_details === 'object'
      ? (obj.total_details as Record<string, unknown>)
      : null;
  const breakdown =
    totalDetails?.breakdown && typeof totalDetails.breakdown === 'object'
      ? (totalDetails.breakdown as Record<string, unknown>)
      : null;
  if (Array.isArray(breakdown?.discounts)) {
    for (const d of breakdown.discounts) {
      extractPromoCodesFromDiscountNode(d, promoSet);
    }
  }
  if (Array.isArray(obj.discounts)) {
    for (const d of obj.discounts) {
      extractPromoCodesFromDiscountNode(d, promoSet);
    }
  }
  if (obj.discount && typeof obj.discount === 'object') {
    extractPromoCodesFromDiscountNode(obj.discount, promoSet);
  }

  return {
    customerExternalId,
    clickId,
    stripeCustomerId,
    email,
    name,
    promoCodes: Array.from(promoSet),
    metadata,
  };
}

/**
 * Computes pre-tax cents for a Stripe Checkout Session (`amount_total - total_details.amount_tax`).
 */
export function computePreTaxCheckoutCents(session: Record<string, unknown>): {
  grossCents: number;
  taxCents: number;
  netCents: number;
} {
  const grossCents = Math.max(0, Math.round(Number(session.amount_total) || 0));
  const totalDetails =
    session.total_details && typeof session.total_details === 'object'
      ? (session.total_details as Record<string, unknown>)
      : null;
  const taxCents = Math.max(0, Math.round(Number(totalDetails?.amount_tax) || 0));
  const netCents = Math.max(0, grossCents - taxCents);
  return { grossCents, taxCents, netCents };
}

/**
 * Computes pre-tax cents for a Stripe Invoice (`amount_paid - tax`).
 */
export function computePreTaxInvoiceCents(invoice: Record<string, unknown>): {
  grossCents: number;
  taxCents: number;
  netCents: number;
} {
  const grossCents = Math.max(0, Math.round(Number(invoice.amount_paid) || 0));
  let taxCents = 0;
  if (typeof invoice.tax === 'number' && Number.isFinite(invoice.tax)) {
    taxCents = Math.max(0, Math.round(invoice.tax));
  } else if (Array.isArray(invoice.total_tax_amounts)) {
    let sum = 0;
    for (const entry of invoice.total_tax_amounts) {
      if (entry && typeof entry === 'object') {
        sum += Number((entry as Record<string, unknown>).amount) || 0;
      }
    }
    taxCents = Math.max(0, Math.round(sum));
  }
  const netCents = Math.max(0, grossCents - taxCents);
  return { grossCents, taxCents, netCents };
}
