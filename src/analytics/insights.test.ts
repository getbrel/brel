import { describe, expect, it } from 'vitest';
import {
  aggregateLinks,
  aggregateQrSplit,
  aggregateRates,
  aggregateTotals,
  buildFunnel,
  buildKpis,
  deriveInsights,
  filterAndSortLedger,
  formatCurrency,
  getPriorRange,
  leakReason,
  type AggregatableEvent,
  type LinkPerfRow,
  type PeriodTotals,
} from './insights.js';

function totals(over: Partial<PeriodTotals> = {}): PeriodTotals {
  return { clicks: 0, leads: 0, orders: 0, allOrders: 0, refundedOrders: 0, netCents: 0, ...over };
}

function link(slug: string, over: Partial<LinkPerfRow> = {}): LinkPerfRow {
  return { slug, qrClicks: 0, ...totals(over), ...over };
}

function ev(over: Partial<AggregatableEvent>): AggregatableEvent {
  return { eventType: 'click', slug: 'a', qr: 0, saleAmountCents: 0, ...over };
}

describe('getPriorRange', () => {
  it('returns the equally long window right before the current one', () => {
    const now = Date.UTC(2026, 11, 22);
    expect(getPriorRange('7d', now)).toEqual({ startMs: now - 14 * 86_400_000, endMs: now - 7 * 86_400_000 });
    expect(getPriorRange('all', now)).toBeNull();
  });
});

describe('buildKpis', () => {
  it('computes deltas with the right tone, using points for refund rate', () => {
    const cur = totals({ clicks: 1000, orders: 30, allOrders: 32, refundedOrders: 4, netCents: 300_000 });
    const prev = totals({ clicks: 1000, orders: 20, allOrders: 20, refundedOrders: 1, netCents: 200_000 });
    const kpis = buildKpis(cur, prev);
    const byKey = Object.fromEntries(kpis.map((k) => [k.key, k]));
    expect(byKey.net!.value).toBe('$3,000');
    expect(byKey.net!.delta).toEqual({ label: '+50%', tone: 'good' });
    expect(byKey.orders!.sub).toBe('3.0% of clicks bought');
    expect(byKey.perClick!.value).toBe('$3');
    expect(byKey.aov!.value).toBe('$100');
    expect(byKey.aov!.delta).toEqual({ label: '0%', tone: 'flat' });
    // 12.5% vs 5% refund rate -> +7.5 pts, which is bad.
    expect(byKey.refunds!.delta).toEqual({ label: '+7.5 pts', tone: 'bad' });
  });

  it('omits deltas for all-time and handles empty prior periods', () => {
    expect(buildKpis(totals({ netCents: 500 }), null).every((k) => k.delta === null)).toBe(true);
    const k = buildKpis(totals({ netCents: 500, orders: 1, clicks: 2 }), totals());
    expect(k[0]!.delta).toEqual({ label: 'New', tone: 'good' });
    expect(buildKpis(totals(), totals())[0]!.delta).toEqual({ label: 'No change', tone: 'flat' });
  });

  it('shows dashes instead of divide-by-zero values', () => {
    const k = buildKpis(totals(), null);
    expect(k.find((x) => x.key === 'perClick')!.value).toBe('—');
    expect(k.find((x) => x.key === 'aov')!.value).toBe('—');
    expect(k.find((x) => x.key === 'refunds')!.value).toBe('—');
  });
});

describe('leak detection and ledger', () => {
  it('flags busy links with no sales or far-below-average value', () => {
    expect(leakReason({ clicks: 24, orders: 0, netCents: 0 }, 100)).toBeNull();
    expect(leakReason({ clicks: 40, orders: 0, netCents: 0 }, 100)).toBe('no-sales');
    expect(leakReason({ clicks: 100, orders: 1, netCents: 1000 }, 100)).toBe('low-value');
    expect(leakReason({ clicks: 100, orders: 5, netCents: 9000 }, 100)).toBeNull();
  });

  it('filters by preset and search, then sorts', () => {
    const rows = [
      link('spring-drop', { clicks: 200, orders: 10, allOrders: 10, netCents: 50_000 }),
      link('reel-sizing', { clicks: 382, netCents: 0 }),
      link('quiet', { clicks: 3, orders: 1, allOrders: 1, netCents: 4_000 }),
    ];
    const base = { sort: 'net' as const, direction: 'desc' as const, overallPerClickCents: 100 };
    expect(filterAndSortLedger(rows, { ...base, preset: 'all' }).map((r) => r.slug)).toEqual([
      'spring-drop',
      'quiet',
      'reel-sizing',
    ]);
    expect(filterAndSortLedger(rows, { ...base, preset: 'leaking' }).map((r) => r.slug)).toEqual(['reel-sizing']);
    expect(filterAndSortLedger(rows, { ...base, preset: 'selling' }).map((r) => r.slug)).toEqual(['spring-drop', 'quiet']);
    expect(
      filterAndSortLedger(rows, { ...base, preset: 'all', sort: 'buyRate' }).map((r) => r.slug),
    ).toEqual(['quiet', 'spring-drop', 'reel-sizing']);
    expect(
      filterAndSortLedger(rows, {
        ...base,
        preset: 'all',
        search: 'summer',
        titleFor: (s) => (s === 'quiet' ? 'Summer sale' : ''),
      }).map((r) => r.slug),
    ).toEqual(['quiet']);
  });
});

