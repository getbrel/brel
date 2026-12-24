import { describe, expect, it } from 'vitest';
import type { AnalyticsEventRecord, AnalyticsSaleRecord, FolderRecord, ShortLinkRecord, TagRecord } from '../api.js';
import {
  aggregateBuyingHeatmap,
  aggregateGroupRollup,
  aggregateMoneyWaterfall,
  aggregateRecovery,
  aggregateTimeToPurchase,
  alignComparisonSeries,
  buildOrderJourney,
  formatDuration,
  normalizeRecoveryBucket,
} from './phase2.js';

function makeEvent(over: Partial<AnalyticsEventRecord> = {}): AnalyticsEventRecord {
  return {
    id: 'evt_1',
    eventType: 'click',
    linkId: 'lnk_1',
    slug: 'spring',
    url: 'https://example.com',
    timestamp: '2026-12-20T12:00:00.000Z',
    country: 'CA',
    region: 'ON',
    city: 'Toronto',
    continent: 'NA',
    device: 'Mobile',
    browser: 'Safari',
    os: 'iOS',
    referer: 'instagram.com',
    refererUrl: 'https://instagram.com/',
    qr: 0,
    utmSource: 'ig',
    utmMedium: 'social',
    utmCampaign: 'spring-launch',
    colo: 'YYZ',
    latencyMs: 3,
    routeReason: 'default',
    customerId: '',
    eventName: '',
    saleAmountCents: 0,
    ...over,
  };
}

function makeSale(over: Partial<AnalyticsSaleRecord> = {}): AnalyticsSaleRecord {
  return {
    id: 'sal_1',
    eventId: 'evt_s1',
    linkId: 'lnk_1',
    slug: 'spring',
    buyerKey: 'cus_anon1',
    clickId: 'clk_1',
    invoiceId: 'in_1',
    paymentProcessor: 'shopify',
    shopifyOrderId: '4082',
    currency: 'usd',
    grossAmountCents: 11000,
    taxCents: 1000,
    netAmountCents: 10000,
    refundedCents: 0,
    effectiveCents: 10000,
    status: 'paid',
    attributionSource: 'click_cookie',
    buyerOrderNumber: 1,
    isRepeatBuyer: false,
    createdAt: '2026-12-20T14:00:00.000Z',
    updatedAt: '2026-12-20T14:00:00.000Z',
    ...over,
  };
}

function makeLink(over: Partial<ShortLinkRecord> = {}): ShortLinkRecord {
  return {
    id: 'lnk_1',
    domain: 'brel.cc',
    key: 'spring',
    url: 'https://example.com',
    title: 'Spring Bundle',
    description: null,
    image: null,
    proxy: false,
    rewrite: false,
    doIndex: true,
    archived: false,
    trackConversion: true,
    hasPassword: false,
    expiresAt: null,
    expiredUrl: null,
    ios: null,
    android: null,
    geo: {},
    testVariants: [],
    qrStyle: null,
    abWinnerIndex: null,
    abStartedAt: null,
    abEndedAt: null,
    utmSource: 'ig',
    utmMedium: 'social',
    utmCampaign: 'spring-launch',
    utmTerm: null,
    utmContent: null,
    promoCode: null,
    comments: null,
    folderId: 'fld_1',
    costCents: null,
    tagIds: ['tag_ig'],
    clicks: 0,
    leads: 0,
    sales: 0,
    saleAmountCents: 0,
    lastClicked: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...over,
  };
}

describe('alignComparisonSeries', () => {
  it('zero-fills rolling daily buckets and aligns current with prior offset', () => {
    const now = Date.UTC(2026, 11, 24, 15, 0, 0);
    const res = alignComparisonSeries(
      '7d',
      [{ bucket: '2026-12-24', clicks: 10, leads: 2, sales: 1, saleAmountCents: 5000 }],
      [{ bucket: '2026-12-17', clicks: 8, leads: 1, sales: 1, saleAmountCents: 4000 }],
      now,
    );
    expect(res.hasPriorData).toBe(true);
    expect(res.points.length).toBe(8);
    const last = res.points[res.points.length - 1]!;
    expect(last.bucket).toBe('2026-12-24');
    expect(last.priorBucket).toBe('2026-12-17');
    expect(last.saleAmountCents).toBe(5000);
    expect(last.priorSaleAmountCents).toBe(4000);
    expect(res.points[0]!.clicks).toBe(0);
  });

  it('passes through all-time without prior overlay', () => {
    const res = alignComparisonSeries(
      'all',
      [{ bucket: '2026-12-20', clicks: 3, leads: 0, sales: 0, saleAmountCents: 0 }],
      [{ bucket: '2026-11-20', clicks: 5, leads: 0, sales: 0, saleAmountCents: 0 }],
    );
    expect(res.hasPriorData).toBe(false);
    expect(res.points).toHaveLength(1);
    expect(res.points[0]!.priorClicks).toBe(0);
  });
});

