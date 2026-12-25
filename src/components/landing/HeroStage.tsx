import { useState } from 'react';
import { CheckCircle2, ShieldAlert, ShieldCheck, Wallet } from 'lucide-react';

type StageView = 'channels' | 'hijack' | 'payouts';

const CHANNEL_ROWS = [
  { name: 'Meta Ads', tag: 'Meta Paid', clicks: '4,120', orders: '148 orders', net: '$16,240', accent: '#10B981' },
  { name: 'Maya Lin', tag: 'Code MAYA15', clicks: '980', orders: '64 orders', net: '$6,820', accent: '#34D399' },
  { name: 'Google Search', tag: 'Google Paid', clicks: '1,640', orders: '52 orders', net: '$5,480', accent: '#0F5132' },
  { name: 'Devon Brooks', tag: 'Creator Link', clicks: '540', orders: '28 orders', net: '$2,940', accent: '#6EE7B7' },
];

const HIJACK_ROWS = [
  { code: 'MAYA15', order: '#8492', reason: 'Paid Meta ad + Honey popup', saved: '$64.00', status: 'Held' },
  { code: 'KAI10', order: '#8478', reason: 'Self-referral detected', saved: '$42.50', status: 'Blocked' },
  { code: 'ELLA20', order: '#8451', reason: 'Refunded after 6 days', saved: '$38.00', status: 'Reversed' },
];

const PAYOUT_ROWS = [
  { name: 'Maya Lin', rail: 'Wise CSV', orders: 42, tax: '1099-NEC ready', amt: '$920.00' },
  { name: 'Devon Brooks', rail: 'Bank ACH', orders: 14, tax: 'Under $2,000', amt: '$620.00' },
  { name: 'Sora Takahashi', rail: 'PayPal CSV', orders: 19, tax: 'Non-US (no 1099)', amt: '$480.00' },
];

