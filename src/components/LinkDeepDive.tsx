import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, Filter, Share2, X } from 'lucide-react';
import type { AnalyticsEventRecord, AnalyticsSaleRecord, ShortLinkRecord } from '../api.js';
import {
  buildFunnel,
  buildKpis,
  buyRate,
  EMPTY_TOTALS,
  formatCurrency,
  formatPct,
  getPriorRange,
  intervalMs,
  leakReason,
  perClickCents,
  priorLabel,
  type PeriodTotals,
  type RateRow,
} from '../analytics/insights.js';
import {
  buildOrderJourney,
  EMPTY_LAG,
  EMPTY_WATERFALL,
  formatDuration,
  normalizeRecoveryBucket,
  RECOVERY_LABELS,
  type MoneyWaterfall,
  type TimeToPurchaseResult,
} from '../analytics/phase2.js';
import {
  computeRoi,
  EMPTY_COHORTS,
  formatCentsInput,
  formatRoas,
  formatSignedCurrency,
  parseDollarsToCents,
  type BuyerCohortSummary,
} from '../analytics/phase3.js';
import { duckDbEngine, type AnalyticsFilters } from '../duckdb/engine.js';

interface LinkDeepDiveProps {
  slug: string;
  filters: AnalyticsFilters;
  datasetVersion: number;
  linkRecord?: ShortLinkRecord;
  events: AnalyticsEventRecord[];
  sales: AnalyticsSaleRecord[];
  overallPerClickCents: number | null;
  onClose: () => void;
  onSaveDestination: (url: string) => Promise<boolean>;
  onSaveCost?: (costCents: number | null) => Promise<boolean>;
  onOpenSponsorReport?: () => void;
  onFilterToLink: () => void;
}

interface DeepDiveData {
  totals: PeriodTotals;
  prior: PeriodTotals | null;
  devices: RateRow[];
  systems: RateRow[];
  cities: RateRow[];
  qr: RateRow[];
  waterfall: MoneyWaterfall;
  lag: TimeToPurchaseResult;
  cohorts: BuyerCohortSummary;
}

const STATUS_LABELS: Record<string, string> = {
  paid: 'Paid',
  partial_refund: 'Part refunded',
  refunded: 'Refunded',
  disputed: 'Disputed',
  dispute_lost: 'Dispute lost',
};

const MIN_RATE_CLICKS = 5;