describe('aggregateGroupRollup', () => {
  const folders: FolderRecord[] = [{ id: 'fld_1', name: 'Instagram Reels', description: '', accessLevel: 'write', costCents: null, createdAt: '' }];
  const tags: TagRecord[] = [{ id: 'tag_ig', name: 'IG', color: '#0f5132', createdAt: '' }];
  const links = [makeLink(), makeLink({ id: 'lnk_2', key: 'bio', folderId: null, tagIds: [], utmCampaign: null })];
  const events = [
    makeEvent({ id: 'c1', linkId: 'lnk_1', slug: 'spring' }),
    makeEvent({ id: 's1', eventType: 'sale', linkId: 'lnk_1', slug: 'spring', saleAmountCents: 9000, saleStatus: 'paid' }),
    makeEvent({ id: 'c2', linkId: 'lnk_2', slug: 'bio', utmCampaign: '' }),
  ];

  it('rolls up by folder, tag, and campaign', () => {
    const byFolder = aggregateGroupRollup('folder', events, links, folders, tags);
    expect(byFolder[0]).toMatchObject({ key: 'fld_1', label: 'Instagram Reels', linkCount: 1, clicks: 1, orders: 1, netCents: 9000 });
    expect(byFolder[1]).toMatchObject({ key: '(none)', label: 'No folder', linkCount: 1, clicks: 1, orders: 0 });

    const byTag = aggregateGroupRollup('tag', events, links, folders, tags);
    expect(byTag[0]).toMatchObject({ key: 'tag_ig', label: 'IG', color: '#0f5132', netCents: 9000 });
    expect(byTag[1]).toMatchObject({ key: '(none)', label: 'Untagged', clicks: 1 });

    const byCamp = aggregateGroupRollup('campaign', events, links, folders, tags);
    expect(byCamp[0]).toMatchObject({ key: 'spring-launch', label: 'spring-launch', netCents: 9000 });
    expect(byCamp[1]).toMatchObject({ key: '(none)', label: 'No campaign', clicks: 1 });
  });
});

describe('aggregateMoneyWaterfall', () => {
  it('computes gross, tax, refunds, disputes, and net kept accurately', () => {
    const wf = aggregateMoneyWaterfall([
      makeSale({ grossAmountCents: 11000, taxCents: 1000, netAmountCents: 10000, refundedCents: 0, effectiveCents: 10000, status: 'paid' }),
      makeSale({ id: 's2', grossAmountCents: 0, taxCents: 500, netAmountCents: 5000, refundedCents: 2000, effectiveCents: 3000, status: 'partial_refund' }),
      makeSale({ id: 's3', grossAmountCents: 4400, taxCents: 400, netAmountCents: 4000, refundedCents: 1000, effectiveCents: 0, status: 'dispute_lost' }),
    ]);
    expect(wf).toEqual({
      grossCents: 20900,
      taxCents: 1900,
      refundedCents: 3000,
      disputedCents: 3000,
      netKeptCents: 13000,
      orderCount: 3,
      activeOrders: 2,
      refundedOrders: 1,
      disputedOrders: 1,
    });
  });
});

describe('aggregateRecovery', () => {
  it('normalizes attribution sources and computes recovered share', () => {
    expect(normalizeRecoveryBucket('promo_code')).toBe('promo_code');
    expect(normalizeRecoveryBucket('customer_identity')).toBe('returning_buyer');
    expect(normalizeRecoveryBucket('shopify_pixel')).toBe('link_click');

    const rec = aggregateRecovery([
      makeSale({ attributionSource: 'click_cookie', effectiveCents: 6000 }),
      makeSale({ id: 's2', attributionSource: 'promo_code', effectiveCents: 2500 }),
      makeSale({ id: 's3', attributionSource: 'customer_identity', effectiveCents: 1500 }),
      makeSale({ id: 's4', attributionSource: 'promo_code', status: 'refunded', effectiveCents: 0 }),
    ]);
    expect(rec.totalOrders).toBe(3);
    expect(rec.totalNetCents).toBe(10000);
    expect(rec.recoveredNetCents).toBe(4000);
    expect(rec.recoveredOrders).toBe(2);
    expect(rec.recoveredSharePct).toBe(40);
  });
});

