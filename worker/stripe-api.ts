import { isProductionEnv } from './cf-access.js';
import type { BrelEnv } from './workspace-do.js';

const STRIPE_API_VERSION = '2025-02-24.acacia';

export const STRIPE_ATTRIBUTION_EVENTS = [
  'customer.created',
  'customer.updated',
  'checkout.session.completed',
  'invoice.paid',
  'charge.refunded',
  'charge.dispute.created',
  'charge.dispute.closed',
] as const;

export function resolveStripeApiBase(env: BrelEnv): string {
  if (!isProductionEnv(env) && typeof env.STRIPE_API_BASE === 'string' && env.STRIPE_API_BASE.trim()) {
    return env.STRIPE_API_BASE.trim().replace(/\/+$/, '');
  }
  return 'https://api.stripe.com';
}

export function resolveStripePublicBase(env: BrelEnv): string {
  if (!isProductionEnv(env) && typeof env.STRIPE_PUBLIC_BASE === 'string' && env.STRIPE_PUBLIC_BASE.trim()) {
    return env.STRIPE_PUBLIC_BASE.trim().replace(/\/+$/, '');
  }
  return resolveStripeApiBase(env);
}

export function isStripeSandboxMode(env: BrelEnv): boolean {
  return !isProductionEnv(env) && resolveStripeApiBase(env) !== 'https://api.stripe.com';
}

export function resolveStripeBillingKey(env: BrelEnv): string {
  return typeof env.STRIPE_SECRET_KEY === 'string' ? env.STRIPE_SECRET_KEY.trim() : '';
}

