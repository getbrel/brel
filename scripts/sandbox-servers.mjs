import crypto from 'node:crypto';
import http from 'node:http';
import { URL, URLSearchParams } from 'node:url';

const APP_INTERNAL_BASE = process.env.BREL_INTERNAL_BASE || 'http://127.0.0.1:8787';
const INTERNAL_ORIGIN = new URL(APP_INTERNAL_BASE);
const GATEWAY_PUBLIC_BASE = process.env.SANDBOX_PUBLIC_BASE || 'http://127.0.0.1:12110';
const STRIPE_API_KEY = process.env.SANDBOX_STRIPE_KEY || 'sk_test_brel_sandbox_51RealMock';
const STRIPE_BILLING_WHSEC = process.env.SANDBOX_STRIPE_BILLING_WHSEC || 'whsec_sandbox_billing_brel';
const SHOPIFY_CLIENT_SECRET = process.env.SANDBOX_SHOPIFY_SECRET || 'sandbox_shopify_secret';
const SHOPIFY_ACCESS_TOKEN = process.env.SANDBOX_SHOPIFY_TOKEN || 'shpat_sandbox_brel_store';

function randId(prefix) {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

function rewriteWebhookTarget(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    const allowedHost =
      parsed.hostname === '127.0.0.1' ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === INTERNAL_ORIGIN.hostname ||
      parsed.hostname.endsWith('.ts.net');
    if (!allowedHost) {
      return null;
    }
    if (parsed.pathname === '/webhooks/stripe-billing') {
      return new URL('/webhooks/stripe-billing', INTERNAL_ORIGIN).href;
    }
    const match = /^\/webhooks\/(stripe|shopify)\/([A-Za-z0-9_-]{1,128})$/.exec(parsed.pathname);
    if (!match) {
      return null;
    }
    const provider = match[1] === 'stripe' ? 'stripe' : 'shopify';
    const token = encodeURIComponent(match[2]);
    return `${INTERNAL_ORIGIN.origin}/webhooks/${provider}/${token}`;
  } catch {
    return null;
  }
}

function signStripeHeader(rawBody, secret) {
  const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

function signShopifyHmacBase64(rawBody, secret) {
  return crypto.createHmac('sha256', secret).update(rawBody).digest('base64');
}

function signShopifyQueryHmac(params, secret) {
  const entries = Array.from(params.entries())
    .filter(([k]) => k !== 'hmac' && k !== 'signature')
    .sort(([a], [b]) => a.localeCompare(b));
  const msg = entries.map(([k, v]) => `${k}=${v}`).join('&');
  return crypto.createHmac('sha256', secret).update(msg).digest('hex');
}

async function dispatchStripeWebhook(url, secret, event) {
  const target = rewriteWebhookTarget(url);
  if (!target) {
    return { ok: false, status: 0, target: null, error: 'Rejected non-local or invalid webhook URL' };
  }
  const rawBody = JSON.stringify(event);
  const sig = signStripeHeader(rawBody, secret);
  try {
    const res = await fetch(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Stripe-Signature': sig,
      },
      body: rawBody,
    });
    return { ok: res.ok, status: res.status, target, body: await res.text() };
  } catch (err) {
    return { ok: false, status: 0, target, error: String(err) };
  }
}

async function dispatchShopifyWebhook(url, topic, payload, secret) {
  const target = rewriteWebhookTarget(url);
  if (!target) {
    return { ok: false, status: 0, target: null, error: 'Rejected non-local or invalid webhook URL' };
  }
  const rawBody = JSON.stringify(payload);
  const hmac = signShopifyHmacBase64(rawBody, secret);
  const webhookId = randId('wh');
  try {
    const res = await fetch(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Topic': topic,
        'X-Shopify-Hmac-Sha256': hmac,
        'X-Shopify-Shop-Domain': 'sandbox-store.myshopify.com',
        'X-Shopify-Webhook-Id': webhookId,
      },
      body: rawBody,
    });
    return { ok: res.ok, status: res.status, target, body: await res.text() };
  } catch (err) {
    return { ok: false, status: 0, target, error: String(err) };
  }
}

