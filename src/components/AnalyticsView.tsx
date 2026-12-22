import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Plus, X } from 'lucide-react';
import {
  fetchConversionsLedger,
  updateLink,
  type AnalyticsEventRecord,
  type SaleLedgerRecord,
  type ShortLinkRecord,
} from '../api.js';
import {
  duckDbEngine,
  type AnalyticsFilters,
  type BreakdownDimension,
  type BreakdownRow,
  type IntervalKey,
  type MetricTab,
  type OverviewTotals,
  type TimeSeriesPoint,
} from '../duckdb/engine.js';
import { EventsView } from './EventsView.js';

interface AnalyticsViewProps {
  userName?: string;
  filters: AnalyticsFilters;
  onChangeFilters: (next: AnalyticsFilters) => void;
  datasetVersion: number;
  subView: 'overview' | 'activity';
  onChangeSubView: (view: 'overview' | 'activity') => void;
  events: AnalyticsEventRecord[];
  links: ShortLinkRecord[];
  hasActiveDomain?: boolean;
  loading: boolean;
  showWalkthroughBanner?: boolean;
  walkthroughCompleted?: boolean;
  onOpenWalkthrough?: () => void;
  onDismissWalkthrough?: () => void;
  onOpenDomains?: () => void;
  onCreateLink?: () => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const COUNTRY_NAMES: Record<string, string> = {
  US: 'United States',
  CA: 'Canada',
  GB: 'United Kingdom',
  DE: 'Germany',
  JP: 'Japan',
  FR: 'France',
  SG: 'Singapore',
  IN: 'India',
  AU: 'Australia',
  BR: 'Brazil',
  NL: 'Netherlands',
};

const FILTER_LABELS: Record<string, string> = {
  country: 'Country',
  city: 'City',
  referer: 'Source',
  device: 'Device',
  slug: 'Link',
};

function formatMatchReason(src: string): string {
  const s = (src || '').toLowerCase();
  if (s.includes('promo') || s.includes('discount') || s.includes('coupon')) return 'discount code';
  if (s.includes('lead') || s.includes('customer') || s.includes('sub')) return 'returning buyer';
  if (s.includes('click') || s.includes('cookie')) return 'link click';
  return src.replace(/_/g, ' ');
}

function niceCeiling(rawMax: number): number {
  if (rawMax <= 4) return 4;
  const roughStep = rawMax / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(roughStep)));
  const norm = roughStep / mag;
  const niceStep = norm <= 1 ? 1 * mag : norm <= 2 ? 2 * mag : norm <= 5 ? 5 * mag : 10 * mag;
  return Math.max(4, Math.ceil(rawMax / niceStep) * niceStep);
}

