import { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Plus, X } from 'lucide-react';
import {
  updateLink,
  type AnalyticsEventRecord,
  type AnalyticsSaleRecord,
  type FolderRecord,
  type ShortLinkRecord,
  type TagRecord,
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
  alignComparisonSeries,
  EMPTY_HEATMAP,
  EMPTY_LAG,
  EMPTY_RECOVERY,
  EMPTY_WATERFALL,
  type GroupBy,
  type GroupRollupRow,
  type HeatmapResult,
  type MoneyWaterfall,
  type RecoverySummary,
  type TimeToPurchaseResult,
} from '../analytics/phase2.js';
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
import { CampaignsTab } from './CampaignsTab.js';
import { EventsView } from './EventsView.js';
import { FunnelTimingTab } from './FunnelTimingTab.js';
import { LinkDeepDive } from './LinkDeepDive.js';
import { LinksLedger } from './LinksLedger.js';
import { RecoveryTab } from './RecoveryTab.js';
import { TrendChart } from './TrendChart.js';

interface AnalyticsViewProps {
  userName?: string;
  filters: AnalyticsFilters;
  onChangeFilters: (next: AnalyticsFilters) => void;
  datasetVersion: number;
  subView: 'overview' | 'activity';
  onChangeSubView: (view: 'overview' | 'activity') => void;
  events: AnalyticsEventRecord[];
  links: ShortLinkRecord[];
  sales: AnalyticsSaleRecord[];
  folders: FolderRecord[];
  tags: TagRecord[];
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

type Level1Tab = 'links' | 'campaigns' | 'funnel' | 'recovery';
type RateTab = 'device' | 'os' | 'browser';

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
  os: 'System',
  slug: 'Link',
  qr: 'Traffic',
  utmSource: 'Campaign source',
  utmMedium: 'Campaign medium',
  utmCampaign: 'Campaign',
  folderId: 'Folder',
  tagId: 'Tag',
};

const RATE_TAB_LABELS: Record<RateTab, string> = {
  device: 'Devices',
  os: 'Systems',
  browser: 'Browsers',
};

const LEVEL1_TABS: ReadonlyArray<{ key: Level1Tab; label: string }> = [
  { key: 'links', label: 'Links' },
  { key: 'campaigns', label: 'Campaigns & Folders' },
  { key: 'funnel', label: 'Funnel & Timing' },
  { key: 'recovery', label: 'Money & Recovery' },
];

