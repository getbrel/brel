/**
 * Pure, deterministic analytics helpers for the Sales Overview (Phase 1 of the
 * analytics & drill-down blueprint). Everything here is plain TypeScript so it
 * can be unit tested without DuckDB and reused by the JS fallback engine.
 */

import type { IntervalKey } from '../duckdb/engine.js';

/** Sale statuses that no longer count as a kept order. */
export const LOST_SALE_STATUSES = ['refunded', 'disputed', 'dispute_lost'] as const;
/** Sale statuses that count toward the refund rate (any money given back). */
export const REFUND_SALE_STATUSES = ['refunded', 'partial_refund', 'disputed', 'dispute_lost'] as const;

/** Minimum clicks before a link can be called out as "leaking traffic". */
export const LEAK_MIN_CLICKS = 25;
/** A link earning less than this share of the average $/click counts as leaking. */
export const LEAK_EPC_RATIO = 0.25;
/** Minimum clicks per device group before we compare buy rates. */
export const MOBILE_GAP_MIN_CLICKS = 30;
/** Phone buy rate must trail computers by at least this much to raise an alert. */
export const MOBILE_GAP_THRESHOLD = 0.4;

export interface PeriodTotals {
  clicks: number;
  /** Signups / started checkouts. */
  leads: number;
  /** Paid orders still kept (excludes fully refunded and disputed orders). */
  orders: number;
  /** Every paid order, including ones later refunded or disputed. */
  allOrders: number;
  /** Orders with any refund or dispute. */
  refundedOrders: number;
  /** Pre-tax sales kept after refunds, in cents. */
  netCents: number;
}

export interface LinkPerfRow extends PeriodTotals {
  slug: string;
  qrClicks: number;
}

export interface RateRow {
  key: string;
  clicks: number;
  orders: number;
  netCents: number;
}

export const EMPTY_TOTALS: PeriodTotals = {
  clicks: 0,
  leads: 0,
  orders: 0,
  allOrders: 0,
  refundedOrders: 0,
  netCents: 0,
};

const INTERVAL_MS: Record<Exclude<IntervalKey, 'all'>, number> = {
  '1h': 3_600_000,
  '24h': 86_400_000,
  '7d': 7 * 86_400_000,
  '30d': 30 * 86_400_000,
  '90d': 90 * 86_400_000,
};

export interface TimeRange {
  startMs: number;
  endMs: number;
}

export function intervalMs(interval: IntervalKey): number | null {
  return interval === 'all' ? null : INTERVAL_MS[interval];
}

/** The equally long window immediately before the selected one, or null for "All time". */
export function getPriorRange(interval: IntervalKey, nowMs = Date.now()): TimeRange | null {
  const span = intervalMs(interval);
  if (span === null) return null;
  return { startMs: nowMs - 2 * span, endMs: nowMs - span };
}

export function priorLabel(interval: IntervalKey): string {
  if (interval === 'all') return '';
  if (interval === '1h') return 'vs previous hour';
  if (interval === '24h') return 'vs previous 24h';
  return `vs previous ${interval.replace('d', ' days')}`;
}

// ─── Formatting ──────────────────────────────────────────────────────────────

export function formatCurrency(cents: number): string {
  const rounded = Math.round(cents);
  const sign = rounded < 0 ? '-' : '';
  const abs = Math.abs(rounded);
  return `${sign}$${(abs / 100).toLocaleString('en-US', {
    minimumFractionDigits: abs % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatPct(ratio: number, digits = 1): string {
  if (!Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(digits)}%`;
}

// ─── Derived ratios ──────────────────────────────────────────────────────────

export function buyRate(row: { clicks: number; orders: number }): number | null {
  return row.clicks > 0 ? row.orders / row.clicks : null;
}

export function perClickCents(row: { clicks: number; netCents: number }): number | null {
  return row.clicks > 0 ? row.netCents / row.clicks : null;
}

