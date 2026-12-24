/**
 * Pure, deterministic helpers for Trend Chart comparison polish and Analytics
 * Phase 2 (Campaigns/Folders/Tags rollups, Money Kept Waterfall, Attribution
 * Recovery, Time-to-Purchase histogram, Day × Time buying heatmap, and
 * zero-PII Level 3 Buyer Journey traces).
 */

import type { AnalyticsEventRecord, AnalyticsSaleRecord, FolderRecord, ShortLinkRecord, TagRecord } from '../api.js';
import type { IntervalKey, TimeSeriesPoint } from '../duckdb/engine.js';
import { addEventToTotals, EMPTY_TOTALS, formatCurrency, LOST_SALE_STATUSES, type PeriodTotals } from './insights.js';

function isLostStatus(status: string | undefined): boolean {
  return (LOST_SALE_STATUSES as readonly string[]).includes(status ?? '');
}

function isDisputedStatus(status: string | undefined): boolean {
  return status === 'disputed' || status === 'dispute_lost';
}

function isRefundedOrPartial(status: string | undefined): boolean {
  return status === 'refunded' || status === 'partial_refund';
}

// ─── 1. Chart Series Alignment (Current vs. Prior Period) ────────────────────

export interface AlignedSeriesPoint extends TimeSeriesPoint {
  priorBucket?: string;
  priorClicks: number;
  priorLeads: number;
  priorSales: number;
  priorSaleAmountCents: number;
}

