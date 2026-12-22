const BREL_WORDMARK_SVG = `<svg width="54" height="26" viewBox="0 0 384 184" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="brel">
  <g fill="#171614">
    <path fill-rule="evenodd" d="M29.5 20.0 H53.5 V70.7 A50.0 50.0 0 1 1 53.5 157.3 V162.0 H29.5 Z M79.5 85.5 A26.0 28.5 0 1 0 79.5 142.5 A26.0 28.5 0 1 0 79.5 85.5 Z"/>
    <path fill-rule="evenodd" d="M145.5 66.0 H169.5 V78.7 A38.0 38.0 0 0 1 199.5 64.0 H205.5 V87.0 H186.5 A17.0 17.0 0 0 0 169.5 104.0 V162.0 H145.5 Z"/>
    <path fill-rule="evenodd" d="M307.8 139.0 A50.0 50.0 0 1 1 313.3 125.0 H239.1 A27.5 29.0 0 0 0 288.6 127.9 Z M238.1 106.0 H290.9 A27.5 29.0 0 0 0 238.1 106.0 Z"/>
    <path fill-rule="evenodd" d="M330.5 20.0 H354.5 V162.0 H330.5 Z"/>
  </g>
</svg>`;

function renderLegalShell(title: string, subtitle: string, bodyHtml: string, active: 'privacy' | 'terms' | 'help'): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="theme-color" content="#F8F6F1" />
    <title>${title} — Brel</title>
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <style>
      :root {
        --bg: #F8F6F1;
        --card: #FFFFFF;
        --ink: #171614;
        --secondary: #4B463F;
        --muted: #70695F;
        --line: #E5DFD3;
        --emerald: #0F5132;
        --emerald-bg: #E5EFE9;
        --emerald-ink: #0F5132;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        background: var(--bg);
        color: var(--ink);
        font-family: "Plus Jakarta Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        line-height: 1.65;
        -webkit-font-smoothing: antialiased;
      }
      .shell {
        max-width: 760px;
        margin: 0 auto;
        padding: 28px 20px 56px;
      }
      header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding-bottom: 20px;
        border-bottom: 1px solid var(--line);
        margin-bottom: 28px;
        flex-wrap: wrap;
      }
      .brand {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        color: var(--ink);
        text-decoration: none;
        font-weight: 700;
        font-size: 16px;
        letter-spacing: -0.02em;
      }
      .back {
        color: var(--secondary);
        text-decoration: none;
        font-size: 13.5px;
        font-weight: 600;
        padding: 6px 12px;
        border: 1px solid var(--line);
        border-radius: 999px;
        background: var(--card);
      }
      .back:hover { border-color: var(--ink); color: var(--ink); }
      .eyebrow {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        font-weight: 600;
        color: var(--emerald-ink);
        background: var(--emerald-bg);
        border: 1px solid #A7F3D0;
        padding: 3px 10px;
        border-radius: 999px;
        margin-bottom: 12px;
      }
      .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--emerald); }
      h1 {
        margin: 0 0 8px;
        font-size: clamp(28px, 4vw, 36px);
        line-height: 1.15;
        letter-spacing: -0.03em;
      }
      .meta {
        margin: 0 0 24px;
        font-size: 14px;
        color: var(--secondary);
      }
      .card {
        background: var(--card);
        border: 1px solid var(--line);
        border-radius: 16px;
        padding: 26px 28px;
      }
      h2 {
        margin: 26px 0 8px;
        font-size: 17px;
        letter-spacing: -0.015em;
        color: var(--ink);
      }
      h2:first-child { margin-top: 0; }
      p, li {
        font-size: 14.5px;
        color: var(--secondary);
      }
      p { margin: 0 0 12px; }
      ul { margin: 0 0 14px; padding-left: 20px; }
      li { margin-bottom: 6px; }
      a { color: var(--emerald-ink); text-decoration: underline; }
      .plan-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        gap: 10px;
        margin: 12px 0 16px;
      }
      .plan {
        border: 1px solid var(--line);
        border-radius: 12px;
        padding: 12px 14px;
        background: var(--bg);
      }
      .plan strong { display: block; color: var(--ink); font-size: 14.5px; margin-bottom: 2px; }
      .plan span { font-size: 13px; color: var(--secondary); }
      footer {
        margin-top: 28px;
        padding-top: 18px;
        border-top: 1px solid var(--line);
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: center;
        gap: 12px;
        font-size: 13px;
        color: var(--muted);
      }
      footer nav { display: flex; flex-wrap: wrap; gap: 14px; }
      footer a { color: var(--secondary); text-decoration: none; }
      footer a.active { color: var(--ink); font-weight: 600; }
      footer a:hover { color: var(--ink); text-decoration: underline; }
      @media (max-width: 520px) {
        .card { padding: 20px 18px; }
      }
    </style>
  </head>
  <body>
    <div class="shell">
      <header>
        <a class="brand" href="/">
          ${BREL_WORDMARK_SVG}
        </a>
        <a class="back" href="/">&larr; Back to Brel</a>
      </header>

      <div class="eyebrow"><span class="dot"></span>${active === 'help' ? 'Shopify Help' : 'Effective December 21, 2026'}</div>
      <h1>${title}</h1>
      <p class="meta">${subtitle}</p>

      <main class="card">
        ${bodyHtml}
      </main>

      <footer>
        <span>Brel · Ontario, Canada</span>
        <nav aria-label="Legal and support">
          <a href="/terms" class="${active === 'terms' ? 'active' : ''}">Terms</a>
          <a href="/privacy" class="${active === 'privacy' ? 'active' : ''}">Privacy</a>
          <a href="/help/shopify" class="${active === 'help' ? 'active' : ''}">Shopify Help</a>
          <a href="mailto:support@getbrel.com">support@getbrel.com</a>
        </nav>
      </footer>
    </div>
  </body>