export function avgOrderCents(row: { orders: number; netCents: number }): number | null {
  return row.orders > 0 ? row.netCents / row.orders : null;
}

export function refundRate(row: { allOrders: number; refundedOrders: number }): number | null {
  return row.allOrders > 0 ? row.refundedOrders / row.allOrders : null;
}

// ─── Period-over-period KPIs ─────────────────────────────────────────────────

export type DeltaTone = 'good' | 'bad' | 'flat';

export interface KpiDelta {
  label: string;
  tone: DeltaTone;
}

export type KpiKey = 'net' | 'orders' | 'perClick' | 'aov' | 'refunds';

export interface KpiCard {
  key: KpiKey;
  label: string;
  value: string;
  sub: string;
  delta: KpiDelta | null;
}

function pctDelta(cur: number | null, prev: number | null, higherIsGood = true): KpiDelta {
  const c = cur ?? 0;
  const p = prev ?? 0;
  if (p === 0 && c === 0) return { label: 'No change', tone: 'flat' };
  if (p === 0) return { label: 'New', tone: higherIsGood === c > 0 ? 'good' : 'bad' };
  const change = ((c - p) / Math.abs(p)) * 100;
  if (Math.abs(change) < 0.5) return { label: '0%', tone: 'flat' };
  const rounded = Math.abs(change) >= 10 ? Math.round(change) : Number(change.toFixed(1));
  const up = change > 0;
  return {
    label: `${up ? '+' : '−'}${Math.abs(rounded)}%`,
    tone: up === higherIsGood ? 'good' : 'bad',
  };
}

/** Rate changes are shown in percentage points so "2% → 3%" reads as +1 pt, not +50%. */
function ptsDelta(cur: number | null, prev: number | null, higherIsGood = true): KpiDelta {
  if (cur === null && prev === null) return { label: 'No change', tone: 'flat' };
  const diff = ((cur ?? 0) - (prev ?? 0)) * 100;
  if (Math.abs(diff) < 0.05) return { label: '0 pts', tone: 'flat' };
  const up = diff > 0;
  return {
    label: `${up ? '+' : '−'}${Math.abs(diff).toFixed(1)} pts`,
    tone: up === higherIsGood ? 'good' : 'bad',
  };
}

export function buildKpis(cur: PeriodTotals, prev: PeriodTotals | null): KpiCard[] {
  const curRate = buyRate(cur);
  const curEpc = perClickCents(cur);
  const curAov = avgOrderCents(cur);
  const curRefund = refundRate(cur);
  return [
    {
      key: 'net',
      label: 'Net sales',
      value: formatCurrency(cur.netCents),
      sub: 'After tax & refunds',
      delta: prev ? pctDelta(cur.netCents, prev.netCents) : null,
    },
    {
      key: 'orders',
      label: 'Orders',
      value: cur.orders.toLocaleString('en-US'),
      sub: curRate === null ? 'No clicks yet' : `${formatPct(curRate)} of clicks bought`,
      delta: prev ? pctDelta(cur.orders, prev.orders) : null,
    },
    {
      key: 'perClick',
      label: 'Sales per click',
      value: curEpc === null ? '—' : formatCurrency(curEpc),
      sub: `${cur.clicks.toLocaleString('en-US')} clicks`,
      delta: prev ? pctDelta(curEpc, perClickCents(prev)) : null,
    },
    {
      key: 'aov',
      label: 'Avg order',
      value: curAov === null ? '—' : formatCurrency(curAov),
      sub: 'Per kept order',
      delta: prev ? pctDelta(curAov, avgOrderCents(prev)) : null,
    },
    {
      key: 'refunds',
      label: 'Refund rate',
      value: curRefund === null ? '—' : formatPct(curRefund),
      sub: `${cur.refundedOrders.toLocaleString('en-US')} of ${cur.allOrders.toLocaleString('en-US')} orders`,
      delta: prev ? ptsDelta(curRefund, refundRate(prev), false) : null,
    },
  ];
}

