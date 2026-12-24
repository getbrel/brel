import { describe, expect, it } from 'vitest';
import type { AnalyticsSaleRecord, FolderRecord, ShortLinkRecord } from '../api.js';
import { buildWeeklyDigestEmail, computeDigestPreview, isoWeekKey } from '../../worker/digest.js';
import {
  aggregateBuyerCohorts,
  aggregateLinkLtv,
  computeRoi,
  effectiveGroupCostCents,
  formatCentsInput,
  formatRoas,
  formatSignedCurrency,
  parseDollarsToCents,
} from './phase3.js';

function makeSale(over: Partial<AnalyticsSaleRecord> = {}): AnalyticsSaleRecord {
  return {
    id: 'sal_1',
    eventId: 'evt_1',
    linkId: 'lnk_1',
    slug: 'drop',
    buyerKey: 'cus_a',
    clickId: 'clk_1',
    invoiceId: 'in_1',
    paymentProcessor: 'shopify',
    shopifyOrderId: '1001',
    currency: 'usd',
    grossAmountCents: 10800,
    taxCents: 800,
    netAmountCents: 10000,
    refundedCents: 0,
    effectiveCents: 10000,
    status: 'paid',
    attributionSource: 'click_cookie',
    buyerOrderNumber: 1,
    isRepeatBuyer: false,
    createdAt: '2026-12-20T12:00:00.000Z',
    updatedAt: '2026-12-20T12:00:00.000Z',
    ...over,
  };
}

