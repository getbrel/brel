import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink } from 'lucide-react';
import {
  confirmBillingSession,
  fetchBillingStatus,
  openBillingPortal,
  startBillingCheckout,
  type BillingStatusResponse,
} from '../api.js';

interface BillingViewProps {
  linkCount: number;
  domainCount: number;
  agentKeyCount: number;
  onRequireStepUp?: (reason: string, onComplete?: () => void | Promise<void>) => void;
  onBillingUpdated?: (status: BillingStatusResponse) => void;
  onToast: (msg: string) => void;
}

export function BillingView({
  linkCount,
  domainCount,
  agentKeyCount,
  onRequireStepUp,
  onBillingUpdated,
  onToast,
}: BillingViewProps) {
  const [interval, setInterval] = useState<'monthly' | 'yearly'>('yearly');
  const [billing, setBilling] = useState<BillingStatusResponse | null>(null);
  const [busy, setBusy] = useState<'pro' | 'studio' | 'portal' | null>(null);

  const loadBilling = useCallback(async () => {
    try {
      const status = await fetchBillingStatus();
      setBilling(status);
      setInterval(status.interval);
      onBillingUpdated?.(status);
    } catch {}
  }, [onBillingUpdated]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const billingResult = params.get('billing');
    const sessionId = params.get('session_id');
    if (billingResult === 'success' && sessionId) {
      confirmBillingSession(sessionId)
        .then((res) => {
          setBilling(res);
          onBillingUpdated?.(res);
          onToast(res.plan === 'studio' ? 'Welcome to Brel Studio!' : 'Welcome to Brel Pro!');
          window.history.replaceState({}, '', '/');
        })
        .catch((err) => {
          onToast(err instanceof Error ? err.message : 'Could not verify Checkout session');
          void loadBilling();
        });
    } else {
      void loadBilling();
    }
  }, [loadBilling, onBillingUpdated, onToast]);

  const activePlan = billing?.plan ?? 'free';
  const proPrice = interval === 'yearly' ? '$19' : '$24';
  const proDue = interval === 'yearly' ? '$228 / yr' : '$24 / mo';
  const studioPrice = interval === 'yearly' ? '$49' : '$59';
  const studioDue = interval === 'yearly' ? '$588 / yr' : '$59 / mo';

  async function handleCheckout(plan: 'pro' | 'studio') {
    setBusy(plan);
    try {
      const res = await startBillingCheckout(interval, plan);
      window.location.assign(res.checkoutUrl);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it’s you before opening checkout.', () => handleCheckout(plan));
        setBusy(null);
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not open checkout');
      setBusy(null);
    }
  }

  async function handlePortal() {
    setBusy('portal');
    try {
      const res = await openBillingPortal();
      window.location.assign(res.portalUrl);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it’s you before opening your billing portal.', handlePortal);
        setBusy(null);
        return;
      }
      onToast(err instanceof Error ? err.message : 'Could not open billing portal');
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="eyebrow">Simple pricing</div>
          <h1 className="page-title">Plan &amp; Billing</h1>
          <p className="page-subtitle">
            Full Shopify &amp; Stripe sales attribution at $19/mo — not $90/mo. Cancel in one click.
          </p>
        </div>
        <div className="segmented" role="group" aria-label="Billing interval">
          <button
            type="button"
            className={`seg-btn ${interval === 'monthly' ? 'active' : ''}`}
            onClick={() => setInterval('monthly')}
          >
            Monthly
          </button>
          <button
            type="button"
            className={`seg-btn ${interval === 'yearly' ? 'active' : ''}`}
            onClick={() => setInterval('yearly')}
          >
            Yearly · Save up to 21%
          </button>
        </div>
      </div>

      <div className="pricing-grid-3" style={{ marginBottom: 18 }}>
        {/* Free Tier */}
        <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <strong style={{ fontSize: 14 }}>Free</strong>
            {activePlan === 'free' && <span className="pill-neutral" id="billing-plan-badge">Current plan</span>}
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span className="serif tabular" style={{ fontSize: 44, lineHeight: 1 }}>
              $0
            </span>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              forever
            </span>
          </div>
          <div style={{ display: 'grid', gap: 8, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--ink)', flexShrink: 0, marginTop: 3 }} />
              <span>25 active links/mo on <code className="mono">brel.cc</code> ({linkCount}/25 used)</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--ink)', flexShrink: 0, marginTop: 3 }} />
              <span>1,000 tracked clicks/mo &amp; 30-day history</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span><strong>7-day live Shopify &amp; Stripe Revenue Preview</strong></span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--ink)', flexShrink: 0, marginTop: 3 }} />
              <span>Basic QR codes &amp; Verified by Brel sponsor report</span>
            </div>
          </div>
          <div style={{ marginTop: 'auto' }}>
            <span className="pill-neutral">{activePlan === 'free' ? 'Active' : 'Included'}</span>
          </div>
        </div>

        {/* Pro Tier */}
        <div
          className="surface-card"
          style={{
            borderColor: 'var(--ink)',
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>Pro</strong>
            <span className={activePlan === 'pro' ? 'pill-yes' : 'pill-neutral'} id={activePlan === 'pro' ? 'billing-plan-badge' : undefined}>
              {activePlan === 'pro' ? `Active · ${billing?.interval ?? interval}` : 'Most popular'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span className="serif tabular" style={{ fontSize: 44, lineHeight: 1 }}>
              {proPrice}
            </span>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              / month
            </span>
          </div>
          <div style={{ display: 'grid', gap: 8, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span>Unlimited links &amp; 50,000 tracked clicks/mo</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span><strong>3 managed brand domains</strong> ({domainCount}/3 used · auto-SSL + Safari recovery)</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span>Full 90-day Shopify &amp; Stripe sales (taxes, refunds &amp; renewals handled)</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span>Branded QR Studio, A/B tests ($/click) &amp; white-label sponsor reports</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span>Claude &amp; ChatGPT Copilot ({agentKeyCount} active)</span>
            </div>
          </div>

          {activePlan === 'pro' ? (
            <button
              id="billing-portal-btn"
              type="button"
              className="btn btn-secondary btn-full"
              style={{ marginTop: 'auto' }}
              disabled={busy !== null}
              onClick={() => void handlePortal()}
            >
              <ExternalLink size={15} />
              {busy === 'portal' ? 'Opening billing portal…' : 'Manage Plan & Invoices'}
            </button>
          ) : (
            <button
              id="billing-upgrade-btn"
              type="button"
              className="btn btn-primary btn-full"
              style={{ marginTop: 'auto' }}
              disabled={busy !== null || billing?.billingConfigured === false}
              onClick={() => void handleCheckout('pro')}
            >
              <ExternalLink size={15} />
              {busy === 'pro'
                ? 'Opening checkout…'
                : billing?.billingConfigured === false
                  ? 'Upgrades coming soon'
                  : `Start Pro (${proDue})`}
            </button>
          )}
        </div>

        {/* Studio Tier */}
        <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>Studio</strong>
            <span className={activePlan === 'studio' ? 'pill-yes' : 'pill-neutral'} id={activePlan === 'studio' ? 'billing-plan-badge' : undefined}>
              {activePlan === 'studio' ? `Active · ${billing?.interval ?? interval}` : 'Teams & Agencies'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
            <span className="serif tabular" style={{ fontSize: 44, lineHeight: 1 }}>
              {studioPrice}
            </span>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              / month
            </span>
          </div>
          <div style={{ display: 'grid', gap: 8, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span>Everything in Pro + 500,000 clicks/mo</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span><strong>15 managed brand domains</strong> ({domainCount}/15 used)</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span>Up to 5 team seats &amp; unlimited history</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 3 }} />
              <span>CSV &amp; webhook exports + priority onboarding</span>
            </div>
          </div>

          {activePlan === 'studio' ? (
            <button
              type="button"
              className="btn btn-secondary btn-full"
              style={{ marginTop: 'auto' }}
              disabled={busy !== null}
              onClick={() => void handlePortal()}
            >
              <ExternalLink size={15} />
              {busy === 'portal' ? 'Opening billing portal…' : 'Manage Plan & Invoices'}
            </button>
          ) : (
            <button
              id="billing-upgrade-studio-btn"
              type="button"
              className="btn btn-secondary btn-full"
              style={{ marginTop: 'auto' }}
              disabled={busy !== null || billing?.billingConfigured === false}
              onClick={() => void handleCheckout('studio')}
            >
              <ExternalLink size={15} />
              {busy === 'studio'
                ? 'Opening checkout…'
                : billing?.billingConfigured === false
                  ? 'Upgrades coming soon'
                  : `Start Studio (${studioDue})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