describe('aggregateTimeToPurchase', () => {
  it('joins sales to clicks (including id fallback) and calculates median', () => {
    const events = [
      makeEvent({ id: 'clk_1', clickId: undefined, timestamp: '2026-12-20T12:00:00.000Z' }),
      makeEvent({ id: 'clk_2', clickId: 'clk_2', timestamp: '2026-12-18T12:00:00.000Z' }),
    ];
    const sales = [
      makeSale({ id: 's1', clickId: 'clk_1', createdAt: '2026-12-20T12:30:00.000Z' }), // 30m -> <1h
      makeSale({ id: 's2', clickId: 'clk_2', createdAt: '2026-12-20T12:00:00.000Z' }), // 2d -> 1-3d
      makeSale({ id: 's3', clickId: '', createdAt: '2026-12-20T12:00:00.000Z' }),
    ];
    const res = aggregateTimeToPurchase(sales, events);
    expect(res.matchedOrders).toBe(2);
    expect(res.unmatchedOrders).toBe(1);
    expect(res.buckets.find((b) => b.key === '<1h')!.count).toBe(1);
    expect(res.buckets.find((b) => b.key === '1-3d')!.count).toBe(1);
    expect(formatDuration(res.medianSeconds!)).toBe('1.0 day');
  });
});

describe('aggregateBuyingHeatmap', () => {
  it('buckets active orders into local weekday and 4-hour slot with peak detection', () => {
    // 2026-12-21 is Monday. 18:00 UTC with offset 0 -> Mon 4p-8p (dayIdx 0, slotIdx 4).
    const res = aggregateBuyingHeatmap(
      [
        makeSale({ id: 's1', createdAt: '2026-12-21T18:10:00.000Z', effectiveCents: 5000 }),
        makeSale({ id: 's2', createdAt: '2026-12-21T19:00:00.000Z', effectiveCents: 4000 }),
        makeSale({ id: 's3', createdAt: '2026-12-22T09:00:00.000Z', effectiveCents: 3000 }),
        makeSale({ id: 's4', status: 'refunded', createdAt: '2026-12-22T09:15:00.000Z', effectiveCents: 0 }),
      ],
      0,
    );
    expect(res.totalOrders).toBe(3);
    expect(res.maxOrders).toBe(2);
    expect(res.peak).toEqual({ dayLabel: 'Mon', slotLabel: '4p–8p', orders: 2, netCents: 9000 });
    expect(res.cells[0]![4]!.intensity).toBe(4);
    expect(res.cells[1]![2]!.intensity).toBe(3);
  });
});

describe('buildOrderJourney', () => {
  it('builds a chronological zero-PII journey trace', () => {
    const events = [
      makeEvent({ id: 'clk_1', clickId: 'clk_1', timestamp: '2026-12-20T12:00:00.000Z', city: 'Toronto', country: 'CA', device: 'Mobile', browser: 'Safari' }),
      makeEvent({ id: 'ld_1', eventType: 'lead', clickId: 'clk_1', eventName: 'Started checkout', timestamp: '2026-12-20T12:15:00.000Z' }),
    ];
    const sale = makeSale({
      clickId: 'clk_1',
      status: 'partial_refund',
      refundedCents: 2000,
      effectiveCents: 8000,
      createdAt: '2026-12-20T13:00:00.000Z',
    });
    const j = buildOrderJourney(sale, events, 'Spring Bundle');
    expect(j.whereLabel).toBe('Toronto, CA · Mobile · Safari');
    expect(j.lagLabel).toBe('1.0 hour');
    expect(j.matchLabel).toBe('Direct link click');
    expect(j.steps.length).toBe(4);
    expect(j.steps[0]!.label).toContain('Tapped /spring');
    expect(j.steps[1]!.label).toBe('Started checkout');
    expect(j.steps[2]!.label).toContain('#4082 paid');
    expect(j.steps[3]!.label).toBe('Partial refund issued');
  });
});