function makeLink(over: Partial<ShortLinkRecord> = {}): ShortLinkRecord {
  return {
    id: 'lnk_1',
    domain: 'brel.cc',
    key: 'drop',
    url: 'https://example.com',
    title: 'Drop',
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
    utmSource: null,
    utmMedium: null,
    utmCampaign: 'spring',
    utmTerm: null,
    utmContent: null,
    promoCode: null,
    comments: null,
    folderId: 'fld_1',
    costCents: null,
    tagIds: ['tag_1'],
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

describe('Phase 3 ROI & fee helpers', () => {
  it('computes ROAS, profit, and formats currency/input cleanly', () => {
    expect(computeRoi(120_000, 30_000)).toEqual({ costCents: 30_000, roas: 4, profitCents: 90_000 });
    expect(computeRoi(10_000, null)).toEqual({ costCents: null, roas: null, profitCents: null });
    expect(formatRoas(4.24)).toBe('4.2x');
    expect(formatRoas(12.6)).toBe('13x');
    expect(formatRoas(null)).toBe('—');
    expect(formatSignedCurrency(90_000)).toBe('+$900');
    expect(formatSignedCurrency(-4550)).toBe('−$45.50');
    expect(formatSignedCurrency(0)).toBe('$0');
    expect(parseDollarsToCents('$250.50')).toBe(25050);
    expect(parseDollarsToCents('  ')).toBeNull();
    expect(parseDollarsToCents('-10')).toBeNull();
    expect(formatCentsInput(25000)).toBe('250');
    expect(formatCentsInput(25050)).toBe('250.50');
    expect(formatCentsInput(null)).toBe('');
  });

  it('prefers folder fee over member link fees and falls back to sum', () => {
    const folders: FolderRecord[] = [
      { id: 'fld_1', name: 'A', description: '', accessLevel: 'write', costCents: 50_000, createdAt: '' },
      { id: 'fld_2', name: 'B', description: '', accessLevel: 'write', costCents: null, createdAt: '' },
    ];
    const links = [
      makeLink({ id: 'l1', folderId: 'fld_1', costCents: 10_000 }),
      makeLink({ id: 'l2', folderId: 'fld_2', costCents: 12_000, tagIds: ['tag_1'], utmCampaign: 'spring' }),
      makeLink({ id: 'l3', folderId: 'fld_2', costCents: 8_000, tagIds: ['tag_1'], utmCampaign: 'spring' }),
    ];
    expect(effectiveGroupCostCents('folder', 'fld_1', folders, links)).toEqual({ costCents: 50_000, source: 'folder' });
    expect(effectiveGroupCostCents('folder', 'fld_2', folders, links)).toEqual({ costCents: 20_000, source: 'links' });
    expect(effectiveGroupCostCents('tag', 'tag_1', folders, links)).toEqual({ costCents: 30_000, source: 'links' });
    expect(effectiveGroupCostCents('campaign', 'spring', folders, links)).toEqual({ costCents: 30_000, source: 'links' });
  });
});

describe('Phase 3 buyer cohorts & LTV', () => {
  it('splits first-time vs repeat orders and excludes lost sales', () => {
    const sales = [
      makeSale({ id: 's1', buyerKey: 'cus_a', slug: 'yt', effectiveCents: 10_000, buyerOrderNumber: 1, isRepeatBuyer: false }),
      makeSale({ id: 's2', buyerKey: 'cus_a', slug: 'yt', effectiveCents: 15_000, buyerOrderNumber: 2, isRepeatBuyer: true }),
      makeSale({ id: 's3', buyerKey: 'cus_b', slug: 'ig', effectiveCents: 5_000, buyerOrderNumber: 1, isRepeatBuyer: false }),
      makeSale({ id: 's4', buyerKey: 'cus_c', slug: 'ig', effectiveCents: 0, status: 'refunded', buyerOrderNumber: 1, isRepeatBuyer: false }),
    ];
    const cohorts = aggregateBuyerCohorts(sales);
    expect(cohorts).toEqual({
      newOrders: 2,
      newNetCents: 15_000,
      repeatOrders: 1,
      repeatNetCents: 15_000,
      totalOrders: 3,
      totalNetCents: 30_000,
      uniqueBuyers: 2,
      repeatBuyers: 1,
      repeatSharePct: 50,
      revenuePerBuyerCents: 15_000,
    });

    const ltv = aggregateLinkLtv(sales);
    expect(ltv[0]).toMatchObject({ slug: 'yt', repeatOrders: 1, repeatNetCents: 15_000, uniqueBuyers: 1, revenuePerBuyerCents: 25_000 });
    expect(ltv[1]).toMatchObject({ slug: 'ig', newOrders: 1, repeatOrders: 0, uniqueBuyers: 1, revenuePerBuyerCents: 5_000 });
  });
});

describe('Weekly Monday Morning Digest', () => {
  it('computes ISO week key, preview stats, alerts, and escapes HTML in email', () => {
    const now = Date.UTC(2026, 11, 28, 13, 0, 0); // Monday
    expect(isoWeekKey(now)).toBe('2026-W53');

    const events = [
      // Prior week sale ($100)
      { eventType: 'sale', slug: 'win', timestamp: new Date(now - 9 * 86_400_000).toISOString(), device: 'Desktop', saleStatus: 'paid', saleAmountCents: 10_000 },
      // Current week: desktop clicks (40) + orders (4 -> 10%), mobile clicks (40) + orders (1 -> 2.5%)
      ...Array.from({ length: 40 }, () => ({
        eventType: 'click',
        slug: 'win',
        timestamp: new Date(now - 2 * 86_400_000).toISOString(),
        device: 'Desktop',
        saleStatus: '',
        saleAmountCents: 0,
      })),
      ...Array.from({ length: 40 }, () => ({
        eventType: 'click',
        slug: 'leak<script>',
        timestamp: new Date(now - 2 * 86_400_000).toISOString(),
        device: 'Mobile',
        saleStatus: '',
        saleAmountCents: 0,
      })),
      ...Array.from({ length: 4 }, () => ({
        eventType: 'sale',
        slug: 'win',
        timestamp: new Date(now - 1 * 86_400_000).toISOString(),
        device: 'Desktop',
        saleStatus: 'paid',
        saleAmountCents: 5_000,
      })),
    ];

    const preview = computeDigestPreview(events, now);
    expect(preview.netCents).toBe(20_000);
    expect(preview.priorNetCents).toBe(10_000);
    expect(preview.deltaPct).toBe(100);
    expect(preview.topWinner).toMatchObject({ slug: 'win', netCents: 20_000, orders: 4 });
    expect(preview.worstLeak).toMatchObject({ slug: 'leak<script>', clicks: 40, netCents: 0 });
    expect(preview.mobileGap).toMatchObject({ mobileRatePct: 0, desktopRatePct: 10, gapPct: 100 });

    const email = buildWeeklyDigestEmail({
      preview,
      workspaceName: 'Roast <Co>',
      appHost: 'getbrel.com',
    });
    expect(email.subject).toBe('Your week on Brel: $200 (+100%)');
    expect(email.html).not.toContain('<script>');
    expect(email.html).not.toContain('Roast <Co>');
    expect(email.html).toContain('Roast &lt;Co&gt;');
    expect(email.html).toContain('inspect=leak%3Cscript%3E');
    expect(email.text).toContain('https://getbrel.com/?interval=7d&inspect=leak%3Cscript%3E');
  });
});