// ─── 1. STRIPE SANDBOX API (127.0.0.1:12111) ──────────────────────────────────
const stripeState = {
  endpoints: [],
  sessions: new Map(),
  invoices: [],
  charges: new Map(),
  customers: new Map(),
};

function requireStripeAuth(req, res) {
  const hdr = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  const spaceIdx = hdr.indexOf(' ');
  const scheme = spaceIdx === -1 ? '' : hdr.slice(0, spaceIdx).toLowerCase();
  const token = scheme === 'bearer' ? hdr.slice(spaceIdx + 1).trim() : '';
  if (!token || (!token.startsWith('sk_') && !token.startsWith('rk_'))) {
    sendJson(res, 401, { error: { message: 'Invalid Stripe API Key provided.', code: 'api_key_invalid' } });
    return null;
  }
  return token;
}

const stripeServer = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1:12111');
  const p = url.pathname;

  if (p === '/v1/account' && req.method === 'GET') {
    if (!requireStripeAuth(req, res)) return;
    return sendJson(res, 200, {
      id: 'acct_sandbox_brel',
      object: 'account',
      email: 'billing@vancecoffee.sandbox',
      business_profile: { name: 'Vance Coffee Sandbox' },
      settings: { dashboard: { display_name: 'Vance Coffee Sandbox' } },
      charges_enabled: true,
      livemode: false,
    });
  }

  if (p === '/v1/webhook_endpoints' && req.method === 'POST') {
    if (!requireStripeAuth(req, res)) return;
    const form = new URLSearchParams(await readBody(req));
    const epUrl = form.get('url') || '';
    const ep = {
      id: randId('we'),
      object: 'webhook_endpoint',
      url: epUrl,
      secret: `whsec_sandbox_${crypto.randomBytes(12).toString('hex')}`,
      status: 'enabled',
      enabled_events: [],
    };
    for (const [k, v] of form.entries()) {
      if (k.startsWith('enabled_events[')) ep.enabled_events.push(v);
    }
    stripeState.endpoints.push(ep);
    return sendJson(res, 200, ep);
  }

  if (p === '/v1/checkout/sessions' && req.method === 'POST') {
    if (!requireStripeAuth(req, res)) return;
    const form = new URLSearchParams(await readBody(req));
    const id = randId('cs_test');
    const customerId = form.get('customer') || randId('cus_test');
    const amountTotal = Number(form.get('line_items[0][price_data][unit_amount]') || '2400');
    const interval = form.get('line_items[0][price_data][recurring][interval]') || 'month';
    const metadata = {};
    for (const [k, v] of form.entries()) {
      const m = /^metadata\[(.+)\]$/.exec(k);
      if (m) metadata[m[1]] = v;
    }
    const successUrl = (form.get('success_url') || '/').replace('{CHECKOUT_SESSION_ID}', id);
    const cancelUrl = form.get('cancel_url') || '/';
    const sess = {
      id,
      object: 'checkout.session',
      mode: form.get('mode') || 'subscription',
      status: 'open',
      payment_status: 'unpaid',
      amount_total: amountTotal,
      currency: 'usd',
      total_details: { amount_tax: 0 },
      customer: customerId,
      customer_email: form.get('customer_email') || 'buyer@example.com',
      subscription: randId('sub_test'),
      invoice: randId('in_test'),
      payment_intent: randId('pi_test'),
      client_reference_id: form.get('client_reference_id') || '',
      metadata,
      success_url: successUrl,
      cancel_url: cancelUrl,
      url: `${GATEWAY_PUBLIC_BASE}/stripe/checkout/${id}`,
      interval,
    };
    stripeState.sessions.set(id, sess);
    return sendJson(res, 200, sess);
  }

  if (p === '/v1/checkout/sessions' && req.method === 'GET') {
    if (!requireStripeAuth(req, res)) return;
    return sendJson(res, 200, { object: 'list', data: Array.from(stripeState.sessions.values()).reverse() });
  }

  if (p.startsWith('/v1/checkout/sessions/') && req.method === 'GET') {
    if (!requireStripeAuth(req, res)) return;
    const id = decodeURIComponent(p.slice('/v1/checkout/sessions/'.length));
    const sess = stripeState.sessions.get(id);
    if (!sess) return sendJson(res, 404, { error: { message: 'Checkout session not found.' } });
    return sendJson(res, 200, sess);
  }

  if (p === '/v1/invoices' && req.method === 'GET') {
    if (!requireStripeAuth(req, res)) return;
    return sendJson(res, 200, { object: 'list', data: [...stripeState.invoices].reverse() });
  }

  if (p === '/v1/billing_portal/sessions' && req.method === 'POST') {
    if (!requireStripeAuth(req, res)) return;
    const form = new URLSearchParams(await readBody(req));
    const returnUrl = form.get('return_url') || '/';
    return sendJson(res, 200, {
      id: randId('bps'),
      object: 'billing_portal.session',
      url: `${GATEWAY_PUBLIC_BASE}/stripe/portal?return_url=${encodeURIComponent(returnUrl)}`,
    });
  }

  if (p.startsWith('/checkout/') && req.method === 'GET') {
    const id = decodeURIComponent(p.slice('/checkout/'.length));
    const sess = stripeState.sessions.get(id);
    if (!sess) return sendHtml(res, 404, '<h2>Checkout session not found</h2>');
    const dollars = (sess.amount_total / 100).toFixed(2);
    return sendHtml(
      res,
      200,
      `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Stripe Sandbox Checkout</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#FAF9F6;color:#141413;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}.card{background:#fff;border:1px solid #E6E2DA;border-radius:16px;max-width:420px;width:100%;padding:28px;box-shadow:0 8px 30px rgba(0,0,0,.05)}h1{margin:6px 0 10px;font-size:22px}.badge{display:inline-block;background:#FEF3C7;color:#92400E;padding:3px 10px;border-radius:99px;font-size:11px;font-weight:700}.row{display:flex;justify-content:space-between;padding:12px 0;border-top:1px solid #eee;border-bottom:1px solid #eee;margin:16px 0;font-weight:600}button,a.btn{display:block;width:100%;box-sizing:border-box;text-align:center;padding:12px;border-radius:10px;font-size:14px;font-weight:600;text-decoration:none;cursor:pointer;border:none;background:#141413;color:#fff}a.cancel{display:block;text-align:center;margin-top:12px;color:#5E5C56;font-size:13px;text-decoration:none}</style></head>
<body><div class="card"><span class="badge">STRIPE SANDBOX CHECKOUT</span><h1>Brel Pro Attribution</h1><p style="margin:0;color:#5E5C56;font-size:13.5px">${escapeHtml(sess.customer_email)} · ${escapeHtml(sess.interval)}ly plan</p>
<div class="row"><span>Total due today (Test Mode)</span><span>$${dollars}</span></div>
<form method="POST" action="${GATEWAY_PUBLIC_BASE}/stripe/checkout/${escapeHtml(id)}/pay"><button id="sandbox-pay-btn" type="submit">Pay $${dollars} (Sandbox Test Card 4242)</button></form>
<a class="cancel" href="${escapeHtml(sess.cancel_url)}">Cancel and return</a></div></body></html>`,
    );
  }

  if (p.startsWith('/checkout/') && p.endsWith('/pay') && req.method === 'POST') {
    const id = decodeURIComponent(p.slice('/checkout/'.length, -'/pay'.length));
    const sess = stripeState.sessions.get(id);
    if (!sess) return sendHtml(res, 404, '<h2>Checkout session not found</h2>');
    sess.status = 'complete';
    sess.payment_status = 'paid';
    const billingUrl = `${APP_INTERNAL_BASE}/webhooks/stripe-billing`;
    await dispatchStripeWebhook(billingUrl, STRIPE_BILLING_WHSEC, {
      id: randId('evt'),
      type: 'checkout.session.completed',
      data: { object: sess },
    });
    res.writeHead(303, { Location: sess.success_url });
    return res.end();
  }

  if (p === '/portal' && req.method === 'GET') {
    const returnUrl = url.searchParams.get('return_url') || '/';
    return sendHtml(
      res,
      200,
      `<!doctype html><html><body style="font-family:system-ui;padding:48px;text-align:center"><h2>Stripe Sandbox Billing Portal</h2><p>Your Brel Pro subscription is active in test mode.</p><a href="${escapeHtml(returnUrl)}">Return to Brel</a></body></html>`,
    );
  }

  // E2E Helper: Trigger real HMAC-signed attribution sale / refund / dispute webhooks
  if (p === '/sandbox/trigger-sale' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const sessionId = randId('cs_attr');
    const invoiceId = randId('in_attr');
    const chargeId = randId('ch_attr');
    const piId = randId('pi_attr');
    const customerId = body.stripeCustomerId || randId('cus_attr');
    const netCents = Number(body.netCents || 9900);
    const taxCents = Number(body.taxCents || 891);
    const grossCents = netCents + taxCents;

    const sessionObj = {
      id: sessionId,
      object: 'checkout.session',
      mode: body.mode || 'subscription',
      status: 'complete',
      payment_status: 'paid',
      amount_total: grossCents,
      currency: 'usd',
      total_details: { amount_tax: taxCents },
      customer: customerId,
      customer_details: { email: body.email || 'buyer@vancecoffee.com', name: body.name || 'Sandbox Buyer' },
      client_reference_id: body.clickId ? `brel_id_${body.clickId}` : '',
      invoice: invoiceId,
      payment_intent: piId,
      metadata: {
        ...(body.clickId ? { brelClickId: body.clickId } : {}),
        ...(body.customerExternalId ? { brelCustomerExternalId: body.customerExternalId } : {}),
        ...(body.promoCode ? { brelPromoCode: body.promoCode } : {}),
      },
    };

    const invoiceObj = {
      id: invoiceId,
      object: 'invoice',
      status: 'paid',
      billing_reason: 'subscription_create',
      amount_paid: grossCents,
      tax: taxCents,
      currency: 'usd',
      customer: customerId,
      customer_email: body.email || 'buyer@vancecoffee.com',
      charge: chargeId,
      payment_intent: piId,
      metadata: sessionObj.metadata,
    };

    stripeState.sessions.set(sessionId, sessionObj);
    stripeState.invoices.push(invoiceObj);
    stripeState.charges.set(chargeId, { id: chargeId, payment_intent: piId, invoice: invoiceId, amount: grossCents });

    const targets = body.webhookUrl
      ? [{ url: body.webhookUrl, secret: body.webhookSecret || '' }]
      : stripeState.endpoints;

    const deliveries = [];
    if (body.sendWebhook !== false) {
      for (const ep of targets) {
        deliveries.push(
          await dispatchStripeWebhook(ep.url, ep.secret, {
            id: randId('evt'),
            type: 'checkout.session.completed',
            data: { object: sessionObj },
          }),
        );
      }
    }
    return sendJson(res, 200, { ok: true, sessionId, invoiceId, chargeId, deliveries });
  }

  sendJson(res, 404, { error: { message: `Unhandled Stripe sandbox route: ${p}` } });
});