// ─── Leak detection & ledger ─────────────────────────────────────────────────

export type LeakReason = 'no-sales' | 'low-value';

export function leakReason(
  row: { clicks: number; orders: number; netCents: number },
  overallPerClickCents: number | null,
): LeakReason | null {
  if (row.clicks < LEAK_MIN_CLICKS) return null;
  if (row.orders === 0 && row.netCents <= 0) return 'no-sales';
  const epc = perClickCents(row) ?? 0;
  if (overallPerClickCents !== null && overallPerClickCents > 0 && epc < overallPerClickCents * LEAK_EPC_RATIO) {
    return 'low-value';
  }
  return null;
}

export type LedgerSort = 'net' | 'clicks' | 'buyRate' | 'perClick' | 'refundRate' | 'roas';
export type LedgerPreset = 'all' | 'selling' | 'leaking';

export function filterAndSortLedger(
  rows: LinkPerfRow[],
  opts: {
    preset: LedgerPreset;
    sort: LedgerSort;
    direction: 'asc' | 'desc';
    search?: string;
    overallPerClickCents: number | null;
    titleFor?: (slug: string) => string;
    roasFor?: (row: LinkPerfRow) => number | null;
  },
): LinkPerfRow[] {
  const q = (opts.search ?? '').trim().toLowerCase();
  const metric = (r: LinkPerfRow): number => {
    switch (opts.sort) {
      case 'clicks':
        return r.clicks;
      case 'buyRate':
        return buyRate(r) ?? -1;
      case 'perClick':
        return perClickCents(r) ?? -1;
      case 'refundRate':
        return refundRate(r) ?? -1;
      case 'roas':
        return opts.roasFor?.(r) ?? -1;
      default:
        return r.netCents;
    }
  };
  const dir = opts.direction === 'asc' ? 1 : -1;
  return rows
    .filter((r) => {
      if (opts.preset === 'leaking' && !leakReason(r, opts.overallPerClickCents)) return false;
      if (opts.preset === 'selling' && r.orders === 0) return false;
      if (q) {
        const title = opts.titleFor?.(r.slug) ?? '';
        if (!r.slug.toLowerCase().includes(q) && !title.toLowerCase().includes(q)) return false;
      }
      return true;
    })
    .sort((a, b) => {
      const diff = metric(a) - metric(b);
      if (diff !== 0) return diff * dir;
      if (b.clicks !== a.clicks) return b.clicks - a.clicks;
      return a.slug.localeCompare(b.slug);
    });
}

// ─── Plain-English insight alerts ────────────────────────────────────────────

export type InsightAction =
  | { type: 'open-link'; slug: string }
  | { type: 'filter-device'; value: string };

export interface Insight {
  kind: 'winner' | 'leak' | 'mobile-gap';
  tone: 'good' | 'warn' | 'leak';
  tag: string;
  headline: string;
  body: string;
  action: InsightAction;
}

function findDevice(rows: RateRow[], name: string): RateRow | undefined {
  return rows.find((r) => r.key.toLowerCase() === name.toLowerCase());
}

