const BREL_WORDMARK_SVG = `<svg width="54" height="26" viewBox="0 0 384 184" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="brel">
  <g fill="#171614">
    <path fill-rule="evenodd" d="M29.5 20.0 H53.5 V70.7 A50.0 50.0 0 1 1 53.5 157.3 V162.0 H29.5 Z M79.5 85.5 A26.0 28.5 0 1 0 79.5 142.5 A26.0 28.5 0 1 0 79.5 85.5 Z"/>
    <path fill-rule="evenodd" d="M145.5 66.0 H169.5 V78.7 A38.0 38.0 0 0 1 199.5 64.0 H205.5 V87.0 H186.5 A17.0 17.0 0 0 0 169.5 104.0 V162.0 H145.5 Z"/>
    <path fill-rule="evenodd" d="M307.8 139.0 A50.0 50.0 0 1 1 313.3 125.0 H239.1 A27.5 29.0 0 0 0 288.6 127.9 Z M238.1 106.0 H290.9 A27.5 29.0 0 0 0 238.1 106.0 Z"/>
    <path fill-rule="evenodd" d="M330.5 20.0 H354.5 V162.0 H330.5 Z"/>
  </g>
</svg>`;

const STRIPE_KEY_URL =
  'https://dashboard.stripe.com/apikeys/create?' +
  [
    'name=Brel',
    'permissions[]=rak_charge_read',
    'permissions[]=rak_checkout_session_read',
    'permissions[]=rak_customer_read',
    'permissions[]=rak_invoice_read',
    'permissions[]=rak_subscription_read',
  ].join('&amp;');

type GrowthActivePage = 'docs' | 'rewardful' | 'tolt' | 'dub';