export interface AlignedSeriesResult {
  points: AlignedSeriesPoint[];
  hasPriorData: boolean;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatUtcDayBucket(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function formatUtcHourBucket(ms: number): string {
  const d = new Date(ms);
  return `${formatUtcDayBucket(ms)} ${pad2(d.getUTCHours())}:00`;
}

function floorUtcHour(ms: number): number {
  return Math.floor(ms / HOUR_MS) * HOUR_MS;
}

function floorUtcDay(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

export function alignComparisonSeries(
  interval: IntervalKey,
  currentSeries: TimeSeriesPoint[],
  priorSeries: TimeSeriesPoint[],
  nowMs = Date.now(),
): AlignedSeriesResult {
  if (interval === 'all' || interval === '1h') {
    return {
      points: currentSeries.map((pt) => ({
        ...pt,
        priorClicks: 0,
        priorLeads: 0,
        priorSales: 0,
        priorSaleAmountCents: 0,
      })),
      hasPriorData: false,
    };
  }

  const isHourly = interval === '24h';
  const spanDays = interval === '7d' ? 7 : interval === '30d' ? 30 : 90;
  const spanMs = isHourly ? 24 * HOUR_MS : spanDays * DAY_MS;
  const stepMs = isHourly ? HOUR_MS : DAY_MS;
  const floorFn = isHourly ? floorUtcHour : floorUtcDay;
  const fmt = isHourly ? formatUtcHourBucket : formatUtcDayBucket;

  const curStart = floorFn(nowMs - spanMs);
  const curEnd = floorFn(nowMs);
  const priorStart = floorFn(nowMs - 2 * spanMs);

  const curMap = new Map<string, TimeSeriesPoint>();
  for (const pt of currentSeries) curMap.set(pt.bucket, pt);
  const priorMap = new Map<string, TimeSeriesPoint>();
  for (const pt of priorSeries) priorMap.set(pt.bucket, pt);

  const count = Math.max(1, Math.floor((curEnd - curStart) / stepMs) + 1);
  const points: AlignedSeriesPoint[] = [];
  let hasPriorData = false;

  for (let i = 0; i < count; i += 1) {
    const bucket = fmt(curStart + i * stepMs);
    const priorBucket = fmt(priorStart + i * stepMs);
    const cur = curMap.get(bucket);
    const prev = priorMap.get(priorBucket);
    if (prev && (prev.clicks > 0 || prev.leads > 0 || prev.sales > 0 || prev.saleAmountCents > 0)) {
      hasPriorData = true;
    }
    points.push({
      bucket,
      clicks: cur?.clicks ?? 0,
      leads: cur?.leads ?? 0,
      sales: cur?.sales ?? 0,
      saleAmountCents: cur?.saleAmountCents ?? 0,
      priorBucket,
      priorClicks: prev?.clicks ?? 0,
      priorLeads: prev?.leads ?? 0,
      priorSales: prev?.sales ?? 0,
      priorSaleAmountCents: prev?.saleAmountCents ?? 0,
    });
  }

  return { points, hasPriorData };
}

// ─── 2. Campaigns, Folders & Tags Rollups ────────────────────────────────────

export type GroupBy = 'folder' | 'tag' | 'campaign';

export interface GroupRollupRow extends PeriodTotals {
  key: string;
  label: string;
  color?: string;
  linkCount: number;
}

export function aggregateGroupRollup(
  groupBy: GroupBy,
  events: AnalyticsEventRecord[],
  links: ShortLinkRecord[],
  folders: FolderRecord[],
  tags: TagRecord[],
): GroupRollupRow[] {
  const linkById = new Map<string, ShortLinkRecord>();
  const linkBySlug = new Map<string, ShortLinkRecord>();
  for (const l of links) {
    linkById.set(l.id, l);
    linkBySlug.set(l.key, l);
  }
  const folderById = new Map<string, FolderRecord>();
  for (const f of folders) folderById.set(f.id, f);
  const tagById = new Map<string, TagRecord>();
  for (const t of tags) tagById.set(t.id, t);

  const groups = new Map<string, { row: GroupRollupRow; seenLinks: Set<string> }>();

  const ensureGroup = (key: string, label: string, color?: string) => {
    let entry = groups.get(key);
    if (!entry) {
      entry = {
        row: { key, label, color, linkCount: 0, ...EMPTY_TOTALS },
        seenLinks: new Set<string>(),
      };
      groups.set(key, entry);
    }
    return entry;
  };

  for (const ev of events) {
    const link = linkById.get(ev.linkId) ?? linkBySlug.get(ev.slug);
    const linkKey = link?.id || ev.linkId || ev.slug;

    if (groupBy === 'folder') {
      const fid = link?.folderId || '';
      const folder = fid ? folderById.get(fid) : undefined;
      const key = folder ? folder.id : fid || '(none)';
      const label = folder?.name || (fid ? fid : 'No folder');
      const entry = ensureGroup(key, label);
      addEventToTotals(entry.row, ev);
      if (linkKey) entry.seenLinks.add(linkKey);
    } else if (groupBy === 'tag') {
      const tagIds = (link?.tagIds ?? []).filter(Boolean);
      if (tagIds.length === 0) {
        const entry = ensureGroup('(none)', 'Untagged');
        addEventToTotals(entry.row, ev);
        if (linkKey) entry.seenLinks.add(linkKey);
      } else {
        for (const tid of tagIds) {
          const tag = tagById.get(tid);
          const entry = ensureGroup(tid, tag?.name || tid, tag?.color);
          addEventToTotals(entry.row, ev);
          if (linkKey) entry.seenLinks.add(linkKey);
        }
      }
    } else {
      const raw = (ev.utmCampaign || link?.utmCampaign || '').trim();
      const key = raw || '(none)';
      const label = raw || 'No campaign';
      const entry = ensureGroup(key, label);
      addEventToTotals(entry.row, ev);
      if (linkKey) entry.seenLinks.add(linkKey);
    }
  }

  return Array.from(groups.values())
    .map(({ row, seenLinks }) => ({ ...row, linkCount: seenLinks.size }))
    .sort((a, b) => b.netCents - a.netCents || b.clicks - a.clicks || a.label.localeCompare(b.label));
}

// ─── 3. Money Kept Waterfall ─────────────────────────────────────────────────

export interface MoneyWaterfall {
  grossCents: number;
  taxCents: number;
  refundedCents: number;
  disputedCents: number;
  netKeptCents: number;
  orderCount: number;
  activeOrders: number;
  refundedOrders: number;
  disputedOrders: number;
}

export const EMPTY_WATERFALL: MoneyWaterfall = {
  grossCents: 0,
  taxCents: 0,
  refundedCents: 0,
  disputedCents: 0,
  netKeptCents: 0,
  orderCount: 0,
  activeOrders: 0,
  refundedOrders: 0,
  disputedOrders: 0,
};

export function aggregateMoneyWaterfall(sales: AnalyticsSaleRecord[]): MoneyWaterfall {
  const out: MoneyWaterfall = { ...EMPTY_WATERFALL };
  for (const s of sales) {
    out.orderCount += 1;
    const tax = Number(s.taxCents) || 0;
    const net = Number(s.netAmountCents) || 0;
    const gross = Math.max(Number(s.grossAmountCents) || 0, net + tax);
    const refunded = Number(s.refundedCents) || 0;
    const effective = Number(s.effectiveCents) || 0;
    const status = s.status ?? '';

    out.grossCents += gross;
    out.taxCents += tax;
    out.refundedCents += refunded;

    if (isDisputedStatus(status)) {
      out.disputedCents += Math.max(0, net - refunded);
      out.disputedOrders += 1;
    }
    if (isRefundedOrPartial(status)) {
      out.refundedOrders += 1;
    }
    if (!isLostStatus(status)) {
      out.activeOrders += 1;
      out.netKeptCents += effective;
    }
  }
  return out;
}

// ─── 4. Attribution Recovery Proof ───────────────────────────────────────────

export type RecoveryBucket = 'link_click' | 'promo_code' | 'returning_buyer';

export interface RecoveryRow {
  bucket: RecoveryBucket;
  label: string;
  orders: number;
  netCents: number;
  sharePct: number;
}

export interface RecoverySummary {
  rows: RecoveryRow[];
  totalOrders: number;
  totalNetCents: number;
  recoveredOrders: number;
  recoveredNetCents: number;
  recoveredSharePct: number;
}

export const RECOVERY_LABELS: Record<RecoveryBucket, string> = {
  link_click: 'Direct link click',
  promo_code: 'Backup discount code',
  returning_buyer: 'Returning buyer',
};

export function normalizeRecoveryBucket(src: string | undefined | null): RecoveryBucket {
  const s = (src ?? '').toLowerCase();
  if (s.includes('promo') || s.includes('discount') || s.includes('coupon')) return 'promo_code';
  if (
    s.includes('customer') ||
    s.includes('lead') ||
    s.includes('sub') ||
    s.includes('repeat') ||
    s.includes('renewal')
  ) {
    return 'returning_buyer';
  }
  return 'link_click';
}

export const EMPTY_RECOVERY: RecoverySummary = {
  rows: [
    { bucket: 'link_click', label: RECOVERY_LABELS.link_click, orders: 0, netCents: 0, sharePct: 0 },
    { bucket: 'promo_code', label: RECOVERY_LABELS.promo_code, orders: 0, netCents: 0, sharePct: 0 },
    { bucket: 'returning_buyer', label: RECOVERY_LABELS.returning_buyer, orders: 0, netCents: 0, sharePct: 0 },
  ],
  totalOrders: 0,
  totalNetCents: 0,
  recoveredOrders: 0,
  recoveredNetCents: 0,
  recoveredSharePct: 0,
};

export function aggregateRecovery(sales: AnalyticsSaleRecord[]): RecoverySummary {
  const totals: Record<RecoveryBucket, { orders: number; netCents: number }> = {
    link_click: { orders: 0, netCents: 0 },
    promo_code: { orders: 0, netCents: 0 },
    returning_buyer: { orders: 0, netCents: 0 },
  };
  let totalOrders = 0;
  let totalNetCents = 0;

  for (const s of sales) {
    if (isLostStatus(s.status)) continue;
    const bucket = normalizeRecoveryBucket(s.attributionSource);
    const net = Number(s.effectiveCents) || 0;
    totals[bucket].orders += 1;
    totals[bucket].netCents += net;
    totalOrders += 1;
    totalNetCents += net;
  }

  const order: RecoveryBucket[] = ['link_click', 'promo_code', 'returning_buyer'];
  const share = (net: number) => (totalNetCents > 0 ? Math.round((net / totalNetCents) * 100) : 0);
  const rows: RecoveryRow[] = order.map((bucket) => ({
    bucket,
    label: RECOVERY_LABELS[bucket],
    orders: totals[bucket].orders,
    netCents: totals[bucket].netCents,
    sharePct: share(totals[bucket].netCents),
  }));
  const recoveredOrders = totals.promo_code.orders + totals.returning_buyer.orders;
  const recoveredNetCents = totals.promo_code.netCents + totals.returning_buyer.netCents;

  return {
    rows,
    totalOrders,
    totalNetCents,
    recoveredOrders,
    recoveredNetCents,
    recoveredSharePct: share(recoveredNetCents),
  };
}

// ─── 5. Time-to-Purchase Histogram ───────────────────────────────────────────

export type LagBucketKey = '<1h' | 'same-day' | '1-3d' | '4-7d' | '8-30d' | '30d+';

export interface LagBucketRow {
  key: LagBucketKey;
  label: string;
  count: number;
  sharePct: number;
}

export interface TimeToPurchaseResult {
  buckets: LagBucketRow[];
  medianSeconds: number | null;
  matchedOrders: number;
  unmatchedOrders: number;
}

export const LAG_BUCKET_DEFS: ReadonlyArray<{ key: LagBucketKey; label: string }> = [
  { key: '<1h', label: 'Under 1 hour' },
  { key: 'same-day', label: 'Same day' },
  { key: '1-3d', label: '1–3 days' },
  { key: '4-7d', label: '4–7 days' },
  { key: '8-30d', label: '8–30 days' },
  { key: '30d+', label: '30+ days' },
];

export function lagBucketForSeconds(seconds: number): LagBucketKey {
  if (seconds < 3600) return '<1h';
  if (seconds < 86_400) return 'same-day';
  if (seconds < 3 * 86_400) return '1-3d';
  if (seconds < 7 * 86_400) return '4-7d';
  if (seconds < 30 * 86_400) return '8-30d';
  return '30d+';
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return 'Under 1 min';
  if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
  if (seconds < 86_400) {
    const hrs = seconds / 3600;
    const text = hrs >= 10 ? String(Math.round(hrs)) : hrs.toFixed(1);
    return `${text} ${Number(text) === 1 ? 'hour' : 'hours'}`;
  }
  const days = seconds / 86_400;
  const text = days >= 10 ? String(Math.round(days)) : days.toFixed(1);
  return `${text} ${Number(text) === 1 ? 'day' : 'days'}`;
}

export const EMPTY_LAG: TimeToPurchaseResult = {
  buckets: LAG_BUCKET_DEFS.map((d) => ({ ...d, count: 0, sharePct: 0 })),
  medianSeconds: null,
  matchedOrders: 0,
  unmatchedOrders: 0,
};

export function summarizeLagSeconds(lags: number[], unmatchedOrders: number): TimeToPurchaseResult {
  const counts: Record<LagBucketKey, number> = {
    '<1h': 0,
    'same-day': 0,
    '1-3d': 0,
    '4-7d': 0,
    '8-30d': 0,
    '30d+': 0,
  };
  for (const s of lags) {
    counts[lagBucketForSeconds(s)] += 1;
  }
  const matched = lags.length;
  let medianSeconds: number | null = null;
  if (matched > 0) {
    const sorted = [...lags].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    medianSeconds =
      sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  }
  return {
    buckets: LAG_BUCKET_DEFS.map((d) => ({
      ...d,
      count: counts[d.key],
      sharePct: matched > 0 ? Math.round((counts[d.key] / matched) * 100) : 0,
    })),
    medianSeconds,
    matchedOrders: matched,
    unmatchedOrders,
  };
}

export function aggregateTimeToPurchase(
  sales: AnalyticsSaleRecord[],
  events: AnalyticsEventRecord[],
): TimeToPurchaseResult {
  const clickTimesByKey = new Map<string, number[]>();
  for (const ev of events) {
    if (ev.eventType !== 'click') continue;
    const key = ev.clickId || ev.id;
    const ms = Date.parse(ev.timestamp);
    if (!key || Number.isNaN(ms)) continue;
    const list = clickTimesByKey.get(key);
    if (list) list.push(ms);
    else clickTimesByKey.set(key, [ms]);
  }

  const lags: number[] = [];
  let unmatched = 0;

  for (const s of sales) {
    if (isLostStatus(s.status)) continue;
    const saleMs = Date.parse(s.createdAt);
    if (!s.clickId || Number.isNaN(saleMs)) {
      unmatched += 1;
      continue;
    }
    const candidates = clickTimesByKey.get(s.clickId);
    if (!candidates || candidates.length === 0) {
      unmatched += 1;
      continue;
    }
    let bestClickMs = -1;
    for (const cMs of candidates) {
      if (cMs <= saleMs && cMs > bestClickMs) bestClickMs = cMs;
    }
    if (bestClickMs < 0) {
      unmatched += 1;
      continue;
    }
    lags.push(Math.max(0, (saleMs - bestClickMs) / 1000));
  }

  return summarizeLagSeconds(lags, unmatched);
}

// ─── 6. Day × Time Buying Heatmap ────────────────────────────────────────────

export const HEATMAP_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
export const HEATMAP_SLOTS = ['12a', '4a', '8a', '12p', '4p', '8p'] as const;
export const HEATMAP_SLOT_LABELS = ['12a–4a', '4a–8a', '8a–12p', '12p–4p', '4p–8p', '8p–12a'] as const;

export interface HeatmapCell {
  orders: number;
  netCents: number;
  intensity: 0 | 1 | 2 | 3 | 4;
}

export interface HeatmapResult {
  days: readonly string[];
  slots: readonly string[];
  slotLabels: readonly string[];
  cells: HeatmapCell[][];
  maxOrders: number;
  totalOrders: number;
  peak: { dayLabel: string; slotLabel: string; orders: number; netCents: number } | null;
}

export function buildHeatmapFromBuckets(
  buckets: Array<{ dayIdx: number; slotIdx: number; orders: number; netCents: number }>,
): HeatmapResult {
  const cells: HeatmapCell[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 6 }, () => ({ orders: 0, netCents: 0, intensity: 0 as 0 | 1 | 2 | 3 | 4 })),
  );
  let maxOrders = 0;
  let totalOrders = 0;
  let peak: HeatmapResult['peak'] = null;

  for (const b of buckets) {
    if (b.dayIdx < 0 || b.dayIdx > 6 || b.slotIdx < 0 || b.slotIdx > 5) continue;
    const cell = cells[b.dayIdx]![b.slotIdx]!;
    cell.orders += b.orders;
    cell.netCents += b.netCents;
    totalOrders += b.orders;
    if (cell.orders > maxOrders) {
      maxOrders = cell.orders;
    }
  }

  for (let d = 0; d < 7; d += 1) {
    for (let s = 0; s < 6; s += 1) {
      const cell = cells[d]![s]!;
      if (cell.orders > 0 && maxOrders > 0) {
        const ratio = cell.orders / maxOrders;
        cell.intensity = ratio >= 0.75 ? 4 : ratio >= 0.5 ? 3 : ratio >= 0.25 ? 2 : 1;
        if (
          !peak ||
          cell.orders > peak.orders ||
          (cell.orders === peak.orders && cell.netCents > peak.netCents)
        ) {
          peak = {
            dayLabel: HEATMAP_DAYS[d]!,
            slotLabel: HEATMAP_SLOT_LABELS[s]!,
            orders: cell.orders,
            netCents: cell.netCents,
          };
        }
      }
    }
  }

  return {
    days: HEATMAP_DAYS,
    slots: HEATMAP_SLOTS,
    slotLabels: HEATMAP_SLOT_LABELS,
    cells,
    maxOrders,
    totalOrders,
    peak,
  };
}

export const EMPTY_HEATMAP: HeatmapResult = buildHeatmapFromBuckets([]);

export function aggregateBuyingHeatmap(
  sales: AnalyticsSaleRecord[],
  tzOffsetMinutes: number,
): HeatmapResult {
  const offsetMs = tzOffsetMinutes * 60_000;
  const map = new Map<string, { dayIdx: number; slotIdx: number; orders: number; netCents: number }>();

  for (const s of sales) {
    if (isLostStatus(s.status)) continue;
    const ms = Date.parse(s.createdAt);
    if (Number.isNaN(ms)) continue;
    const local = new Date(ms + offsetMs);
    const utcDay = local.getUTCDay(); // 0 = Sun .. 6 = Sat
    const dayIdx = (utcDay + 6) % 7; // 0 = Mon .. 6 = Sun
    const slotIdx = Math.floor(local.getUTCHours() / 4);
    const key = `${dayIdx}:${slotIdx}`;
    const entry = map.get(key) ?? { dayIdx, slotIdx, orders: 0, netCents: 0 };
    entry.orders += 1;
    entry.netCents += Number(s.effectiveCents) || 0;
    map.set(key, entry);
  }

  return buildHeatmapFromBuckets(Array.from(map.values()));
}

// ─── 7. Level 3 Zero-PII Buyer Journey Trace ─────────────────────────────────

export interface JourneyStep {
  tone: 'good' | 'warn' | 'muted' | 'bad';
  label: string;
  detail: string;
  timeLabel: string;
}

export interface OrderJourney {
  steps: JourneyStep[];
  whereLabel: string;
  lagLabel: string | null;
  matchLabel: string;
}

function formatStepTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function formatWhereFromEvent(ev: AnalyticsEventRecord | undefined): string {
  if (!ev) return '—';
  const place = [ev.city, ev.country].filter(Boolean).join(', ');
  const tech = [ev.device, ev.browser].filter(Boolean).join(' · ');
  const parts = [place, tech].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

export function buildOrderJourney(
  sale: AnalyticsSaleRecord,
  events: AnalyticsEventRecord[],
  linkTitle?: string,
): OrderJourney {
  const bucket = normalizeRecoveryBucket(sale.attributionSource);
  const matchLabel = RECOVERY_LABELS[bucket];
  const saleMs = Date.parse(sale.createdAt);

  // Match click strictly by clickId (or event id for seeded clicks), preferring latest click before sale.
  const matchingClicks = sale.clickId
    ? events.filter(
        (e) => e.eventType === 'click' && (e.clickId === sale.clickId || e.id === sale.clickId),
      )
    : [];
  const beforeSale = matchingClicks.filter((e) => {
    const ms = Date.parse(e.timestamp);
    return !Number.isNaN(ms) && (Number.isNaN(saleMs) || ms <= saleMs);
  });
  const clickEvent = (beforeSale.length > 0 ? beforeSale : matchingClicks).sort(
    (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp),
  )[0];

  const leadEvent = sale.clickId
    ? events
        .filter((e) => {
          if (e.eventType !== 'lead' || e.clickId !== sale.clickId) return false;
          const ms = Date.parse(e.timestamp);
          return !Number.isNaN(ms) && (Number.isNaN(saleMs) || ms <= saleMs);
        })
        .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))[0]
    : undefined;

