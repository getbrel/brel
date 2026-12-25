import { useState } from 'react';
import { CheckCircle2, ShieldAlert, ShieldCheck, Wallet } from 'lucide-react';

type StageView = 'channels' | 'hijack' | 'payouts';

const CHANNEL_ROWS = [
  { name: 'Maya Chen', tag: 'Code MAYA20', clicks: '640', invoices: '42 invoices', net: '$4,920', accent: '#10B981' },
  { name: 'DevWeekly', tag: 'Partner Link', clicks: '485', invoices: '31 invoices', net: '$3,640', accent: '#34D399' },
  { name: 'Koji Sato', tag: 'Code KOJI15', clicks: '295', invoices: '19 invoices', net: '$2,140', accent: '#0F5132' },
  { name: 'Paid Ads', tag: 'Meta & Google', clicks: '1,180', invoices: '56 invoices', net: '$6,580', accent: '#6EE7B7' },
];

const HIJACK_ROWS = [
  { code: 'MAYA20', ref: 'in_1Q9x', reason: 'Paid Google click + leaked promo code', saved: '$29.80', status: 'Held' },
  { code: 'KOJI15', ref: 'in_1Q9y', reason: 'Self-referral matches partner account', saved: '$19.80', status: 'Blocked' },
  { code: 'DEVWEEKLY', ref: 'ch_3Q9z', reason: 'Stripe refund on day 9 of 30-day hold', saved: '$58.00', status: 'Reversed' },
];

const PAYOUT_ROWS = [
  { name: 'Maya Chen', rail: 'Wise CSV', detail: '42 paid (29 renewals)', tax: '1099-NEC ready', amt: '$984.00' },
  { name: 'DevWeekly LLC', rail: 'Bank ACH CSV', detail: '31 paid (21 renewals)', tax: 'Under $2,000', amt: '$728.00' },
  { name: 'Koji Sato', rail: 'PayPal CSV', detail: '19 paid (12 renewals)', tax: 'Non-US (no 1099)', amt: '$428.00' },
];

export function HeroStage() {
  const [view, setView] = useState<StageView>('channels');

  return (
    <div className="lp-stage-wrap">
      {/* Subtle floating edge chips (desktop only, gentle scroll parallax) */}
      <div className="lp-float-chip lp-float-left" aria-hidden="true">
        <span className="lp-live-dot" />
        <div>
          <span className="lp-chip-kicker">Renewal synced · invoice.paid</span>
          <strong className="mono">+$19.80 to Maya Chen</strong>
        </div>
      </div>

      <div className="lp-float-chip lp-float-right" aria-hidden="true">
        <ShieldCheck size={16} className="lp-chip-icon" />
        <div>
          <span className="lp-chip-kicker">Hijack held · MAYA20</span>
          <strong className="mono">$29.80 paused</strong>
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
              MRR &amp; Channels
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
              Partner Payouts
            </button>
          </div>
        </div>

        <div className="lp-stage-body">
          {view === 'channels' && (
            <div key="channels" className="lp-scene-fade">
              <div className="lp-kpi-grid">
                <div className="lp-kpi">
                  <span className="lp-kpi-label">Net Stripe Sales</span>
                  <strong className="lp-kpi-val mono">$17,280</strong>
                  <span className="lp-kpi-delta pos">Tax &amp; refunds stripped</span>
                </div>
                <div className="lp-kpi accent">
                  <span className="lp-kpi-label">Free Trials ($0)</span>
                  <strong className="lp-kpi-val mono">220</strong>
                  <span className="lp-kpi-delta pos">2,600 tracked clicks</span>
                </div>
                <div className="lp-kpi">
                  <span className="lp-kpi-label">Paid Invoices</span>
                  <strong className="lp-kpi-val mono">148</strong>
                  <span className="lp-kpi-delta">Checkouts + renewals</span>
                </div>
                <div className="lp-kpi">
                  <span className="lp-kpi-label">Partner Payouts</span>
                  <strong className="lp-kpi-val mono">$2,140</strong>
                  <span className="lp-kpi-delta">20% on $10,700 net</span>
                </div>
              </div>

              <div className="lp-chart-ledger">
                <div className="lp-chart-panel">
                  <div className="lp-chart-head">
                    <span>Net Stripe revenue · Last 30 days</span>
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
                        <small>{row.invoices}</small>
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
                    <strong>Hijack &amp; refund holds before payday</strong>
                    <span>Organic YouTube and podcast codes pass through. Paid-ad hijacks, self-referrals, and refunds pause automatically.</span>
                  </div>
                </div>
                <div className="lp-alert-total">
                  <span>Protected this month</span>
                  <strong className="mono">$107.60</strong>
                </div>
              </div>

              <div className="lp-hijack-list">
                {HIJACK_ROWS.map((item) => (
                  <div key={item.ref} className="lp-hijack-row">
                    <div>
                      <div className="lp-hijack-top">
                        <code className="lp-code-chip mono">{item.code}</code>
                        <span className="mono lp-muted-sm">{item.ref}</span>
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
                    <strong>Monthly batch · 3 partners cleared</strong>
                    <span>Export ready-to-upload Wise, PayPal, or bank ACH CSV after refund holds clear.</span>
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
                      <p className="mono">{row.detail} · {row.tax}</p>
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
          <span>Sample SaaS workspace</span>
          <span className="mono">Connect Stripe in 2 minutes</span>
        </div>
      </div>
    </div>
  );
}