function RateList({ rows, emptyText, labelFor }: { rows: RateRow[]; emptyText: string; labelFor?: (k: string) => string }) {
  const shown = rows.filter((r) => r.clicks > 0 || r.orders > 0);
  if (shown.length === 0) return <p className="dd-empty">{emptyText}</p>;
  const rateOf = (r: RateRow) => (r.clicks >= MIN_RATE_CLICKS ? buyRate(r) : null);
  const best = Math.max(...shown.map((r) => rateOf(r) ?? 0), 0);
  return (
    <div className="dd-rate-list">
      {shown.map((r) => {
        const rate = rateOf(r);
        const width = best > 0 && rate !== null ? Math.max(4, Math.round((rate / best) * 100)) : 0;
        return (
          <div key={r.key} className="dd-rate-row">
            <div className="dd-rate-label">
              <span className="truncate">{r.key === '(none)' ? 'Unknown' : labelFor ? labelFor(r.key) : r.key}</span>
              <span className="mono">
                {rate === null ? '—' : formatPct(rate)} <span className="dd-muted">of {r.clicks.toLocaleString()}</span>
              </span>
            </div>
            <div className="dd-rate-track" aria-hidden="true">
              <span style={{ width: `${width}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function LinkDeepDive({
  slug,
  filters,
  datasetVersion,
  linkRecord,
  events,
  sales,
  overallPerClickCents,
  onClose,
  onSaveDestination,
  onSaveCost,
  onOpenSponsorReport,
  onFilterToLink,
}: LinkDeepDiveProps) {
  const [data, setData] = useState<DeepDiveData | null>(null);
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [destUrl, setDestUrl] = useState(linkRecord?.url ?? '');
  const [editingDest, setEditingDest] = useState(false);
  const [saving, setSaving] = useState(false);
  const [costDraft, setCostDraft] = useState(formatCentsInput(linkRecord?.costCents));
  const [editingCost, setEditingCost] = useState(false);
  const [savingCost, setSavingCost] = useState(false);

  useEffect(() => {
    setDestUrl(linkRecord?.url ?? '');
    setEditingDest(false);
    setCostDraft(formatCentsInput(linkRecord?.costCents));
    setEditingCost(false);
    setExpandedOrderId(null);
  }, [slug, linkRecord?.url, linkRecord?.costCents]);

  useEffect(() => {
    let cancelled = false;
    const f: AnalyticsFilters = { ...filters, slug };
    const priorRange = getPriorRange(filters.interval);
    Promise.all([
      duckDbEngine.getPeriodTotals(f),
      priorRange ? duckDbEngine.getPeriodTotals(f, priorRange) : Promise.resolve(null),
      duckDbEngine.getBuyRates('device', f, 4),
      duckDbEngine.getBuyRates('os', f, 5),
      duckDbEngine.getBuyRates('city', f, 5),
      duckDbEngine.getQrSplit(f),
      duckDbEngine.getMoneyWaterfall(f),
      duckDbEngine.getTimeToPurchase(f),
      duckDbEngine.getBuyerCohorts(f),
    ])
      .then(([totals, prior, devices, systems, cities, qr, waterfall, lag, cohorts]) => {
        if (!cancelled) setData({ totals, prior, devices, systems, cities, qr, waterfall, lag, cohorts });
      })
      .catch(() => {
        if (!cancelled) {
          setData({
            totals: EMPTY_TOTALS,
            prior: null,
            devices: [],
            systems: [],
            cities: [],
            qr: [],
            waterfall: EMPTY_WATERFALL,
            lag: EMPTY_LAG,
            cohorts: EMPTY_COHORTS,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [slug, filters, datasetVersion]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [onClose]);

  const { recentOrders, showingEarlierOrders } = useMemo(() => {
    const forSlug = sales
      .filter((s) => s.slug === slug)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const span = intervalMs(filters.interval);
    if (span === null) {
      return { recentOrders: forSlug.slice(0, 10), showingEarlierOrders: false };
    }
    const cutoff = Date.now() - span;
    const inRange = forSlug.filter((s) => Date.parse(s.createdAt) >= cutoff);
    if (inRange.length > 0) {
      return { recentOrders: inRange.slice(0, 10), showingEarlierOrders: false };
    }
    return { recentOrders: forSlug.slice(0, 5), showingEarlierOrders: forSlug.length > 0 };
  }, [sales, slug, filters.interval]);

  const totals = data?.totals ?? EMPTY_TOTALS;
  const kpis = buildKpis(totals, data?.prior ?? null);
  const funnel = buildFunnel(totals);
  const leak = leakReason(totals, overallPerClickCents);
  const qrRow = data?.qr.find((r) => r.key === 'QR code scans');
  const compare = priorLabel(filters.interval);
  const wf = data?.waterfall ?? EMPTY_WATERFALL;
  const wfRefunds = wf.refundedCents + wf.disputedCents;
  const lag = data?.lag ?? EMPTY_LAG;
  const maxLagCount = Math.max(...lag.buckets.map((b) => b.count), 0);
  const roi = computeRoi(totals.netCents, linkRecord?.costCents);
  const cohorts = data?.cohorts ?? EMPTY_COHORTS;

  async function handleSaveCost(nextCents: number | null) {
    if (!onSaveCost) return;
    setSavingCost(true);
    const ok = await onSaveCost(nextCents);
    setSavingCost(false);
    if (ok) setEditingCost(false);
  }

  async function handleSave() {
    if (!destUrl.trim()) return;
    setSaving(true);
    const ok = await onSaveDestination(destUrl.trim());
    setSaving(false);
    if (ok) setEditingDest(false);
  }

  return (
    <div className="dd-overlay" onClick={onClose}>
      <aside
        className="dd-panel"
        role="dialog"
        aria-modal="true"
        aria-label={`Details for /${slug}`}
        id="link-deep-dive"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="dd-header">
          <button type="button" className="dd-back" onClick={onClose} aria-label="Back to all links">
            <ArrowLeft size={18} />
            <span>Back</span>
          </button>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div className="mono truncate" style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink)' }}>
              /{slug}
            </div>
            <div className="truncate" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
              {linkRecord?.title || linkRecord?.url || 'Short link'}
            </div>
          </div>
          <button type="button" className="icon-btn dd-close" onClick={onClose} aria-label="Close details">
            <X size={16} />
          </button>
        </header>

        <div className="dd-body">
          {!data ? (
            <p className="dd-empty">Loading this link’s numbers…</p>
          ) : (
            <>
              {leak && (
                <div className="dd-alert">
                  <strong>{leak === 'no-sales' ? 'Clicks, but no sales yet' : 'Low sales per click'}</strong>
                  <span>
                    {leak === 'no-sales'
                      ? `${totals.clicks.toLocaleString()} people tapped this link and nobody bought. Check the page it opens — price, stock, or a slow load.`
                      : `This link earns ${formatCurrency(perClickCents(totals) ?? 0)} per click vs your ${formatCurrency(overallPerClickCents ?? 0)} average. Try a better product page.`}
                  </span>
                </div>
              )}

              <div className="dd-kpis">
                {kpis.map((k) => (
                  <div key={k.key} className="dd-kpi">
                    <span className="kpi-label">{k.label}</span>
                    <span className="dd-kpi-val">{k.value}</span>
                    <span className="kpi-sub">
                      {k.delta ? <span className={`delta delta-${k.delta.tone}`}>{k.delta.label}</span> : null}
                      <span className="truncate">{k.sub}</span>
                    </span>
                  </div>
                ))}
              </div>
              {compare && <p className="dd-muted" style={{ fontSize: 11.5, marginTop: -6 }}>Changes are {compare}.</p>}

              {wf.orderCount > 0 && (
                <section className="dd-section" id="dd-money-waterfall">
                  <h3>Money kept</h3>
                  <div className="dd-wf-grid">
                    <div className="dd-wf-cell">
                      <span>Gross</span>
                      <strong className="mono">{formatCurrency(wf.grossCents)}</strong>
                    </div>
                    <div className="dd-wf-cell">
                      <span>Tax out</span>
                      <strong className="mono">{wf.taxCents > 0 ? `−${formatCurrency(wf.taxCents)}` : '$0'}</strong>
                    </div>
                    <div className="dd-wf-cell">
                      <span>Refunds</span>
                      <strong className="mono">{wfRefunds > 0 ? `−${formatCurrency(wfRefunds)}` : '$0'}</strong>
                    </div>
                    <div className="dd-wf-cell net">
                      <span>Net</span>
                      <strong className="mono">{formatCurrency(wf.netKeptCents)}</strong>
                    </div>
                  </div>
                </section>
              )}

              {linkRecord && onSaveCost && (
                <section className="dd-section" id="dd-roi-card">
                  <div className="dd-section-head">
                    <h3>Creator fee &amp; return</h3>
                    {!editingCost && (
                      <button
                        type="button"
                        id="dd-edit-fee-btn"
                        className="btn btn-ghost btn-sm"
                        style={{ minHeight: 28, padding: '2px 8px' }}
                        onClick={() => {
                          setCostDraft(formatCentsInput(linkRecord.costCents));
                          setEditingCost(true);
                        }}
                      >
                        {roi.costCents !== null ? 'Edit fee' : 'Add fee'}
                      </button>
                    )}
                  </div>
                  {editingCost ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                      <input
                        id="dd-fee-input"
                        className="input mono"
                        inputMode="decimal"
                        style={{ width: 120, padding: '7px 10px', fontSize: 13 }}
                        value={costDraft}
                        onChange={(e) => setCostDraft(e.target.value)}
                        placeholder="$ fee"
                        aria-label="Creator or promo fee in dollars"
                      />
                      <button
                        type="button"
                        id="dd-fee-save-btn"
                        className="btn btn-primary btn-sm"
                        disabled={savingCost}
                        onClick={() => void handleSaveCost(parseDollarsToCents(costDraft))}
                      >
                        {savingCost ? 'Saving…' : 'Save'}
                      </button>
                      {linkRecord.costCents !== null && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={savingCost}
                          onClick={() => void handleSaveCost(null)}
                        >
                          Clear
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        onClick={() => setEditingCost(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  ) : roi.costCents !== null ? (
                    <div className="dd-roi-grid">
                      <div className="dd-wf-cell">
                        <span>Fee</span>
                        <strong className="mono">{formatCurrency(roi.costCents)}</strong>
                      </div>
                      <div className="dd-wf-cell net">
                        <span>ROAS</span>
                        <strong className="mono">{formatRoas(roi.roas)}</strong>
                      </div>
                      <div className="dd-wf-cell">
                        <span>Net profit</span>
                        <strong
                          className="mono"
                          style={{ color: (roi.profitCents ?? 0) < 0 ? 'var(--danger-ink)' : 'var(--emerald-ink)' }}
                        >
                          {formatSignedCurrency(roi.profitCents ?? 0)}
                        </strong>
                      </div>
                    </div>
                  ) : (
                    <p className="dd-empty">Add an optional creator or promo fee to see ROAS and net profit here.</p>
                  )}
                </section>
              )}

              {cohorts.totalOrders > 0 && (
                <section className="dd-section" id="dd-cohorts-card">
                  <div className="dd-section-head">
                    <h3>New vs. repeat buyers</h3>
                    <span className="pill-yes mono">{cohorts.repeatSharePct}% repeat</span>
                  </div>
                  <div className="dd-roi-grid">
                    <div className="dd-wf-cell">
                      <span>1st-time</span>
                      <strong className="mono">{formatCurrency(cohorts.newNetCents)}</strong>
                    </div>
                    <div className="dd-wf-cell">
                      <span>Repeat</span>
                      <strong className="mono">{formatCurrency(cohorts.repeatNetCents)}</strong>
                    </div>
                    <div className="dd-wf-cell net">
                      <span>Avg / buyer</span>
                      <strong className="mono">{formatCurrency(cohorts.revenuePerBuyerCents)}</strong>
                    </div>
                  </div>
                </section>
              )}

              <section className="dd-section">
                <h3>From click to order</h3>
                <div className="dd-funnel">
                  {funnel.map((step, idx) => {
                    const top = funnel[0]?.count || 0;
                    const width = top > 0 ? Math.max(3, Math.round((step.count / top) * 100)) : 0;
                    return (
                      <div key={step.label} className="dd-funnel-step">
                        <div className="dd-rate-label">
                          <span>{step.label}</span>
                          <span className="mono">
                            {step.count.toLocaleString()}
                            {idx > 0 && step.stepRate !== null && (
                              <span className="dd-muted"> · {formatPct(step.stepRate)} kept</span>
                            )}
                          </span>
                        </div>
                        <div className="dd-rate-track" aria-hidden="true">
                          <span style={{ width: `${width}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {lag.matchedOrders > 0 && (
                <section className="dd-section" id="dd-time-to-buy">
                  <div className="dd-section-head">
                    <h3>Time to buy</h3>
                    {lag.medianSeconds !== null && (
                      <span className="pill-yes mono">Median {formatDuration(lag.medianSeconds)}</span>
                    )}
                  </div>
                  <div className="lag-list compact">
                    {lag.buckets.map((b) => {
                      const width = maxLagCount > 0 && b.count > 0 ? Math.max(4, Math.round((b.count / maxLagCount) * 100)) : 0;
                      return (
                        <div key={b.key} className="lag-row">
                          <span className="lag-label">{b.label}</span>
                          <div className="dd-rate-track" aria-hidden="true" style={{ marginTop: 0 }}>
                            <span style={{ width: `${width}%` }} />
                          </div>
                          <span className="lag-val mono">{b.sharePct}%</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              <section className="dd-section">
                <h3>Who buys</h3>
                <p className="dd-hint">Share of clicks that turned into an order.</p>
                <RateList rows={data.devices} emptyText="No device data yet." />
                {data.systems.length > 1 && (
                  <div style={{ marginTop: 10 }}>
                    <RateList rows={data.systems} emptyText="" />
                  </div>
                )}
              </section>

              <section className="dd-section">
                <h3>Top cities</h3>
                <RateList rows={data.cities} emptyText="No location data yet." />
              </section>

              {qrRow && qrRow.clicks > 0 && (
                <section className="dd-section">
                  <h3>QR code scans vs. link taps</h3>
                  <RateList rows={data.qr} emptyText="" />
                </section>
              )}

              <section className="dd-section" id="dd-recent-orders">
                <h3>Recent orders</h3>
                <p className="dd-hint">Tap an order to see how it connected back to this link.</p>
                {showingEarlierOrders && (
                  <p className="dd-hint" style={{ color: 'var(--amber-ink)' }}>
                    No orders in this date window — showing earlier orders for this link.
                  </p>
                )}
                {recentOrders.length === 0 ? (
                  <p className="dd-empty">No orders matched to this link yet.</p>
                ) : (
                  <div className="dd-orders">
                    {recentOrders.map((s) => {
                      const open = expandedOrderId === s.id;
                      const journey = open ? buildOrderJourney(s, events, linkRecord?.title ?? undefined) : null;
                      const orderRef = s.shopifyOrderId ? `#${s.shopifyOrderId}` : s.invoiceId || s.id;
                      return (
                        <div key={s.id} className={`dd-order-card ${open ? 'open' : ''}`}>
                          <button
                            type="button"
                            className="dd-order-btn"
                            aria-expanded={open}
                            onClick={() => setExpandedOrderId(open ? null : s.id)}
                          >
                            <div style={{ minWidth: 0, textAlign: 'left' }}>
                              <div className="mono truncate" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)' }}>
                                {s.paymentProcessor === 'shopify' ? 'Shopify' : 'Stripe'} · {orderRef}
                                <span className={`order-cohort-pill ${s.isRepeatBuyer ? 'repeat' : ''}`}>
                                  {s.isRepeatBuyer ? `Repeat #${s.buyerOrderNumber}` : '1st order'}
                                </span>
                              </div>
                              <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                                {RECOVERY_LABELS[normalizeRecoveryBucket(s.attributionSource)]}
                                {' · '}
                                {STATUS_LABELS[s.status] ?? s.status}
                              </div>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                              <div style={{ textAlign: 'right' }}>
                                <div className="mono" style={{ fontSize: 13, fontWeight: 700, color: 'var(--emerald-ink)' }}>
                                  {formatCurrency(s.effectiveCents)}
                                </div>
                                <div style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                                  {new Date(s.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                                </div>
                              </div>
                              {open ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                            </div>
                          </button>

                          {open && journey && (
                            <div className="journey-trace" id={`journey-${s.id}`}>
                              <div className="journey-meta">
                                <span>{journey.whereLabel}</span>
                                {journey.lagLabel && <span className="mono">{journey.lagLabel} lag</span>}
                              </div>
                              {journey.steps.map((step, i) => (
                                <div key={`${s.id}-${i}`} className="trace-step">
                                  <span className={`trace-dot trace-${step.tone}`} aria-hidden="true" />
                                  <div className="trace-copy">
                                    <strong>{step.label}</strong>
                                    <span>{step.detail}</span>
                                  </div>
                                  <span className="trace-time mono">{step.timeLabel}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                <p className="dd-hint" style={{ marginTop: 4 }}>
                  Amounts are before tax and after refunds. No shopper names or emails are stored.
                </p>
              </section>
            </>
          )}

          {linkRecord && (
            <section className="dd-section">
              <h3>Where this link sends people</h3>
              {editingDest ? (
                <div style={{ display: 'grid', gap: 8 }}>
                  <input
                    id="hotswap-dest-input"
                    className="input mono"
                    style={{ fontSize: 13 }}
                    value={destUrl}
                    onChange={(e) => setDestUrl(e.target.value)}
                    aria-label="New destination URL"
                  />
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={saving || !destUrl.trim()}
                      onClick={() => void handleSave()}
                    >
                      {saving ? 'Saving…' : 'Save destination'}
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingDest(false)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <div style={{ display: 'grid', gap: 8 }}>
                  <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)', wordBreak: 'break-all' }}>
                    {linkRecord.url}
                  </span>
                  <div>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEditingDest(true)}>
                      Change destination
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}
        </div>

        <footer className="dd-footer" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onFilterToLink}>
            <Filter size={14} /> Filter dashboard
          </button>
          {linkRecord && onOpenSponsorReport && (
            <button
              type="button"
              id="dd-share-sponsor-btn"
              className="btn btn-primary btn-sm"
              onClick={onOpenSponsorReport}
            >
              <Share2 size={14} /> Share sponsor report
            </button>
          )}
        </footer>
      </aside>
    </div>
  );
}