  const saleEvent = events.find((e) => e.id === sale.eventId);
  const whereLabel = formatWhereFromEvent(clickEvent ?? saleEvent);

  const clickMs = clickEvent ? Date.parse(clickEvent.timestamp) : NaN;
  const lagSeconds =
    !Number.isNaN(clickMs) && !Number.isNaN(saleMs) && saleMs >= clickMs
      ? (saleMs - clickMs) / 1000
      : null;
  const lagLabel = lagSeconds !== null ? formatDuration(lagSeconds) : null;

  const steps: JourneyStep[] = [];

  if (clickEvent) {
    const via = clickEvent.qr === 1
      ? 'QR code scan'
      : clickEvent.referer && clickEvent.referer !== '(direct)'
        ? `from ${clickEvent.referer}`
        : 'direct tap';
    steps.push({
      tone: 'good',
      label: `${clickEvent.qr === 1 ? 'Scanned' : 'Tapped'} /${sale.slug} (${via})`,
      detail: linkTitle || (whereLabel !== '—' ? whereLabel : 'Short link click'),
      timeLabel: formatStepTime(clickEvent.timestamp),
    });
  } else {
    steps.push({
      tone: 'muted',
      label: bucket === 'promo_code' ? 'Matched via backup discount code' : bucket === 'returning_buyer' ? 'Matched returning buyer' : 'Direct order match',
      detail: 'No browser click cookie was available for this order.',
      timeLabel: '',
    });
  }

