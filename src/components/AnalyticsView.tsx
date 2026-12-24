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
  buildKpis,
  buyRate,
  deriveInsights,
  EMPTY_TOTALS,
  formatCurrency,
  formatPct,
  getPriorRange,
  perClickCents,
  priorLabel,
  type Insight,
  type LedgerPreset,
  type LedgerSort,
  type LinkPerfRow,
  type PeriodTotals,
  type RateRow,
} from '../analytics/insights.js';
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
import { LinkDeepDive } from './LinkDeepDive.js';
import { LinksLedger } from './LinksLedger.js';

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
  browser: 'Browser',
  os: 'Phone/computer system',
  slug: 'Link',
  qr: 'QR',
  utmSource: 'Campaign source',
  utmMedium: 'Campaign medium',
  utmCampaign: 'Campaign',
};

type RateTab = 'device' | 'os' | 'browser';

const RATE_TAB_LABELS: Record<RateTab, string> = {
  device: 'Devices',
  os: 'Systems',
  browser: 'Browsers',
};

const MIN_RATE_CLICKS = 5;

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
  const [salesLedger, setSalesLedger] = useState<SaleLedgerRecord[]>([]);

  // Phase 1: period comparison, link ledger, buy rates, insights, deep-dive.
  const [periodTotals, setPeriodTotals] = useState<PeriodTotals>(EMPTY_TOTALS);
  const [priorTotals, setPriorTotals] = useState<PeriodTotals | null>(null);
  const [linkPerf, setLinkPerf] = useState<LinkPerfRow[]>([]);
  const [deviceRates, setDeviceRates] = useState<RateRow[]>([]);
  const [rateTab, setRateTab] = useState<RateTab>('device');
  const [rateRows, setRateRows] = useState<RateRow[]>([]);
  const [qrRows, setQrRows] = useState<RateRow[]>([]);
  const [ledgerPreset, setLedgerPreset] = useState<LedgerPreset>('all');
  const [ledgerSort, setLedgerSort] = useState<LedgerSort>('net');
  const [ledgerDir, setLedgerDir] = useState<'asc' | 'desc'>('desc');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [deepDiveSlug, setDeepDiveSlug] = useState<string | null>(null);
  const [insightsExpanded, setInsightsExpanded] = useState(false);

  const linkMap = useMemo(() => {
    const map = new Map<string, ShortLinkRecord>();
    for (const l of links) map.set(l.key, l);
    return map;
  }, [links]);

  const loadAnalytics = useCallback(async () => {
    const saleUnit = metric === 'sales' ? 'saleAmount' : 'sales';
    const [overview, geo, sources] = await Promise.all([
      duckDbEngine.getOverviewAndSeries(filters),
      duckDbEngine.getDimensionBreakdown(geoTab, metric, saleUnit, filters, 8),
      duckDbEngine.getDimensionBreakdown(sourceTab, metric, saleUnit, filters, 8),
    ]);
    setTotals(overview.totals);
    setSeries(overview.series);
    setGeoRows(geo.rows);
    setSourceRows(sources.rows);
  }, [filters, geoTab, sourceTab, metric]);

  const loadPerformance = useCallback(async () => {
    const priorRange = getPriorRange(filters.interval);
    const [cur, prior, perf, devices, qr] = await Promise.all([
      duckDbEngine.getPeriodTotals(filters),
      priorRange ? duckDbEngine.getPeriodTotals(filters, priorRange) : Promise.resolve(null),
      duckDbEngine.getLinkPerformance(filters),
      duckDbEngine.getBuyRates('device', filters, 6),
      duckDbEngine.getQrSplit(filters),
    ]);
    setPeriodTotals(cur);
    setPriorTotals(prior);
    setLinkPerf(perf);
    setDeviceRates(devices);
    setQrRows(qr);
  }, [filters]);

  const loadRates = useCallback(async () => {
    setRateRows(await duckDbEngine.getBuyRates(rateTab, filters, 6));
  }, [filters, rateTab]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics, datasetVersion]);

  useEffect(() => {
    void loadPerformance().catch(() => {});
  }, [loadPerformance, datasetVersion]);

  useEffect(() => {
    void loadRates().catch(() => {});
  }, [loadRates, datasetVersion]);

  useEffect(() => {
    fetchConversionsLedger()
      .then((res) => setSalesLedger(res.sales ?? []))
      .catch(() => {});
  }, [datasetVersion]);

  const overallPerClick = perClickCents(periodTotals);
  const kpis = useMemo(() => buildKpis(periodTotals, priorTotals), [periodTotals, priorTotals]);
  const insights = useMemo(
    () => deriveInsights({ totals: periodTotals, links: linkPerf, devices: deviceRates }),
    [periodTotals, linkPerf, deviceRates],
  );
  const compareLabel = priorLabel(filters.interval);
  const closeDeepDive = useCallback(() => setDeepDiveSlug(null), []);

  function handleInsight(insight: Insight) {
    if (insight.action.type === 'open-link') {
      setDeepDiveSlug(insight.action.slug);
    } else {
      onChangeFilters({ ...filters, device: insight.action.value });
    }
  }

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

  async function handleSaveDestination(slug: string, url: string): Promise<boolean> {
    const record = linkMap.get(slug);
    if (!record) return false;
    try {
      await updateLink(record.id, { url });
      await onReload();
      onToast(`Updated where /${slug} sends visitors`);
      return true;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not update destination');
      return false;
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

  const firstName = userName.split(' ')[0] || '';
  const greeting = firstName && firstName.toLowerCase() !== 'hello' ? `Good morning, ${firstName}` : 'Good morning';

  function renderRateRows(rows: RateRow[], dim: RateTab | 'qr', emptyText: string) {
    const shown = rows.filter((r) => r.clicks > 0 || r.orders > 0);
    if (shown.length === 0) {
      return <div style={{ padding: 16, fontSize: 13, color: 'var(--ink-muted)' }}>{emptyText}</div>;
    }
    const rates = shown.map((r) => (r.clicks >= MIN_RATE_CLICKS ? buyRate(r) ?? 0 : 0));
    const best = Math.max(...rates, 0);
    return shown.map((row, idx) => {
      const enough = row.clicks >= MIN_RATE_CLICKS;
      const rate = rates[idx] ?? 0;
      const pct = best > 0 && enough ? Math.max(4, Math.round((rate / best) * 86)) : 4;
      const label = row.key === '(none)' ? 'Unknown' : row.key;
      const value = (
        <span className="bar-row-val">
          {enough ? formatPct(rate) : '—'}
          <span className="bar-row-sub"> · {row.clicks.toLocaleString()} clicks</span>
        </span>
      );
      const fill = (active: boolean) => (
        <span
          className="bar-fill"
          style={{
            width: `${pct}%`,
            background: active ? 'rgba(15, 81, 50, 0.16)' : 'rgba(15, 81, 50, 0.07)',
          }}
        />
      );
      if (dim === 'qr') {
        return (
          <div key={row.key} className="bar-row bar-row-static">
            {fill(false)}
            <span className="bar-row-content truncate">{label}</span>
            {value}
          </div>
        );
      }
      const active = filters[dim] === row.key;
      return (
        <button
          key={row.key}
          type="button"
          className={`bar-row ${active ? 'active' : ''}`}
          onClick={() => toggleDimensionFilter(dim, row.key)}
          title={enough ? undefined : 'Not enough clicks yet to judge'}
        >
          {fill(active)}
          <span className="bar-row-content truncate">{label}</span>
          {value}
        </button>
      );
    });
  }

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

          {/* Level 0: KPI strip with prior-period deltas */}
          <section className="kpi-strip" id="analytics-kpis" aria-label="Key numbers">
            {kpis.map((k) => (
              <div key={k.key} className="kpi-card" id={`kpi-${k.key}`}>
                <span className="kpi-label">{k.label}</span>
                <span className="kpi-val">{k.value}</span>
                <span className="kpi-sub">
                  {k.delta && (
                    <span className={`delta delta-${k.delta.tone}`} title={compareLabel}>
                      {k.delta.label}
                    </span>
                  )}
                  <span className="truncate">{k.sub}</span>
                </span>
              </div>
            ))}
          </section>
          {compareLabel && (
            <p className="kpi-compare-note">Changes compare this period {compareLabel.replace(/^vs /, 'with the ')}.</p>
          )}

          {/* Level 0: plain-English insight alerts */}
          {insights.length > 0 && (
            <section className={`insight-row ${insightsExpanded ? 'expanded' : ''}`} id="analytics-insights" aria-label="What needs attention">
              {insights.map((ins) => (
                <button
                  key={ins.kind}
                  type="button"
                  className={`insight-card insight-${ins.tone}`}
                  id={`insight-${ins.kind}`}
                  onClick={() => handleInsight(ins)}
                >
                  <span className="insight-tag">{ins.tag}</span>
                  <strong>{ins.headline}</strong>
                  <span>{ins.body}</span>
                </button>
              ))}
              {insights.length > 2 && !insightsExpanded && (
                <button type="button" className="insight-more" onClick={() => setInsightsExpanded(true)}>
                  Show 1 more alert
                </button>
              )}
            </section>
          )}

          {/* Trend chart */}
          <section className="surface-card" style={{ marginBottom: 18 }}>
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

          {/* Level 1: sortable link ledger (opens Level 2 deep-dive) */}
          <LinksLedger
            rows={linkPerf}
            linkMap={linkMap}
            overallPerClickCents={overallPerClick}
            preset={ledgerPreset}
            onChangePreset={setLedgerPreset}
            sort={ledgerSort}
            direction={ledgerDir}
            onChangeSort={(s, d) => {
              setLedgerSort(s);
              setLedgerDir(d);
            }}
            search={ledgerSearch}
            onChangeSearch={setLedgerSearch}
            selectedSlug={deepDiveSlug}
            onOpen={setDeepDiveSlug}
            onCreateLink={onCreateLink}
            onOpenWalkthrough={onOpenWalkthrough}
          />

          {/* Who buys: buy rate by device/system/browser + QR vs. link taps */}
          <div className="breakdown-grid">
            <div className="ledger-card" id="buy-rate-card">
              <div className="breakdown-tabs">
                <div style={{ display: 'flex', gap: 14 }}>
                  {(Object.keys(RATE_TAB_LABELS) as RateTab[]).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      className={`metric-tab ${rateTab === tab ? 'active' : ''}`}
                      style={{ padding: '4px 0' }}
                      onClick={() => setRateTab(tab)}
                    >
                      {RATE_TAB_LABELS[tab]}
                    </button>
                  ))}
                </div>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  BUY RATE
                </span>
              </div>
              {renderRateRows(rateRows, rateTab, 'No clicks yet in this date range.')}
            </div>

            <div className="ledger-card" id="qr-split-card">
              <div className="breakdown-tabs">
                <strong style={{ fontSize: 13 }}>QR code scans vs. link taps</strong>
                <span className="mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                  BUY RATE
                </span>
              </div>
              {renderRateRows(
                qrRows,
                'qr',
                'No clicks yet in this date range.',
              )}
              {(qrRows.find((r) => r.key === 'QR code scans')?.clicks ?? 0) === 0 && qrRows.some((r) => r.clicks > 0) && (
                <p style={{ margin: 0, padding: '4px 16px 14px', fontSize: 12, color: 'var(--ink-muted)' }}>
                  No QR scans yet. Print a QR code for packaging, flyers, or events to compare it here.
                </p>
              )}
            </div>
          </div>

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

      {deepDiveSlug && subView === 'overview' && (
        <LinkDeepDive
          slug={deepDiveSlug}
          filters={filters}
          datasetVersion={datasetVersion}
          linkRecord={linkMap.get(deepDiveSlug)}
          sales={salesLedger}
          overallPerClickCents={overallPerClick}
          onClose={closeDeepDive}
          onSaveDestination={(url) => handleSaveDestination(deepDiveSlug, url)}
          onFilterToLink={() => {
            onChangeFilters({ ...filters, slug: deepDiveSlug });
            setDeepDiveSlug(null);
          }}
        />
      )}
    </div>
  );
}