describe('deriveInsights', () => {
  it('produces winner, leak, and phone gap alerts in plain English', () => {
    const links = [
      link('spring-drop', { clicks: 400, orders: 20, allOrders: 20, netCents: 120_000 }),
      link('reel-sizing', { clicks: 382 }),
    ];
    const insights = deriveInsights({
      totals: totals({ clicks: 782, orders: 20, allOrders: 20, netCents: 120_000 }),
      links,
      devices: [
        { key: 'Desktop', clicks: 300, orders: 15, netCents: 90_000 },
        { key: 'Mobile', clicks: 480, orders: 5, netCents: 30_000 },
      ],
    });
    expect(insights.map((i) => i.kind)).toEqual(['winner', 'leak', 'mobile-gap']);
    expect(insights[0]!.headline).toBe('/spring-drop brought in $1,200');
    expect(insights[0]!.body).toContain('100% of your sales');
    expect(insights[1]!.headline).toBe('/reel-sizing: 382 clicks, no sales');
    expect(insights[1]!.action).toEqual({ type: 'open-link', slug: 'reel-sizing' });
    expect(insights[2]!.action).toEqual({ type: 'filter-device', value: 'Mobile' });
    expect(insights[2]!.headline).toBe('Phone shoppers buy 79% less often');
  });

  it('stays quiet when there is nothing to say', () => {
    expect(deriveInsights({ totals: totals(), links: [], devices: [] })).toEqual([]);
    const small = deriveInsights({
      totals: totals({ clicks: 40, orders: 2, allOrders: 2, netCents: 2000 }),
      links: [link('a', { clicks: 40, orders: 2, allOrders: 2, netCents: 2000 })],
      devices: [
        { key: 'Desktop', clicks: 20, orders: 2, netCents: 2000 },
        { key: 'Mobile', clicks: 20, orders: 0, netCents: 0 },
      ],
    });
    expect(small.map((i) => i.kind)).toEqual(['winner']);
  });
});

describe('aggregation helpers', () => {
  const events: AggregatableEvent[] = [
    ev({ slug: 'a', clickId: 'c1', qr: 1, device: 'Mobile' }),
    ev({ slug: 'a', clickId: 'c2', device: 'Desktop' }),
    ev({ slug: 'b', clickId: 'c3', device: 'Desktop' }),
    ev({ eventType: 'lead', slug: 'a', clickId: 'c1' }),
    ev({ eventType: 'sale', slug: 'a', clickId: 'c1', saleStatus: 'paid', saleAmountCents: 5000, device: 'Mobile' }),
    ev({ eventType: 'sale', slug: 'a', clickId: 'c2', saleStatus: 'partial_refund', saleAmountCents: 2000, device: 'Desktop' }),
    ev({ eventType: 'sale', slug: 'b', clickId: 'c3', saleStatus: 'refunded', saleAmountCents: 0, device: 'Desktop' }),
  ];

  it('totals orders, refunds, and net sales', () => {
    expect(aggregateTotals(events)).toEqual({
      clicks: 3,
      leads: 1,
      orders: 2,
      allOrders: 3,
      refundedOrders: 2,
      netCents: 7000,
    });
  });

  it('rolls up per link including QR clicks', () => {
    const rows = aggregateLinks(events);
    expect(rows.find((r) => r.slug === 'a')).toMatchObject({ clicks: 2, orders: 2, netCents: 7000, qrClicks: 1 });
    expect(rows.find((r) => r.slug === 'b')).toMatchObject({ clicks: 1, orders: 0, allOrders: 1, refundedOrders: 1 });
  });

  it('computes buy rates per device and QR vs link split via click ids', () => {
    const devices = aggregateRates(events, 'device');
    expect(devices.find((r) => r.key === 'Desktop')).toEqual({ key: 'Desktop', clicks: 2, orders: 1, netCents: 2000 });
    const [web, qr] = aggregateQrSplit(events);
    expect(qr).toEqual({ key: 'QR code scans', clicks: 1, orders: 1, netCents: 5000 });
    expect(web).toEqual({ key: 'Link taps', clicks: 2, orders: 1, netCents: 2000 });
    // A sale already flagged as QR counts as QR even without a matching click id.
    const [, qr2] = aggregateQrSplit([
      ev({ qr: 1 }),
      ev({ eventType: 'sale', qr: 1, saleStatus: 'paid', saleAmountCents: 900 }),
    ]);
    expect(qr2).toEqual({ key: 'QR code scans', clicks: 1, orders: 1, netCents: 900 });
  });

  it('builds a funnel that skips the middle step when no signups are tracked', () => {
    expect(buildFunnel({ clicks: 100, leads: 20, allOrders: 5 }).map((s) => s.stepRate)).toEqual([null, 0.2, 0.25]);
    expect(buildFunnel({ clicks: 100, leads: 0, allOrders: 5 }).map((s) => s.label)).toEqual(['Link clicks', 'Paid orders']);
  });

  it('formats currency with sign and cents only when needed', () => {
    expect(formatCurrency(123456)).toBe('$1,234.56');
    expect(formatCurrency(-500)).toBe('-$5');
  });
});