const MIN_RATE_CLICKS = 5;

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
  sales,
  folders,
  tags,
  hasActiveDomain = false,
  loading: _loading,
  showWalkthroughBanner,
  walkthroughCompleted,
  onOpenWalkthrough,
  onDismissWalkthrough,
  onOpenDomains,
  onCreateLink,
  onReload,
  onToast,
}: AnalyticsViewProps) {
  void _loading;
  const [metric, setMetric] = useState<MetricTab>('sales');
  const [compareEnabled, setCompareEnabled] = useState(true);
  const [totals, setTotals] = useState<OverviewTotals>({ clicks: 0, leads: 0, sales: 0, saleAmountCents: 0 });
  const [series, setSeries] = useState<TimeSeriesPoint[]>([]);
  const [priorSeries, setPriorSeries] = useState<TimeSeriesPoint[]>([]);
  const [seriesNowMs, setSeriesNowMs] = useState<number>(() => Date.now());

  const [level1Tab, setLevel1Tab] = useState<Level1Tab>('links');
  const [groupBy, setGroupBy] = useState<GroupBy>('folder');
  const [groupRows, setGroupRows] = useState<GroupRollupRow[]>([]);
  const [groupLoading, setGroupLoading] = useState(false);

  const [waterfall, setWaterfall] = useState<MoneyWaterfall>(EMPTY_WATERFALL);
  const [recovery, setRecovery] = useState<RecoverySummary>(EMPTY_RECOVERY);
  const [lag, setLag] = useState<TimeToPurchaseResult>(EMPTY_LAG);
  const [heatmap, setHeatmap] = useState<HeatmapResult>(EMPTY_HEATMAP);

  const [geoTab, setGeoTab] = useState<BreakdownDimension>('country');
  const [sourceTab, setSourceTab] = useState<BreakdownDimension>('referer');
  const [geoRows, setGeoRows] = useState<BreakdownRow[]>([]);
  const [sourceRows, setSourceRows] = useState<BreakdownRow[]>([]);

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

  const folderNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of folders) map.set(f.id, f.name);
    return map;
  }, [folders]);

  const tagNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tags) map.set(t.id, t.name);
    return map;
  }, [tags]);

  const loadAnalytics = useCallback(async () => {
    const saleUnit = metric === 'sales' ? 'saleAmount' : 'sales';
    const nowMs = Date.now();
    const priorRange = getPriorRange(filters.interval, nowMs);
    const [overview, priorOverview, geo, sources] = await Promise.all([
      duckDbEngine.getOverviewAndSeries(filters),
      priorRange && filters.interval !== '1h'
        ? duckDbEngine.getOverviewAndSeries(filters, priorRange)
        : Promise.resolve(null),
      duckDbEngine.getDimensionBreakdown(geoTab, metric, saleUnit, filters, 8),
      duckDbEngine.getDimensionBreakdown(sourceTab, metric, saleUnit, filters, 8),
    ]);
    setTotals(overview.totals);
    setSeries(overview.series);
    setPriorSeries(priorOverview?.series ?? []);
    setSeriesNowMs(nowMs);
    setGeoRows(geo.rows);
    setSourceRows(sources.rows);
  }, [filters, geoTab, sourceTab, metric]);

  const loadPerformance = useCallback(async () => {
    const priorRange = getPriorRange(filters.interval);
    const tzOffsetMin = -new Date().getTimezoneOffset();
    const [cur, prior, perf, devices, qr, wf, rec, lagRes, hm] = await Promise.all([
      duckDbEngine.getPeriodTotals(filters),
      priorRange ? duckDbEngine.getPeriodTotals(filters, priorRange) : Promise.resolve(null),
      duckDbEngine.getLinkPerformance(filters),
      duckDbEngine.getBuyRates('device', filters, 6),
      duckDbEngine.getQrSplit(filters),
      duckDbEngine.getMoneyWaterfall(filters),
      duckDbEngine.getAttributionRecovery(filters),
      duckDbEngine.getTimeToPurchase(filters),
      duckDbEngine.getBuyingHeatmap(filters, tzOffsetMin),
    ]);
    setPeriodTotals(cur);
    setPriorTotals(prior);
    setLinkPerf(perf);
    setDeviceRates(devices);
    setQrRows(qr);
    setWaterfall(wf);
    setRecovery(rec);
    setLag(lagRes);
    setHeatmap(hm);
  }, [filters]);

  const loadRates = useCallback(async () => {
    setRateRows(await duckDbEngine.getBuyRates(rateTab, filters, 6));
  }, [filters, rateTab]);

  const loadGroups = useCallback(async () => {
    setGroupLoading(true);
    try {
      setGroupRows(await duckDbEngine.getGroupRollup(groupBy, filters));
    } finally {
      setGroupLoading(false);
    }
  }, [filters, groupBy]);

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
    void loadGroups().catch(() => {});
  }, [loadGroups, datasetVersion]);

  const aligned = useMemo(
    () => alignComparisonSeries(filters.interval, series, priorSeries, seriesNowMs),
    [filters.interval, series, priorSeries, seriesNowMs],
  );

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

  function handleSelectGroup(g: GroupBy, key: string) {
    if (g === 'folder') {
      onChangeFilters({ ...filters, folderId: key });
    } else if (g === 'tag') {
      onChangeFilters({ ...filters, tagId: key });
    } else {
      onChangeFilters({ ...filters, utmCampaign: key });
    }
    setLevel1Tab('links');
  }

  function formatFilterValue(dim: keyof AnalyticsFilters, val: string): string {
    if (dim === 'folderId') return val === '(none)' ? 'No folder' : folderNameMap.get(val) ?? val;
    if (dim === 'tagId') return val === '(none)' ? 'Untagged' : tagNameMap.get(val) ?? val;
    if (dim === 'utmCampaign') return val === '(none)' ? 'No campaign' : val;
    if (dim === 'qr') return val === '1' ? 'QR code scans' : 'Link taps';
    if (dim === 'country') return val === '(none)' ? 'Unknown' : COUNTRY_NAMES[val] ?? val;
    return val === '(none)' ? 'Unknown' : val;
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
        const filterVal = row.key === 'QR code scans' ? '1' : '0';
        const active = filters.qr === filterVal;
        return (
          <button
            key={row.key}
            type="button"
            className={`bar-row ${active ? 'active' : ''}`}
            onClick={() => toggleDimensionFilter('qr', filterVal)}
          >
            {fill(active)}
            <span className="bar-row-content truncate">{label}</span>
            {value}
          </button>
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
                  {walkthroughCompleted ? 'Sales tracking is ready' : 'Get started in 2 minutes'}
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
            <div className="filter-chip-row" id="active-filter-chips">
              {activeFilterEntries.map(([dim, val]) => (
                <button
                  key={dim}
                  type="button"
                  className="filter-chip"
                  onClick={() => onChangeFilters({ ...filters, [dim]: undefined })}
                >
                  <span>
                    {FILTER_LABELS[dim] || dim}: {formatFilterValue(dim, val)}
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
            <section
              className={`insight-row ${insightsExpanded ? 'expanded' : ''}`}
              id="analytics-insights"
              aria-label="What needs attention"
            >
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

          {/* Trend chart with prior-period comparison overlay + mobile touch scrub */}
          <TrendChart
            metric={metric}
            onChangeMetric={setMetric}
            totals={totals}
            alignedSeries={aligned.points}
            hasPriorData={aligned.hasPriorData}
            compareEnabled={compareEnabled}
            onToggleCompare={() => setCompareEnabled((v) => !v)}
            compareLabel={compareLabel}
            interval={filters.interval}
          />

          {/* Level 1 switchable tabs */}
          <div className="level1-tabs" role="tablist" aria-label="Breakdown views">
            {LEVEL1_TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                id={`l1-tab-${t.key}`}
                aria-selected={level1Tab === t.key}
                className={`level1-tab ${level1Tab === t.key ? 'active' : ''}`}
                onClick={() => setLevel1Tab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {level1Tab === 'links' && (
            <>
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
                  {renderRateRows(qrRows, 'qr', 'No clicks yet in this date range.')}
                  {(qrRows.find((r) => r.key === 'QR code scans')?.clicks ?? 0) === 0 &&
                    qrRows.some((r) => r.clicks > 0) && (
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

          {level1Tab === 'campaigns' && (
            <CampaignsTab
              groupBy={groupBy}
              onChangeGroupBy={setGroupBy}
              rows={groupRows}
              totalNetCents={periodTotals.netCents}
              loading={groupLoading}
              onSelectGroup={handleSelectGroup}
            />
          )}

          {level1Tab === 'funnel' && <FunnelTimingTab totals={periodTotals} lag={lag} heatmap={heatmap} />}

          {level1Tab === 'recovery' && <RecoveryTab waterfall={waterfall} recovery={recovery} />}
        </>
      )}

      {deepDiveSlug && subView === 'overview' && (
        <LinkDeepDive
          slug={deepDiveSlug}
          filters={filters}
          datasetVersion={datasetVersion}
          linkRecord={linkMap.get(deepDiveSlug)}
          events={events}
          sales={sales}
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