// ─── 2. SHOPIFY SANDBOX API (127.0.0.1:12112) ─────────────────────────────────
const shopifyState = {
  webhooks: [],
  orders: [],
  codes: new Map(),
};

const shopifyServer = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1:12112');
  const p = url.pathname;

  if (p === '/admin/oauth/authorize' && req.method === 'GET') {
    const clientId = url.searchParams.get('client_id') || '';
    const scope = url.searchParams.get('scope') || '';
    const redirectUri = url.searchParams.get('redirect_uri') || '';
    const state = url.searchParams.get('state') || '';
    return sendHtml(
      res,
      200,
      `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Shopify Sandbox OAuth</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#FAF9F6;color:#141413;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}.card{background:#fff;border:1px solid #E6E2DA;border-radius:16px;max-width:420px;width:100%;padding:28px}.badge{display:inline-block;background:#ECFDF5;color:#0F5132;padding:3px 10px;border-radius:99px;font-size:11px;font-weight:700}button{width:100%;padding:12px;border-radius:10px;border:none;background:#141413;color:#fff;font-size:14px;font-weight:600;cursor:pointer;margin-top:16px}</style></head>
<body><div class="card"><span class="badge">SHOPIFY SANDBOX OAUTH</span><h1 style="font-size:20px;margin:8px 0">Install Brel on sandbox-store.myshopify.com</h1><p style="color:#5E5C56;font-size:13.5px;margin:0">Scopes: <code>${escapeHtml(scope)}</code></p>
<form method="POST" action="${GATEWAY_PUBLIC_BASE}/shopify/admin/oauth/approve">
<input type="hidden" name="client_id" value="${escapeHtml(clientId)}"/>
<input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}"/>
<input type="hidden" name="state" value="${escapeHtml(state)}"/>
<button id="shopify-approve-btn" type="submit">Approve &amp; Install App</button></form></div></body></html>`,
    );
  }

  if (p === '/admin/oauth/approve' && req.method === 'POST') {
    const form = new URLSearchParams(await readBody(req));
    const redirectUri = form.get('redirect_uri') || '';
    const state = form.get('state') || '';
    const code = randId('shpcode');
    shopifyState.codes.set(code, { createdAt: Date.now() });
    const qs = new URLSearchParams({
      code,
      shop: 'sandbox-store.myshopify.com',
      state,
      timestamp: String(Math.floor(Date.now() / 1000)),
    });
    qs.set('hmac', signShopifyQueryHmac(qs, SHOPIFY_CLIENT_SECRET));
    res.writeHead(302, { Location: `${redirectUri}?${qs.toString()}` });
    return res.end();
  }

  if (p === '/admin/oauth/access_token' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)) || '{}');
    if (!body.code || !shopifyState.codes.has(body.code)) {
      return sendJson(res, 400, { error: 'invalid_code', error_description: 'Invalid or expired authorization code.' });
    }
    shopifyState.codes.delete(body.code);
    return sendJson(res, 200, {
      access_token: SHOPIFY_ACCESS_TOKEN,
      scope: 'read_orders,read_customers,write_webhooks',
    });
  }

  if (p.startsWith('/admin/api/') && p.endsWith('/graphql.json') && req.method === 'POST') {
    const tok = req.headers['x-shopify-access-token'];
    if (!tok || typeof tok !== 'string' || !tok.startsWith('shpat_')) {
      return sendJson(res, 401, { errors: [{ message: 'Invalid Shopify Admin API access token.' }] });
    }
    const { query = '', variables = {} } = JSON.parse((await readBody(req)) || '{}');
    if (query.includes('webhookSubscriptionCreate')) {
      const hook = {
        id: `gid://shopify/WebhookSubscription/${Date.now()}${Math.floor(Math.random() * 99)}`,
        topic: variables.topic,
        callbackUrl: variables.callbackUrl,
      };
      shopifyState.webhooks.push(hook);
      return sendJson(res, 200, {
        data: {
          webhookSubscriptionCreate: {
            webhookSubscription: { id: hook.id, topic: hook.topic },
            userErrors: [],
          },
        },
      });
    }
    if (query.includes('orders(')) {
      return sendJson(res, 200, {
        data: {
          orders: {
            edges: [...shopifyState.orders].reverse().map((o) => ({ node: o })),
          },
        },
      });
    }
    return sendJson(res, 200, {
      data: {
        shop: {
          name: 'Vance Coffee Sandbox',
          myshopifyDomain: 'sandbox-store.myshopify.com',
          currencyCode: 'USD',
        },
      },
    });
  }

  if (p === '/sandbox/trigger-order' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req)) || '{}');
    const orderNum = String(Math.floor(6100000000 + Math.random() * 900000000));
    const subtotal = String((Number(body.netCents || 12900) / 100).toFixed(2));
    const tax = String((Number(body.taxCents || 1097) / 100).toFixed(2));
    const total = String(((Number(body.netCents || 12900) + Number(body.taxCents || 1097)) / 100).toFixed(2));
    const email = body.email || 'shopper@vancecoffee.com';

    const gqlNode = {
      id: `gid://shopify/Order/${orderNum}`,
      legacyResourceId: orderNum,
      name: `#${orderNum.slice(-4)}`,
      createdAt: new Date().toISOString(),
      email,
      currencyCode: 'USD',
      taxesIncluded: false,
      discountCodes: body.promoCode ? [body.promoCode] : [],
      customAttributes: body.clickId ? [{ key: 'brel_id', value: body.clickId }] : [],
      customer: { id: 'gid://shopify/Customer/991001', email, firstName: 'Taylor', lastName: 'Buyer' },
      subtotalPriceSet: { shopMoney: { amount: subtotal, currencyCode: 'USD' } },
      totalTaxSet: { shopMoney: { amount: tax, currencyCode: 'USD' } },
      totalPriceSet: { shopMoney: { amount: total, currencyCode: 'USD' } },
      customerJourneySummary: {
        firstVisit: {
          landingPage: body.clickId ? `https://sandbox-store.myshopify.com/products/kit?brel_id=${body.clickId}` : '',
          referrerUrl: 'https://instagram.com',
        },
      },
    };
    shopifyState.orders.push(gqlNode);

    const restPayload = {
      id: Number(orderNum),
      order_number: orderNum.slice(-4),
      email,
      currency: 'USD',
      financial_status: 'paid',
      taxes_included: false,
      subtotal_price: subtotal,
      total_tax: tax,
      total_price: total,
      discount_codes: body.promoCode ? [{ code: body.promoCode }] : [],
      note_attributes: body.clickId ? [{ name: 'brel_id', value: body.clickId }] : [],
      customer: { id: 991001, email, first_name: 'Taylor', last_name: 'Buyer' },
    };

    const deliveries = [];
    if (body.sendWebhook !== false) {
      const hooks = body.webhookUrl
        ? [{ topic: 'ORDERS_PAID', callbackUrl: body.webhookUrl }]
        : shopifyState.webhooks.filter((w) => w.topic === 'ORDERS_PAID');
      for (const h of hooks) {
        deliveries.push(
          await dispatchShopifyWebhook(h.callbackUrl, 'orders/paid', restPayload, SHOPIFY_CLIENT_SECRET),
        );
      }
    }
    return sendJson(res, 200, { ok: true, orderId: orderNum, deliveries });
  }

  sendJson(res, 404, { error: `Unhandled Shopify sandbox route: ${p}` });
});