function renderGrowthShell(
  title: string,
  description: string,
  eyebrow: string,
  headline: string,
  subtitle: string,
  bodyHtml: string,
  active: GrowthActivePage,
): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#FAF8F4" />
    <meta name="description" content="${description}" />
    <meta property="og:title" content="${title} | Brel" />
    <meta property="og:description" content="${description}" />
    <title>${title} | Brel</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <link rel="preconnect" href="https://fonts.googleapis.com" />
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
    <link
      href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500..700;1,9..144,400..600&family=JetBrains+Mono:wght@400;500;600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap"
      rel="stylesheet"
    />
    <style>
      :root {
        --bg: #FAF8F4;
        --surface: #FFFFFF;
        --soft: #F2EEE5;
        --ink: #171614;
        --ink-2: #4B463F;
        --ink-3: #70695F;
        --line: #E5DFD3;
        --line-strong: #D5CEBF;
        --forest: #0F5132;
        --forest-dark: #0A3C24;
        --obsidian: #07130E;
        --mint: #34D399;
        --mint-bg: #E5EFE9;
        --amber-bg: #FEF3C7;
        --amber-line: #FCD34D;
        --amber-ink: #92400E;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: var(--bg);
        color: var(--ink);
        font-family: "Plus Jakarta Sans", system-ui, -apple-system, sans-serif;
        line-height: 1.6;
        -webkit-font-smoothing: antialiased;
        overflow-x: clip;
      }
      .shell {
        max-width: 960px;
        margin: 0 auto;
        padding: 0 20px 64px;
      }
      .founding {
        background: var(--forest);
        color: #FAF8F4;
        font-size: 12.5px;
        padding: 7px 14px;
        text-align: center;
      }
      .founding a {
        color: #A7F3D0;
        font-weight: 700;
        text-decoration: underline;
        margin-left: 6px;
      }
      header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        padding: 18px 0;
        border-bottom: 1px solid var(--line);
        margin-bottom: 36px;
        flex-wrap: wrap;
      }
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        text-decoration: none;
        color: var(--ink);
      }
      .mark {
        width: 26px;
        height: 26px;
        border-radius: 7px;
        background: var(--forest);
        color: #FAF8F4;
        font-family: "Fraunces", Georgia, serif;
        font-weight: 700;
        font-size: 14px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .top-nav {
        display: flex;
        align-items: center;
        gap: 14px;
        flex-wrap: wrap;
      }
      .top-nav a {
        color: var(--ink-2);
        text-decoration: none;
        font-size: 13.5px;
        font-weight: 600;
      }
      .top-nav a:hover, .top-nav a.active { color: var(--ink); }
      .top-nav a.btn-primary,
      .top-nav a.btn-primary:hover { color: #FAF8F4; }
      .btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 10px 18px;
        border-radius: 999px;
        font-size: 13.5px;
        font-weight: 600;
        text-decoration: none;
        border: 1px solid transparent;
        white-space: nowrap;
      }
      .btn-primary {
        background: var(--forest);
        color: #FAF8F4;
      }
      .btn-primary:hover { background: var(--forest-dark); }
      .btn-secondary {
        background: var(--surface);
        color: var(--ink);
        border-color: var(--line-strong);
      }
      .btn-secondary:hover { background: var(--soft); }
      .eyebrow {
        display: inline-block;
        font-size: 11.5px;
        font-weight: 700;
        letter-spacing: 0.09em;
        text-transform: uppercase;
        color: var(--forest);
        margin-bottom: 10px;
      }
      h1 {
        font-family: "Fraunces", Georgia, serif;
        font-size: clamp(2rem, 4.4vw, 3rem);
        line-height: 1.08;
        letter-spacing: -0.03em;
        margin: 0 0 12px;
      }
      .subtitle {
        font-size: 16.5px;
        color: var(--ink-2);
        margin: 0 0 28px;
        max-width: 62ch;
      }
      .card {
        background: var(--surface);
        border: 1px solid var(--line);
        border-radius: 18px;
        padding: 24px;
        margin-bottom: 18px;
      }
      .card h2 {
        font-family: "Fraunces", Georgia, serif;
        font-size: 22px;
        letter-spacing: -0.02em;
        margin: 0 0 8px;
      }
      .card h3 {
        font-size: 15px;
        margin: 14px 0 6px;
      }
      .card p, .card li {
        font-size: 14.5px;
        color: var(--ink-2);
      }
      .card p { margin: 0 0 12px; }
      .card ul, .card ol { margin: 0 0 14px; padding-left: 20px; }
      .card li { margin-bottom: 6px; }
      .mono {
        font-family: "JetBrains Mono", ui-monospace, monospace;
        font-variant-numeric: tabular-nums;
      }
      .pills {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin: 12px 0 16px;
      }
      .pill {
        display: inline-flex;
        align-items: center;
        padding: 4px 10px;
        border-radius: 999px;
        background: var(--mint-bg);
        color: var(--forest);
        font-size: 12px;
        font-weight: 600;
        border: 1px solid rgba(15, 81, 50, 0.16);
      }
      pre {
        margin: 12px 0 14px;
        padding: 14px 16px;
        border-radius: 12px;
        background: var(--obsidian);
        color: #E2F7EC;
        overflow-x: auto;
        font-family: "JetBrains Mono", ui-monospace, monospace;
        font-size: 12.5px;
        line-height: 1.5;
      }
      code {
        font-family: "JetBrains Mono", ui-monospace, monospace;
        font-size: 0.9em;
        background: var(--soft);
        padding: 1px 5px;
        border-radius: 5px;
      }
      pre code { background: none; padding: 0; }
      .table-wrap {
        overflow-x: auto;
        border: 1px solid var(--line);
        border-radius: 14px;
        margin: 14px 0;
        background: var(--surface);
      }
      table {
        width: 100%;
        border-collapse: collapse;
        font-size: 13.5px;
      }
      th, td {
        padding: 12px 14px;
        text-align: left;
        border-bottom: 1px solid var(--line);
        vertical-align: top;
      }
      th {
        background: var(--soft);
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--ink-2);
      }
      tr:last-child td { border-bottom: 0; }
      .brel-col { background: rgba(15, 81, 50, 0.04); font-weight: 600; color: var(--ink); }
      .savings-banner {
        background: var(--obsidian);
        color: #F4F7F5;
        border-radius: 18px;
        padding: 22px 24px;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 16px;
        flex-wrap: wrap;
        margin: 18px 0;
      }
      .savings-num {
        font-family: "Fraunces", Georgia, serif;
        font-size: 36px;
        font-weight: 600;
        color: var(--mint);
        line-height: 1;
      }
      .candid-box {
        background: var(--amber-bg);
        border: 1px solid var(--amber-line);
        border-radius: 14px;
        padding: 16px 18px;
        margin: 16px 0;
      }
      .candid-box strong { color: var(--amber-ink); display: block; margin-bottom: 4px; font-size: 14px; }
      .candid-box p { margin: 0; color: #78350F; font-size: 13.5px; }
      .cta-box {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 16px;
        flex-wrap: wrap;
        background: var(--soft);
        border: 1px solid var(--line);
        border-radius: 18px;
        padding: 22px 24px;
        margin-top: 24px;
      }
      footer {
        margin-top: 40px;
        padding-top: 20px;
        border-top: 1px solid var(--line);
        display: flex;
        justify-content: space-between;
        align-items: center;
        flex-wrap: wrap;
        gap: 12px;
        font-size: 13px;
        color: var(--ink-3);
      }
      footer nav { display: flex; flex-wrap: wrap; gap: 16px; }
      footer a { color: var(--ink-2); text-decoration: none; }
      footer a.active, footer a:hover { color: var(--ink); text-decoration: underline; }
      @media (max-width: 600px) {
        .card { padding: 18px 16px; }
        .savings-banner, .cta-box { padding: 18px 16px; }
      }
    </style>
  </head>
  <body>
    <div class="founding">
      Founding 25 Lock-In: Lock $24/mo forever before Pro moves to $49/mo · 25 spots
      <a href="/signup">Claim spot</a>
    </div>
    <div class="shell">
      <header>
        <a class="brand" href="/">
          <span class="mark">br</span>
          ${BREL_WORDMARK_SVG}
        </a>
        <nav class="top-nav" aria-label="Primary">
          <a href="/docs" class="${active === 'docs' ? 'active' : ''}">Docs</a>
          <a href="/vs/rewardful" class="${active === 'rewardful' ? 'active' : ''}">vs Rewardful</a>
          <a href="/vs/tolt" class="${active === 'tolt' ? 'active' : ''}">vs Tolt</a>
          <a href="/vs/dub" class="${active === 'dub' ? 'active' : ''}">vs Dub</a>
          <a href="/signup" class="btn btn-primary">Start 14-day trial</a>
        </nav>
      </header>

      <span class="eyebrow">${eyebrow}</span>
      <h1>${headline}</h1>
      <p class="subtitle">${subtitle}</p>

      <main>
        ${bodyHtml}
      </main>

      <footer>
        <span>Brel · Built in Ontario, Canada by Hafeez Haq</span>
        <nav aria-label="Footer">
          <a href="/">Home</a>
          <a href="/docs" class="${active === 'docs' ? 'active' : ''}">Docs</a>
          <a href="/vs/rewardful" class="${active === 'rewardful' ? 'active' : ''}">vs Rewardful</a>
          <a href="/vs/tolt" class="${active === 'tolt' ? 'active' : ''}">vs Tolt</a>
          <a href="/vs/dub" class="${active === 'dub' ? 'active' : ''}">vs Dub</a>
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
          <a href="mailto:support@getbrel.com">support@getbrel.com</a>
        </nav>
      </footer>
    </div>
  </body>
</html>`;
}

export function renderDocsHtml(): string {
  const body = `
    <section class="card">
      <h2>1. Create a read-only Stripe Restricted Key</h2>
      <p>
        In Stripe, Brel only needs read access to match clicks to invoices, recurring renewals, refunds, and disputes.
        It never accesses customer card numbers and never initiates payouts.
      </p>
      <div class="pills mono">
        <span class="pill">Charges: Read</span>
        <span class="pill">Checkout Sessions: Read</span>
        <span class="pill">Customers: Read</span>
        <span class="pill">Invoices: Read</span>
        <span class="pill">Subscriptions: Read</span>
      </div>
      <p>
        <a class="btn btn-secondary" href="${STRIPE_KEY_URL}" target="_blank" rel="noopener noreferrer">Open pre-filled Restricted Key in Stripe</a>
      </p>
      <p>
        Paste your generated <code>rk_live_...</code> key (or <code>rk_test_...</code> for test mode) inside Step 1 of Brel onboarding. No credit card is required to connect Stripe and verify your billing events.
      </p>
    </section>

    <section class="card">
      <h2>2. Track links, Payment Links, and Checkout</h2>
      <h3>Option A: Zero-code Stripe Payment Links</h3>
      <p>
        Paste any <code>buy.stripe.com</code> URL when creating a partner link in Brel. When a visitor taps your short link (for example <code>go.yourapp.com/maya</code>), Brel appends <code>client_reference_id</code> automatically so checkouts and renewals credit the partner without editing your website.
      </p>
      <h3>Option B: Custom Checkout, Billing, or Landing Pages</h3>
      <p>
        Add this single script tag inside your site <code>&lt;head&gt;</code> to capture first-party partner clicks alongside paid Meta (<code>fbclid</code>), Google (<code>gclid</code>), TikTok (<code>ttclid</code>), email UTMs, and AI referrals:
      </p>
      <pre><code>&lt;script defer src="https://getbrel.com/track.js"&gt;&lt;/script&gt;</code></pre>
      <p>
        When starting a Stripe Checkout Session on your backend, pass the visitor&apos;s <code>brel_id</code> cookie value into <code>client_reference_id</code> (or <code>metadata.brel_id</code>) as <code>brel_id_&lt;clickId&gt;</code>.
      </p>
    </section>

    <section class="card">
      <h2>3. How Hijack Guard and refund clawbacks work</h2>
      <ul>
        <li><strong>Organic code-only buyers pass through:</strong> By default (<code>allow_code_only</code>), normal YouTube, podcast, and X buyers who only type a promo code like <code>MAYA20</code> earn credit normally.</li>
        <li><strong>Paid-ad and email conflicts pause for review:</strong> If a shopper clicks a Meta, Google, TikTok, or email campaign with no click on that partner&apos;s link in the last 30 days and applies their promo code, Brel holds the commission as <code>paid_channel_hijack</code> until you block or dismiss it.</li>
        <li><strong>Self-referrals and leak bursts:</strong> Purchases matching a partner&apos;s email/self-keys or sudden coupon-only spikes with zero link clicks are held before payday.</li>
        <li><strong>Strict link-required mode:</strong> You can switch any partner to <code>require_click</code> if you want to hold every code-only order without a 30-day link click.</li>
        <li><strong>Pro-rata refunds and disputes:</strong> Sales tax is stripped before commission math. Partial refunds adjust pending commissions pro-rata; full refunds and lost disputes claw commissions back automatically during the hold window (14 or 30 days, editable).</li>
      </ul>
    </section>

    <section class="card">
      <h2>4. Export payout CSVs and 2026 1099-NEC totals</h2>
      <p>
        Once the hold window clears, open <strong>Partners &rarr; Export Payout Batch</strong> to download ready-to-upload CSV files for Wise Business, PayPal Payouts, or bank ACH. Brel charges $0 payout markup (standard Wise, PayPal, or bank transfer fees apply).
      </p>
      <p>
        Download the <strong>Year-End 1099 CSV</strong> for the 2026 IRS $2,000 US reporting threshold. Brel prepares the year-to-date numbers for your accountant or e-file tool; it does not e-file forms on your behalf.
      </p>
    </section>

    <div class="cta-box">
      <div>
        <strong style="display:block;font-size:15px;">Questions about your Stripe setup?</strong>
        <span style="font-size:13.5px;color:var(--ink-2);">Reply to your welcome email or write to support@getbrel.com.</span>
      </div>
      <a href="/signup" class="btn btn-primary">Start 14-day free trial</a>
    </div>
  `;

  return renderGrowthShell(
    'Stripe Setup Docs',
    'Connect a read-only Stripe Restricted Key in two minutes, track Payment Links and recurring renewals, review Hijack Guard holds, and export payout CSVs.',
    'DOCUMENTATION · 2-MINUTE SETUP',
    'Connect Stripe and track your first partner in two minutes.',
    'Read-only billing sync, zero-code Payment Links, Hijack Guard rules, and ready-to-upload payout CSV exports.',
    body,
    'docs',
  );
}

interface CompetitorConfig {
  slug: 'rewardful' | 'tolt' | 'dub';
  name: string;
  headline: string;
  subtitle: string;
  metaDesc: string;
  monthlyAt14k: string;
  annualAt14k: number;
  savingsVsFounding: string;
  feeLine: string;
  capLine: string;
  payoutLine: string;
  hijackLine: string;
  linksLine: string;
  winsTitle: string;
  winsBody: string;
}

const COMPETITORS: Record<'rewardful' | 'tolt' | 'dub', CompetitorConfig> = {
  rewardful: {
    slug: 'rewardful',
    name: 'Rewardful',
    headline: 'Brel vs. Rewardful: Skip revenue caps and add paid-ad hijack protection',
    subtitle: 'Honest 2026 comparison at $14,000/mo in affiliate-driven Stripe revenue (20% commission = $2,800/mo in payouts).',
    metaDesc: 'Compare Brel vs. Rewardful on pricing, revenue caps, hijack protection, and CSV payouts at $14,000/mo in Stripe affiliate revenue.',
    monthlyAt14k: '$99/mo',
    annualAt14k: 1188,
    savingsVsFounding: '$900',
    feeLine: 'Optional 3% fee for managed payouts',
    capLine: '$7,500/mo on $49 plan; $15,000/mo on $99 plan',
    payoutLine: 'Manual CSV export or optional 3% managed payouts',
    hijackLine: 'Basic self-referral checks; no paid-ad click conflict holds',
    linksLine: 'Query-param referral links (?via=)',
    winsTitle: 'Where Rewardful wins',
    winsBody: 'Rewardful is a longer-established brand with Paddle support and optional managed payout execution (for a 3% fee). If you want Rewardful to send payouts for you or bill through Paddle, Rewardful is the better fit.',
  },
  tolt: {
    slug: 'tolt',
    name: 'Tolt',
    headline: 'Brel vs. Tolt: Flat pricing with no revenue tiers or 2% payout fee',
    subtitle: 'Honest 2026 comparison at $14,000/mo in affiliate-driven Stripe revenue (20% commission = $2,800/mo in payouts).',
    metaDesc: 'Compare Brel vs. Tolt on monthly tiers, the 2% auto-payout fee, Hijack Guard, and CSV exports at $14,000/mo in Stripe revenue.',
    monthlyAt14k: '$155/mo ($99 + $56 fee)',
    annualAt14k: 1860,
    savingsVsFounding: '$1,572',
    feeLine: '2% auto-payout fee on every payout',
    capLine: '$10k/mo ($69) then $20k/mo ($99) then $50k/mo ($199)',
    payoutLine: 'Automated global payouts (2% fee)',
    hijackLine: 'Standard fraud checks; no paid-ad session conflict holds',
    linksLine: 'Referral links on custom portal domain',
    winsTitle: 'Where Tolt wins',
    winsBody: 'Tolt includes automated global payouts, a multi-currency wallet, a self-serve affiliate signup portal, and Paddle support. If you have 50+ open affiliates and do not want to upload a monthly Wise or PayPal CSV, Tolt earns that 2% fee.',
  },
  dub: {
    slug: 'dub',
    name: 'Dub Partners',
    headline: 'Brel vs. Dub Partners: Keep the 5% payout rake with Wise, PayPal, or ACH CSVs',
    subtitle: 'Honest 2026 comparison at $14,000/mo in affiliate-driven Stripe revenue (20% commission = $2,800/mo in payouts).',
    metaDesc: 'Compare Brel vs. Dub Partners on the $300/mo tier, 5% payout fee, Hijack Guard, and CSV payouts at $14,000/mo in Stripe revenue.',
    monthlyAt14k: '$440/mo ($300 + $140 fee)',
    annualAt14k: 5280,
    savingsVsFounding: '$4,992',
    feeLine: '5% payout fee (3% above $15,000/mo payouts)',
    capLine: '$2,500/mo payouts on $90 plan; jumps to $300/mo above $2,500',
    payoutLine: 'Automated global payouts + tax handling (5% fee)',
    hijackLine: 'Risk monitoring; not focused on paid-ad code conflict holds',
    linksLine: 'Branded short links on custom domains',
    winsTitle: 'Where Dub Partners wins',
    winsBody: 'Dub Partners handles automated global payouts, W-9/1099 tax compliance, a public Partner Marketplace, and enterprise SSO/RBAC. If you pay out $20k+/mo to hundreds of affiliates and want hands-off payout and tax operations, Dub is built for that scale.',
  },
};

export function renderVsComparisonHtml(competitor: 'rewardful' | 'tolt' | 'dub'): string {
  const c = COMPETITORS[competitor];
  const body = `
    <div class="savings-banner">
      <div>
        <span style="font-size:12px;color:#9CB3A6;text-transform:uppercase;letter-spacing:0.06em;">Annual savings with Brel Founding Pro</span>
        <div class="savings-num">${c.savingsVsFounding} / yr</div>
        <span style="font-size:13px;color:#9CB3A6;">At $14,000/mo affiliate revenue (20% commission = $2,800/mo payouts)</span>
      </div>
      <a href="/signup" class="btn" style="background:#34D399;color:#07130E;">Start 14-day Founding trial</a>
    </div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Feature / Cost</th>
            <th class="brel-col">Brel Founding Pro ($24/mo yr)</th>
            <th>${c.name}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Monthly cost at $14k/mo rev</strong></td>
            <td class="brel-col mono">$24/mo ($288/yr; $39/mo standard after first 25)</td>
            <td class="mono">${c.monthlyAt14k} ($${c.annualAt14k.toLocaleString('en-US')}/yr)</td>
          </tr>
          <tr>
            <td><strong>Revenue cap</strong></td>
            <td class="brel-col">None (unlimited affiliates &amp; revenue)</td>
            <td>${c.capLine}</td>
          </tr>
          <tr>
            <td><strong>Platform payout fee</strong></td>
            <td class="brel-col">$0 (0% Brel markup; standard rail fees apply)</td>
            <td>${c.feeLine}</td>
          </tr>
          <tr>
            <td><strong>Payout workflow</strong></td>
            <td class="brel-col">Ready-to-upload Wise, PayPal, and bank ACH CSVs + 2026 1099-NEC CSV</td>
            <td>${c.payoutLine}</td>
          </tr>
          <tr>
            <td><strong>Paid-ad coupon hijack guard</strong></td>
            <td class="brel-col">Organic codes pass; paid Meta/Google/TikTok/email conflicts hold</td>
            <td>${c.hijackLine}</td>
          </tr>
          <tr>
            <td><strong>Links &amp; Stripe billing</strong></td>
            <td class="brel-col">Branded short links + buy.stripe.com Payment Links + invoice.paid renewals</td>
            <td>${c.linksLine}</td>
          </tr>
          <tr>
            <td><strong>Partner portal</strong></td>
            <td class="brel-col">Read-only live portal (zero customer PII, zero held flags)</td>
            <td>Self-serve partner portal</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="candid-box">
      <strong>${c.winsTitle}</strong>
      <p>${c.winsBody}</p>
    </div>

    <section class="card">
      <h2>Who should pick Brel?</h2>
      <p>
        Brel is built for SaaS apps, AI tools, paid communities, and digital products on Stripe running curated partner programs (3 to 40 partners) that already pay contractors through Wise, PayPal, or bank ACH. You keep full control of payouts, stop paying revenue-cap upgrades or payout rakes, and hold leaked promo codes on paid ad clicks automatically.
      </p>
      <p style="margin-bottom:0;">
        Read the <a href="/docs">2-minute Stripe setup docs</a> or claim one of the Founding 25 lock-in spots ($24/mo forever).
      </p>
    </section>

    <div class="cta-box">
      <div>
        <strong style="display:block;font-size:15px;">Switching from ${c.name}?</strong>
        <span style="font-size:13.5px;color:var(--ink-2);">Reply to your welcome email and Hafeez will migrate your partner links and promo codes personally.</span>
      </div>
      <a href="/signup" class="btn btn-primary">Claim Founding 25 spot</a>
    </div>
  `;

  return renderGrowthShell(
    `Brel vs. ${c.name}`,
    c.metaDesc,
    'HONEST 2026 COMPARISON',
    c.headline,
    c.subtitle,
    body,
    competitor,
  );
}

export function renderSitemapXml(origin: string): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const urls = ['/', '/docs', '/vs/rewardful', '/vs/tolt', '/vs/dub', '/privacy', '/terms'];
  const entries = urls
    .map(
      (p) => `  <url>\n    <loc>${cleanOrigin}${p}</loc>\n    <changefreq>${p === '/' ? 'weekly' : 'monthly'}</changefreq>\n  </url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`;
}
