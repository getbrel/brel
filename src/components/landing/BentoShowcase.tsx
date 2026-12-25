import { useMemo, useState, type MouseEvent } from 'react';
import { Check } from 'lucide-react';

function fmtUsd(n: number): string {
  return '$' + Math.round(n).toLocaleString('en-US');
}

function handleCardSpotlight(e: MouseEvent<HTMLElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  e.currentTarget.style.setProperty('--mx', `${e.clientX - rect.left}px`);
  e.currentTarget.style.setProperty('--my', `${e.clientY - rect.top}px`);
}

const REFUND_TIMELINE = [
  { day: 'Day 1 · Order #8504 ($100 net)', status: '$15.00 pending', tone: 'muted' as const },
  { day: 'Day 6 · Partial refund (-$40)', status: 'Adjusted to $9.00', tone: 'warn' as const },
  { day: 'Day 14 · Return window clears', status: '$9.00 ready to pay', tone: 'mint' as const },
];

const SETUP_ROWS = [
  { label: 'Shopify & Stripe order sync', badge: 'Included in Pro', tone: 'mint' as const },
  { label: 'Discount codes & creator links', badge: 'Included in Pro', tone: 'mint' as const },
  { label: 'Meta CAPI & Google Ads CSV', badge: 'Studio plan', tone: 'muted' as const },
];

const TAX_PREP_ROWS = [
  { name: 'Maya Lin', meta: 'US · $3,420 YTD', badge: '1099-NEC', tone: 'mint' as const },
  { name: 'Devon Brooks', meta: 'US · $1,640 YTD', badge: 'Under $2k', tone: 'muted' as const },
  { name: 'Sora Takahashi', meta: 'JP · Non-US', badge: 'Non-US', tone: 'muted' as const },
];

