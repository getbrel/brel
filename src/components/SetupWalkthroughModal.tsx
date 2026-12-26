import { useEffect, useState } from 'react';
import { Check, CheckCircle2, CreditCard, ExternalLink, RefreshCw, ShoppingBag, X } from 'lucide-react';
import {
  connectStripeApi,
  createLink,
  fetchShopifyIntegration,
  fetchStripeIntegration,
  getShopifyOAuthStartUrl,
  syncShopifyOrders,
  syncStripeOrders,
  type ShopifyIntegrationConfig,
  type ShortLinkRecord,
  type StripeIntegrationConfig,
} from '../api.js';

interface SetupWalkthroughModalProps {
  open: boolean;
  links: ShortLinkRecord[];
  onClose: () => void;
  onComplete: () => void;
  onOpenBilling?: () => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const STEPS = ['1. Connect Stripe', '2. Make a Link', '3. Check Sales'] as const;

type OnboardingVertical = 'stripe' | 'shopify' | 'creator' | 'agency';

const STRIPE_READ_PERMISSIONS = [
  'Charges: Read',
  'Checkout Sessions: Read',
  'Customers: Read',
  'Invoices: Read',
  'Subscriptions: Read',
] as const;

const VERTICAL_PRESETS: Record<
  OnboardingVertical,
  { label: string; dest: string; slugPlaceholder: string; promoPlaceholder: string }
> = {
  stripe: {
    label: 'Stripe / SaaS',
    dest: 'https://buy.stripe.com/your-checkout',
    slugPlaceholder: 'maya',
    promoPlaceholder: 'MAYA20',
  },
  shopify: {
    label: 'Shopify Store',
    dest: 'https://yourstore.com/products/bestseller',
    slugPlaceholder: 'reel-drop',
    promoPlaceholder: 'REEL15',
  },
  creator: {
    label: 'Creator Sponsors',
    dest: 'https://sponsorbrand.com/offer',
    slugPlaceholder: 'sponsor-link',
    promoPlaceholder: 'CREATOR15',
  },
  agency: {
    label: 'Agency / Multi-Brand',
    dest: 'https://clientbrand.com/offer',
    slugPlaceholder: 'client-drop',
    promoPlaceholder: 'VIP10',
  },
};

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

export function SetupWalkthroughModal({
  open,
  links,
  onClose,
  onComplete,
  onOpenBilling,
  onReload,
  onToast,
}: SetupWalkthroughModalProps) {
  const [step, setStep] = useState(0);
  const [vertical, setVertical] = useState<OnboardingVertical>('stripe');
  const [destUrl, setDestUrl] = useState(VERTICAL_PRESETS.stripe.dest);
  const [destTouched, setDestTouched] = useState(false);
  const [slug, setSlug] = useState('');
  const [promoCode, setPromoCode] = useState('');
  const [creating, setCreating] = useState(false);
  const [createdSlug, setCreatedSlug] = useState<string | null>(null);
  const [needsTrial, setNeedsTrial] = useState(false);

  const [stripeCfg, setStripeCfg] = useState<StripeIntegrationConfig | null>(null);
  const [shopifyCfg, setShopifyCfg] = useState<ShopifyIntegrationConfig | null>(null);
  const [stripeApiKey, setStripeApiKey] = useState('');
  const [shopDomain, setShopDomain] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [syncReceipt, setSyncReceipt] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setNeedsTrial(false);
    setSyncReceipt(null);
    void Promise.all([
      fetchStripeIntegration().then((c) => setStripeCfg(c)).catch(() => null),
      fetchShopifyIntegration()
        .then((c) => {
          setShopifyCfg(c);
          if (c.shopDomain) setShopDomain(c.shopDomain);
        })
        .catch(() => null),
    ]);
  }, [open]);

  if (!open) return null;

  const previewSlug =
    (slug.trim() || createdSlug || links[0]?.key || 'launch-kit')
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-|-$/g, '') || 'launch-kit';

  async function handleCreateQuickLink() {
    if (!destUrl.trim()) return;
    setCreating(true);
    setNeedsTrial(false);
    try {
      const link = await createLink({
        url: destUrl.trim(),
        key: slug.trim() || undefined,
        promoCode: promoCode.trim().toUpperCase() || undefined,
        trackConversion: true,
      });
      setCreatedSlug(link.key);
      await onReload();
      onToast(`Created ${link.key}`);
      setStep(2);
    } catch (err) {
      if ((err as { code?: string })?.code === 'PLAN_UPGRADE_REQUIRED') {
        setNeedsTrial(true);
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not create link');
    } finally {
      setCreating(false);
    }
  }

  async function handleConnectStripe() {
    if (!stripeApiKey.trim()) return;
    setBusy('stripe');
    try {
      const updated = await connectStripeApi({ apiKey: stripeApiKey.trim(), registerWebhook: true });
      setStripeCfg(updated);
      setStripeApiKey('');
      onToast(`Connected Stripe (${updated.accountId})`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not connect Stripe');
    } finally {
      setBusy(null);
    }
  }

  async function handleSync(kind: 'stripe' | 'shopify') {
    setBusy(`sync-${kind}`);
    try {
      if (kind === 'stripe') {
        const res = await syncStripeOrders();
        setSyncReceipt(res.imported > 0 ? `Found ${res.imported} new Stripe sale(s)!` : 'Stripe is connected and up to date.');
      } else {
        const res = await syncShopifyOrders();
        setSyncReceipt(res.imported > 0 ? `Found ${res.imported} new Shopify sale(s)!` : 'Shopify is connected and up to date.');
      }
      await onReload();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Sync failed');
    } finally {
      setBusy(null);
    }
  }

  const origin = window.location.origin;
  const preset = VERTICAL_PRESETS[vertical];
  const scriptTagUrl =
    origin.includes('localhost') || origin.includes('127.0.0.1') ? `${origin}/track.js` : 'https://getbrel.com/track.js';
  const scriptSnippet = `<script defer src="${scriptTagUrl}"></script>`;

  function handleSelectVertical(next: OnboardingVertical) {
    setVertical(next);
    if (!destTouched) {
      setDestUrl(VERTICAL_PRESETS[next].dest);
    }
  }

  async function copySiteScript() {
    try {
      await navigator.clipboard.writeText(scriptSnippet);
      onToast('Copied site script');
    } catch {
      onToast('Could not copy script');
    }
  }

  const shopifyCard = (
    <div className="surface-card-tight" style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ShoppingBag size={16} /> <strong>Shopify</strong>
        </span>
        {shopifyCfg?.accessTokenConfigured && <span className="pill-yes">Connected</span>}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input
          className="input"
          style={{ flex: '1 1 180px', minHeight: 36 }}
          value={shopDomain}
          onChange={(e) => setShopDomain(e.target.value)}
          placeholder="your-store.myshopify.com"
        />
        <a
          className="btn btn-primary btn-sm"
          href={shopDomain.trim() ? getShopifyOAuthStartUrl(shopDomain) : '#'}
          style={{ textDecoration: 'none', pointerEvents: shopDomain.trim() ? 'auto' : 'none', opacity: shopDomain.trim() ? 1 : 0.5 }}
        >
          <ExternalLink size={13} /> Connect
        </a>
      </div>
    </div>
  );

  const stripeCard = (
    <div className="surface-card-tight" style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <CreditCard size={16} /> <strong>Stripe (Read-Only Restricted Key)</strong>
        </span>
        {stripeCfg?.apiKeyConfigured ? (
          <span className="pill-yes">Connected</span>
        ) : (
          <a
            href={STRIPE_RESTRICTED_KEY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-secondary btn-sm"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={13} /> Open Stripe Restricted Key
          </a>
        )}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {STRIPE_READ_PERMISSIONS.map((perm) => (
          <span key={perm} className="pill-neutral mono" style={{ fontSize: 11 }}>
            <Check size={11} /> {perm}
          </span>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input
          className="input mono"
          type="password"
          style={{ flex: '1 1 180px', minHeight: 36 }}
          value={stripeApiKey}
          onChange={(e) => setStripeApiKey(e.target.value)}
          placeholder="Paste your Stripe key (rk_live_... or rk_test_...)"
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy !== null || !stripeApiKey.trim()}
          onClick={() => void handleConnectStripe()}
        >
          {busy === 'stripe' ? 'Connecting...' : 'Connect'}
        </button>
      </div>
      <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-secondary)' }}>
        No credit card needed to connect Stripe and verify your billing events.
      </p>
    </div>
  );

  const stripeFirst = vertical === 'stripe' || vertical === 'creator';

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="walkthrough-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div id="setup-walkthrough-modal" className="modal-sheet">
        <div className="sheet-grabber" aria-hidden="true" />
        <div className="modal-header">
          <div>
            <div className="eyebrow" style={{ marginBottom: 2 }}>2-Minute Setup</div>
            <h2 id="walkthrough-title" className="modal-title">Start Tracking Sales</h2>
          </div>
          <button type="button" className="icon-btn" aria-label="Close modal" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="sheet-body">
          <div className="onboard-steps" role="tablist" aria-label="Onboarding steps">
            {STEPS.map((label, idx) => (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={step === idx}
                className={`onboard-step-pill ${step === idx ? 'active' : idx < step ? 'done' : ''}`}
                onClick={() => setStep(idx)}
              >
                {idx < step && <Check size={14} />}
                <span>{label}</span>
              </button>
            ))}
          </div>

          {step === 0 && (
            <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <div>
                <div className="eyebrow" style={{ marginBottom: 4 }}>Step 1 of 3</div>
                <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 700 }}>
                  Connect Stripe first
                </h3>
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                  Connect a read-only Stripe Restricted Key so Brel can verify invoices, renewals, and refunds. Your key stays encrypted and private.
                </p>
              </div>

              {stripeFirst ? (
                <>
                  {stripeCard}
                  {shopifyCard}
                </>
              ) : (
                <>
                  {shopifyCard}
                  {stripeCard}
                </>
              )}
            </div>
          )}

          {step === 1 && (
            <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <div>
                <div className="eyebrow" style={{ marginBottom: 4 }}>Step 2 of 3</div>
                <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 700 }}>
                  Make your first short link
                </h3>
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                  Paste a Stripe Payment Link, pricing page, or checkout URL you share with partners.
                </p>
              </div>
              <div style={{ display: 'grid', gap: 6 }}>
                <div className="eyebrow">What do you sell with?</div>
                <div className="chip-row" role="group" aria-label="Business type">
                  {(Object.keys(VERTICAL_PRESETS) as OnboardingVertical[]).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className={`chip-btn ${vertical === key ? 'active' : ''}`}
                      onClick={() => handleSelectVertical(key)}
                    >
                      {VERTICAL_PRESETS[key].label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="walkthrough-dest">Where should it go?</label>
                <input
                  id="walkthrough-dest"
                  className="input"
                  value={destUrl}
                  onChange={(e) => {
                    setDestTouched(true);
                    setDestUrl(e.target.value);
                  }}
                />
              </div>
              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="walkthrough-slug">Short link name (optional)</label>
                  <input
                    id="walkthrough-slug"
                    className="input mono"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder={preset.slugPlaceholder}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="walkthrough-promo">Backup promo code (optional)</label>
                  <input
                    id="walkthrough-promo"
                    className="input mono"
                    value={promoCode}
                    onChange={(e) => setPromoCode(e.target.value)}
                    placeholder={preset.promoPlaceholder}
                  />
                </div>
              </div>
              {needsTrial && (
                <div
                  id="walkthrough-trial-callout"
                  style={{
                    background: 'var(--emerald-bg)',
                    border: '1px solid var(--emerald-line)',
                    borderRadius: 'var(--r-md)',
                    padding: 12,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: 13, color: 'var(--ink)' }}>
                    Start your 14-day free trial ($0 today) to activate live links.
                  </span>
                  {onOpenBilling && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={onOpenBilling}>
                      Open Plan &amp; Billing
                    </button>
                  )}
                </div>
              )}
              <div className="sandbox-preview">
                <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  Preview: <strong style={{ color: 'var(--ink)' }}>brel.cc/{previewSlug}</strong>
                </span>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={creating || !destUrl.trim()}
                  onClick={() => void handleCreateQuickLink()}
                >
                  {creating ? 'Creating...' : 'Create & Continue'}
                </button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <div>
                <div className="eyebrow" style={{ marginBottom: 4 }}>Step 3 of 3</div>
                <h3 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 700 }}>
                  You&apos;re live
                </h3>
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                  Share <code>brel.cc/{previewSlug}</code> anywhere. Clicks, trials, and repeat Stripe renewals track automatically (90-day default click window, adjustable up to 1 year in Settings). Payment Links (<code>buy.stripe.com</code>) work with zero code; add the site script for custom Checkout pages.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {((!shopifyCfg?.accessTokenConfigured && stripeCfg?.apiKeyConfigured) || stripeFirst) && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => void copySiteScript()}
                  >
                    Copy website snippet
                  </button>
                )}
                <a
                  href={`https://brel.cc/${encodeURIComponent(previewSlug)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  <ExternalLink size={13} /> Open Test Link
                </a>
              </div>
              <div className="form-2col">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy !== null || !stripeCfg?.apiKeyConfigured}
                  onClick={() => void handleSync('stripe')}
                >
                  <RefreshCw size={15} />
                  {busy === 'sync-stripe' ? 'Checking...' : 'Check Stripe Sales'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={busy !== null || !shopifyCfg?.accessTokenConfigured}
                  onClick={() => void handleSync('shopify')}
                >
                  <RefreshCw size={15} />
                  {busy === 'sync-shopify' ? 'Checking...' : 'Check Shopify Sales'}
                </button>
              </div>

              {syncReceipt && (
                <div style={{ background: 'var(--emerald-bg)', border: '1px solid var(--emerald-line)', borderRadius: 'var(--r-md)', padding: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
                  <CheckCircle2 size={17} style={{ color: 'var(--emerald-ink)', flexShrink: 0 }} />
                  <span style={{ fontSize: 13 }}>{syncReceipt}</span>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="sheet-footer">
          <button type="button" className="btn btn-ghost btn-sm" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
            Back
          </button>
          {step < 2 ? (
            <button id="walkthrough-next-btn" type="button" className="btn btn-primary" onClick={() => setStep((s) => Math.min(2, s + 1))}>
              {step === 0 ? 'Next: Make a Link' : 'Next: Check Sales'}
            </button>
          ) : (
            <button id="walkthrough-finish-btn" type="button" className="btn btn-primary" onClick={onComplete}>
              <Check size={16} /> Go to Overview
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