  if (leadEvent) {
    steps.push({
      tone: 'warn',
      label: leadEvent.eventName ? leadEvent.eventName : 'Started checkout or signed up',
      detail: 'Saved before payment completed.',
      timeLabel: formatStepTime(leadEvent.timestamp),
    });
  }

  const orderId = sale.shopifyOrderId ? `#${sale.shopifyOrderId}` : sale.invoiceId || sale.id;
  const processor = sale.paymentProcessor === 'shopify' ? 'Shopify' : 'Stripe';
  const gross = Math.max(sale.grossAmountCents, sale.netAmountCents + sale.taxCents);
  const taxPart = sale.taxCents > 0 ? ` · ${formatCurrency(sale.taxCents)} tax removed` : '';
  const lagPart = lagLabel ? ` (${lagLabel} after click)` : '';

  steps.push({
    tone: 'good',
    label: `${processor} order ${orderId} paid${lagPart}`,
    detail: `${formatCurrency(gross)} gross${taxPart} → ${formatCurrency(sale.netAmountCents)} net`,
    timeLabel: formatStepTime(sale.createdAt),
  });

  if (sale.status === 'partial_refund' || sale.status === 'refunded') {
    steps.push({
      tone: 'bad',
      label: sale.status === 'refunded' ? 'Order refunded' : 'Partial refund issued',
      detail: `${formatCurrency(sale.refundedCents)} refunded · ${formatCurrency(sale.effectiveCents)} kept`,
      timeLabel: formatStepTime(sale.updatedAt || sale.createdAt),
    });
  } else if (isDisputedStatus(sale.status)) {
    steps.push({
      tone: 'bad',
      label: sale.status === 'dispute_lost' ? 'Dispute lost' : 'Order disputed',
      detail: `${formatCurrency(Math.max(0, sale.netAmountCents - sale.refundedCents))} excluded from net kept`,
      timeLabel: formatStepTime(sale.updatedAt || sale.createdAt),
    });
  }

  return { steps, whereLabel, lagLabel, matchLabel };
}
