import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, CreditCard, ExternalLink, RefreshCw, ShoppingBag, Unlink } from 'lucide-react';
import {
  connectShopifyApi,
  connectStripeApi,
  disconnectShopify,
  disconnectStripe,
  fetchConversionsLedger,
  fetchShopifyIntegration,
  fetchStripeIntegration,
  getShopifyOAuthStartUrl,
  rotateShopifyWebhookUrl,
  rotateStripeWebhookUrl,
  saveShopifyIntegration,
  saveStripeIntegration,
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
  mfaVerified?: boolean;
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
  if (s.includes('click') || s.includes('cookie')) return 'Link click';
  return src.replace(/_/g, ' ');
}

export function ConversionsView({
  activeTab,
  onChangeTab,
  mfaVerified = false,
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
  const [stripeSecret, setStripeSecret] = useState('');
  const [registerStripeHook, setRegisterStripeHook] = useState(true);

  const [shopDomain, setShopDomain] = useState('');
  const [shopifyAccessToken, setShopifyAccessToken] = useState('');
  const [shopifySecret, setShopifySecret] = useState('');
  const [registerShopifyHooks, setRegisterShopifyHooks] = useState(true);

  const [busy, setBusy] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [scriptPlatform, setScriptPlatform] = useState<'shopify' | 'webflow' | 'wordpress' | 'custom'>('webflow');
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
    if (tab === 'shopify') setScriptPlatform('shopify');
    else if (tab === 'stripe') setScriptPlatform('webflow');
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
        registerWebhook: registerStripeHook,
        webhookSecret: stripeSecret.trim() || undefined,
      });
      setStripeCfg(updated);
      setStripeApiKey('');
      setStripeSecret('');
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
      onToast(res.imported > 0 ? `Found ${res.imported} new Stripe sale(s)!` : 'Stripe is up to date — no new sales yet.');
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

  async function handleSaveStripeWebhook(e: FormEvent) {
    e.preventDefault();
    setBusy('save-stripe');
    try {
      const updated = await saveStripeIntegration({
        webhookSecret: stripeSecret.trim() || undefined,
      });
      setStripeCfg(updated);
      setStripeSecret('');
      onToast('Saved Stripe settings');
    } catch (err) {
      if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it’s you before updating Stripe settings.', () => handleSaveStripeWebhook(e));
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not save Stripe settings');
    } finally {
      setBusy(null);
    }
  }

  async function handleConnectShopifyToken(e: FormEvent) {
    e.preventDefault();
    if (!shopDomain.trim() || !shopifyAccessToken.trim()) return;
    setBusy('connect-shopify');
    try {
      const updated = await connectShopifyApi({
        shopDomain: shopDomain.trim(),
        accessToken: shopifyAccessToken.trim(),
        webhookSecret: shopifySecret.trim() || undefined,
        registerWebhooks: registerShopifyHooks,
      });
      setShopifyCfg(updated);
      setShopifyAccessToken('');
      setShopifySecret('');
      onToast(`Connected Shopify (${updated.shopName || updated.shopDomain})`);
    } catch (err) {
      if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it’s you before connecting Shopify.', () => handleConnectShopifyToken(e));
        return;
      }
      onToast(err instanceof Error ? err.message : 'Shopify connection failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncShopify() {
    setBusy('sync-shopify');
    try {
      const res = await syncShopifyOrders();
      await Promise.all([loadAll(), onReload()]);
      onToast(res.imported > 0 ? `Found ${res.imported} new Shopify sale(s)!` : 'Shopify is up to date — no new sales yet.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Shopify sync failed');
    } finally {
      setBusy(null);
    }
  }

  async function handleDisconnectShopify() {
    setBusy('disc-shopify');
    try {
      const updated = await disconnectShopify();
      setShopifyCfg(updated);
      onToast('Shopify disconnected');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not disconnect Shopify');
    } finally {
      setBusy(null);
    }
  }

  async function handleSaveShopifySettings(e: FormEvent) {
    e.preventDefault();
    setBusy('save-shopify');
    try {
      const updated = await saveShopifyIntegration({
        shopDomain: shopDomain.trim() || undefined,
        webhookSecret: shopifySecret.trim() || undefined,
      });
      setShopifyCfg(updated);
      setShopifySecret('');
      onToast('Saved Shopify settings');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not save Shopify settings');
    } finally {
      setBusy(null);
    }
  }

  const summary = ledger?.summary;

  const shopifyConnectBox = (
    <div className="surface-card-tight" style={{ display: 'grid', gap: 10 }}>
      <label className="field-label" htmlFor="shopify-oauth-domain-input">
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
  const scriptSnippet = `<script defer src="${scriptTagUrl}"></script>`;

  const platformHelp: Record<'shopify' | 'webflow' | 'wordpress' | 'custom', string> = {
    shopify: 'In Shopify Admin go to Online Store → Themes → Edit code → theme.liquid, paste right before </head>, then Save.',
    webflow: 'Webflow: Site Settings → Custom Code → Head Code. Framer: Site Settings → General → Custom Code → Start of <head>.',
    wordpress: 'WordPress: install WPCode (or Header/Footer plugin) and paste in Head. Squarespace: Settings → Developer Tools → Code Injection → Header.',
    custom: 'Paste in index.html <head>. For server-side Stripe Checkout Sessions, pass client_reference_id: window.brel?.getClientReferenceId().',
  };

  function renderSiteScriptCard(context: 'shopify' | 'stripe') {
    return (
      <div id={`site-script-card-${context}`} className="surface-card-tight" style={{ display: 'grid', gap: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
            <div className="field-label" style={{ marginBottom: 0 }}>
              Sending shoppers to your own website first?
            </div>
            <span className="pill-neutral">Optional</span>
          </div>
          <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)', lineHeight: 1.45 }}>
            {context === 'stripe'
              ? 'Skip this if you link straight to buy.stripe.com or use backup discount codes. Only needed if your short link lands on your own website first.'
              : 'Connecting with the Brel Shopify app installs automatic checkout tracking in 1 click (no theme code). If you connected manually with a Custom App token instead, paste this 1 line in <head>.'}
          </p>
        </div>

        <div className="sandbox-preview" style={{ gap: 10 }}>
          <code className="mono" style={{ border: 'none', background: 'none', padding: 0, fontSize: 12, wordBreak: 'break-all', flex: 1 }}>
            {scriptSnippet}
          </code>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void copy(`script-${context}`, scriptSnippet, 'Copied site script')}
          >
            {copiedId === `script-${context}` ? <Check size={14} /> : <Copy size={14} />} Copy
          </button>
        </div>

        <div className="chip-row" role="group" aria-label="Website platform instructions">
          {([
            { id: 'shopify', label: 'Shopify' },
            { id: 'webflow', label: 'Webflow / Framer' },
            { id: 'wordpress', label: 'WordPress / Squarespace' },
            { id: 'custom', label: 'Custom / React' },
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
            id={`verify-script-input-${context}`}
            className="input"
            style={{ flex: '1 1 220px', minHeight: 36, fontSize: 13 }}
            value={verifyUrl}
            onChange={(e) => setVerifyUrl(e.target.value)}
            placeholder="https://yourstore.com"
          />
          <button
            id={`verify-script-btn-${context}`}
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={verifyingScript || !verifyUrl.trim()}
          >
            {verifyingScript ? 'Checking…' : 'Verify Script'}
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
          <div className="eyebrow">Automatic sales tracking</div>
          <h1 className="page-title">Sales</h1>
          <p className="page-subtitle">
            Connect Shopify or Stripe once and Brel automatically matches orders to the links that drove them.
          </p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" style={{ flexShrink: 0 }} onClick={() => void loadAll()}>
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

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
                        No sales matched yet. Connect Shopify or Stripe above and share a link — orders appear here automatically.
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

      {tab === 'shopify' && (
        <div className="surface-card" style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <strong style={{ fontSize: 16 }}>Connect Shopify</strong>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink-secondary)' }}>
                Link your Shopify store in one click so Brel counts orders and refunds automatically.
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

          {shopifyCfg?.accessTokenConfigured && (
            <div className="sandbox-preview" style={{ background: 'var(--emerald-bg)', borderColor: 'var(--emerald-line)' }}>
              <div style={{ fontSize: 13 }}>
                <strong style={{ color: 'var(--emerald-ink)' }}>
                  Connected to {shopifyCfg.shopName || shopifyCfg.shopDomain}
                </strong>
                <div style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {shopifyCfg.shopDomain} · {shopifyCfg.webPixelId ? '1-click Web Pixel active · Automatic order updates on' : 'Automatic order updates on'}
                </div>
              </div>
            </div>
          )}

          {shopifyCfg?.accessTokenConfigured ? (
            <details style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                Switch connected Shopify store
              </summary>
              <div style={{ marginTop: 10 }}>{shopifyConnectBox}</div>
            </details>
          ) : (
            shopifyConnectBox
          )}

          {shopifyCfg?.webPixelId ? (
            <details style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                Optional fallback: manual theme script
              </summary>
              <div style={{ marginTop: 10 }}>{renderSiteScriptCard('shopify')}</div>
            </details>
          ) : (
            renderSiteScriptCard('shopify')
          )}

          <details style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
            <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
              Manual / developer setup
            </summary>
            <div style={{ marginTop: 12, display: 'grid', gap: 14 }}>
              <form onSubmit={handleConnectShopifyToken} className="surface-card-tight" style={{ display: 'grid', gap: 10 }}>
                <strong style={{ fontSize: 13.5, color: 'var(--ink)' }}>Connect with a Custom App token</strong>
                <div className="form-2col">
                  <div className="field-group">
                    <label className="field-label" htmlFor="shopify-domain-input">Store domain</label>
                    <input
                      id="shopify-domain-input"
                      className="input mono"
                      value={shopDomain}
                      onChange={(e) => setShopDomain(e.target.value)}
                      placeholder="your-store.myshopify.com"
                      required
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="shopify-token-input">Admin access token</label>
                    <input
                      id="shopify-token-input"
                      className="input mono"
                      type="password"
                      value={shopifyAccessToken}
                      onChange={(e) => setShopifyAccessToken(e.target.value)}
                      placeholder="shpat_…"
                      required
                    />
                  </div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={registerShopifyHooks}
                    onChange={(e) => setRegisterShopifyHooks(e.target.checked)}
                  />
                  Auto-register order &amp; refund updates
                </label>
                <button type="submit" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} disabled={busy !== null}>
                  {busy === 'connect-shopify' ? 'Connecting…' : 'Connect Token'}
                </button>
              </form>

              <form onSubmit={handleSaveShopifySettings} style={{ display: 'grid', gap: 10 }}>
                <div className="field-group">
                  <label className="field-label" htmlFor="shopify-secret-input">Signing secret</label>
                  <input
                    id="shopify-secret-input"
                    className="input mono"
                    type="password"
                    value={shopifySecret}
                    onChange={(e) => setShopifySecret(e.target.value)}
                    placeholder={shopifyCfg?.secretPrefix ? `Configured (${shopifyCfg.secretPrefix})` : 'Paste secret'}
                  />
                </div>
                {shopifyCfg?.webhookUrl && (
                  <div className="sandbox-preview">
                    <code data-clarity-mask="true" className="mono truncate" style={{ border: 'none', background: 'none', padding: 0, flex: 1 }}>
                      {shopifyCfg.webhookUrl}
                    </code>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void copy('shp-wh', shopifyCfg.webhookUrl, 'Copied callback URL')}
                    >
                      {copiedId === 'shp-wh' ? <Check size={14} /> : <Copy size={14} />} Copy
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={async () => {
                        const updated = await rotateShopifyWebhookUrl();
                        setShopifyCfg(updated);
                        onToast('Rotated callback URL');
                      }}
                    >
                      Rotate
                    </button>
                  </div>
                )}
                {shopifyCfg?.customPixelCode && <pre>{shopifyCfg.customPixelCode}</pre>}
                <button type="submit" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} disabled={busy !== null}>
                  Save Secret
                </button>
              </form>
            </div>
          </details>
        </div>
      )}

      {tab === 'stripe' && (
        <div className="surface-card" style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
            <div>
              <strong style={{ fontSize: 16 }}>Connect Stripe</strong>
              <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--ink-secondary)' }}>
                Authorize a read-only Stripe key in two clicks — Brel tracks sales, subscriptions, and refunds without ever touching your payouts.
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

          {renderSiteScriptCard('stripe')}

          <form onSubmit={handleSaveStripeWebhook} style={{ display: 'grid', gap: 10 }}>
            <details style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                Manual / developer setup
              </summary>
              <div style={{ marginTop: 10, display: 'grid', gap: 10 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={registerStripeHook}
                    onChange={(e) => setRegisterStripeHook(e.target.checked)}
                  />
                  Automatically listen for Stripe sales, renewals, and refunds
                </label>
                <div className="field-group">
                  <label className="field-label" htmlFor="stripe-secret-input">
                    Signing secret
                  </label>
                  <input
                    id="stripe-secret-input"
                    className="input mono"
                    type="password"
                    value={stripeSecret}
                    onChange={(e) => setStripeSecret(e.target.value)}
                    placeholder={stripeCfg?.secretPrefix ? `Configured (${stripeCfg.secretPrefix})` : 'Paste signing secret'}
                  />
                </div>
                {stripeCfg?.webhookUrl && (
                  <div className="sandbox-preview">
                    <code data-clarity-mask="true" className="mono truncate" style={{ border: 'none', background: 'none', padding: 0, flex: 1 }}>
                      {stripeCfg.webhookUrl}
                    </code>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => void copy('str-wh', stripeCfg.webhookUrl, 'Copied callback URL')}
                    >
                      {copiedId === 'str-wh' ? <Check size={14} /> : <Copy size={14} />} Copy
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={async () => {
                        const updated = await rotateStripeWebhookUrl();
                        setStripeCfg(updated);
                        onToast('Rotated callback URL');
                      }}
                    >
                      Rotate
                    </button>
                  </div>
                )}
                <button type="submit" className="btn btn-secondary btn-sm" style={{ justifySelf: 'start' }} disabled={busy !== null}>
                  Save Secret
                </button>
              </div>
            </details>
          </form>
        </div>
      )}
    </div>
  );
}