async function stripeRequest<T>(
  baseUrl: string,
  apiKey: string,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  form?: Record<string, string>,
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Stripe-Version': STRIPE_API_VERSION,
    Accept: 'application/json',
  };
  let body: string | undefined;
  if (form && (method === 'POST' || method === 'DELETE')) {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    body = new URLSearchParams(form).toString();
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body ? { body } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: { message?: string; code?: string };
  };
  if (!res.ok) {
    const err = new Error(data.error?.message || `Stripe API error (${res.status})`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return data;
}

export interface StripeAccountInfo {
  id: string;
  businessName: string;
  email: string;
  livemode: boolean;
}

export async function verifyStripeAccount(
  baseUrl: string,
  apiKey: string,
): Promise<StripeAccountInfo> {
  const livemode = apiKey.startsWith('sk_live_') || apiKey.startsWith('rk_live_');
  try {
    const acct = await stripeRequest<{
      id?: string;
      business_profile?: { name?: string };
      settings?: { dashboard?: { display_name?: string } };
      email?: string;
    }>(baseUrl, apiKey, 'GET', '/v1/account');
    if (!acct.id) {
      throw new Error('Stripe did not return an account ID.');
    }
    const businessName =
      acct.business_profile?.name ||
      acct.settings?.dashboard?.display_name ||
      acct.email ||
      acct.id;
    return {
      id: acct.id,
      businessName,
      email: acct.email || '',
      livemode,
    };
  } catch (err) {
    const status = (err as { status?: number })?.status;
    if (status === 403 && apiKey.startsWith('rk_')) {
      await stripeRequest<{ data?: Array<Record<string, unknown>> }>(
        baseUrl,
        apiKey,
        'GET',
        '/v1/checkout/sessions?limit=1',
      );
      return {
        id: 'restricted_key',
        businessName: 'Stripe (Read-only)',
        email: '',
        livemode,
      };
    }
    throw err;
  }
}

export async function createStripeWebhookEndpoint(
  baseUrl: string,
  apiKey: string,
  webhookUrl: string,
): Promise<{ id: string; secret: string }> {
  const form: Record<string, string> = {
    url: webhookUrl,
    description: 'Brel Revenue Attribution',
  };
  STRIPE_ATTRIBUTION_EVENTS.forEach((evt, idx) => {
    form[`enabled_events[${idx}]`] = evt;
  });
  const res = await stripeRequest<{ id?: string; secret?: string }>(
    baseUrl,
    apiKey,
    'POST',
    '/v1/webhook_endpoints',
    form,
  );
  if (!res.id) {
    throw new Error('Stripe webhook endpoint creation failed.');
  }
  return { id: res.id, secret: res.secret || '' };
}

export async function listStripeCheckoutSessions(
  baseUrl: string,
  apiKey: string,
  limit = 25,
): Promise<Array<Record<string, unknown>>> {
  const res = await stripeRequest<{ data?: Array<Record<string, unknown>> }>(
    baseUrl,
    apiKey,
    'GET',
    `/v1/checkout/sessions?limit=${Math.max(1, Math.min(100, limit))}`,
  );
  return Array.isArray(res.data) ? res.data : [];
}

export async function listStripePaidInvoices(
  baseUrl: string,
  apiKey: string,
  limit = 25,
): Promise<Array<Record<string, unknown>>> {
  const res = await stripeRequest<{ data?: Array<Record<string, unknown>> }>(
    baseUrl,
    apiKey,
    'GET',
    `/v1/invoices?status=paid&limit=${Math.max(1, Math.min(100, limit))}`,
  );
  return Array.isArray(res.data) ? res.data : [];
}

export async function retrieveStripeCheckoutSession(
  baseUrl: string,
  apiKey: string,
  sessionId: string,
): Promise<Record<string, unknown>> {
  return stripeRequest<Record<string, unknown>>(
    baseUrl,
    apiKey,
    'GET',
    `/v1/checkout/sessions/${encodeURIComponent(sessionId)}`,
  );
}

export async function createStripeBillingCheckout(
  baseUrl: string,
  apiKey: string,
  params: {
    workspaceSlug: string;
    userId: string;
    customerEmail: string;
    plan?: 'pro' | 'studio';
    interval: 'monthly' | 'yearly';
    successUrl: string;
    cancelUrl: string;
    priceId?: string;
    existingCustomerId?: string;
    trialPeriodDays?: number;
  },
): Promise<{ id: string; url: string }> {
  const plan = params.plan === 'studio' ? 'studio' : 'pro';
  const form: Record<string, string> = {
    mode: 'subscription',
    success_url: params.successUrl,
    cancel_url: params.cancelUrl,
    client_reference_id: `brel_ws_${params.workspaceSlug}`,
    'metadata[brelWorkspaceSlug]': params.workspaceSlug,
    'metadata[brelUserId]': params.userId,
    'metadata[brelPlan]': plan,
    'metadata[brelInterval]': params.interval,
    'subscription_data[metadata][brelWorkspaceSlug]': params.workspaceSlug,
    'subscription_data[metadata][brelPlan]': plan,
    'subscription_data[metadata][brelInterval]': params.interval,
    'line_items[0][quantity]': '1',
  };

  if (params.trialPeriodDays && params.trialPeriodDays > 0) {
    form['subscription_data[trial_period_days]'] = String(Math.floor(params.trialPeriodDays));
    form.payment_method_collection = 'always';
  }

  if (params.existingCustomerId) {
    form.customer = params.existingCustomerId;
  } else {
    form.customer_email = params.customerEmail;
  }

  if (params.priceId) {
    form['line_items[0][price]'] = params.priceId;
  } else {
    const unitAmount =
      plan === 'studio'
        ? params.interval === 'yearly' ? '78000' : '7900'
        : params.interval === 'yearly' ? '28800' : '2900';
    form['line_items[0][price_data][currency]'] = 'usd';
    form['line_items[0][price_data][unit_amount]'] = unitAmount;
    form['line_items[0][price_data][recurring][interval]'] = params.interval === 'yearly' ? 'year' : 'month';
    form['line_items[0][price_data][product_data][name]'] =
      plan === 'studio' ? 'Brel Studio' : 'Brel Pro';
    form['line_items[0][price_data][product_data][description]'] =
      plan === 'studio'
        ? '14-day free trial, 250,000 included clicks/mo, up to 5 custom domains, Meta Conversions API, Google Ads offline CSV exports, and priority email support.'
        : '14-day free trial, 25,000 included clicks/mo, 1 custom brand domain with automatic HTTPS, unlimited affiliates and revenue, and Stripe Checkout/renewal attribution.';
  }

  const res = await stripeRequest<{ id?: string; url?: string }>(
    baseUrl,
    apiKey,
    'POST',
    '/v1/checkout/sessions',
    form,
  );
  if (!res.id || !res.url) {
    throw new Error('Stripe did not return a Checkout URL.');
  }
  return { id: res.id, url: res.url };
}

export async function createStripeBillingPortal(
  baseUrl: string,
  apiKey: string,
  customerId: string,
  returnUrl: string,
): Promise<{ url: string }> {
  const res = await stripeRequest<{ url?: string }>(
    baseUrl,
    apiKey,
    'POST',
    '/v1/billing_portal/sessions',
    {
      customer: customerId,
      return_url: returnUrl,
    },
  );
  if (!res.url) {
    throw new Error('Stripe did not return a Billing Portal URL.');
  }
  return { url: res.url };
}

export async function createStripePromoCode(
  baseUrl: string,
  apiKey: string,
  params: { code: string; percentOff: number; name: string },
): Promise<{ created: boolean; code: string; warning?: string }> {
  const cleanCode = params.code.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!cleanCode) return { created: false, code: '', warning: 'Invalid promo code.' };
  try {
    const pct = Math.max(1, Math.min(100, Number(params.percentOff) || 10));
    const coupon = await stripeRequest<{ id?: string }>(baseUrl, apiKey, 'POST', '/v1/coupons', {
      percent_off: String(pct),
      duration: 'once',
      name: params.name.slice(0, 40) || `Brel ${cleanCode}`,
    });
    if (!coupon.id) {
      return { created: false, code: cleanCode, warning: 'Could not create Stripe coupon.' };
    }
    const promo = await stripeRequest<{ id?: string }>(baseUrl, apiKey, 'POST', '/v1/promotion_codes', {
      coupon: coupon.id,
      code: cleanCode,
    });
    if (promo.id) return { created: true, code: cleanCode };
    return { created: false, code: cleanCode, warning: 'Create this promo code in Stripe Dashboard.' };
  } catch (err) {
    const status = (err as { status?: number })?.status;
    return {
      created: false,
      code: cleanCode,
      warning:
        status === 403
          ? 'Your Stripe key is read-only. Create this promo code manually in Stripe Dashboard.'
          : err instanceof Error
            ? err.message
            : 'Could not create Stripe promo code.',
    };
  }
}
