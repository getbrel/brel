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
  { day: 'Day 1 · $0 Free Trial (customer.created)', status: 'Lead tied to Maya Chen ($0.00 due)', tone: 'muted' as const },
  { day: 'Day 15 · Paid Invoice ($99 net, $7.92 tax)', status: '+$19.80 pending (30-day hold)', tone: 'mint' as const },
  { day: 'Day 22 · Partial refund (-$33.00)', status: 'Adjusted to $13.20 (-$6.60)', tone: 'warn' as const },
];

const SETUP_ROWS = [
  { label: 'Stripe Payment Links (buy.stripe.com)', badge: 'Zero code', tone: 'mint' as const },
  { label: 'Stripe Checkout & invoice.paid renewals', badge: 'Included in Pro', tone: 'mint' as const },
  { label: 'Meta CAPI & Google Ads offline CSV', badge: 'Studio plan', tone: 'muted' as const },
];

const TAX_PREP_ROWS = [
  { name: 'Maya Chen', meta: 'US · $3,840 YTD', badge: '1099-NEC', tone: 'mint' as const },
  { name: 'DevWeekly LLC', meta: 'US · $1,420 YTD', badge: 'Under $2k', tone: 'muted' as const },
  { name: 'Koji Sato', meta: 'JP · Non-US', badge: 'Non-US', tone: 'muted' as const },
];

const RATE_OPTIONS = [0.15, 0.2, 0.3] as const;

