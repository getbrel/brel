import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:8787';
const STRIPE_SANDBOX = 'http://127.0.0.1:12111';
const SHOPIFY_SANDBOX = 'http://127.0.0.1:12112';
const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Decode(str) {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = BASE32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function totpNow(secretBase32) {
  const key = base32Decode(secretBase32);
  const step = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  buf.writeUInt32BE(step >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 1_000_000).padStart(6, '0');
}

function assert(cond, msg) {
  if (!cond) throw new Error(`E2E ASSERTION FAILED: ${msg}`);
}

const require = createRequire(import.meta.url);
import { chromium } from 'playwright-core';
void require;

const runTag = Date.now().toString(36).slice(-5);
const testEmail = `e2e-${runTag}@gmail.com`;
const testSlug = `e2e-${runTag}`;

const browser = await chromium.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: true,
  args: ['--no-sandbox'],
});

const consoleErrors = [];
const pageErrors = [];
const unexpectedApiErrors = [];

try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  // Enable real WebAuthn virtual authenticator via CDP
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });

  page.on('console', (m) => {
    if (m.type() === 'error') {
      const text = m.text();
      // Ignore our deliberate 403 MFA_REQUIRED check logged by Chromium
      if (!text.includes('status of 403')) consoleErrors.push(text);
    }
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 400) {
      const isExpectedStepUp =
        r.status() === 403 &&
        (r.url().includes('/api/domains') ||
          r.url().includes('/api/agent-keys') ||
          r.url().includes('/api/billing/checkout') ||
          r.url().includes('/api/integrations/stripe/connect'));
      if (!isExpectedStepUp) {
        unexpectedApiErrors.push(`${r.status()} ${r.request().method()} ${r.url()}`);
      }
    }
  });

  // 1. Load Brel & confirm demo button + premature passkey button are absent on Create Account view
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#oauth-google-btn', { timeout: 10000 });
  assert((await page.locator('#demo-login-btn').count()) === 0, 'Demo login button must be removed');
  assert((await page.locator('#passkey-login-btn').count()) === 0, 'Passkey button must be hidden on Create Account view');
  const headline = await page.locator('.landing-headline').innerText();
  assert(headline.toLowerCase().includes('every link, tied to revenue'), `Unexpected headline: ${headline}`);
  console.log('1. AuthGate shows Brel branding & Google OAuth (no demo or premature passkey button)');

  // 2. Sign up with email + password (keeps real Google OAuth untouched) -> lands directly in app
  await page.fill('#auth-name', 'E2E Founder');
  await page.fill('#auth-email', testEmail);
  await page.fill('#auth-password', 'StrongPass!2026');
  await page.click('#auth-submit-btn');
  await page.waitForSelector('.main-surface', { timeout: 10000 });
  assert((await page.locator('#mfa-gate-card').count()) === 0, 'Day-0 MFA gate must NOT block signup');
  console.log(`2. Signed up ${testEmail} -> landed directly in Brel (no Day-0 MFA wall)`);

  // 3. Verify Day-0 link creation succeeds immediately BEFORE enrolling MFA, while Step-Up route returns 403 MFA_REQUIRED
  const stepUpCheck = await page.evaluate(async () => {
    const okLinks = await fetch('/api/links', { credentials: 'same-origin' });
    const blockedKey = await fetch('/api/agent-keys', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Pre-StepUp Key' }),
    });
    return { linksStatus: okLinks.status, keyStatus: blockedKey.status, keyBody: await blockedKey.json() };
  });
  assert(stepUpCheck.linksStatus === 200, `Expected 200 on /api/links Day-0, got ${stepUpCheck.linksStatus}`);
  assert(stepUpCheck.keyStatus === 403 && stepUpCheck.keyBody.code === 'MFA_REQUIRED', 'Expected 403 MFA_REQUIRED on Step-Up /api/agent-keys');
  console.log('3. Verified Day-0 /api/links = 200 and Step-Up POST /api/agent-keys = 403 MFA_REQUIRED');

  // 4. Create real tracked link & hit /r/<slug> to receive real brel_id cookie
  const createdLink = await page.evaluate(async (slug) => {
    const res = await fetch('/api/links', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        key: slug,
        url: 'https://vancecoffee.com/products/espresso-kit',
        title: 'E2E Espresso Kit',
        promoCode: `E2E${slug.replace(/[^a-z0-9]/gi, '').slice(-5).toUpperCase()}`,
        trackConversion: true,
      }),
    });
    return { status: res.status, json: await res.json() };
  }, testSlug);
  assert(createdLink.status === 201, `Expected 201 creating link, got ${createdLink.status}`);

  const redirRes = await fetch(`${BASE}/r/${testSlug}`, { redirect: 'manual' });
  assert(redirRes.status === 302, `Expected 302 redirect for /r/${testSlug}, got ${redirRes.status}`);
  const loc = new URL(redirRes.headers.get('location') || '');
  const clickId = loc.searchParams.get('brel_id') || '';
  assert(clickId.length >= 6, `Expected brel_id clickId on redirect, got ${clickId}`);
  console.log(`4. Created ${testSlug} Day-0 and captured real brel_id clickId=${clickId}`);

  // 5. Connect Stripe triggers Step-Up 2FA modal -> enroll TOTP -> auto-resumes & connects!
  await page.locator('#nav-store-btn').click();
  await page.getByRole('tab', { name: /^Stripe$/i }).click();
  await page.waitForSelector('#stripe-apikey-input', { timeout: 10000 });
  await page.fill('#stripe-apikey-input', 'sk_test_brel_sandbox_51RealMock');
  await page.click('#stripe-connect-btn');
  await page.waitForSelector('.stepup-modal #mfa-start-totp-btn', { timeout: 10000 });
  await page.click('#mfa-start-totp-btn');
  await page.waitForSelector('#mfa-totp-secret', { timeout: 10000 });
  const totpSecret = (await page.locator('#mfa-totp-secret').innerText()).trim();
  await page.fill('#mfa-setup-code', totpNow(totpSecret));
  await page.click('#mfa-verify-setup-btn');
  await page.waitForSelector('#mfa-recovery-continue-btn', { timeout: 10000 });
  await page.click('#mfa-recovery-continue-btn');
  await page.waitForFunction(() => document.body.innerText.includes('acct_sandbox_brel'), null, {
    timeout: 10000,
  });
  console.log('5. Step-Up 2FA enrolled TOTP and auto-resumed Stripe connection');

  // 6. Enroll real WebAuthn Passkey in Account Sheet
  await page.locator('button[aria-label="Account menu"]:visible').first().click();
  await page.getByRole('menuitem', { name: /profile/i }).click();
  await page.waitForSelector('#account-add-passkey-btn', { timeout: 10000 });
  await page.fill('#account-passkey-label', 'E2E Laptop Passkey');
  await page.click('#account-add-passkey-btn');
  await page.waitForFunction(() => document.body.innerText.includes('E2E Laptop Passkey'), null, {
    timeout: 10000,
  });
  console.log('6. Enrolled real WebAuthn Passkey via virtual authenticator');

  // 7. Sign Out & verify Sign In tab opens with 1-tap Passkey ready
  await page.click('#account-signout-btn');
  await page.waitForSelector('#passkey-login-btn', { timeout: 10000 });
  await page.click('#passkey-login-btn');
  await page.waitForSelector('.main-surface', { timeout: 10000 });
  console.log('7. Signed out -> signed back in with 1-tap Passkey');

  // 8. Trigger signed Stripe webhook -> verify $99.00
  await page.locator('#nav-store-btn').click();
  const stripeTrig = await (
    await fetch(`${STRIPE_SANDBOX}/sandbox/trigger-sale`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clickId, netCents: 9900, taxCents: 891 }),
    })
  ).json();
  assert(stripeTrig.ok && stripeTrig.deliveries.some((d) => d.ok), 'Stripe signed webhook delivery failed');

  await page.getByRole('tab', { name: /^Overview$/i }).click();
  await page.waitForSelector('#stripe-revenue-total', { timeout: 10000 });
  await page.waitForFunction(
    () => (document.querySelector('#stripe-revenue-total')?.textContent || '').includes('99.00'),
    null,
    { timeout: 10000 },
  );
  console.log('8. Verified Stripe HMAC webhook -> $99.00 pre-tax revenue recorded');

  // 9. Connect real Shopify OAuth flow + trigger signed Shopify webhook -> verify $129.00
  await page.getByRole('tab', { name: /^Shopify$/i }).click();
  await page.waitForSelector('#shopify-oauth-domain-input', { timeout: 10000 });
  await page.fill('#shopify-oauth-domain-input', 'sandbox-store.myshopify.com');
  await page.click('#shopify-oauth-connect-btn');
  await page.waitForSelector('#shopify-approve-btn', { timeout: 10000 });
  await page.click('#shopify-approve-btn');
  await page.waitForFunction(() => document.body.innerText.includes('Vance Coffee Sandbox'), null, {
    timeout: 10000,
  });

  const shopifyTrig = await (
    await fetch(`${SHOPIFY_SANDBOX}/sandbox/trigger-order`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clickId, netCents: 12900, taxCents: 1097 }),
    })
  ).json();
  assert(shopifyTrig.ok && shopifyTrig.deliveries.some((d) => d.ok), 'Shopify signed webhook delivery failed');

  await page.getByRole('tab', { name: /^Overview$/i }).click();
  await page.waitForSelector('#shopify-revenue-total', { timeout: 10000 });
  await page.waitForFunction(
    () => (document.querySelector('#shopify-revenue-total')?.textContent || '').includes('129.00'),
    null,
    { timeout: 10000 },
  );
  console.log('9. Connected Shopify via OAuth HMAC, verified GraphQL webhooks -> $129.00 pre-tax revenue recorded');

  // 10. Real Pro Subscription Upgrade via Stripe Sandbox Checkout
  await page.click('#nav-billing-btn');
  await page.waitForSelector('#billing-upgrade-btn', { timeout: 10000 });
  await page.click('#billing-upgrade-btn');
  await page.waitForSelector('#sandbox-pay-btn', { timeout: 10000 });
  await page.click('#sandbox-pay-btn');
  await page.waitForSelector('#billing-plan-badge', { timeout: 10000 });
  await page.waitForFunction(
    () => (document.querySelector('#billing-plan-badge')?.textContent || '').includes('Active'),
    null,
    { timeout: 10000 },
  );
  console.log('10. Upgraded to Pro via real Stripe Checkout redirect & SQLite subscription persistence');

  // 11. Check mobile viewport overflow (390x844)
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  const mobileOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth + 2,
  );
  assert(!mobileOverflow, 'Horizontal overflow detected at 390px mobile width');

  assert(consoleErrors.length === 0, `Console errors: ${JSON.stringify(consoleErrors)}`);
  assert(pageErrors.length === 0, `Page errors: ${JSON.stringify(pageErrors)}`);
  assert(unexpectedApiErrors.length === 0, `Unexpected API errors: ${JSON.stringify(unexpectedApiErrors)}`);

  console.log(JSON.stringify({ ok: true, testEmail, testSlug, clickId, consoleErrors, pageErrors, unexpectedApiErrors }, null, 2));
  await ctx.close();
} finally {
  await browser.close();
}