// ─── 3. OAUTH 2.0 / OIDC PKCE SANDBOX (127.0.0.1:12113) ───────────────────────
const oauthCodes = new Map();
const oauthTokens = new Map();

function verifyPkce(verifier, challenge, method) {
  if (!challenge) return false;
  if (method !== 'S256') return false;
  const computed = crypto.createHash('sha256').update(verifier).digest('base64url');
  return computed === challenge;
}

const oauthServer = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1:12113');
  const p = url.pathname;

  const authorizeMatch = /^\/(google|github)\/authorize$/.exec(p);
  if (authorizeMatch && req.method === 'GET') {
    const provider = authorizeMatch[1];
    const redirectUri = url.searchParams.get('redirect_uri') || '';
    const state = url.searchParams.get('state') || '';
    const nonce = url.searchParams.get('nonce') || '';
    const codeChallenge = url.searchParams.get('code_challenge') || '';
    const codeChallengeMethod = url.searchParams.get('code_challenge_method') || '';
    const label = provider === 'google' ? 'Google OIDC Sandbox' : 'GitHub OAuth Sandbox';
    return sendHtml(
      res,
      200,
      `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${label}</title>
<style>body{font-family:-apple-system,system-ui,sans-serif;background:#FAF9F6;color:#141413;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:20px}.card{background:#fff;border:1px solid #E6E2DA;border-radius:16px;max-width:420px;width:100%;padding:28px}.badge{display:inline-block;background:#FEF3C7;color:#92400E;padding:3px 10px;border-radius:99px;font-size:11px;font-weight:700}input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #D4CEC2;border-radius:8px;font-size:14px;margin:8px 0 12px}button{width:100%;padding:12px;border-radius:10px;border:none;background:#141413;color:#fff;font-size:14px;font-weight:600;cursor:pointer}</style></head>
<body><div class="card"><span class="badge">${label} · PKCE ${escapeHtml(codeChallengeMethod || 'missing')}</span><h1 style="font-size:20px;margin:8px 0">Authorize Brel</h1>
<form method="POST" action="${GATEWAY_PUBLIC_BASE}/oauth/${provider}/approve">
<input type="hidden" name="redirect_uri" value="${escapeHtml(redirectUri)}"/>
<input type="hidden" name="state" value="${escapeHtml(state)}"/>
<input type="hidden" name="nonce" value="${escapeHtml(nonce)}"/>
<input type="hidden" name="code_challenge" value="${escapeHtml(codeChallenge)}"/>
<input type="hidden" name="code_challenge_method" value="${escapeHtml(codeChallengeMethod)}"/>
<label style="font-size:12.5px;font-weight:600">Verified Sandbox Account Email</label>
<input id="oauth-email-input" name="email" type="email" value="founder@gmail.com" required/>
<button id="oauth-approve-btn" type="submit">Continue as Selected Account</button></form></div></body></html>`,
    );
  }

  const approveMatch = /^\/(google|github)\/approve$/.exec(p);
  if (approveMatch && req.method === 'POST') {
    const provider = approveMatch[1];
    const form = new URLSearchParams(await readBody(req));
    const redirectUri = form.get('redirect_uri') || '';
    const state = form.get('state') || '';
    const email = (form.get('email') || 'founder@gmail.com').trim().toLowerCase();
    const code = randId('oauthcode');
    oauthCodes.set(code, {
      provider,
      email,
      name: email.split('@')[0].replace(/[._-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()),
      sub: crypto.createHash('sha256').update(`${provider}:${email}`).digest('hex').slice(0, 16),
      nonce: form.get('nonce') || '',
      codeChallenge: form.get('code_challenge') || '',
      codeChallengeMethod: form.get('code_challenge_method') || '',
    });
    const qs = new URLSearchParams({ code, state });
    res.writeHead(302, { Location: `${redirectUri}?${qs.toString()}` });
    return res.end();
  }

  const tokenMatch = /^\/(google|github)\/token$/.exec(p);
  if (tokenMatch && req.method === 'POST') {
    const form = new URLSearchParams(await readBody(req));
    const code = form.get('code') || '';
    const verifier = form.get('code_verifier') || '';
    const entry = oauthCodes.get(code);
    if (!entry) return sendJson(res, 400, { error: 'invalid_grant', error_description: 'Code invalid or already used.' });
    oauthCodes.delete(code);
    if (!verifyPkce(verifier, entry.codeChallenge, entry.codeChallengeMethod)) {
      return sendJson(res, 400, { error: 'invalid_grant', error_description: 'PKCE S256 verification failed.' });
    }
    const accessToken = randId('oat');
    oauthTokens.set(accessToken, entry);
    const idTokenPayload = Buffer.from(JSON.stringify({ sub: entry.sub, email: entry.email, nonce: entry.nonce })).toString('base64url');
    const idToken = `eyJhbGciOiJub25lIn0.${idTokenPayload}.sandbox`;
    return sendJson(res, 200, {
      access_token: accessToken,
      token_type: 'Bearer',
      ...(entry.provider === 'google' ? { id_token: idToken } : {}),
    });
  }

  if (p === '/google/userinfo' && req.method === 'GET') {
    const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const entry = oauthTokens.get(tok);
    if (!entry) return sendJson(res, 401, { error: 'invalid_token' });
    return sendJson(res, 200, {
      sub: entry.sub,
      email: entry.email,
      email_verified: true,
      name: entry.name,
    });
  }

  if (p === '/github/user' && req.method === 'GET') {
    const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const entry = oauthTokens.get(tok);
    if (!entry) return sendJson(res, 401, { error: 'invalid_token' });
    return sendJson(res, 200, {
      id: entry.sub,
      login: entry.email.split('@')[0],
      name: entry.name,
    });
  }

  if (p === '/github/user/emails' && req.method === 'GET') {
    const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
    const entry = oauthTokens.get(tok);
    if (!entry) return sendJson(res, 401, { error: 'invalid_token' });
    return sendJson(res, 200, [{ email: entry.email, primary: true, verified: true }]);
  }

  sendJson(res, 404, { error: `Unhandled OAuth sandbox route: ${p}` });
});