export function HeroStage() {
  const [view, setView] = useState<StageView>('channels');

  return (
    <div className="lp-stage-wrap">
      {/* Subtle floating edge chips (desktop only, gentle scroll parallax) */}
      <div className="lp-float-chip lp-float-left" aria-hidden="true">
        <span className="lp-live-dot" />
        <div>
          <span className="lp-chip-kicker">Refund reversed · #8451</span>
          <strong className="mono">-$38.00 auto-adjusted</strong>
        </div>
      </div>

      <div className="lp-float-chip lp-float-right" aria-hidden="true">
        <ShieldCheck size={16} className="lp-chip-icon" />
        <div>
          <span className="lp-chip-kicker">Hijack held · MAYA15</span>
          <strong className="mono">$64.00 paused</strong>
        </div>
      </div>

      <div id="lp-hero-stage" className="lp-stage-card">
        <div className="lp-stage-chrome">
          <div className="lp-stage-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div className="lp-stage-url mono">getbrel.com/home</div>
          <div className="lp-stage-tabs" role="tablist" aria-label="Product preview view">
            <button
              id="hero-tab-channels"
              type="button"
              role="tab"
              aria-selected={view === 'channels'}
              className={`lp-stage-tab ${view === 'channels' ? 'active' : ''}`}
              onClick={() => setView('channels')}
            >
              All Channels
            </button>
            <button
              id="hero-tab-hijack"
              type="button"
              role="tab"
              aria-selected={view === 'hijack'}
              className={`lp-stage-tab ${view === 'hijack' ? 'active' : ''}`}
              onClick={() => setView('hijack')}
            >
              Hijack Guard
            </button>
            <button
              id="hero-tab-payouts"
              type="button"
              role="tab"
              aria-selected={view === 'payouts'}
              className={`lp-stage-tab ${view === 'payouts' ? 'active' : ''}`}
              onClick={() => setView('payouts')}
            >
              Creator Payouts
            </button>
          </div>
        </div>

        <div className="lp-stage-body">
          {view === 'channels' && (
            <div key="channels" className="lp-scene-fade">
              <div className="lp-kpi-grid">
                <div className="lp-kpi">
                  <span className="lp-kpi-label">Creator &amp; Ad Sales</span>
                  <strong className="lp-kpi-val mono">$31,480</strong>
                  <span className="lp-kpi-delta pos">+18% vs last 30d</span>
                </div>
                <div className="lp-kpi accent">
                  <span className="lp-kpi-label">Leaks Held</span>
                  <strong className="lp-kpi-val mono">$420</strong>
                  <span className="lp-kpi-delta pos">4 flags reviewed</span>
                </div>
                <div className="lp-kpi">
                  <span className="lp-kpi-label">Refunds Reversed</span>
                  <strong className="lp-kpi-val mono">$185</strong>
                  <span className="lp-kpi-delta">Deducted before payday</span>
                </div>
                <div className="lp-kpi">
                  <span className="lp-kpi-label">Payout Markup</span>
                  <strong className="lp-kpi-val mono">$0</strong>
                  <span className="lp-kpi-delta">Wise · PayPal · ACH</span>
                </div>
              </div>

              <div className="lp-chart-ledger">
                <div className="lp-chart-panel">
                  <div className="lp-chart-head">
                    <span>Net sales · Last 30 days</span>
                    <span className="lp-legend">
                      <i className="lp-leg-solid" /> Current
                      <i className="lp-leg-dash" /> Prior
                    </span>
                  </div>
                  <svg className="lp-spark" viewBox="0 0 600 165" preserveAspectRatio="none" role="img" aria-label="Sample net sales growth chart">
                    <defs>
                      <linearGradient id="lpAreaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10B981" stopOpacity="0.30" />
                        <stop offset="100%" stopColor="#10B981" stopOpacity="0.0" />
                      </linearGradient>
                    </defs>
                    <g stroke="rgba(214,245,227,0.07)" strokeWidth="1">
                      <line x1="0" y1="36" x2="600" y2="36" />
                      <line x1="0" y1="84" x2="600" y2="84" />
                      <line x1="0" y1="132" x2="600" y2="132" />
                    </g>
                    <path
                      d="M0 132 C70 128, 120 112, 180 114 C245 116, 290 92, 360 95 C430 98, 495 72, 588 64"
                      fill="none"
                      stroke="rgba(156,179,166,0.45)"
                      strokeWidth="1.75"
                      strokeDasharray="5 6"
                    />
                    <path
                      d="M0 126 C65 118, 115 88, 180 92 C245 96, 290 62, 360 66 C425 70, 490 36, 588 26 L588 156 L0 156 Z"
                      fill="url(#lpAreaGrad)"
                    />
                    <path
                      className="lp-spark-line"
                      d="M0 126 C65 118, 115 88, 180 92 C245 96, 290 62, 360 66 C425 70, 490 36, 588 26"
                      fill="none"
                      stroke="#34D399"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                    />
                    <circle cx="588" cy="26" r="8" fill="rgba(52,211,153,0.22)" />
                    <circle cx="588" cy="26" r="4" fill="#34D399" />
                  </svg>
                  <div className="lp-chart-axis mono">
                    <span>Nov 26</span>
                    <span>Dec 04</span>
                    <span>Dec 12</span>
                    <span>Dec 20</span>
                    <span>Today</span>
                  </div>
                </div>

                <div className="lp-mini-ledger">
                  <div className="lp-ledger-head">
                    <span>Channel</span>
                    <span>Net sales</span>
                  </div>
                  {CHANNEL_ROWS.map((row) => (
                    <div key={row.name} className="lp-ledger-row">
                      <div className="lp-ledger-name">
                        <span className="lp-ledger-dot" style={{ background: row.accent }} />
                        <div>
                          <strong>{row.name}</strong>
                          <small className="mono">{row.tag} · {row.clicks} clicks</small>
                        </div>
                      </div>
                      <div className="lp-ledger-val mono">
                        <strong>{row.net}</strong>
                        <small>{row.orders}</small>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {view === 'hijack' && (
            <div key="hijack" className="lp-scene-fade lp-alt-scene">
              <div className="lp-alert-hero">
                <div className="lp-alert-title">
                  <span className="lp-amber-icon">
                    <ShieldAlert size={18} />
                  </span>
                  <div>
                    <strong>Coupon leak held before payday</strong>
                    <span>Normal code-only buyers pass through. Paid-ad hijacks and refunds pause automatically.</span>
                  </div>
                </div>
                <div className="lp-alert-total">
                  <span>Held this month</span>
                  <strong className="mono">$420.00</strong>
                </div>
              </div>

              <div className="lp-hijack-list">
                {HIJACK_ROWS.map((item) => (
                  <div key={item.order} className="lp-hijack-row">
                    <div>
                      <div className="lp-hijack-top">
                        <code className="lp-code-chip mono">{item.code}</code>
                        <span className="mono lp-muted-sm">Order {item.order}</span>
                      </div>
                      <p>{item.reason}</p>
                    </div>
                    <div className="lp-hijack-right">
                      <strong className="mono">{item.saved}</strong>
                      <span className="lp-amber-pill">{item.status}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {view === 'payouts' && (
            <div key="payouts" className="lp-scene-fade lp-alt-scene">
              <div className="lp-payout-hero">
                <div className="lp-alert-title">
                  <span className="lp-emerald-icon">
                    <Wallet size={18} />
                  </span>
                  <div>
                    <strong>Friday batch · 6 creators cleared</strong>
                    <span>Export ready-to-upload Wise, PayPal, or ACH CSV after refund holds clear.</span>
                  </div>
                </div>
                <div className="lp-payout-pills">
                  <span className="lp-mint-pill mono">Brel fee: $0.00</span>
                  <span className="lp-ghost-pill mono">1099-NEC CSV ready</span>
                </div>
              </div>

              <div className="lp-hijack-list">
                {PAYOUT_ROWS.map((row) => (
                  <div key={row.name} className="lp-hijack-row">
                    <div>
                      <div className="lp-hijack-top">
                        <strong>{row.name}</strong>
                        <span className="lp-ghost-pill">{row.rail}</span>
                      </div>
                      <p className="mono">{row.orders} net orders · {row.tax}</p>
                    </div>
                    <div className="lp-hijack-right">
                      <strong className="mono">{row.amt}</strong>
                      <span className="lp-mint-inline">
                        <CheckCircle2 size={13} /> Cleared
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="lp-stage-foot">
          <span>Sample store data</span>
          <span className="mono">Connect Shopify or Stripe in 2 minutes</span>
        </div>
      </div>
    </div>
  );
}