export function BentoShowcase() {
  const [rate, setRate] = useState<number>(0.2);
  const [revenue, setRevenue] = useState(14000);

  const calc = useMemo(() => {
    const payouts = Math.round(revenue * rate);
    const brelAnnual = 288;
    const brelStandardAnnual = 468;

    const rewardfulMo = revenue <= 7500 ? 49 : revenue <= 15000 ? 99 : 149;
    const rewardfulAnnual = rewardfulMo * 12;

    const toltSub = revenue <= 10000 ? 69 : revenue <= 20000 ? 99 : 199;
    const toltAnnual = (toltSub + Math.round(payouts * 0.02)) * 12;

    const dubSub = payouts <= 2500 ? 90 : 300;
    const dubFeePct = payouts > 15000 ? 3 : 5;
    const dubAnnual = (dubSub + Math.round(payouts * (dubFeePct / 100))) * 12;

    const rows: Array<{ name: string; val: number; tone: 'brel' | 'amber' | 'danger' }> = [
      { name: 'Brel Founding Pro ($24/mo yr · no cap · $0 fee)', val: brelAnnual, tone: 'brel' },
      { name: 'Brel Standard Pro ($39/mo yr · after first 25)', val: brelStandardAnnual, tone: 'brel' },
      { name: `Rewardful ($${rewardfulMo}/mo${revenue > 30000 ? '+' : ''} cap tier)`, val: rewardfulAnnual, tone: 'amber' },
      { name: `Tolt ($${toltSub}/mo + 2% payout fee)`, val: toltAnnual, tone: 'amber' },
      { name: `Dub Partners ($${dubSub}/mo + ${dubFeePct}% fee)`, val: dubAnnual, tone: 'danger' },
    ];

    const maxVal = Math.max(...rows.map((r) => r.val), 1000);
    const savingsVal = Math.max(0, toltAnnual - brelAnnual);

    return { payouts, rows, maxVal, savingsVal };
  }, [revenue, rate]);

  return (
    <section id="calculator" className="lp-obsidian-band">
      <div className="lp-obsidian-glow" aria-hidden="true" />
      <div className="lp-container">
        <div className="lp-section-head lp-dark-head" data-reveal>
          <span className="lp-eyebrow lp-eyebrow-dark">Built for Stripe billing</span>
          <h2 className="lp-h2 lp-h2-dark">Everything Stripe left out of partner tracking.</h2>
          <p className="lp-sub lp-sub-dark">
            Flat pricing with no revenue caps, automatic renewal and refund clawbacks, and 0%-fee payout CSVs.
          </p>
        </div>

        <div className="lp-bento-grid">
          {/* Card A: Interactive Stripe Affiliate Calculator (7 cols) */}
          <article className="lp-bento-card lp-span-7" onMouseMove={handleCardSpotlight} data-reveal>
            <div className="lp-bento-head">
              <div>
                <span className="lp-card-kicker">No revenue caps · 0% payout fee</span>
                <h3>See what revenue caps and payout fees cost</h3>
              </div>
              <div className="lp-dark-toggle" role="tablist" aria-label="Commission rate">
                {RATE_OPTIONS.map((opt) => {
                  const pct = Math.round(opt * 100);
                  return (
                    <button
                      key={pct}
                      id={`calc-rate-${pct}`}
                      type="button"
                      role="tab"
                      aria-selected={rate === opt}
                      className={rate === opt ? 'active' : ''}
                      onClick={() => setRate(opt)}
                    >
                      {pct}%
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="lp-calc-hero">
              <div>
                <span className="lp-calc-label">Annual savings vs. Tolt (plan + 2% fee)</span>
                <div id="calc-savings-val" className="lp-calc-big">
                  {fmtUsd(calc.savingsVal)} <span className="lp-calc-unit">/ yr</span>
                </div>
              </div>
              <span className="lp-mint-pill mono">At {fmtUsd(calc.payouts)}/mo payouts ({Math.round(rate * 100)}%)</span>
            </div>

            <div className="lp-slider-box">
              <div className="lp-slider-top">
                <label htmlFor="lp-payout-slider">Monthly affiliate-driven Stripe revenue</label>
                <strong className="mono">{fmtUsd(revenue)}/mo</strong>
              </div>
              <input
                id="lp-payout-slider"
                className="lp-range"
                type="range"
                min={2000}
                max={40000}
                step={1000}
                value={revenue}
                onChange={(e) => setRevenue(Number(e.target.value))}
              />
              <div className="lp-slider-marks mono">
                <span>$2k</span>
                <span>$20k</span>
                <span>$40k/mo</span>
              </div>
            </div>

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
              Based on public 2026 pricing. Dub&apos;s 5% and Tolt&apos;s 2% include automated global payouts; Brel exports ready-to-upload CSVs for your own Wise, PayPal, or bank ACH account ($0 Brel fee; standard rail fees apply).
            </p>
          </article>

          {/* Card B: Recurring & Clawbacks (5 cols) */}
          <article className="lp-bento-card lp-span-5" onMouseMove={handleCardSpotlight} data-reveal>
            <div>
              <span className="lp-card-kicker">Recurring &amp; clawbacks</span>
              <h3>Tracks the trial. Pays on renewal. Claws back refunds.</h3>
              <p className="lp-bento-p">
                Commissions stay pending during your refund window. Partial refunds, full refunds, and Stripe disputes adjust automatically.
              </p>
            </div>

            <div className="lp-timeline" aria-label="Sample Stripe renewal and refund timeline">
              {REFUND_TIMELINE.map((step, idx) => (
                <div key={step.day} className="lp-timeline-step">
                  <span className={`lp-timeline-dot ${step.tone}`} aria-hidden="true">
                    {idx === 1 ? <Check size={11} /> : null}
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
                <strong>Pro-rata refunds &amp; disputes</strong>
              </div>
              <div className="lp-sync-log-row muted mono">
                <span>Default hold window</span>
                <span>30 days (editable)</span>
              </div>
            </div>
          </article>

          {/* Card C: Two-Minute Stripe Setup (5 cols) */}
          <article className="lp-bento-card lp-span-5" onMouseMove={handleCardSpotlight} data-reveal>
            <div>
              <span className="lp-card-kicker">Two-minute Stripe setup</span>
              <h3>Keep your checkout. Add attribution in minutes.</h3>
              <p className="lp-bento-p">
                Connect a Stripe Restricted Key and one lightweight script. No checkout rewrites required.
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
                <span>Checkout rewrites required</span>
                <span>None</span>
              </div>
              <div className="lp-sync-log-row muted mono">
                <span>Read-only Stripe key</span>
                <span>5 read permissions</span>
              </div>
            </div>
          </article>

          {/* Card D: Partner Portals & 2026 1099-NEC Tax Prep (7 cols) */}
          <article className="lp-bento-card lp-span-7" onMouseMove={handleCardSpotlight} data-reveal>
            <div>
              <span className="lp-card-kicker">Portals &amp; tax prep</span>
              <h3>Live partner portals. Ready for the 2026 $2,000 tax rule.</h3>
              <p className="lp-bento-p">
                Give every partner a read-only balance link with zero customer PII exposed, and pull a year-end 1099-NEC CSV in one click.
              </p>
            </div>

            <div className="lp-ops-split">
              <div className="lp-portal-mock">
                <div className="lp-portal-bar mono">
                  <span>getbrel.com/p/maya</span>
                  <span className="lp-zero-pii">Partner view</span>
                </div>
                <div className="lp-portal-amt mono">$984.00</div>
                <div className="lp-portal-sub">$138.60 in 30-day refund hold</div>
                <div className="lp-portal-rows">
                  <div><span>Code</span><strong className="mono">MAYA20</strong></div>
                  <div><span>Paid</span><strong className="mono">42</strong></div>
                  <div><span>Status</span><strong className="mono lp-status-active">Active</strong></div>
                </div>
                <div className="lp-portal-foot mono">Tracked with Brel</div>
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
