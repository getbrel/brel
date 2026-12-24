import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Filter, X } from 'lucide-react';
import type { SaleLedgerRecord, ShortLinkRecord } from '../api.js';
import {
  buildFunnel,
  buildKpis,
  buyRate,
  EMPTY_TOTALS,
  formatCurrency,
  formatPct,
  getPriorRange,
  leakReason,
  perClickCents,
  priorLabel,
  type PeriodTotals,
  type RateRow,
} from '../analytics/insights.js';
import { duckDbEngine, type AnalyticsFilters } from '../duckdb/engine.js';

interface LinkDeepDiveProps {
  slug: string;
  filters: AnalyticsFilters;
  datasetVersion: number;
  linkRecord?: ShortLinkRecord;
  sales: SaleLedgerRecord[];
  overallPerClickCents: number | null;
  onClose: () => void;
  onSaveDestination: (url: string) => Promise<boolean>;
  onFilterToLink: () => void;
}

interface DeepDiveData {
  totals: PeriodTotals;
  prior: PeriodTotals | null;
  devices: RateRow[];
  systems: RateRow[];
  cities: RateRow[];
  qr: RateRow[];
}

const STATUS_LABELS: Record<string, string> = {
  paid: 'Paid',
  partial_refund: 'Part refunded',
  refunded: 'Refunded',
  disputed: 'Disputed',
  dispute_lost: 'Dispute lost',
};

function matchLabel(src: string): string {
  const s = (src || '').toLowerCase();
  if (s.includes('promo') || s.includes('discount') || s.includes('coupon')) return 'Discount code';
  if (s.includes('lead') || s.includes('customer') || s.includes('sub') || s.includes('repeat')) return 'Returning buyer';
  return 'Link click';
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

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
  sales,
  overallPerClickCents,
  onClose,
  onSaveDestination,
  onFilterToLink,
}: LinkDeepDiveProps) {
  const [data, setData] = useState<DeepDiveData | null>(null);
  const [destUrl, setDestUrl] = useState(linkRecord?.url ?? '');
  const [editingDest, setEditingDest] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDestUrl(linkRecord?.url ?? '');
    setEditingDest(false);
  }, [slug, linkRecord?.url]);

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
    ])
      .then(([totals, prior, devices, systems, cities, qr]) => {
        if (!cancelled) setData({ totals, prior, devices, systems, cities, qr });
      })
      .catch(() => {
        if (!cancelled) setData({ totals: EMPTY_TOTALS, prior: null, devices: [], systems: [], cities: [], qr: [] });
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

  const recentOrders = useMemo(
    () =>
      sales
        .filter((s) => s.slug === slug)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 8),
    [sales, slug],
  );

  const totals = data?.totals ?? EMPTY_TOTALS;
  const kpis = buildKpis(totals, data?.prior ?? null);
  const funnel = buildFunnel(totals);
  const leak = leakReason(totals, overallPerClickCents);
  const qrRow = data?.qr.find((r) => r.key === 'QR code scans');
  const compare = priorLabel(filters.interval);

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

              <section className="dd-section">
                <h3>Recent orders</h3>
                {recentOrders.length === 0 ? (
                  <p className="dd-empty">No orders matched to this link yet.</p>
                ) : (
                  <div className="dd-orders">
                    {recentOrders.map((s) => (
                      <div key={s.id} className="dd-order">
                        <div style={{ minWidth: 0 }}>
                          <div className="mono truncate" style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--ink)' }}>
                            {s.paymentProcessor === 'shopify' ? 'Shopify' : 'Stripe'} ·{' '}
                            {s.shopifyOrderId ? `#${s.shopifyOrderId}` : s.invoiceId || s.id}
                          </div>
                          <div style={{ fontSize: 11.5, color: 'var(--ink-secondary)' }}>
                            {formatWhen(s.createdAt)} · {matchLabel(s.attributionSource)}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <div className="mono" style={{ fontSize: 13, fontWeight: 700, color: 'var(--emerald-ink)' }}>
                            {formatCurrency(s.effectiveCents)}
                          </div>
                          <div style={{ fontSize: 11, color: s.status === 'paid' ? 'var(--ink-muted)' : 'var(--danger-ink)' }}>
                            {STATUS_LABELS[s.status] ?? s.status}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <p className="dd-hint" style={{ marginTop: 8 }}>Amounts are before tax and after refunds. No shopper names or emails are stored.</p>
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

        <footer className="dd-footer">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onFilterToLink}>
            <Filter size={14} /> Show whole dashboard for this link
          </button>
        </footer>
      </aside>
    </div>
  );
}