export function deriveInsights(input: {
  totals: PeriodTotals;
  links: LinkPerfRow[];
  devices: RateRow[];
}): Insight[] {
  const out: Insight[] = [];
  const overallEpc = perClickCents(input.totals);

  // 1. Top winner — the link that kept the most money.
  const winner = [...input.links].sort((a, b) => b.netCents - a.netCents || b.orders - a.orders)[0];
  if (winner && winner.netCents > 0) {
    const share = input.totals.netCents > 0 ? Math.round((winner.netCents / input.totals.netCents) * 100) : 0;
    const epc = perClickCents(winner);
    out.push({
      kind: 'winner',
      tone: 'good',
      tag: 'Top winner',
      headline: `/${winner.slug} brought in ${formatCurrency(winner.netCents)}`,
      body:
        `${share}% of your sales from ${winner.orders.toLocaleString('en-US')} order${winner.orders === 1 ? '' : 's'}` +
        (epc !== null ? ` · ${formatCurrency(epc)} per click.` : '.'),
      action: { type: 'open-link', slug: winner.slug },
    });
  }

  // 2. Leak detector — busy links that aren't turning clicks into money.
  const leaks = input.links
    .map((r) => ({ row: r, reason: leakReason(r, overallEpc) }))
    .filter((x): x is { row: LinkPerfRow; reason: LeakReason } => x.reason !== null)
    .sort((a, b) => {
      if (a.reason !== b.reason) return a.reason === 'no-sales' ? -1 : 1;
      return b.row.clicks - a.row.clicks;
    });
  const leak = leaks[0];
  if (leak) {
    const clicks = leak.row.clicks.toLocaleString('en-US');
    out.push({
      kind: 'leak',
      tone: 'leak',
      tag: 'Leaking traffic',
      headline:
        leak.reason === 'no-sales'
          ? `/${leak.row.slug}: ${clicks} clicks, no sales`
          : `/${leak.row.slug} earns ${formatCurrency(perClickCents(leak.row) ?? 0)} per click`,
      body:
        leak.reason === 'no-sales'
          ? 'People are tapping but not buying. Check the page it opens — price, stock, or a slow load.'
          : `That's far below your ${formatCurrency(overallEpc ?? 0)} average. Try sending it to a better product page.`,
      action: { type: 'open-link', slug: leak.row.slug },
    });
  }

  // 3. Mobile gap — phones buying much less often than computers.
  const mobile = findDevice(input.devices, 'Mobile');
  const desktop = findDevice(input.devices, 'Desktop');
  if (
    mobile &&
    desktop &&
    mobile.clicks >= MOBILE_GAP_MIN_CLICKS &&
    desktop.clicks >= MOBILE_GAP_MIN_CLICKS &&
    desktop.orders > 0
  ) {
    const mRate = mobile.orders / mobile.clicks;
    const dRate = desktop.orders / desktop.clicks;
    const gap = 1 - mRate / dRate;
    if (gap >= MOBILE_GAP_THRESHOLD) {
      out.push({
        kind: 'mobile-gap',
        tone: 'warn',
        tag: 'Phone gap',
        headline: `Phone shoppers buy ${Math.round(gap * 100)}% less often`,
        body: `${formatPct(mRate)} of phone clicks buy vs ${formatPct(dRate)} on computers. Try your checkout on a phone.`,
        action: { type: 'filter-device', value: mobile.key },
      });
    }
  }

  return out;
}

// ─── Funnel ──────────────────────────────────────────────────────────────────

export interface FunnelStep {
  label: string;
  count: number;
  /** Share of the previous step that made it here (null for the first step). */
  stepRate: number | null;
}

export function buildFunnel(t: { clicks: number; leads: number; allOrders: number }): FunnelStep[] {
  const steps: FunnelStep[] = [{ label: 'Link clicks', count: t.clicks, stepRate: null }];
  // Leads are optional (Stripe signups / Shopify checkout starts). Skip the step when none are tracked.
  if (t.leads > 0) {
    steps.push({ label: 'Started checkout or signed up', count: t.leads, stepRate: t.clicks > 0 ? t.leads / t.clicks : null });
    steps.push({ label: 'Paid orders', count: t.allOrders, stepRate: t.leads > 0 ? t.allOrders / t.leads : null });
  } else {
    steps.push({ label: 'Paid orders', count: t.allOrders, stepRate: t.clicks > 0 ? t.allOrders / t.clicks : null });
  }
  return steps;
}

// ─── JS aggregation (fallback engine + tests) ────────────────────────────────

