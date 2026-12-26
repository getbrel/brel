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
          const trialLabel = res.status === 'trialing' ? ' trial' : '';
          onToast(res.plan === 'studio' ? `Welcome to Brel Studio${trialLabel}!` : `Welcome to Brel Pro${trialLabel}!`);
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
  const isTrialing = billing?.status === 'trialing';
  const hasHadSub = Boolean(billing?.stripeSubscriptionId);
  const proPrice = interval === 'yearly' ? '$24' : '$29';
  const proStandardPrice = interval === 'yearly' ? '$39' : '$49';
  const proPeriod = interval === 'yearly' ? '/ mo forever ($288/yr, standard $39/mo)' : '/ mo forever (standard $49/mo)';
  const studioPrice = interval === 'yearly' ? '$65' : '$79';
  const studioStandardPrice = interval === 'yearly' ? '$79' : '$99';
  const studioPeriod = interval === 'yearly' ? '/ mo billed yearly ($780/yr)' : '/ mo billed monthly';

  async function handleCheckout(plan: 'pro' | 'studio') {
    setBusy(plan);
    try {
      const res = await startBillingCheckout(interval, plan);
      window.location.assign(res.checkoutUrl);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it is you before opening checkout.', () => handleCheckout(plan));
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
        onRequireStepUp('Confirm it is you before opening your billing portal.', handlePortal);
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
            Both plans start with a 14 day free trial ($0 today). Cancel in one click anytime before day 14.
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
            Yearly · Save 17%
          </button>
        </div>
      </div>

      {activePlan === 'free' && (
        <div
          className="surface-card"
          style={{
            marginBottom: 18,
            borderColor: 'var(--emerald-line)',
            background: 'var(--emerald-bg)',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ fontSize: 14, color: 'var(--ink)' }}>
            <strong>Start your 14-day free trial ($0 today)</strong> to activate live Stripe partner links, custom brand
            domains, and payout exports. Founding 25 lock-in holds Pro at $24/mo forever ($288/yr).
          </div>
          <span className="pill-neutral" id="billing-plan-badge">No active trial</span>
        </div>
      )}

      <div className="pricing-grid-2" style={{ marginBottom: 18 }}>
        {/* Pro Tier */}
        <div
          className="surface-card"
          style={{
            borderColor: 'var(--emerald)',
            borderWidth: 2,
            display: 'flex',
            flexDirection: 'column',
            gap: 14,
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 15 }}>Pro</strong>
            <span
              className={activePlan === 'pro' ? 'pill-yes' : 'pill-neutral'}
              id={activePlan === 'pro' ? 'billing-plan-badge' : undefined}
            >
              {activePlan === 'pro'
                ? isTrialing
                  ? 'Trial active'
                  : `Active · ${billing?.interval ?? interval}`
                : 'Founding 25 Lock-In'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <span className="serif tabular" style={{ fontSize: 44, lineHeight: 1 }}>
              {proPrice}
            </span>
            <s className="mono tabular" style={{ fontSize: 15, color: 'var(--ink-muted)' }}>
              {proStandardPrice}
            </s>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              {proPeriod}
            </span>
          </div>
          <div style={{ display: 'grid', gap: 8, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span><strong>{hasHadSub ? 'Locked forever for the first 25 customers' : '14-day free trial ($0 today) · locked forever for first 25'}</strong></span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span>25,000 included clicks/mo · unlimited affiliates &amp; revenue</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span><strong>1 custom brand domain</strong> ({domainCount}/1 used · automatic HTTPS)</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span>Stripe Checkout, Payment Links, $0 trials &amp; recurring renewals</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span>Hijack Guard holds, pro-rata refund &amp; dispute clawbacks</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span>Live partner portals + Wise, PayPal, ACH &amp; 2026 1099-NEC CSVs ({agentKeyCount} agent keys)</span>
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
                  ? 'Billing setup pending'
                  : hasHadSub
                    ? `Start Pro (${proPrice}/mo)`
                    : 'Start 14 day free trial ($0 today)'}
            </button>
          )}
        </div>

        {/* Studio Tier */}
        <div className="surface-card" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 15 }}>Studio</strong>
            <span
              className={activePlan === 'studio' ? 'pill-yes' : 'pill-neutral'}
              id={activePlan === 'studio' ? 'billing-plan-badge' : undefined}
            >
              {activePlan === 'studio'
                ? isTrialing
                  ? 'Trial active'
                  : `Active · ${billing?.interval ?? interval}`
                : 'Ads & High Volume'}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
            <span className="serif tabular" style={{ fontSize: 44, lineHeight: 1 }}>
              {studioPrice}
            </span>
            <s className="mono tabular" style={{ fontSize: 15, color: 'var(--ink-muted)' }}>
              {studioStandardPrice}
            </s>
            <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>
              {studioPeriod}
            </span>
          </div>
          <div style={{ display: 'grid', gap: 8, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span>250,000 included clicks/mo (never pauses during spikes)</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span><strong>Up to 5 custom brand domains</strong> ({domainCount}/5 used)</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span>Everything in Pro with unlimited affiliates &amp; revenue</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span>Server-side Meta Conversions API for Stripe purchases</span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
              <Check size={14} style={{ color: 'var(--emerald)', flexShrink: 0, marginTop: 3 }} />
              <span>Refund-adjusted Google Ads offline CSV + priority founder support</span>
            </div>
          </div>

          {activePlan === 'studio' ? (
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
                  ? 'Billing setup pending'
                  : hasHadSub
                    ? `Start Studio (${studioPrice}/mo)`
                    : 'Start 14 day free trial ($0 today)'}
            </button>
          )}
        </div>
      </div>

      <div
        className="surface-card-tight"
        style={{
          marginTop: 16,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ fontSize: 13.5, color: 'var(--ink-secondary)', maxWidth: 680 }}>
          <strong style={{ color: 'var(--ink)' }}>Tracking never stops during a viral spike.</strong>{' '}
          Your links keep redirecting and every order still counts. We only reach out to step up if you stay above your
          included volume across two billing cycles. Need 1M+ clicks/mo or more custom domains?
        </div>
        <a
          href="mailto:support@getbrel.com?subject=Brel%20Scale%20Plan"
          className="btn btn-secondary btn-sm"
        >
          Ask about Scale
        </a>
      </div>
    </div>
  );
}