// ─── 4. UNIFIED BROWSER GATEWAY (127.0.0.1:12110 -> mounted at /sandbox) ───────
const gateway = http.createServer(async (req, res) => {
  const reqUrl = new URL(req.url || '/', 'http://127.0.0.1:12110');
  const p = reqUrl.pathname.startsWith('/sandbox') ? reqUrl.pathname.slice('/sandbox'.length) || '/' : reqUrl.pathname;
  let port = 0;
  let targetPath = '';

  if (p.startsWith('/stripe/')) {
    port = 12111;
    targetPath = p.slice('/stripe'.length) + reqUrl.search;
  } else if (p.startsWith('/shopify/')) {
    port = 12112;
    targetPath = p.slice('/shopify'.length) + reqUrl.search;
  } else if (p.startsWith('/oauth/')) {
    port = 12113;
    targetPath = p.slice('/oauth'.length) + reqUrl.search;
  } else {
    return sendJson(res, 200, {
      ok: true,
      stripeKey: STRIPE_API_KEY,
      services: ['stripe (:12111)', 'shopify (:12112)', 'oauth (:12113)'],
    });
  }

  const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readBody(req);
  const proxyReq = http.request(
    {
      host: '127.0.0.1',
      port,
      method: req.method,
      path: targetPath,
      headers: {
        ...req.headers,
        host: `127.0.0.1:${port}`,
      },
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on('error', (err) => sendJson(res, 502, { error: String(err) }));
  if (body) proxyReq.write(body);
  proxyReq.end();
});

stripeServer.listen(12111, '127.0.0.1', () => console.log('Stripe Sandbox API on http://127.0.0.1:12111'));
shopifyServer.listen(12112, '127.0.0.1', () => console.log('Shopify Sandbox API on http://127.0.0.1:12112'));
oauthServer.listen(12113, '127.0.0.1', () => console.log('OAuth/OIDC PKCE Sandbox on http://127.0.0.1:12113'));
gateway.listen(12110, '127.0.0.1', () => console.log('Unified Sandbox Gateway on http://127.0.0.1:12110'));