export interface AggregatableEvent {
  eventType: string;
  slug: string;
  qr: number;
  saleStatus?: string;
  saleAmountCents: number;
  clickId?: string;
  device?: string;
  os?: string;
  browser?: string;
  country?: string;
  city?: string;
}

export type RateDimension = 'device' | 'os' | 'browser' | 'country' | 'city';

function isLost(status: string | undefined): boolean {
  return (LOST_SALE_STATUSES as readonly string[]).includes(status ?? '');
}

function isRefunded(status: string | undefined): boolean {
  return (REFUND_SALE_STATUSES as readonly string[]).includes(status ?? '');
}

export function addEventToTotals(t: PeriodTotals, ev: AggregatableEvent): void {
  if (ev.eventType === 'click') t.clicks += 1;
  else if (ev.eventType === 'lead') t.leads += 1;
  else if (ev.eventType === 'sale') {
    t.allOrders += 1;
    if (!isLost(ev.saleStatus)) t.orders += 1;
    if (isRefunded(ev.saleStatus)) t.refundedOrders += 1;
    t.netCents += Number(ev.saleAmountCents) || 0;
  }
}

export function aggregateTotals(events: AggregatableEvent[]): PeriodTotals {
  const t = { ...EMPTY_TOTALS };
  for (const ev of events) addEventToTotals(t, ev);
  return t;
}

export function aggregateLinks(events: AggregatableEvent[]): LinkPerfRow[] {
  const map = new Map<string, LinkPerfRow>();
  for (const ev of events) {
    const slug = ev.slug || '(none)';
    const row = map.get(slug) ?? { slug, qrClicks: 0, ...EMPTY_TOTALS };
    addEventToTotals(row, ev);
    if (ev.eventType === 'click' && Number(ev.qr) === 1) row.qrClicks += 1;
    map.set(slug, row);
  }
  return Array.from(map.values());
}

export function aggregateRates(events: AggregatableEvent[], field: RateDimension): RateRow[] {
  const map = new Map<string, RateRow>();
  for (const ev of events) {
    if (ev.eventType !== 'click' && ev.eventType !== 'sale') continue;
    const key = String(ev[field] ?? '') || '(none)';
    const row = map.get(key) ?? { key, clicks: 0, orders: 0, netCents: 0 };
    if (ev.eventType === 'click') row.clicks += 1;
    else {
      if (!isLost(ev.saleStatus)) row.orders += 1;
      row.netCents += Number(ev.saleAmountCents) || 0;
    }
    map.set(key, row);
  }
  return Array.from(map.values()).sort((a, b) => b.clicks - a.clicks || b.netCents - a.netCents);
}

/**
 * QR vs. regular link split. Sales don't carry the QR flag themselves, so each
 * sale inherits it from the click it was matched to (via click id), unless the
 * sale row is already flagged as QR. Sales with no QR signal count as regular links.
 */
export function aggregateQrSplit(events: AggregatableEvent[], allClicks: AggregatableEvent[] = events): RateRow[] {
  const qrClickIds = new Set<string>();
  for (const ev of allClicks) {
    if (ev.eventType === 'click' && Number(ev.qr) === 1 && ev.clickId) qrClickIds.add(ev.clickId);
  }
  const qr: RateRow = { key: 'QR code scans', clicks: 0, orders: 0, netCents: 0 };
  const web: RateRow = { key: 'Link taps', clicks: 0, orders: 0, netCents: 0 };
  for (const ev of events) {
    if (ev.eventType === 'click') {
      (Number(ev.qr) === 1 ? qr : web).clicks += 1;
    } else if (ev.eventType === 'sale') {
      const fromQr = Number(ev.qr) === 1 || Boolean(ev.clickId && qrClickIds.has(ev.clickId));
      const bucket = fromQr ? qr : web;
      if (!isLost(ev.saleStatus)) bucket.orders += 1;
      bucket.netCents += Number(ev.saleAmountCents) || 0;
    }
  }
  return [web, qr];
}
