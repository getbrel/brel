import crypto from 'node:crypto';
import { createRequire } from 'node:module';

const BASE = process.env.E2E_BASE_URL || 'http://127.0.0.1:8787';
const LOCAL_BASE = 'http://127.0.0.1:8787';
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
  if (!cond) throw new Error(`PRO E2E ASSERTION FAILED: ${msg}`);
}

const require = createRequire(import.meta.url);
void require;
import { chromium } from 'playwright-core';

const runTag = Date.now().toString(36).slice(-5);
const email = `pro-e2e-${runTag}@gmail.com`;
const brandHost = `go.e2e-${runTag}.local`;
const slug = `pro-${runTag}`;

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

  page.on('console', (m) => {
    if (m.type() === 'error') {
      const t = m.text();
      if (!t.includes('status of 401') && !t.includes('status of 403')) consoleErrors.push(t);
    }
  });
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 400) {
      if (!(r.url().includes('/api/domains') && r.status() === 403)) {
        unexpectedApiErrors.push(`${r.status()} ${r.request().method()} ${r.url()}`);
      }
    }
  });

  // 1. Register via Email + Password — lands DIRECTLY in Brel (NO Day-0 MFA wall!)
  await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#auth-email', { timeout: 10000 });
  await page.fill('#auth-name', 'Marcus E2E');
  await page.fill('#auth-email', email);
  await page.fill('#auth-password', 'StrongPass!2026');
  await page.click('#auth-submit-btn');

  await page.waitForSelector('.main-surface', { timeout: 10000 });
  assert((await page.locator('#mfa-gate-card').count()) === 0, 'Day-0 MFA gate must NOT block signup');
  console.log(`1. Registered & landed directly in Brel for ${email} (zero Day-0 MFA wall!)`);

  // Verify 5-tab sidebar + 3-tier BillingView
  const navLabels = await page.locator('.sidebar-shell nav button .nav-item-left').allInnerTexts();
  assert(navLabels.length === 5, `Expected 5 sidebar nav items, got ${navLabels.length}: ${JSON.stringify(navLabels)}`);
  await page.click('#nav-billing-btn');
  await page.waitForSelector('.pricing-grid-3', { timeout: 10000 });
  const billingText = await page.locator('.pricing-grid-3').innerText();
  assert(billingText.includes('Free') && billingText.includes('Pro') && billingText.includes('Studio'), '3-tier pricing grid must show Free, Pro, and Studio');
  console.log('1b. Verified 5-tab sidebar & 3-tier BillingView (Free, Pro, Studio)');

  // 2. Test 1 — Custom Brand Domain triggers Step-Up 2FA modal, enrolls TOTP, then resumes & completes!
  await page.click('#nav-domains-btn');
  await page.waitForSelector('#domain-base-input', { timeout: 10000 });
  await page.fill('#domain-base-input', `e2e-${runTag}.local`);
  await page.click('#domain-add-btn');

  await page.waitForSelector('.stepup-modal #mfa-start-totp-btn', { timeout: 10000 });
  await page.click('#mfa-start-totp-btn');
  await page.waitForSelector('#mfa-totp-secret', { timeout: 10000 });
  const secret = (await page.locator('#mfa-totp-secret').innerText()).trim();
  await page.fill('#mfa-setup-code', totpNow(secret));
  await page.click('#mfa-verify-setup-btn');
  await page.waitForSelector('#mfa-recovery-continue-btn', { timeout: 10000 });
  await page.click('#mfa-recovery-continue-btn');
  console.log('1c. Step-Up 2FA modal triggered on domain add, enrolled TOTP, and resumed action');

  await page.waitForSelector('#domain-verify-btn', { timeout: 10000 });
  await page.click('#domain-verify-btn');
  await page.waitForFunction(
    (h) => document.body.innerText.includes(h) && document.body.innerText.includes('Active'),
    brandHost,
    { timeout: 10000 },
  );
  await page.fill('#domain-root-redir', 'https://vancecoffee.com');
  await page.fill('#domain-exp-redir', 'https://vancecoffee.com/shop');
  await page.click('#domain-save-safety-btn');
  await page.waitForTimeout(300);

  const rootRes = await fetch(`${LOCAL_BASE}/`, {
    headers: { Host: brandHost, 'X-Forwarded-Host': brandHost },
    redirect: 'manual',
  });
  assert(rootRes.status === 302, `Expected 302 for custom domain root, got ${rootRes.status}`);
  assert(rootRes.headers.get('location') === 'https://vancecoffee.com', `Unexpected root Location: ${rootRes.headers.get('location')}`);
  console.log(`2. Custom Brand Domain ${brandHost} verified Active + root redirect -> https://vancecoffee.com`);

  // 3. Create test link & verify Test 2 — Branded QR Studio contrast guardrail + persistence
  await page.evaluate(
    async ({ k }) => {
      const res = await fetch('/api/links', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          key: k,
          url: 'https://vancecoffee.com/single-kit',
          title: 'Pro E2E Campaign',
          trackConversion: true,
        }),
      });
      if (res.status !== 201) throw new Error(`Create link failed: ${res.status}`);
    },
    { k: slug },
  );

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#nav-links-btn', { timeout: 10000 });
  await page.click('#nav-links-btn');
  await page.waitForSelector(`article[data-link-slug="${slug}"]`, { timeout: 10000 });
  const linkCard = page.locator(`article[data-link-slug="${slug}"]`);
  await linkCard.getByRole('button', { name: /Share & QR/i }).click();
  await linkCard.getByRole('tab', { name: /QR Code/i }).click();
  await linkCard.locator('[data-qr-swatch="#EAB308"]').click();
  await page.waitForSelector('#qr-contrast-warning', { timeout: 5000 });
  await page.click('#qr-fix-contrast-btn');
  assert((await page.locator('#qr-contrast-warning').count()) === 0, 'QR contrast warning should clear after Fix Contrast');
  await linkCard.locator(`#qr-caption-${slug}`).fill('Scan for 20% off');
  await page.click('#qr-save-style-btn');
  await page.waitForTimeout(400);

  // Confirm saved style persisted in API
  const savedLink = await page.evaluate(async (k) => {
    const res = await fetch('/api/links', { credentials: 'same-origin' });
    const data = await res.json();
    return data.links.find((l) => l.key === k);
  }, slug);
  assert(savedLink?.qrStyle?.fgColor === '#0F5132', `Expected saved fgColor #0F5132, got ${savedLink?.qrStyle?.fgColor}`);
  assert(savedLink?.qrStyle?.caption === 'Scan for 20% off', `Expected saved caption, got ${savedLink?.qrStyle?.caption}`);
  console.log('3. Branded QR Studio contrast guardrail, Fix Contrast, and persistence passed');

  // 4. Test 3 — Sponsor Report Modal + Incognito logged-out Public Report with passcode + sales hidden
  await linkCard.getByRole('button', { name: /Share Report/i }).click();
  await page.waitForSelector('#sponsor-toggle-passcode', { timeout: 10000 });
  const salesPressed = await page.locator('#sponsor-toggle-sales').getAttribute('aria-pressed');
  if (salesPressed === 'true') await page.click('#sponsor-toggle-sales');
  const pcPressed = await page.locator('#sponsor-toggle-passcode').getAttribute('aria-pressed');
  if (pcPressed !== 'true') await page.click('#sponsor-toggle-passcode');
  await page.waitForSelector('#sponsor-passcode-input', { timeout: 5000 });
  await page.fill('#sponsor-passcode-input', 'TEST26');
  await page.click('#sponsor-save-btn');
  await page.waitForSelector('#sponsor-open-link', { timeout: 10000 });
  const reportHref = await page.locator('#sponsor-open-link').getAttribute('href');
  assert(reportHref && (reportHref.includes('/s/') || reportHref.includes('/stats/')), `Expected /s/ or /stats/ report link, got ${reportHref}`);

  // Record 1 click + 1 sale on the link so public view has real data to display (while sales stays hidden)
  const tapForRpt = await fetch(`${BASE}/r/${slug}`, { redirect: 'manual' });
  const rptClickId = tapForRpt.headers.get('x-click-id') || '';
  assert(rptClickId.length > 0, 'Expected X-Click-Id header');
  await page.evaluate(async (cid) => {
    await fetch('/api/track/sale', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clickId: cid, amount: 12900 }),
    });
  }, rptClickId);

  // Open in brand-new incognito context (logged out)
  const anonCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const anonPage = await anonCtx.newPage();
  await anonPage.goto(reportHref, { waitUntil: 'domcontentloaded' });
  await anonPage.waitForSelector('#public-report-passcode-input', { timeout: 10000 });
  assert((await anonPage.locator('#public-report-clicks-kpi').count()) === 0, 'Locked report must not leak clicks');
  await anonPage.fill('#public-report-passcode-input', 'TEST26');
  await anonPage.click('#public-report-unlock-btn');
  await anonPage.waitForSelector('#public-report-clicks-kpi', { timeout: 10000 });
  assert((await anonPage.locator('#public-report-sales-kpi').count()) === 0, 'Sales KPI must be hidden when showSales is OFF');
  const anonText = await anonPage.locator('body').innerText();
  assert(anonText.includes('Verified by Brel'), 'Public report must display Verified by Brel badge');
  const anonOverflow = await anonPage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  assert(!anonOverflow, 'Mobile overflow on public sponsor report at 390px');
  await anonCtx.close();
  console.log(`4. Shareable Sponsor Report (${reportHref}) passed passcode gate, sales privacy, Verified by Brel badge, and 390px check`);

  await page.keyboard.press('Escape').catch(() => {});
  await page.getByRole('button', { name: /^Close$/i }).first().click().catch(() => {});

  // 5. Test 4 — A/B Split Testing setup, sticky cookie, sale attribution, and 1-click Pick Winner
  await linkCard.getByRole('button', { name: /Split Test/i }).click();
  await page.waitForSelector('#ab-url-b-input', { timeout: 10000 });
  await page.fill('#ab-url-b-input', 'https://vancecoffee.com/starter-bundle');
  await page.click('#ab-start-btn');
  await page.waitForSelector('#ab-pick-winner-1', { timeout: 10000 });

  // Sticky check with Cookie header
  const firstAb = await fetch(`${BASE}/r/${slug}`, { redirect: 'manual' });
  const firstLoc = firstAb.headers.get('location') || '';
  const abSetCookies = firstAb.headers.getSetCookie ? firstAb.headers.getSetCookie() : [];
  const abCookiePair = (abSetCookies.find((c) => c.startsWith(`brel_ab_${slug}=`)) || '').split(';')[0];
  assert(abCookiePair.length > 0, `Expected sticky cookie brel_ab_${slug}`);
  const secondAb = await fetch(`${BASE}/r/${slug}`, { headers: { Cookie: abCookiePair }, redirect: 'manual' });
  assert(
    (secondAb.headers.get('location') || '').split('?')[0] === firstLoc.split('?')[0],
    'Sticky A/B cookie did not return same variant',
  );

  // Attribute a sale explicitly to variant 1 (Page B)
  const varBTap = await fetch(`${BASE}/r/${slug}`, { headers: { Cookie: `brel_ab_${slug}=1` }, redirect: 'manual' });
  const varBClick = varBTap.headers.get('x-click-id') || '';
  assert((varBTap.headers.get('location') || '').includes('starter-bundle'), 'Variant 1 should route to starter-bundle');
  await page.evaluate(async (cid) => {
    await fetch('/api/track/sale', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clickId: cid, amount: 14900 }),
    });
  }, varBClick);

  await page.click('#ab-pick-winner-1');
  await page.waitForFunction(() => document.body.innerText.includes('Winner Locked · 100%'), null, { timeout: 10000 });
  const postWin = await fetch(`${BASE}/r/${slug}`, { headers: { Cookie: `brel_ab_${slug}=0` }, redirect: 'manual' });
  assert((postWin.headers.get('location') || '').includes('starter-bundle'), 'Winner must force 100% traffic to starter-bundle');
  console.log('5. A/B Split Test sticky routing, sale attribution, and 1-click Winner Lock passed');

  // 6. Test 5 — Mobile 390x844 overflow checks on Domains & Links/Split Test
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  const splitMobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  assert(!splitMobileOverflow, 'Horizontal overflow on Links / Split Test modal at 390px');
  await page.getByRole('button', { name: /Close modal/i }).click();
  await page.waitForTimeout(200);
  const linksMobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
  assert(!linksMobileOverflow, 'Horizontal overflow on Links + QR Studio at 390px');

  assert(consoleErrors.length === 0, `Console errors: ${JSON.stringify(consoleErrors)}`);
  assert(pageErrors.length === 0, `Page errors: ${JSON.stringify(pageErrors)}`);
  assert(unexpectedApiErrors.length === 0, `Unexpected API errors: ${JSON.stringify(unexpectedApiErrors)}`);

  console.log(JSON.stringify({ ok: true, email, brandHost, slug, reportHref, consoleErrors, pageErrors, unexpectedApiErrors }, null, 2));
  await ctx.close();
} finally {
  await browser.close();
}