function formatChartDate(bucket: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(bucket)) {
    const [, m, d] = bucket.split('-').map(Number);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${months[(m ?? 1) - 1] ?? m} ${d}`;
  }
  if (bucket.endsWith(':00') && bucket.length >= 16) return bucket.slice(11, 16);
  return bucket;
}

function formatAxisVal(metric: MetricTab, val: number): string {
  if (metric === 'sales') {
    const dollars = Math.round(val / 100);
    return dollars >= 1000 ? `$${(dollars / 1000).toFixed(dollars % 1000 === 0 ? 0 : 1)}k` : `$${dollars}`;
  }
  return val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : String(Math.round(val));
}

function formatCurrency(cents: number): string {
  return `$${(cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

function triggerDownload(filename: string, content: BlobPart, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AnalyticsView({
  userName = 'Founder',
  filters,
  onChangeFilters,
  datasetVersion,
  subView,
  onChangeSubView,
  events,
  links,
  hasActiveDomain = false,
  loading,
  showWalkthroughBanner,
  walkthroughCompleted,
  onOpenWalkthrough,
  onDismissWalkthrough,
  onOpenDomains,
  onCreateLink,
  onReload,
  onToast,
}: AnalyticsViewProps) {
  const [metric, setMetric] = useState<MetricTab>('sales');
  const [totals, setTotals] = useState<OverviewTotals>({ clicks: 0, leads: 0, sales: 0, saleAmountCents: 0 });
  const [series, setSeries] = useState<TimeSeriesPoint[]>([]);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const [geoTab, setGeoTab] = useState<BreakdownDimension>('country');
  const [sourceTab, setSourceTab] = useState<BreakdownDimension>('referer');
  const [geoRows, setGeoRows] = useState<BreakdownRow[]>([]);
  const [sourceRows, setSourceRows] = useState<BreakdownRow[]>([]);
  const [linkRows, setLinkRows] = useState<BreakdownRow[]>([]);

  const [salesLedger, setSalesLedger] = useState<SaleLedgerRecord[]>([]);
  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [hotSwapOpen, setHotSwapOpen] = useState(false);
  const [hotSwapUrl, setHotSwapUrl] = useState('');
  const [savingSwap, setSavingSwap] = useState(false);

  const linkMap = useMemo(() => {
    const map = new Map<string, ShortLinkRecord>();
    for (const l of links) map.set(l.key, l);
    return map;
  }, [links]);

  const loadAnalytics = useCallback(async () => {
    const saleUnit = metric === 'sales' ? 'saleAmount' : 'sales';
    const [overview, geo, sources, topLinks] = await Promise.all([
      duckDbEngine.getOverviewAndSeries(filters),
      duckDbEngine.getDimensionBreakdown(geoTab, metric, saleUnit, filters, 8),
      duckDbEngine.getDimensionBreakdown(sourceTab, metric, saleUnit, filters, 8),
      duckDbEngine.getDimensionBreakdown('slug', 'sales', 'saleAmount', filters, 10),
    ]);
    setTotals(overview.totals);
    setSeries(overview.series);
    setGeoRows(geo.rows);
    setSourceRows(sources.rows);
    setLinkRows(topLinks.rows);
  }, [filters, geoTab, sourceTab, metric]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, datasetVersion]);

  useEffect(() => {
    fetchConversionsLedger()
      .then((res) => setSalesLedger(res.sales ?? []))
      .catch(() => {});
  }, [datasetVersion]);

  useEffect(() => {
    if (!selectedSlug && linkRows.length > 0) {
      setSelectedSlug(linkRows[0]!.key);
    }
  }, [linkRows, selectedSlug]);

  const epcCents = totals.clicks > 0 ? Math.round(totals.saleAmountCents / totals.clicks) : 0;
  const aovCents = totals.sales > 0 ? Math.round(totals.saleAmountCents / totals.sales) : 0;
  const conversionPct = totals.clicks > 0 ? ((totals.sales / totals.clicks) * 100).toFixed(1) : '0.0';

  const topLinkRow = linkRows[0];
  const topLinkRevShare =
    topLinkRow && totals.saleAmountCents > 0
      ? Math.round((topLinkRow.saleAmountCents / totals.saleAmountCents) * 100)
      : 0;
  const topLinkEpc =
    topLinkRow && topLinkRow.clicks > 0 ? Math.round(topLinkRow.saleAmountCents / topLinkRow.clicks) : 0;
  const topSourceRow = sourceRows[0];

  const activeFilterEntries = Object.entries(filters).filter(
    ([k, v]) => k !== 'interval' && Boolean(v),
  ) as Array<[keyof AnalyticsFilters, string]>;

  function toggleDimensionFilter(dim: BreakdownDimension, val: string) {
    const key = dim as keyof AnalyticsFilters;
    onChangeFilters({
      ...filters,
      [key]: filters[key] === val ? undefined : val,
    });
  }

  async function handleExportCsv() {
    try {
      const csv = await duckDbEngine.exportCsv();
      triggerDownload(`brel-revenue-${filters.interval}.csv`, csv, 'text/csv;charset=utf-8');
      onToast('Exported sales CSV');
    } catch {
      onToast('Could not export CSV');
    }
  }

  async function handleSaveHotSwap() {
    if (!selectedSlug || !hotSwapUrl.trim()) return;
    const record = linkMap.get(selectedSlug);
    if (!record) return;
    setSavingSwap(true);
    try {
      await updateLink(record.id, { url: hotSwapUrl.trim() });
      setHotSwapOpen(false);
      await onReload();
      onToast(`Updated where ${selectedSlug} sends visitors`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update destination');
    } finally {
      setSavingSwap(false);
    }
  }

  // Build SVG area path cleanly
  const chartW = 560;
  const chartH = 148;
  const padTop = 20;
  const padBottom = 22;
  const usableH = chartH - padTop - padBottom;

  const seriesValues = series.map((pt) =>
    metric === 'sales' ? pt.saleAmountCents : metric === 'clicks' ? pt.clicks : pt.leads,
  );
  const rawMax = Math.max(...seriesValues, 1);
  const ceil = niceCeiling(rawMax);
  const stepX = series.length > 1 ? chartW / (series.length - 1) : chartW;

  const coords = seriesValues.map((v, idx) => ({
    x: idx * stepX,
    y: padTop + usableH - (v / ceil) * usableH,
    v,
    bucket: series[idx]?.bucket ?? '',
  }));

  const linePath =
    coords.length > 1
      ? coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
      : `M 0 ${padTop + usableH} L ${chartW} ${padTop + usableH}`;
  const areaPath =
    coords.length > 1
      ? `${linePath} L ${coords[coords.length - 1]!.x.toFixed(1)} ${(padTop + usableH).toFixed(1)} L 0 ${(padTop + usableH).toFixed(1)} Z`
      : '';
  const lastCoord = coords[coords.length - 1];
  const midCoord = coords[Math.floor(coords.length / 2)];
  const hovered = hoverIdx !== null ? coords[hoverIdx] : null;

  const selectedLinkRecord = selectedSlug ? linkMap.get(selectedSlug) : undefined;
  const selectedSale = useMemo(() => {
    if (!selectedSlug) return undefined;
    return salesLedger.find((s) => s.slug === selectedSlug);
  }, [salesLedger, selectedSlug]);

  const firstName = userName.split(' ')[0] || '';
  const greeting = firstName && firstName.toLowerCase() !== 'hello' ? `Good morning, ${firstName}` : 'Good morning';

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="eyebrow">
            {greeting} · {filters.interval === 'all' ? 'All time' : `Last ${filters.interval}`}
          </div>
          <h1 className="page-title">Sales Overview</h1>
        </div>
        <div className="page-header-actions">
          <select
            aria-label="Date range"
            className="select"
            style={{ width: 'auto', minHeight: 34, padding: '5px 10px', fontSize: 13 }}
            value={filters.interval}
            onChange={(e) => onChangeFilters({ ...filters, interval: e.target.value as IntervalKey })}
          >
            <option value="24h">Last 24h</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="90d">Last 90 days</option>
            <option value="all">All time</option>
          </select>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleExportCsv()}>
            <Download size={14} /> Export CSV
          </button>
          {onCreateLink && (
            <button
              type="button"
              className="btn btn-primary btn-sm desktop-only-cta"
              onClick={onCreateLink}
            >
              <Plus size={14} /> New Link
            </button>
          )}
        </div>
      </div>

      <div className="metric-tabs" role="tablist" aria-label="Revenue sections">
        <button
          type="button"
          role="tab"
          aria-selected={subView === 'overview'}
          className={`metric-tab ${subView === 'overview' ? 'active' : ''}`}
          onClick={() => onChangeSubView('overview')}
        >
          Summary
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subView === 'activity'}
          className={`metric-tab ${subView === 'activity' ? 'active' : ''}`}
          onClick={() => onChangeSubView('activity')}
        >
          Activity ({events.length.toLocaleString()})
        </button>
      </div>

      {subView === 'activity' ? (
        <EventsView events={events} links={links} embedded onReload={onReload} onToast={onToast} />
      ) : (
        <>
          {showWalkthroughBanner && onOpenWalkthrough && (
            <div id="setup-walkthrough-banner" className="brief-banner">
              <div style={{ minWidth: 0 }}>
                <strong style={{ fontSize: 13.5, display: 'block' }}>
                  {walkthroughCompleted
                    ? 'Sales tracking is ready'
                    : 'Get started in 2 minutes'}
                </strong>
                <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                  3 easy steps: make a short link &rarr; connect Shopify or Stripe &rarr; watch sales roll in.
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  id="open-walkthrough-btn"
                  type="button"
                  className={walkthroughCompleted ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm'}
                  onClick={onOpenWalkthrough}
                >
                  {walkthroughCompleted ? 'Review Steps' : 'Start Quick Setup'}
                </button>
                {onDismissWalkthrough && (
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Dismiss setup banner"
                    onClick={onDismissWalkthrough}
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            </div>
          )}

          {activeFilterEntries.length > 0 && (
            <div className="filter-chip-row">
              {activeFilterEntries.map(([dim, val]) => (
                <button
                  key={dim}
                  type="button"
                  className="filter-chip"
                  onClick={() => onChangeFilters({ ...filters, [dim]: undefined })}
                >
                  <span>
                    {FILTER_LABELS[dim] || dim}: {val}
                  </span>
                  <X size={13} />
                </button>
              ))}
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onChangeFilters({ interval: filters.interval })}
              >
                Clear filters
              </button>
            </div>
          )}

          {/* Safari First-Party Cookie Recovery Trigger */}
          {(() => {
            if (hasActiveDomain || !onOpenDomains) return null;
            const clickEvts = events.filter((e) => e.eventType === 'click');
            const safariCount = clickEvts.filter(
              (e) => /safari/i.test(e.browser || '') || /^ios$/i.test(e.os || ''),
            ).length;
            const pct = clickEvts.length >= 3 ? Math.round((safariCount / clickEvts.length) * 100) : 0;
            if (pct < 15) return null;
            return (
              <div className="safari-banner" id="safari-recovery-banner">
                <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                  <strong style={{ fontSize: 13.5, color: 'var(--amber-ink)', display: 'block' }}>
                    {pct}% of your clicks are on iPhone / Safari
                  </strong>
                  <span style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                    Connect <code className="mono">go.yourbrand.com</code> to turn on first-party click memory (up to 1 year) so Safari doesn&apos;t drop mobile sales.
                  </span>
                </div>
                <button type="button" className="btn btn-primary btn-sm" onClick={onOpenDomains}>
                  Connect Domain →
                </button>
              </div>
            );
          })()}

          {/* Hero Net Revenue Card */}
          <section className="surface-card" style={{ marginBottom: 18 }}>
            <div className="brief-hero">
              <div>
                <div className="field-label" style={{ marginBottom: 4 }}>
                  {metric === 'sales'
                    ? 'Sales from your links'
                    : metric === 'clicks'
                      ? 'Total link clicks'
                      : 'New signups'}
                </div>
                <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap' }}>
                  <span id="analytics-hero-val" className="brief-number">
                    {metric === 'sales'
                      ? formatCurrency(totals.saleAmountCents)
                      : metric === 'clicks'
                        ? totals.clicks.toLocaleString()
                        : totals.leads.toLocaleString()}
                  </span>
                  <span className="pill-yes">
                    {metric === 'sales'
                      ? `${totals.sales} orders · ${conversionPct}% bought`
                      : metric === 'clicks'
                        ? `${totals.leads} signups`
                        : `${totals.sales} became customers`}
                  </span>
                </div>
              </div>
              <div className="mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                <span id="analytics-epc" style={{ fontWeight: 600, color: 'var(--emerald-ink)' }}>
                  {formatCurrency(epcCents)}
                </span>{' '}
                / click · {formatCurrency(aovCents)} avg order ·{' '}
                <span id="analytics-total-clicks">{totals.clicks.toLocaleString()}</span> clicks
              </div>
            </div>

            {topLinkRow && (
              <p id="analytics-highlight" className="notable-shift">
                <strong>Top performer:</strong> <code>{topLinkRow.key}</code> brought in{' '}
                <strong>{formatCurrency(topLinkRow.saleAmountCents)}</strong> ({topLinkRevShare}% of sales) ·{' '}
                <strong>{formatCurrency(topLinkEpc)} per click</strong>
                {topSourceRow ? ` · top source: ${topSourceRow.key}` : ''}.
              </p>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div className="metric-tabs" style={{ marginBottom: 0, borderBottom: 'none' }}>
                <button
                  type="button"
                  className={`metric-tab ${metric === 'sales' ? 'active' : ''}`}
                  onClick={() => setMetric('sales')}
                >
                  Sales ($)
                </button>
                <button
                  type="button"
                  className={`metric-tab ${metric === 'clicks' ? 'active' : ''}`}
                  onClick={() => setMetric('clicks')}
                >
                  Clicks ({totals.clicks.toLocaleString()})
                </button>
                <button
                  type="button"
                  className={`metric-tab ${metric === 'leads' ? 'active' : ''}`}
                  onClick={() => setMetric('leads')}
                >
                  Signups ({totals.leads.toLocaleString()})
                </button>
              </div>
            </div>

            <div
              className="chart-wrap"
              style={{ borderTop: '1px solid var(--line)', paddingTop: 12 }}
              onMouseLeave={() => setHoverIdx(null)}
            >
              {hovered && (
                <div className="chart-tooltip mono">
                  <span style={{ color: 'var(--ink-muted)' }}>{formatChartDate(hovered.bucket)}</span>
                  <strong>
                    {metric === 'sales' ? formatCurrency(hovered.v) : hovered.v.toLocaleString()}
                  </strong>
                </div>
              )}
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                style={{ width: '100%', height: 152, display: 'block', overflow: 'visible' }}
                aria-label="Sales trend chart"
                onMouseMove={(e) => {
                  if (coords.length === 0) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  const idx = Math.round(relX * (coords.length - 1));
                  setHoverIdx(idx);
                }}
              >
                <defs>
                  <linearGradient id="editorialEmeraldWash" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#0F5132" stopOpacity="0.14" />
                    <stop offset="100%" stopColor="#0F5132" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <line x1="0" y1={padTop} x2={chartW} y2={padTop} stroke="#E6E4DD" strokeDasharray="3 3" />
                <line
                  x1="0"
                  y1={padTop + usableH / 2}
                  x2={chartW}
                  y2={padTop + usableH / 2}
                  stroke="#E6E4DD"
                  strokeDasharray="3 3"
                />
                <line
                  x1="0"
                  y1={padTop + usableH}
                  x2={chartW}
                  y2={padTop + usableH}
                  stroke="#E6E4DD"
                />
                {areaPath && <path d={areaPath} fill="url(#editorialEmeraldWash)" />}
                <path d={linePath} fill="none" stroke="#0F5132" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
                {lastCoord && (
                  <>
                    <circle cx={lastCoord.x} cy={lastCoord.y} r="6.5" fill="#0F5132" fillOpacity="0.14" />
                    <circle cx={lastCoord.x} cy={lastCoord.y} r="3.2" fill="#0F5132" stroke="#FFFFFF" strokeWidth="1.5" />
                  </>
                )}
                {hovered && (
                  <>
                    <line
                      x1={hovered.x}
                      y1={padTop}
                      x2={hovered.x}
                      y2={padTop + usableH}
                      stroke="#D4D1C7"
                      strokeWidth="1"
                    />
                    <circle cx={hovered.x} cy={hovered.y} r="4" fill="#141413" stroke="#FFFFFF" strokeWidth="1.5" />
                  </>
                )}
                <text x="0" y={padTop - 6} fill="#8A877E" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
                  {formatAxisVal(metric, ceil)}
                </text>
                <text x="0" y={padTop + usableH / 2 - 5} fill="#8A877E" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
                  {formatAxisVal(metric, ceil / 2)}
                </text>
                {coords[0] && (
                  <text x="0" y={chartH - 3} fill="#8A877E" fontSize="10.5" fontFamily="JetBrains Mono, monospace">
                    {formatChartDate(coords[0].bucket)}
                  </text>
                )}
                {midCoord && coords.length > 2 && (
                  <text
                    x={midCoord.x}
                    y={chartH - 3}
                    textAnchor="middle"
                    fill="#8A877E"
                    fontSize="10.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {formatChartDate(midCoord.bucket)}
                  </text>
                )}
                {lastCoord && coords.length > 1 && (
                  <text
                    x={chartW}
                    y={chartH - 3}
                    textAnchor="end"
                    fill="#8A877E"
                    fontSize="10.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {formatChartDate(lastCoord.bucket)}
                  </text>
                )}
              </svg>
            </div>
          </section>

          {/* Top Earning Links Ledger + Buyer Journey Drawer */}
          <section className="ledger-card">
            <div className="ledger-header">
              <strong style={{ fontSize: 13.5 }}>Best Performing Links</strong>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                After tax &amp; refunds
              </span>
            </div>
            {linkRows.length === 0 ? (
              <div style={{ padding: 20, display: 'grid', gap: 10, justifyItems: 'start' }}>
                <span style={{ fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                  No sales tracked yet. Create a short link and connect your store to see which posts bring in orders.
                </span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {onCreateLink && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={onCreateLink}>
                      <Plus size={14} /> New Link
                    </button>
                  )}
                  {onOpenWalkthrough && (
                    <button type="button" className="btn btn-secondary btn-sm" onClick={onOpenWalkthrough}>
                      Start Quick Setup
                    </button>
                  )}
                </div>
              </div>
            ) : (
              linkRows.slice(0, 6).map((row) => {
                const record = linkMap.get(row.key);
                const rowEpc = row.clicks > 0 ? Math.round(row.saleAmountCents / row.clicks) : 0;
                const isSelected = selectedSlug === row.key;
                return (
                  <button
                    key={row.key}
                    type="button"
                    className={`ledger-row ${isSelected ? 'selected' : ''}`}
                    onClick={() => {
                      setSelectedSlug(row.key);
                      setHotSwapOpen(false);
                      if (record) setHotSwapUrl(record.url);
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div className="mono truncate" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                        /{row.key}
                      </div>
                      <div className="truncate" style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                        {record?.title || record?.url || 'Short link'}
                      </div>
                    </div>
                    <div className="ledger-hide-sm mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                      {row.clicks.toLocaleString()} clicks
                    </div>
                    <div className="ledger-hide-sm mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                      {formatCurrency(rowEpc)}/click
                    </div>
                    <div
                      className="mono"
                      style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--emerald-ink)', textAlign: 'right' }}
                    >
                      {formatCurrency(row.saleAmountCents)}
                    </div>
                  </button>
                );
              })
            )}

            {selectedSlug && (
              <div className="ledger-drawer">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <span
                      className="mono"
                      style={{ fontSize: 11, fontWeight: 700, color: 'var(--emerald-ink)', marginRight: 8 }}
                    >
                      LINK DETAILS · /{selectedSlug}
                    </span>
                    <span style={{ color: 'var(--ink)' }}>
                      {selectedSale
                        ? `${selectedSale.paymentProcessor === 'shopify' ? 'Shopify Order' : 'Stripe Order'} ${selectedSale.shopifyOrderId ? `#${selectedSale.shopifyOrderId}` : selectedSale.invoiceId || selectedSale.id} · ${formatCurrency(selectedSale.netAmountCents)} after tax (${formatMatchReason(selectedSale.attributionSource)})`
                        : selectedLinkRecord
                          ? `Sends visitors to ${selectedLinkRecord.url} · Sales & renewal tracking active`
                          : 'Counting clicks and sales automatically'}
                    </span>
                  </div>
                  {selectedLinkRecord && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => {
                        setHotSwapUrl(selectedLinkRecord.url);
                        setHotSwapOpen((v) => !v);
                      }}
                    >
                      {hotSwapOpen ? 'Close' : 'Change destination'}
                    </button>
                  )}
                </div>

                {hotSwapOpen && selectedLinkRecord && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <input
                      id="hotswap-dest-input"
                      className="input mono"
                      style={{ flex: 1, minWidth: 220, padding: '8px 10px', fontSize: 13 }}
                      value={hotSwapUrl}
                      onChange={(e) => setHotSwapUrl(e.target.value)}
                      aria-label="New destination URL"
                    />
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      disabled={savingSwap || !hotSwapUrl.trim()}
                      onClick={() => void handleSaveHotSwap()}
                    >
                      {savingSwap ? 'Saving…' : 'Save Destination'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Interactive Cross-Filtering Breakdowns */}
          <div className="breakdown-grid">
            <div className="ledger-card">
              <div className="breakdown-tabs">
                <div style={{ display: 'flex', gap: 14 }}>
                  <button
                    type="button"
                    className={`metric-tab ${geoTab === 'country' ? 'active' : ''}`}
                    style={{ padding: '4px 0' }}
                    onClick={() => setGeoTab('country')}
                  >
                    Countries
                  </button>
                  <button
                    type="button"
                    className={`metric-tab ${geoTab === 'city' ? 'active' : ''}`}
                    style={{ padding: '4px 0' }}
                    onClick={() => setGeoTab('city')}
                  >
                    Cities
                  </button>
                </div>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  {metric === 'sales' ? 'SALES' : metric === 'clicks' ? 'CLICKS' : 'SIGNUPS'}
                </span>
              </div>
              {geoRows.length === 0 ? (
                <div style={{ padding: 16, fontSize: 13, color: 'var(--ink-muted)' }}>No location data yet.</div>
              ) : (
                geoRows.map((row) => {
                  const maxVal = Math.max(...geoRows.map((r) => r.value), 1);
                  const pct = Math.max(4, Math.round((row.value / maxVal) * 86));
                  const label =
                    row.key === '(none)' ? 'Unknown' : geoTab === 'country' ? COUNTRY_NAMES[row.key] || row.key : row.key;
                  const active = filters[geoTab] === row.key;
                  return (
                    <button
                      key={row.key}
                      type="button"
                      className={`bar-row ${active ? 'active' : ''}`}
                      onClick={() => toggleDimensionFilter(geoTab, row.key)}
                    >
                      <span
                        className="bar-fill"
                        style={{
                          width: `${pct}%`,
                          background: active ? 'rgba(15, 81, 50, 0.16)' : 'rgba(20, 20, 19, 0.05)',
                        }}
                      />
                      <span className="bar-row-content truncate">{label}</span>
                      <span className="bar-row-val">
                        {metric === 'sales' ? formatCurrency(row.value) : row.value.toLocaleString()}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="ledger-card">
              <div className="breakdown-tabs">
                <div style={{ display: 'flex', gap: 14 }}>
                  <button
                    type="button"
                    className={`metric-tab ${sourceTab === 'referer' ? 'active' : ''}`}
                    style={{ padding: '4px 0' }}
                    onClick={() => setSourceTab('referer')}
                  >
                    Sources
                  </button>
                  <button
                    type="button"
                    className={`metric-tab ${sourceTab === 'device' ? 'active' : ''}`}
                    style={{ padding: '4px 0' }}
                    onClick={() => setSourceTab('device')}
                  >
                    Devices
                  </button>
                </div>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  {metric === 'sales' ? 'SALES' : metric === 'clicks' ? 'CLICKS' : 'SIGNUPS'}
                </span>
              </div>
              {sourceRows.length === 0 ? (
                <div style={{ padding: 16, fontSize: 13, color: 'var(--ink-muted)' }}>No source data yet.</div>
              ) : (
                sourceRows.map((row) => {
                  const maxVal = Math.max(...sourceRows.map((r) => r.value), 1);
                  const pct = Math.max(4, Math.round((row.value / maxVal) * 86));
                  const active = filters[sourceTab] === row.key;
                  return (
                    <button
                      key={row.key}
                      type="button"
                      className={`bar-row ${active ? 'active' : ''}`}
                      onClick={() => toggleDimensionFilter(sourceTab, row.key)}
                    >
                      <span
                        className="bar-fill"
                        style={{
                          width: `${pct}%`,
                          background: active ? 'rgba(15, 81, 50, 0.16)' : 'rgba(20, 20, 19, 0.05)',
                        }}
                      />
                      <span className="bar-row-content truncate">{row.key === '(none)' ? 'Unknown' : row.key}</span>
                      <span className="bar-row-val">
                        {metric === 'sales' ? formatCurrency(row.value) : row.value.toLocaleString()}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
