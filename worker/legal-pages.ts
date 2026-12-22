const BREL_WORDMARK_SVG = `<svg width="54" height="26" viewBox="0 0 384 184" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="brel">
  <g fill="#171614">
    <path fill-rule="evenodd" d="M29.5 20.0 H53.5 V70.7 A50.0 50.0 0 1 1 53.5 157.3 V162.0 H29.5 Z M79.5 85.5 A26.0 28.5 0 1 0 79.5 142.5 A26.0 28.5 0 1 0 79.5 85.5 Z"/>
    <path fill-rule="evenodd" d="M145.5 66.0 H169.5 V78.7 A38.0 38.0 0 0 1 199.5 64.0 H205.5 V87.0 H186.5 A17.0 17.0 0 0 0 169.5 104.0 V162.0 H145.5 Z"/>
    <path fill-rule="evenodd" d="M307.8 139.0 A50.0 50.0 0 1 1 313.3 125.0 H239.1 A27.5 29.0 0 0 0 288.6 127.9 Z M238.1 106.0 H290.9 A27.5 29.0 0 0 0 238.1 106.0 Z"/>
    <path fill-rule="evenodd" d="M330.5 20.0 H354.5 V162.0 H330.5 Z"/>
  </g>
</svg>`;

function renderLegalShell(title: string, subtitle: string, bodyHtml: string, active: 'privacy' | 'terms'): string {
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

      <div class="eyebrow"><span class="dot"></span>Effective December 21, 2026</div>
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
    'How Brel (getbrel.com and brel.cc) collects, uses, and protects your data.',
    `
      <h2>1. Who Operates Brel</h2>
      <p>
        Brel (<strong>https://getbrel.com</strong> and <strong>https://brel.cc</strong>) is operated in Ontario, Canada. For privacy questions, data access, or
        deletion requests, contact <a href="mailto:support@getbrel.com">support@getbrel.com</a>.
      </p>

      <h2>2. Account &amp; Authentication Data</h2>
      <p>When you create a Brel account or sign in, we process:</p>
      <ul>
        <li>Your name, email address, and OAuth provider identifier (for example, when signing in with Google).</li>
        <li>Password hashes (never plaintext passwords) if you register with email and password.</li>
        <li>Optional two-step verification metadata, such as WebAuthn passkey public keys, authenticator enrollment status, and hashed recovery codes.</li>
        <li>Workspace settings, short links, custom domain configurations, and saved API or Copilot keys.</li>
      </ul>

      <h2>3. Google User Data &amp; API Services User Data Policy</h2>
      <p>
        When you choose <strong>Continue with Google</strong>, Brel requests only basic identity scopes
        (<code>openid</code>, <code>email</code>, and <code>profile</code>) solely to authenticate you, create or
        locate your Brel workspace, and display your name and email inside the app.
      </p>
      <p>
        Brel does <strong>not</strong> access Gmail, Drive, Calendar, or Contacts; does <strong>not</strong> sell
        Google user data; and does <strong>not</strong> use Google user data for advertising, profiling, or training
        general-purpose AI models. Brel&apos;s use and transfer of information received from Google APIs adheres to the
        <strong>Google API Services User Data Policy</strong>, including the Limited Use requirements.
      </p>

      <h2>4. Link Telemetry &amp; First-Party Attribution Cookies</h2>
      <p>
        When a visitor clicks a Brel short link (on <code>brel.cc</code> or a customer&apos;s connected brand domain),
        we record operational click metrics including timestamp, referrer URL, destination URL, approximate country or
        region (derived at the network edge), browser/device category, and an anonymized click identifier.
      </p>
      <p>
        When a merchant explicitly installs Brel&apos;s tracking snippet or connects Shopify or Stripe, a first-party
        attribution cookie (<code>brel_id</code>, up to 90 days by default and configurable by the merchant) links a
        visit to resulting leads or purchases. Brel does not place third-party advertising trackers or sell visitor
        click histories.
      </p>

      <h2>5. Third-Party Subprocessors</h2>
      <p>We rely on trusted infrastructure and integration partners to run Brel:</p>
      <ul>
        <li><strong>Cloudflare</strong> — global edge hosting, Workers, Durable Objects storage, DNS, WAF, and SSL certificate provisioning for custom domains.</li>
        <li><strong>Stripe</strong> — subscription billing for Brel plans and, when explicitly connected by a merchant, read/webhook attribution of merchant sales. Brel never stores full payment card numbers.</li>
        <li><strong>Shopify</strong> — merchant store order attribution only when a merchant explicitly installs and authorizes the connection.</li>
      </ul>

      <h2>6. Security</h2>
      <p>
        All traffic to Brel is encrypted via TLS/HTTPS. Incoming billing and store webhooks are verified with HMAC
        signatures, sessions use <code>HttpOnly</code> and <code>Secure</code> cookies, and accounts support passkey
        and authenticator-app two-step verification.
      </p>

      <h2>7. Data Retention &amp; Deletion Requests (PIPEDA)</h2>
      <p>
        We retain account data, links, and attribution records while your workspace remains active or as required by
        tax, accounting, and legal obligations. Consistent with Canada&apos;s Personal Information Protection and
        Electronic Documents Act (PIPEDA) and applicable privacy laws, you may request a copy, correction, or deletion
        of your personal data anytime by emailing <a href="mailto:support@getbrel.com">support@getbrel.com</a>. We
        respond to verified requests within 30 days.
      </p>

      <h2>8. Changes to This Policy</h2>
      <p>
        We may update this Privacy Policy as Brel evolves. Material changes will be reflected by updating the effective
        date at the top of this page.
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
          <span>14-day free trial, up to 25,000 tracked clicks/mo, 1 custom brand domain with automatic HTTPS, 90-day Shopify and Stripe sales tracking, and shareable partner reports.</span>
        </div>
        <div class="plan">
          <strong>Studio — $79/mo or $780/yr ($65/mo billed yearly)</strong>
          <span>14-day free trial, up to 250,000 tracked clicks/mo, up to 5 custom brand domains, team access, higher order volume, and priority support.</span>
        </div>
      </div>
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