</html>`;
}

export function renderPrivacyHtml(): string {
  return renderLegalShell(
    'Privacy Policy',
    'How Brel collects, uses, stores, and protects personal information.',
    `
      <h2>1. Scope &amp; Who We Are</h2>
      <p>
        Brel (<strong>https://getbrel.com</strong> and <strong>https://brel.cc</strong>) is operated in Ontario, Canada.
        This Privacy Policy explains how Brel collects, uses, stores, and discloses personal information in connection
        with our websites, accounts, and services. For privacy questions or requests, contact
        <a href="mailto:support@getbrel.com">support@getbrel.com</a>.
      </p>
      <p>
        When business customers use Brel to measure clicks and attributed sales on their links or online stores, those
        customers determine what data is collected and control their visitors&apos; and shoppers&apos; information. Brel
        processes that information on the customer&apos;s behalf as a service provider.
      </p>

      <h2>2. Information We Collect</h2>
      <ul>
        <li>
          <strong>Account and billing information:</strong> Your name, email address, sign-in credentials, workspace
          settings, and billing contact details. Payments are processed by our payment processor; Brel does not store
          full payment card numbers.
        </li>
        <li>
          <strong>Connected platform data:</strong> Links, custom domains, and order or payment records that you choose
          to connect from e-commerce or payment platforms.
        </li>
        <li>
          <strong>Link and technical information:</strong> When someone visits our website or clicks a Brel link, we
          collect standard technical details such as timestamp, referring page, destination URL, browser and device
          category, approximate country or region, and security logs.
        </li>
      </ul>

      <h2>3. How We Use Information</h2>
      <p>We use personal information to:</p>
      <ul>
        <li>Provide, operate, and maintain Brel, including link redirects and custom domains.</li>
        <li>Authenticate accounts, process subscriptions, and provide customer support.</li>
        <li>Measure link clicks and attribute connected sales for customer workspaces.</li>
        <li>Detect, prevent, and investigate fraud, spam, abuse, and security incidents.</li>
        <li>Comply with legal, tax, and accounting obligations.</li>
      </ul>
      <p>We do not sell personal information and do not use customer data for third-party advertising.</p>

      <h2>4. Google Sign-In</h2>
      <p>
        When you choose to sign in with Google, Brel receives only your basic account profile (name, email address, and
        account identifier) to authenticate you and manage your workspace. Brel does not access Gmail, Drive, Calendar,
        or Contacts, does not sell Google user data, and does not use it for advertising or training AI models.
      </p>
      <p>
        Brel&apos;s use and transfer of information received from Google APIs adheres to the
        <strong>Google API Services User Data Policy</strong>, including the Limited Use requirements.
      </p>

      <h2>5. Cookies &amp; Measurement</h2>
      <p>
        Brel uses essential cookies for sign-in and account security. When a customer enables conversion tracking on
        their links or custom domain, Brel uses a first-party measurement cookie to connect a link visit to a purchase
        on that customer&apos;s store. Customers are responsible for providing any required visitor notices or consent
        choices on their own websites.
      </p>
      <p>
        On <strong>getbrel.com</strong>, we use <strong>Microsoft Clarity</strong> to understand how users interact
        with our website and app through behavioral metrics, heatmaps, and session replay so we can improve usability
        and fix interface issues. Sensitive fields and account credentials are masked. For details on how Microsoft
        collects and uses data, see the
        <a href="https://privacy.microsoft.com/privacystatement" target="_blank" rel="noopener noreferrer">Microsoft Privacy Statement</a>.
      </p>

      <h2>6. How We Share Information</h2>
      <p>We share personal information only in the following circumstances:</p>
      <ul>
        <li>
          <strong>Service providers:</strong> Trusted vendors providing cloud hosting, network security, payment
          processing, and transactional email delivery under confidentiality and data-protection obligations. A current
          list of sub-processors is available upon request at <a href="mailto:support@getbrel.com">support@getbrel.com</a>.
        </li>
        <li>
          <strong>Customer-authorized integrations:</strong> E-commerce, payment, or workflow platforms that you
          explicitly connect to your workspace.
        </li>
        <li>
          <strong>Legal and business transfers:</strong> Where required by law, subpoena, or court order; to protect the
          rights, safety, or integrity of Brel and its users; or in connection with a merger, acquisition, or sale of
          assets.
        </li>
      </ul>

      <h2>7. Where We Store Data &amp; International Transfers</h2>
      <p>
        Brel is operated from <strong>Canada</strong>. Customer account, link, and analytics data is primarily stored
        and processed in the <strong>United States</strong> and <strong>Canada</strong>, and short-link traffic may be
        routed through global network locations close to visitors for performance and security.
      </p>
      <p>
        Because information may be stored or processed outside your home jurisdiction (including in the United States),
        it may be subject to the laws of those jurisdictions and accessible to foreign courts, law enforcement, or
        national security authorities. We use reputable providers and contractual safeguards to protect personal
        information across borders.
      </p>

      <h2>8. Data Retention</h2>
      <p>
        We retain personal information while your account is active or as needed to provide the service, resolve
        disputes, enforce agreements, and satisfy legal, tax, or accounting obligations. Upon account closure or a
        verified deletion request, Brel deletes or de-identifies personal information within a reasonable period
        (typically within 30 days), except where retention is required by law.
      </p>

      <h2>9. Security</h2>
      <p>
        We maintain reasonable administrative, technical, and organizational safeguards designed to protect personal
        information against unauthorized access, loss, or misuse, including encryption in transit, access controls, and
        optional two-step verification. No method of internet transmission or electronic storage is completely secure,
        and we cannot guarantee absolute security.
      </p>

      <h2>10. Your Privacy Rights</h2>
      <p>
        Under Canada&apos;s Personal Information Protection and Electronic Documents Act (PIPEDA) and other applicable
        privacy laws, you may request access to, correction of, or deletion of personal information we hold about you,
        withdraw consent where applicable, or raise a concern with your local privacy regulator. To submit a request,
        email <a href="mailto:support@getbrel.com">support@getbrel.com</a>. We respond to verified requests within 30
        days.
      </p>
      <p>
        Visitors who clicked a Brel customer&apos;s link should direct privacy inquiries to that business, as Brel
        processes link and order records on the customer&apos;s behalf.
      </p>

      <h2>11. Children&apos;s Privacy &amp; Changes</h2>
      <p>
        Brel is a business service not directed to individuals under 16, and we do not knowingly collect personal
        information from children. We may update this Privacy Policy as our services evolve and will update the
        effective date at the top of this page (and provide additional notice where required by law). Questions?
        Contact <a href="mailto:support@getbrel.com">support@getbrel.com</a>.
      </p>
    `,
    'privacy',
  );
}

export function renderTermsHtml(): string {
  return renderLegalShell(
    'Terms of Service',
    'Terms governing your use of Brel (getbrel.com and brel.cc), subscriptions, and acceptable use.',
    `
      <h2>1. Service Overview &amp; Operator</h2>
      <p>
        Brel provides software-as-a-service (SaaS) short link management, custom brand domains, QR codes, and Shopify
        and Stripe revenue attribution analytics at <strong>https://getbrel.com</strong> and
        <strong>https://brel.cc</strong>. Brel is operated in Ontario, Canada. Contact:
        <a href="mailto:support@getbrel.com">support@getbrel.com</a>.
      </p>

      <h2>2. Accounts &amp; Security</h2>
      <p>
        You must provide accurate account information and keep your login credentials, API keys, and connected store
        tokens secure. You are responsible for activity occurring under your workspace. Accounts may be secured with
        passkeys or authenticator-app two-step verification.
      </p>

      <h2>3. Subscription Plans, 14-Day Free Trial &amp; Recurring Billing</h2>
      <p>Both plans start with a 14-day free trial ($0 due today, card required to prevent spam and abuse). After day 14, subscriptions bill automatically on a recurring monthly or annual basis in USD via Stripe:</p>
      <div class="plan-grid">
        <div class="plan">
          <strong>Pro — $29/mo or $288/yr ($24/mo billed yearly)</strong>
          <span>14-day free trial, 25,000 included clicks/mo, 1 custom brand domain with automatic HTTPS, all-time click and sales history, lifetime repeat order and renewal tracking (90-day default first-purchase click window, adjustable up to 1 year), and shareable partner reports.</span>
        </div>
        <div class="plan">
          <strong>Studio — $79/mo or $780/yr ($65/mo billed yearly)</strong>
          <span>14-day free trial, 250,000 included clicks/mo, up to 5 custom brand domains, all-time history, team access, higher order volume, and priority support.</span>
        </div>
      </div>
      <p>
        Links remain active and tracking never pauses during traffic spikes. If a workspace consistently exceeds its
        included monthly click volume across two consecutive billing cycles, we may reach out to upgrade to Studio or
        custom Scale pricing (1M+ clicks/mo via <a href="mailto:support@getbrel.com">support@getbrel.com</a>).
      </p>
      <p>
        Prices exclude applicable sales taxes unless stated at checkout. Stripe handles payment processing and invoice
        receipts; Brel never stores full card numbers.
      </p>

      <h2>4. Cancellation &amp; Refund Policy</h2>
      <ul>
        <li>
          <strong>One-click cancellation:</strong> You may cancel or switch plans anytime in
          <em>Plan &amp; Billing → Manage Billing</em> (via the Stripe Customer Portal). Cancel before day 14 to pay $0. After billing begins, your paid access remains active
          through the end of the current billing period, and you will not be billed again.
        </li>
        <li>
          <strong>14-day refund policy:</strong> First-time Pro and Studio subscribers may request a full refund within
          <strong>14 days</strong> of the initial charge by emailing
          <a href="mailto:support@getbrel.com">support@getbrel.com</a>.
        </li>
        <li>
          <strong>Renewals:</strong> Subsequent monthly or annual renewal charges are non-refundable except in cases of
          billing error or where required by applicable law.
        </li>
      </ul>

      <h2>5. Acceptable Use Policy</h2>
      <p>You agree not to use Brel, <code>brel.cc</code>, or any connected custom domain to distribute or link to:</p>
      <ul>
        <li>Phishing, credential harvesting, impersonation, fraud, or deceptive pages.</li>
        <li>Malware, spyware, exploits, or harmful downloads.</li>
        <li>Unsolicited bulk spam, abusive automated traffic, or link cloaking intended to evade platform safety checks.</li>
        <li>Illegal content, harassment, or material infringing third-party intellectual property rights.</li>
      </ul>
      <p>
        Brel reserves the right to disable abusive links, suspend domains, or terminate accounts violating this policy
        without prior notice to protect users and domain reputation.
      </p>

      <h2>6. Custom Domains &amp; Third-Party Integrations</h2>
      <p>
        When connecting a custom domain, you confirm that you own or are authorized to configure DNS for that domain.
        When connecting Shopify, Stripe, or AI/MCP tools, you remain responsible for complying with those providers&apos;
        terms and obtaining any cookie or privacy notices required for visitors on your storefront.
      </p>

      <h2>7. Disclaimer of Warranties &amp; Limitation of Liability</h2>
      <p>
        Brel is provided on an &ldquo;as is&rdquo; and &ldquo;as available&rdquo; basis without warranties of
        uninterrupted availability or guaranteed revenue outcomes. To the maximum extent permitted by law, Brel&apos;s
        total aggregate liability arising out of or relating to the service is limited to the fees you paid to Brel in
        the 12 months preceding the claim.
      </p>

      <h2>8. Governing Law &amp; Contact</h2>
      <p>
        These Terms are governed by the laws of the Province of Ontario and the federal laws of Canada applicable
        therein. Questions about these Terms or billing? Email
        <a href="mailto:support@getbrel.com">support@getbrel.com</a>.
      </p>
    `,
    'terms',
  );
}

export function renderShopifyHelpHtml(): string {
  return renderLegalShell(
    'Troubleshooting your Shopify connection',
    'Quick checks for store owners if connecting Shopify or tracking orders did not finish.',
    `
      <h2>1. Use your .myshopify.com store address</h2>
      <p>
        Enter your store&apos;s built-in Shopify address ending in <code>.myshopify.com</code> rather than your
        custom storefront domain (for example, <code>your-store.myshopify.com</code> instead of
        <code>yourstore.com</code>). You can find it in Shopify Admin under <strong>Settings → Domains</strong>.
      </p>

      <h2>2. Sign in as the Store Owner or staff with Apps access</h2>
      <p>
        Shopify only lets the Store Owner, or a staff account with permission to manage apps, approve a new connection.
        If Shopify shows a permission error or won&apos;t let you finish installing, ask the Store Owner to complete
        the connection.
      </p>

      <h2>3. If your sign-in timed out or was cancelled</h2>
      <p>
        For security, Shopify sign-in sessions expire after a few minutes. If you closed the window, waited too long,
        or clicked cancel, return to <strong>Sales → Shopify</strong> in Brel and click
        <strong>Connect Shopify</strong> to start again.
      </p>

      <h2>4. Why a test order might not appear right away</h2>
      <ul>
        <li>
          <strong>Storefront password:</strong> If your store is still password-protected, unlock the storefront first
          before clicking your Brel link so the visit passes through cleanly.
        </li>
        <li>
          <strong>Browser ad blockers:</strong> Privacy or ad-blocking extensions can stop test visits from reporting.
          Try your test order in a regular or private window with extensions turned off.
        </li>
        <li>
          <strong>Pull in recent orders:</strong> After completing an order, click
          <strong>Check for New Sales</strong> on the Shopify tab to check immediately.
        </li>
      </ul>

      <h2>5. Still need help?</h2>
      <p>
        Email <a href="mailto:support@getbrel.com">support@getbrel.com</a> with your store name and the reference code
        shown in Brel (for example, <code>SHP-ABC123</code>), and we&apos;ll look into it right away.
      </p>
    `,
    'help',
  );
}
