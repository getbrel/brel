import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, CreditCard, ExternalLink, RefreshCw, ShoppingBag, Unlink } from 'lucide-react';
import {
  connectStripeApi,
  disconnectShopify,
  disconnectStripe,
  fetchConversionsLedger,
  fetchShopifyIntegration,
  fetchStripeIntegration,
  getShopifyOAuthStartUrl,
  syncShopifyOrders,
  syncStripeOrders,
  verifySiteScript,
  type ConversionsLedgerResponse,
  type ShopifyIntegrationConfig,
  type ShortLinkRecord,
  type StripeIntegrationConfig,
  type VerifyScriptResult,
} from '../api.js';

export type ExtensionTab = 'overview' | 'stripe' | 'shopify';

const STRIPE_RESTRICTED_KEY_URL =
  'https://dashboard.stripe.com/apikeys/create?' +
  [
    'name=Brel',
    'permissions[]=rak_charge_read',
    'permissions[]=rak_checkout_session_read',
    'permissions[]=rak_customer_read',
    'permissions[]=rak_invoice_read',
    'permissions[]=rak_subscription_read',
  ].join('&');

interface ConversionsViewProps {
  links: ShortLinkRecord[];
  activeTab?: ExtensionTab;
  onChangeTab?: (tab: ExtensionTab) => void;
  embedded?: boolean;
  mfaVerified?: boolean;
  shopifyError?: { message: string; ref?: string } | null;
  onClearShopifyError?: () => void;
  onRequireStepUp?: (reason: string, onComplete?: () => void | Promise<void>) => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

function fmtUsd(cents: number): string {
  return `$${(cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatMatchSource(src: string): string {
  const s = (src || '').toLowerCase();
  if (s.includes('promo') || s.includes('discount') || s.includes('coupon')) return 'Discount code';
  if (s.includes('lead') || s.includes('customer') || s.includes('sub')) return 'Returning buyer';
  if (s.includes('click') || s.includes('cookie') || s.includes('pixel')) return 'Link click';
  return src.replace(/_/g, ' ');
}

export function ConversionsView({
  activeTab,
  onChangeTab,
  embedded = false,
  mfaVerified = false,
  shopifyError = null,
  onClearShopifyError,
  onRequireStepUp,
  onReload,
  onToast,
}: ConversionsViewProps) {
  const [internalTab, setInternalTab] = useState<ExtensionTab>('overview');
  const tab = activeTab ?? internalTab;
  const setTab = (next: ExtensionTab) => {
    setInternalTab(next);
    onChangeTab?.(next);
  };

  const [ledger, setLedger] = useState<ConversionsLedgerResponse | null>(null);
  const [stripeCfg, setStripeCfg] = useState<StripeIntegrationConfig | null>(null);
  const [shopifyCfg, setShopifyCfg] = useState<ShopifyIntegrationConfig | null>(null);

  const [stripeApiKey, setStripeApiKey] = useState('');
  const [shopDomain, setShopDomain] = useState('');
  const [shopifySyncError, setShopifySyncError] = useState<{ message: string; ref?: string } | null>(null);

  const [busy, setBusy] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [scriptPlatform, setScriptPlatform] = useState<'webflow' | 'wordpress' | 'custom'>('webflow');
  const [verifyUrl, setVerifyUrl] = useState('');
  const [verifyResult, setVerifyResult] = useState<VerifyScriptResult | null>(null);
  const [verifyingScript, setVerifyingScript] = useState(false);

  const loadAll = useCallback(async () => {
    const [led, st, sh] = await Promise.all([
      fetchConversionsLedger().catch(() => null),
      fetchStripeIntegration().catch(() => null),
      fetchShopifyIntegration().catch(() => null),
    ]);
    if (led) setLedger(led);
    if (st) setStripeCfg(st);
    if (sh) {
      setShopifyCfg(sh);
      if (sh.shopDomain) {
        setShopDomain(sh.shopDomain);
        setVerifyUrl((prev) => prev || `https://${sh.shopDomain}`);
      }
    }
  }, []);

  useEffect(() => {
    setVerifyResult(null);
  }, [tab]);

  async function handleVerifyScript(e: FormEvent) {
    e.preventDefault();
    const raw = verifyUrl.trim();
    if (!raw) return;
    setVerifyingScript(true);
    setVerifyResult(null);
    try {
      const res = await verifySiteScript(raw);
      setVerifyResult(res);
    } catch (err) {
      setVerifyResult({
        ok: false,
        found: false,
        scriptSrc: null,
        detectedPlatform: 'generic',
        statusCode: 0,
        checkedUrl: raw,
        message: err instanceof Error ? err.message : 'Could not check that URL right now.',
      });
    } finally {
      setVerifyingScript(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [tab, loadAll]);

  async function copy(id: string, text: string, msg: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onToast(msg);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      onToast('Could not copy');
    }
  }

  async function handleConnectStripe(e: FormEvent) {
    e.preventDefault();
    if (!stripeApiKey.trim()) return;
    setBusy('connect-stripe');
    try {
      const updated = await connectStripeApi({
        apiKey: stripeApiKey.trim(),
        registerWebhook: true,
      });
      setStripeCfg(updated);
      setStripeApiKey('');
      onToast(`Connected Stripe (${updated.accountName || updated.accountId})`);
    } catch (err) {
      if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it’s you before connecting Stripe.', () => handleConnectStripe(e));
        return;
      }
      onToast(err instanceof Error ? err.message : 'Stripe connection failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncStripe() {
    setBusy('sync-stripe');
    try {
      const res = await syncStripeOrders();
      await Promise.all([loadAll(), onReload()]);
      onToast(res.imported > 0 ? `Found ${res.imported} new Stripe sale(s)!` : 'Stripe is up to date. No new sales yet.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Stripe sync failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnectStripe() {
    setBusy('disc-stripe');
    try {
      const updated = await disconnectStripe();
      setStripeCfg(updated);
      onToast('Stripe disconnected');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not disconnect Stripe');
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncShopify() {
    setBusy('sync-shopify');
    setShopifySyncError(null);
    try {
      const res = await syncShopifyOrders();
      await Promise.all([loadAll(), onReload()]);
      onToast(res.imported > 0 ? `Found ${res.imported} new Shopify sale(s)!` : 'Shopify is up to date. No new sales yet.');
    } catch (err) {
      const e = err as Error & { ref?: string };
      setShopifySyncError({
        message: e.message || "We couldn't check for new Shopify orders right now. Try reconnecting your store or check the troubleshooting guide.",
        ref: e.ref,
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnectShopify() {
    setBusy('disc-shopify');
    try {
      const updated = await disconnectShopify();
      setShopifyCfg(updated);
      setShopifySyncError(null);
      onClearShopifyError?.();
      onToast('Shopify disconnected');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not disconnect Shopify');
    } finally {
      setBusy(null);
    }
  }

  const summary = ledger?.summary;

  const shopifyConnectBox = (
    <div className="surface-card-tight" style={{ display: 'grid', gap: 10 }}>
      <label className="field-label" htmlFor="shopify-oauth-domain-input" style={{ marginBottom: 0 }}>
        Your Shopify store address
      </label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input
          id="shopify-oauth-domain-input"
          className="input"
          style={{ flex: '1 1 220px' }}
          value={shopDomain}
          onChange={(e) => setShopDomain(e.target.value)}
          placeholder="your-store.myshopify.com"
        />
        <a
          id="shopify-oauth-connect-btn"
          className="btn btn-primary btn-sm"
          href={shopDomain.trim() ? getShopifyOAuthStartUrl(shopDomain) : '#'}
          style={{ textDecoration: 'none', pointerEvents: shopDomain.trim() ? 'auto' : 'none', opacity: shopDomain.trim() ? 1 : 0.5 }}
          onClick={(e) => {
            if (!shopDomain.trim()) {
              e.preventDefault();
              return;
            }
            if (!mfaVerified && onRequireStepUp) {
              e.preventDefault();
              const targetUrl = getShopifyOAuthStartUrl(shopDomain);
              onRequireStepUp('Confirm it’s you before connecting Shopify.', () => {
                window.location.assign(targetUrl);
              });
            }
          }}
        >
          <ExternalLink size={14} /> Connect Shopify
        </a>
      </div>
      <span style={{ fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
        Enter your .myshopify.com address (found in Shopify Admin → Settings → Domains). We&apos;ll take you to Shopify to approve the connection.
      </span>
    </div>
  );

  const stripeConnectForm = (
    <form onSubmit={handleConnectStripe} className="surface-card-tight" style={{ display: 'grid', gap: 14 }}>
      <div style={{ display: 'grid', gap: 6 }}>
        <div className="field-label" style={{ marginBottom: 0 }}>
          Step 1 · Authorize read-only access in Stripe
        </div>
        <a
          id="stripe-create-key-link"
          href={STRIPE_RESTRICTED_KEY_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="btn btn-primary btn-sm"
          style={{ textDecoration: 'none', justifySelf: 'start' }}
        >
          <ExternalLink size={14} /> Create Read-Only Key in Stripe
        </a>
        <span style={{ fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.45 }}>
          Opens Stripe with Brel&apos;s 5 read-only permissions pre-selected (Charges, Checkout Sessions, Customers,
          Invoices, Subscriptions). Click <strong>Create key</strong>, then paste it below.
        </span>
      </div>
      <div className="field-group">
        <label className="field-label" htmlFor="stripe-apikey-input">
          Step 2 · Paste your Stripe key (rk_...)
        </label>
        <input
          id="stripe-apikey-input"
          className="input"
          type="password"
          value={stripeApiKey}
          onChange={(e) => setStripeApiKey(e.target.value)}
          placeholder="rk_live_… or rk_test_…"
          required
        />
      </div>
      <button
        id="stripe-connect-btn"
        type="submit"
        className={`btn ${stripeApiKey.trim() ? 'btn-primary' : 'btn-secondary'} btn-sm`}
        style={{ justifySelf: 'start' }}
        disabled={busy !== null}
      >
        {busy === 'connect-stripe' ? 'Connecting…' : 'Connect Stripe'}
      </button>
    </form>
  );

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://getbrel.com';
  const scriptTagUrl =
    origin.includes('localhost') || origin.includes('127.0.0.1') ? `${origin}/track.js` : 'https://getbrel.com/track.js';
  const siteAttr = stripeCfg?.sitePixelToken ? ` data-site="${stripeCfg.sitePixelToken}"` : '';
  const scriptSnippet = `<script defer src="${scriptTagUrl}"${siteAttr}></script>`;

  const platformHelp: Record<'webflow' | 'wordpress' | 'custom', string> = {
    webflow: 'Webflow: Site Settings → Custom Code → Head Code. Framer: Site Settings → General → Custom Code → Start of <head>.',
    wordpress: 'WordPress: install WPCode (or Header/Footer plugin) and paste in Head. Squarespace: Settings → Developer Tools → Code Injection → Header.',
    custom: 'Paste this line inside your website header. It tracks both short links and normal paid ad links on your site.',
  };

  function renderStripeSiteCard() {
    return (
      <div id="site-script-card-stripe" className="surface-card-tight" style={{ display: 'grid', gap: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
            <div className="field-label" style={{ marginBottom: 0 }}>
              Track normal ad links &amp; website visits
            </div>
            <span className="pill-neutral">Recommended</span>
          </div>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
            Paste once inside your site header. Reads normal Meta, Google, TikTok, email, and ChatGPT links directly on your site with no redirect short link needed, and keeps creator links connected to Stripe checkout.
          </p>
        </div>

        <div className="sandbox-preview" style={{ gap: 10 }}>
          <code className="mono" style={{ border: 'none', background: 'none', padding: 0, fontSize: 12, wordBreak: 'break-all', flex: 1 }}>
            {scriptSnippet}
          </code>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void copy('script-stripe', scriptSnippet, 'Copied website snippet')}
          >
            {copiedId === 'script-stripe' ? <Check size={14} /> : <Copy size={14} />} Copy
          </button>
        </div>

        <div className="chip-row" role="group" aria-label="Website platform instructions">
          {([
            { id: 'webflow', label: 'Webflow / Framer' },
            { id: 'wordpress', label: 'WordPress / Squarespace' },
            { id: 'custom', label: 'Custom website' },
          ] as const).map((plat) => (
            <button
              key={plat.id}
              type="button"
              className={`chip-btn ${scriptPlatform === plat.id ? 'active' : ''}`}
              onClick={() => setScriptPlatform(plat.id)}
            >
              {plat.label}
            </button>
          ))}
        </div>

        <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
          {platformHelp[scriptPlatform]}
        </p>

        <form onSubmit={(e) => void handleVerifyScript(e)} style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            id="verify-script-input-stripe"
            className="input"
            style={{ flex: '1 1 220px', minHeight: 36, fontSize: 13 }}
            value={verifyUrl}
            onChange={(e) => setVerifyUrl(e.target.value)}
            placeholder="https://yoursite.com"
          />
          <button
            id="verify-script-btn-stripe"
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={verifyingScript || !verifyUrl.trim()}
          >
            {verifyingScript ? 'Checking…' : 'Check Website'}
          </button>
        </form>

        {verifyResult && (
          <div className={verifyResult.found ? 'alert-emerald' : 'alert-amber'} role="status">
            <span>{verifyResult.message}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div>
      <div className="page-header">
        <div style={{ minWidth: 0, flex: '1 1 260px' }}>
          <div className="eyebrow">{embedded ? 'Store & checkout tracking' : 'Automatic sales tracking'}</div>
          <h1 className="page-title">{embedded ? 'Connections' : 'Sales'}</h1>
          <p className="page-subtitle">
            {embedded
              ? 'Connect Shopify or Stripe once. Brel matches orders and refunds back to the ad or creator link that drove them.'
              : 'Connect Shopify or Stripe once and Brel automatically matches orders to the links that drove them.'}
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" style={{ flexShrink: 0 }} onClick={() => void loadAll()}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {!embedded && (
        <div className="metric-tabs" role="tablist" aria-label="Store tabs">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'overview'}
            className={`metric-tab ${tab === 'overview' ? 'active' : ''}`}
            onClick={() => setTab('overview')}
          >
            Overview
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'shopify'}
            className={`metric-tab ${tab === 'shopify' ? 'active' : ''}`}
            onClick={() => setTab('shopify')}
          >
            Shopify
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'stripe'}
            className={`metric-tab ${tab === 'stripe' ? 'active' : ''}`}
            onClick={() => setTab('stripe')}
          >
            Stripe
          </button>
        </div>
      )}

      {tab === 'overview' && (
        <div style={{ display: 'grid', gap: 18 }}>
          <div className="split-2">
            <div className="surface-card" style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <ShoppingBag size={18} />
                  <strong>Shopify</strong>
                </div>
                <span className={shopifyCfg?.accessTokenConfigured || shopifyCfg?.configured ? 'pill-yes' : 'pill-neutral'}>
                  {shopifyCfg?.accessTokenConfigured || shopifyCfg?.configured ? 'Connected' : 'Not connected'}
                </span>
              </div>
              <div id="shopify-revenue-total" className="serif tabular" style={{ fontSize: 38, lineHeight: 1 }}>
                {fmtUsd(summary?.shopifyRevenueCents ?? 0)}
              </div>
              {shopifyCfg?.shopDomain && (
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                  {shopifyCfg.shopName ? `${shopifyCfg.shopName} · ` : ''}{shopifyCfg.shopDomain}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {shopifyCfg?.accessTokenConfigured ? (
                  <button
                    id="sync-shopify-btn"
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy !== null}
                    onClick={() => void handleSyncShopify()}
                  >
                    <RefreshCw size={14} />
                    {busy === 'sync-shopify' ? 'Checking…' : 'Check for New Sales'}
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab('shopify')}>
                    Connect Shopify
                  </button>
                )}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTab('shopify')}>
                  Settings
                </button>
              </div>
            </div>

            <div className="surface-card" style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <CreditCard size={18} />
                  <strong>Stripe</strong>
                </div>
                <span className={stripeCfg?.apiKeyConfigured || stripeCfg?.configured ? 'pill-yes' : 'pill-neutral'}>
                  {stripeCfg?.apiKeyConfigured
                    ? stripeCfg.livemode
                      ? 'Connected'
                      : 'Connected (Test)'
                    : stripeCfg?.configured
                      ? 'Connected'
                      : 'Not connected'}
                </span>
              </div>
              <div id="stripe-revenue-total" className="serif tabular" style={{ fontSize: 38, lineHeight: 1 }}>
                {fmtUsd(summary?.stripeRevenueCents ?? 0)}
              </div>
              {stripeCfg?.accountId && (
                <div style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
                  {stripeCfg.accountName ? `${stripeCfg.accountName} · ` : ''}{stripeCfg.accountId}
                </div>
              )}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {stripeCfg?.apiKeyConfigured ? (
                  <button
                    id="sync-stripe-btn"
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy !== null}
                    onClick={() => void handleSyncStripe()}
                  >
                    <RefreshCw size={14} />
                    {busy === 'sync-stripe' ? 'Checking…' : 'Check for New Sales'}
                  </button>
                ) : (
                  <button type="button" className="btn btn-primary btn-sm" onClick={() => setTab('stripe')}>
                    Connect Stripe
                  </button>
                )}
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTab('stripe')}>
                  Settings
                </button>
              </div>
            </div>
          </div>

          <div className="ledger-card">
            <div className="ledger-header">
              <strong style={{ fontSize: 13.5 }}>Recent Sales</strong>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                {summary ? `${summary.activeSales} orders · ${fmtUsd(summary.taxCents)} tax excluded` : 'LIVE'}
              </span>
            </div>
            <div className="table-wrap">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Link</th>
                    <th>Store</th>
                    <th>Matched via</th>
                    <th>Status</th>
                    <th style={{ textAlign: 'right' }}>Earned</th>
                  </tr>
                </thead>
                <tbody>
                  {(ledger?.sales ?? []).slice(0, 15).map((s) => (
                    <tr key={s.id}>
                      <td className="mono" style={{ color: 'var(--ink)', fontWeight: 600 }}>
                        /{s.slug}
                      </td>
                      <td>{s.paymentProcessor === 'shopify' ? 'Shopify' : 'Stripe'}</td>
                      <td style={{ fontSize: 12.5 }}>
                        {formatMatchSource(s.attributionSource)}
                      </td>
                      <td>
                        <span className={s.status === 'refunded' || s.status === 'disputed' ? 'pill-amber' : 'pill-yes'}>
                          {s.status || 'paid'}
                        </span>
                      </td>
                      <td
                        className="mono"
                        style={{ textAlign: 'right', fontWeight: 700, color: 'var(--emerald-ink)' }}
                      >
                        {fmtUsd(s.effectiveCents)}
                      </td>
                    </tr>
                  ))}
                  {(!ledger || ledger.sales.length === 0) && (
                    <tr>
                      <td colSpan={5} style={{ color: 'var(--ink-muted)' }}>
                        No sales matched yet. Connect Shopify or Stripe above and share a link. Orders appear here automatically.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {(ledger?.webhookEvents ?? []).length > 0 && (
            <details className="surface-card" style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                Connection activity log ({ledger!.webhookEvents.length})
              </summary>
              <div className="table-wrap" style={{ marginTop: 12 }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Event</th>
                      <th>Status</th>
                      <th>Summary</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledger!.webhookEvents.slice(0, 12).map((evt) => (
                      <tr key={evt.id}>
                        <td className="mono" style={{ fontSize: 12 }}>{evt.eventType}</td>
                        <td><span className={evt.status === 'processed' ? 'pill-yes' : 'pill-neutral'}>{evt.status}</span></td>
                        <td style={{ fontSize: 12.5 }}>{evt.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>
      )}

      {tab === 'shopify' && (() => {
        const activeError = shopifyError || shopifySyncError;
        const trackingComplete = Boolean(shopifyCfg?.webPixelId) && (shopifyCfg?.webhookErrors?.length ?? 0) === 0;
        const showPartialWarning = Boolean(shopifyCfg?.accessTokenConfigured && !trackingComplete);
        return (
          <div className="surface-card" style={{ display: 'grid', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
              <div>
                <strong style={{ fontSize: 16 }}>Connect Shopify</strong>
                <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink-secondary)' }}>
                  Connect your Shopify store so Brel automatically matches orders and refunds to the links that drove them.
                </p>
              </div>
              {shopifyCfg?.accessTokenConfigured && (
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busy !== null}
                    onClick={() => void handleSyncShopify()}
                  >
                    <RefreshCw size={14} /> Check for New Sales
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={busy !== null}
                    onClick={() => void handleDisconnectShopify()}
                  >
                    <Unlink size={14} /> Disconnect
                  </button>
                </div>
              )}
            </div>

            {activeError && (
              <div
                id="shopify-error-banner"
                role="alert"
                style={{
                  background: 'var(--danger-bg)',
                  border: '1px solid var(--danger-line)',
                  borderRadius: 'var(--r-md)',
                  padding: '12px 14px',
                  display: 'grid',
                  gap: 6,
                  fontSize: 13,
                  color: 'var(--danger-ink)',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
                  <strong>{activeError.message}</strong>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    style={{ color: 'var(--danger-ink)', padding: '2px 8px', minHeight: 'auto' }}
                    onClick={() => {
                      setShopifySyncError(null);
                      onClearShopifyError?.();
                    }}
                  >
                    Dismiss
                  </button>
                </div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)', display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
                  <a href="/help/shopify" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--danger-ink)', fontWeight: 600 }}>
                    Read the Shopify troubleshooting guide
                  </a>
                  {activeError.ref && (
                    <span className="mono" style={{ fontSize: 11.5 }}>Reference: {activeError.ref}</span>
                  )}
                  <span>
                    Or email <a href="mailto:support@getbrel.com" style={{ color: 'var(--danger-ink)' }}>support@getbrel.com</a>
                  </span>
                </div>
              </div>
            )}

            {shopifyCfg?.accessTokenConfigured && (
              <div className="sandbox-preview" style={{ background: 'var(--emerald-bg)', borderColor: 'var(--emerald-line)' }}>
                <div style={{ fontSize: 13 }}>
                  <strong style={{ color: 'var(--emerald-ink)' }}>
                    Connected to {shopifyCfg.shopName || shopifyCfg.shopDomain}
                  </strong>
                  <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                    {shopifyCfg.shopDomain} · {trackingComplete ? 'Automatic order and refund tracking is active' : 'Connected, automatic tracking needs attention'}
                  </div>
                </div>
              </div>
            )}

            {showPartialWarning && (
              <div
                id="shopify-partial-warning"
                role="status"
                style={{
                  background: 'var(--amber-bg)',
                  border: '1px solid var(--amber-line)',
                  borderRadius: 'var(--r-md)',
                  padding: '12px 14px',
                  display: 'grid',
                  gap: 4,
                  fontSize: 13,
                  color: 'var(--amber-ink)',
                }}
              >
                <strong>Finish setting up automatic order tracking</strong>
                <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  Your store is connected, but automatic tracking didn&apos;t finish turning on. Reconnect your store below to retry, or{' '}
                  <a href="/help/shopify" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--amber-ink)', fontWeight: 600 }}>
                    read the Shopify troubleshooting guide
                  </a>.
                </span>
              </div>
            )}

            {shopifyCfg?.accessTokenConfigured ? (
              <details style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                  Connect a different Shopify store
                </summary>
                <div style={{ marginTop: 10 }}>{shopifyConnectBox}</div>
              </details>
            ) : (
              shopifyConnectBox
            )}
          </div>
        );
      })()}

      {tab === 'stripe' && (
        <div className="surface-card" style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <strong style={{ fontSize: 16 }}>Connect Stripe</strong>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink-secondary)' }}>
                Authorize a read-only Stripe key in two clicks. Brel tracks sales, subscriptions, and refunds without ever touching your payouts.
              </p>
            </div>
            {stripeCfg?.apiKeyConfigured && (
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy !== null}
                  onClick={() => void handleSyncStripe()}
                >
                  <RefreshCw size={14} /> Check for New Sales
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={busy !== null}
                  onClick={() => void handleDisconnectStripe()}
                >
                  <Unlink size={14} /> Disconnect
                </button>
              </div>
            )}
          </div>

          {stripeCfg?.apiKeyConfigured && (
            <div className="sandbox-preview" style={{ background: 'var(--emerald-bg)', borderColor: 'var(--emerald-line)' }}>
              <div style={{ fontSize: 13 }}>
                <strong style={{ color: 'var(--emerald-ink)' }}>
                  Connected to {stripeCfg.accountName || stripeCfg.accountId}
                  {!stripeCfg.livemode ? ' (Test)' : ''}
                </strong>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {stripeCfg.accountId && stripeCfg.accountId !== 'restricted_key' ? `Account ${stripeCfg.accountId} · ` : ''}
                  {stripeCfg.webhookEndpointId || stripeCfg.configured
                    ? 'Automatic real-time updates on'
                    : 'Read-only key connected · Click "Check for New Sales" to sync orders'}
                </div>
              </div>
            </div>
          )}

          {stripeCfg?.apiKeyConfigured ? (
            <details style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                Replace Stripe key
              </summary>
              <div style={{ marginTop: 10 }}>{stripeConnectForm}</div>
            </details>
          ) : (
            stripeConnectForm
          )}

          {renderStripeSiteCard()}
        </div>
      )}
    </div>
  );
}