export function BentoShowcase() {
  const [platform, setPlatform] = useState<'shopify' | 'stripe'>('shopify');
  const [payouts, setPayouts] = useState(3000);
  const [includeLeaks, setIncludeLeaks] = useState(true);

  const calc = useMemo(() => {
    const brelAnnual = 288;
    const annualLeaks = includeLeaks ? payouts * 0.05 * 12 : 0;

    const dubPlanMo = payouts <= 2500 ? 90 : payouts <= 15000 ? 300 : 500;
    const dubFeePct = payouts > 15000 ? 3 : 5;
    const dubAnnual = (dubPlanMo + payouts * (dubFeePct / 100)) * 12;

    const collabsAnnual = payouts * 0.029 * 12;

    const rows: Array<{ name: string; val: number; tone: 'brel' | 'amber' | 'danger' }> = [
      { name: 'Brel Pro ($24/mo yr · $0 Brel fee)', val: brelAnnual, tone: 'brel' },
    ];

    if (includeLeaks) {
      rows.push({
        name: 'Est. leaked codes & missed refunds (5%)',
        val: annualLeaks,
        tone: 'amber',
      });
    }

    if (platform === 'shopify') {
      rows.push({ name: 'Shopify Collabs (2.9% payout fee)', val: collabsAnnual, tone: 'amber' });
      rows.push({ name: `Dub Partners (plan + ${dubFeePct}% payout fee)`, val: dubAnnual, tone: 'danger' });
    } else {
      const rewardfulAnnual = (payouts <= 5000 ? 49 : payouts <= 15000 ? 99 : 149) * 12;
      rows.push({ name: 'Rewardful (plan only, manual CSV)', val: rewardfulAnnual, tone: 'amber' });
      rows.push({ name: `Dub Partners (plan + ${dubFeePct}% payout fee)`, val: dubAnnual, tone: 'danger' });
    }

    const maxVal = Math.max(...rows.map((r) => r.val), 1000);
    const savingsLabel =
      platform === 'shopify'
        ? includeLeaks
          ? 'Est. annual savings (Collabs 2.9% + 5% leaks)'
          : 'Annual fee savings vs. Shopify Collabs (2.9%)'
        : includeLeaks
          ? `Est. annual savings (Dub ${dubFeePct}% + 5% leaks)`
          : `Annual fee savings vs. Dub Partners (${dubFeePct}% fee)`;
    const savingsVal =
      platform === 'shopify'
        ? Math.max(0, collabsAnnual + annualLeaks - brelAnnual)
        : Math.max(0, dubAnnual + annualLeaks - brelAnnual);

    return { rows, maxVal, savingsLabel, savingsVal };
  }, [payouts, platform, includeLeaks]);

  return (
    <section id="calculator" className="lp-obsidian-band">
      <div className="lp-obsidian-glow" aria-hidden="true" />
      <div className="lp-container">
        <div className="lp-section-head lp-dark-head" data-reveal>
          <span className="lp-eyebrow lp-eyebrow-dark">Built for small brands</span>
          <h2 className="lp-h2 lp-h2-dark">See what Brel saves every month.</h2>
          <p className="lp-sub lp-sub-dark">
            Stop overpaying on leaked codes, refunded orders, and percentage payout cuts.
          </p>
        </div>

        <div className="lp-bento-grid">
          {/* Card A: Small-Brand Payout & Leak Calculator (7 cols) */}
          <article className="lp-bento-card lp-span-7" onMouseMove={handleCardSpotlight} data-reveal>
            <div className="lp-bento-head">
              <div>
                <span className="lp-card-kicker">Savings calculator</span>
                <h3>Flat software beats payout fees</h3>
              </div>
              <div className="lp-dark-toggle" role="tablist" aria-label="Store platform">
                <button
                  id="calc-tab-shopify"
                  type="button"
                  role="tab"
                  aria-selected={platform === 'shopify'}
                  className={platform === 'shopify' ? 'active' : ''}
                  onClick={() => setPlatform('shopify')}
                >
                  Shopify
                </button>
                <button
                  id="calc-tab-stripe"
                  type="button"
                  role="tab"
                  aria-selected={platform === 'stripe'}
                  className={platform === 'stripe' ? 'active' : ''}
                  onClick={() => setPlatform('stripe')}
                >
                  Stripe &amp; SaaS
                </button>
              </div>
            </div>

            <div className="lp-calc-hero">
              <div>
                <span className="lp-calc-label">{calc.savingsLabel}</span>
                <div id="calc-savings-val" className="lp-calc-big">
                  {fmtUsd(calc.savingsVal)} <span className="lp-calc-unit">/ yr</span>
                </div>
              </div>
              <span className="lp-mint-pill mono">At {fmtUsd(payouts)}/mo payouts</span>
            </div>

            <div className="lp-slider-box">
              <div className="lp-slider-top">
                <label htmlFor="lp-payout-slider">Monthly creator payouts</label>
                <strong className="mono">{fmtUsd(payouts)}/mo</strong>
              </div>
              <input
                id="lp-payout-slider"
                className="lp-range"
                type="range"
                min={1000}
                max={20000}
                step={500}
                value={payouts}
                onChange={(e) => setPayouts(Number(e.target.value))}
              />
              <div className="lp-slider-marks mono">
                <span>$1k</span>
                <span>$10k</span>
                <span>$20k/mo</span>
              </div>
            </div>

            <label className="lp-calc-check" htmlFor="calc-include-leaks">
              <input
                id="calc-include-leaks"
                type="checkbox"
                checked={includeLeaks}
                onChange={(e) => setIncludeLeaks(e.target.checked)}
              />
              <span>Include est. 5% leaked codes &amp; missed refunds</span>
            </label>

            <div className="lp-bars">
              {calc.rows.map((r) => {
                const pct = Math.max(4, Math.round((r.val / calc.maxVal) * 100));
                return (
                  <div key={r.name} className="lp-bar-item">
                    <div className="lp-bar-meta">
                      <span className={r.tone === 'brel' ? 'lp-bar-brel-label' : ''}>{r.name}</span>
                      <strong className={`mono ${r.tone === 'brel' ? 'lp-bar-brel-val' : ''}`}>{fmtUsd(r.val)}/yr</strong>
                    </div>
                    <div className="lp-bar-track">
                      <div className={`lp-bar-fill ${r.tone}`} style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>

            <p className="lp-bento-note">
              0% Brel payout fee. Standard Wise, PayPal, or bank transfer fees still apply.
            </p>
          </article>

          {/* Card B: Refund Protection Timeline (5 cols) */}
          <article className="lp-bento-card lp-span-5" onMouseMove={handleCardSpotlight} data-reveal>
            <div>
              <span className="lp-card-kicker">Refund protection</span>
              <h3>Automatic refund holds before payday</h3>
              <p className="lp-bento-p">
                Commissions stay pending during your return window and adjust automatically if an order is partially or fully refunded.
              </p>
            </div>

            <div className="lp-timeline" aria-label="Sample refund protection timeline">
              {REFUND_TIMELINE.map((step, idx) => (
                <div key={step.day} className="lp-timeline-step">
                  <span className={`lp-timeline-dot ${step.tone}`} aria-hidden="true">
                    {idx === 2 ? <Check size={11} /> : null}
                  </span>
                  <div className="lp-timeline-copy">
                    <strong>{step.day}</strong>
                    <span className={`mono lp-tl-status ${step.tone}`}>{step.status}</span>
                  </div>
                </div>
              ))}
            </div>

            <div className="lp-sync-log" aria-label="Refund rule summary">
              <div className="lp-sync-log-row mono">
                <span><Check size={12} /> Included in Pro</span>
                <strong>Pro-rata adjustment</strong>
              </div>
              <div className="lp-sync-log-row muted mono">
                <span>Default return window</span>
                <span>14 days (editable)</span>
              </div>
            </div>
          </article>

          {/* Card C: Zero-Edit Store Setup (5 cols) */}
          <article className="lp-bento-card lp-span-5" onMouseMove={handleCardSpotlight} data-reveal>
            <div>
              <span className="lp-card-kicker">Store setup</span>
              <h3>Zero theme edits. Never touches checkout.</h3>
              <p className="lp-bento-p">
                Connect your store with read-only order syncing. Your existing checkout, discounts, and ad pixels keep running untouched.
              </p>
            </div>

            <div className="lp-setup-list">
              {SETUP_ROWS.map((row) => (
                <div key={row.label} className="lp-setup-row">
                  <span>{row.label}</span>
                  <span className={row.tone === 'mint' ? 'lp-mint-pill mono' : 'lp-ghost-pill mono'}>
                    {row.badge}
                  </span>
                </div>
              ))}
            </div>

            <div className="lp-sync-log" aria-label="Setup details">
              <div className="lp-sync-log-row muted mono">
                <span>Theme files edited</span>
                <span>None</span>
              </div>
              <div className="lp-sync-log-row muted mono">
                <span>Checkout script bloat</span>
                <span>None</span>
              </div>
            </div>
          </article>

          {/* Card D: Creator Portals & 1099-NEC Tax Prep (7 cols) */}
          <article className="lp-bento-card lp-span-7" onMouseMove={handleCardSpotlight} data-reveal>
            <div>
              <span className="lp-card-kicker">Creator portals &amp; 1099s</span>
              <h3>Stop answering &quot;how many sales did I get?&quot; DMs.</h3>
              <p className="lp-bento-p">
                Give every creator a live link showing their orders, return-window balance, and cleared payouts. Export 1099-NEC totals at year end.
              </p>
            </div>

            <div className="lp-ops-split">
              <div className="lp-portal-mock">
                <div className="lp-portal-bar mono">
                  <span>getbrel.com/p/maya</span>
                  <span className="lp-zero-pii">Creator view</span>
                </div>
                <div className="lp-portal-amt mono">$920.00</div>
                <div className="lp-portal-sub">$210.00 in 14-day return hold</div>
                <div className="lp-portal-rows">
                  <div><span>Code</span><strong className="mono">MAYA15</strong></div>
                  <div><span>Orders</span><strong className="mono">64</strong></div>
                  <div><span>Status</span><strong className="mono lp-status-active">Active</strong></div>
                </div>
              </div>

              <div className="lp-tax-mock">
                <div className="lp-portal-bar mono">
                  <span>2026 Tax Prep</span>
                  <span className="lp-tax-rule">2026 IRS $2,000 rule</span>
                </div>
                <div className="lp-tax-rows">
                  {TAX_PREP_ROWS.map((row) => (
                    <div key={row.name} className="lp-tax-row">
                      <div>
                        <strong>{row.name}</strong>
                        <small className="mono">{row.meta}</small>
                      </div>
                      <span className={row.tone === 'mint' ? 'lp-mint-pill mono' : 'lp-ghost-pill mono'}>
                        {row.badge}
                      </span>
                    </div>
                  ))}
                </div>
                <div className="lp-tax-foot mono">Exports 1099-NEC summary CSV for your accountant or tax tool.</div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
