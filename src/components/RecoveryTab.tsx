import { formatCurrency } from '../analytics/insights.js';
import type { MoneyWaterfall, RecoverySummary } from '../analytics/phase2.js';
import type { BuyerCohortSummary, LinkLtvRow } from '../analytics/phase3.js';

interface RecoveryTabProps {
  waterfall: MoneyWaterfall;
  recovery: RecoverySummary;
  cohorts: BuyerCohortSummary;
  linkLtv: LinkLtvRow[];
  onOpenLink: (slug: string) => void;
}

export function RecoveryTab({ waterfall, recovery, cohorts, linkLtv, onOpenLink }: RecoveryTabProps) {
  const refundsAndDisputes = waterfall.refundedCents + waterfall.disputedCents;
  const keptShare =
    waterfall.grossCents > 0 ? Math.round((waterfall.netKeptCents / waterfall.grossCents) * 100) : 0;
  const newSharePct =
    cohorts.totalNetCents > 0 ? Math.round((cohorts.newNetCents / cohorts.totalNetCents) * 100) : 0;
  const topLtv = linkLtv.slice(0, 6);

  return (
    <div className="phase2-stack" id="recovery-tab">
      {/* 1. Money kept waterfall */}
      <section className="ledger-card phase2-card" id="money-waterfall-card">
        <div className="phase2-head">
          <div>
            <strong>Money kept waterfall</strong>
            <span className="phase2-sub">From checkout total down to what you actually keep</span>
          </div>
          {waterfall.orderCount > 0 && (
            <span className="mono" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
              {waterfall.orderCount.toLocaleString()} {waterfall.orderCount === 1 ? 'order' : 'orders'} · {keptShare}% kept
            </span>
          )}
        </div>

        {waterfall.orderCount === 0 ? (
          <p className="dd-empty">
            No orders recorded in this date range yet. Once Shopify or Stripe orders come in, you&apos;ll see tax and refunds separated clearly.
          </p>
        ) : (
          <div className="waterfall-grid">
            <div className="wf-card">
              <span>Gross sales</span>
              <strong className="mono">{formatCurrency(waterfall.grossCents)}</strong>
              <small>Before tax &amp; refunds</small>
            </div>
            <div className="wf-card">
              <span>Tax removed</span>
              <strong className="mono">{waterfall.taxCents > 0 ? `−${formatCurrency(waterfall.taxCents)}` : '$0'}</strong>
              <small>Sales tax &amp; VAT</small>
            </div>
            <div className="wf-card">
              <span>Refunds &amp; disputes</span>
              <strong className={`mono ${refundsAndDisputes > 0 ? 'wf-loss' : ''}`}>
                {refundsAndDisputes > 0 ? `−${formatCurrency(refundsAndDisputes)}` : '$0'}
              </strong>
              <small>
                {waterfall.refundedOrders} refunded · {waterfall.disputedOrders} disputed
              </small>
            </div>
            <div className="wf-card wf-net">
              <span>Net kept</span>
              <strong className="mono">{formatCurrency(waterfall.netKeptCents)}</strong>
              <small>{waterfall.activeOrders.toLocaleString()} kept orders</small>
            </div>
          </div>
        )}
      </section>

      {/* 2. Attribution recovery proof */}
      <section className="ledger-card phase2-card" id="attribution-recovery-card">
        <div className="phase2-head">
          <div>
            <strong>How Brel matched those sales</strong>
            <span className="phase2-sub">Sales credited via link clicks, backup discount codes, and returning buyers</span>
          </div>
          {recovery.recoveredNetCents > 0 && (
            <span className="pill-yes mono">{recovery.recoveredSharePct}% recovered</span>
          )}
        </div>

        {recovery.totalOrders === 0 ? (
          <p className="dd-empty">No kept orders in this date range yet.</p>
        ) : (
          <>
            <div className="dd-funnel">
              {recovery.rows.map((r) => (
                <div key={r.bucket} className="dd-funnel-step">
                  <div className="dd-rate-label">
                    <span>{r.label}</span>
                    <span className="mono">
                      <strong>{formatCurrency(r.netCents)}</strong>{' '}
                      <span className="dd-muted">
                        ({r.orders} · {r.sharePct}%)
                      </span>
                    </span>
                  </div>
                  <div className="phase2-track" aria-hidden="true">
                    <span
                      className={r.bucket === 'promo_code' ? 'fill-amber' : 'fill-emerald'}
                      style={{ width: `${r.netCents > 0 ? Math.max(4, r.sharePct) : 0}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            {recovery.recoveredNetCents > 0 ? (
              <p className="notable-shift" style={{ marginBottom: 0 }}>
                <strong>Recovered without a cookie:</strong> Brel matched{' '}
                <strong>{formatCurrency(recovery.recoveredNetCents)}</strong> ({recovery.recoveredOrders}{' '}
                {recovery.recoveredOrders === 1 ? 'order' : 'orders'}) through backup discount codes and returning buyers
                when a regular link click wasn&apos;t present.
              </p>
            ) : (
              <p className="dd-hint">
                Every sale here came from a direct link click. Add a backup discount code to your top creator links so
                you still get credit when shoppers switch phones or block tracking.
              </p>
            )}
          </>
        )}
      </section>

      {/* 3. Phase 3: New vs. repeat buyer cohorts & link LTV */}
      <section className="ledger-card phase2-card" id="buyer-cohorts-card">
        <div className="phase2-head">
          <div>
            <strong>New vs. repeat buyers</strong>
            <span className="phase2-sub">First-time orders compared with customers who come back again</span>
          </div>
          {cohorts.totalOrders > 0 && (
            <span className="pill-yes mono">{cohorts.repeatSharePct}% repeat</span>
          )}
        </div>

        {cohorts.totalOrders === 0 ? (
          <p className="dd-empty">No kept orders in this date range yet.</p>
        ) : (
          <>
            <div className="cohort-stats">
              <div className="wf-card">
                <span>Unique buyers</span>
                <strong className="mono">{cohorts.uniqueBuyers.toLocaleString()}</strong>
                <small>{cohorts.totalOrders.toLocaleString()} total orders</small>
              </div>
              <div className="wf-card wf-net">
                <span>Avg sales / buyer</span>
                <strong className="mono">{formatCurrency(cohorts.revenuePerBuyerCents)}</strong>
                <small>Lifetime value in view</small>
              </div>
              <div className="wf-card">
                <span>Repeat buyers</span>
                <strong className="mono">{cohorts.repeatBuyers.toLocaleString()}</strong>
                <small>{cohorts.repeatOrders.toLocaleString()} repeat orders</small>
              </div>
            </div>

            <div className="dd-funnel">
              <div className="dd-funnel-step">
                <div className="dd-rate-label">
                  <span>First-time purchases</span>
                  <span className="mono">
                    <strong>{formatCurrency(cohorts.newNetCents)}</strong>{' '}
                    <span className="dd-muted">
                      ({cohorts.newOrders} · {newSharePct}%)
                    </span>
                  </span>
                </div>
                <div className="phase2-track" aria-hidden="true">
                  <span className="fill-emerald" style={{ width: `${cohorts.newNetCents > 0 ? Math.max(4, newSharePct) : 0}%` }} />
                </div>
              </div>
              <div className="dd-funnel-step">
                <div className="dd-rate-label">
                  <span>Repeat &amp; renewal orders</span>
                  <span className="mono">
                    <strong>{formatCurrency(cohorts.repeatNetCents)}</strong>{' '}
                    <span className="dd-muted">
                      ({cohorts.repeatOrders} · {cohorts.repeatSharePct}%)
                    </span>
                  </span>
                </div>
                <div className="phase2-track" aria-hidden="true">
                  <span className="fill-amber" style={{ width: `${cohorts.repeatNetCents > 0 ? Math.max(4, cohorts.repeatSharePct) : 0}%` }} />
                </div>
              </div>
            </div>

            {topLtv.length > 0 && (
              <div className="ltv-block">
                <div className="ltv-heading">Best links for repeat buyers &amp; value per buyer</div>
                <div className="ltv-list">
                  {topLtv.map((row) => (
                    <button
                      key={row.slug}
                      type="button"
                      className="ltv-row"
                      onClick={() => onOpenLink(row.slug)}
                    >
                      <span className="mono ltv-slug truncate">/{row.slug}</span>
                      <span className="ltv-meta mono">
                        {formatCurrency(row.revenuePerBuyerCents)}/buyer · {row.repeatOrders} repeat ({row.repeatSharePct}%)
                      </span>
                      <span className="mono ltv-net">{formatCurrency(row.totalNetCents)}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
