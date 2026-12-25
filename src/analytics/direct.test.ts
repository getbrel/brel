import { describe, expect, it } from 'vitest';
import type { AnalyticsEventRecord } from '../api.js';
import { aggregateChannels, aggregateDirectCampaigns, isDirectEvent } from './direct.js';
import { formatPct } from './insights.js';

function makeEvent(overrides: Partial<AnalyticsEventRecord>): AnalyticsEventRecord {
  return {
    id: 'evt_1',
    eventType: 'click',
    linkId: 'lnk_1',
    slug: 'bio',
    url: 'https://example.com',
    timestamp: '2026-12-20T12:00:00Z',
    country: 'US',
    region: 'CA',
    city: 'Los Angeles',
    continent: 'NA',
    device: 'Mobile',
    browser: 'Safari',
    os: 'iOS',
    referer: '',
    refererUrl: '',
    qr: 0,
    utmSource: '',
    utmMedium: '',
    utmCampaign: '',
    colo: 'LAX',
    latencyMs: 1,
    routeReason: 'default',
    customerId: '',
    eventName: '',
    saleAmountCents: 0,
    ...overrides,
  };
}

describe('direct analytics aggregation', () => {
  it('separates direct ad visits, AI referrals, and short links into clean channel rows', () => {
    const events: AnalyticsEventRecord[] = [
      makeEvent({
        id: 'c1',
        eventType: 'click',
        linkId: 'dir_meta1',
        slug: 'direct:meta:spring_retarget',
        attributionSource: 'direct_ad',
        adPlatform: 'meta',
        clickTokenType: 'fbclid',
        utmCampaign: 'spring_retarget',
        url: 'https://shop.example/serum',
      }),
      makeEvent({
        id: 's1',
        eventType: 'sale',
        linkId: 'dir_meta1',
        slug: 'direct:meta:spring_retarget',
        attributionSource: 'direct_ad',
        adPlatform: 'meta',
        saleStatus: 'paid',
        saleAmountCents: 10000,
      }),
      makeEvent({
        id: 'c2',
        eventType: 'click',
        linkId: 'dir_ai1',
        slug: 'direct:ai:chatgpt.com',
        attributionSource: 'direct_ai',
        adPlatform: 'ai',
        clickTokenType: 'referrer',
      }),
      makeEvent({
        id: 'c3',
        eventType: 'click',
        linkId: 'lnk_maya',
        slug: 'maya',
      }),
      makeEvent({
        id: 's2',
        eventType: 'sale',
        linkId: 'lnk_maya',
        slug: 'maya',
        saleStatus: 'refunded',
        saleAmountCents: 0,
      }),
    ];

    expect(isDirectEvent(events[0]!)).toBe(true);
    expect(isDirectEvent(events[3]!)).toBe(false);

    const channels = aggregateChannels(events, []);
    expect(channels.map((c) => c.label)).toEqual([
      'Meta Paid Ads',
      'ChatGPT & AI Referrals',
      'Creators & Short Links',
    ]);
    expect(channels[0]!.howCaught).toBe('Direct Meta ad link');
    expect(channels[0]!.netCents).toBe(10000);
    expect(channels[0]!.buyRate).toBeCloseTo(1);
    expect(formatPct(channels[0]!.buyRate)).toBe('100.0%');
    expect(channels[2]!.orders).toBe(0);

    const campaigns = aggregateDirectCampaigns(events);
    expect(campaigns).toHaveLength(2);
    expect(campaigns[0]!.campaignLabel).toBe('spring_retarget');
    expect(campaigns[0]!.hasClickToken).toBe(true);
    expect(campaigns[1]!.platformLabel).toBe('ChatGPT & AI Referrals');
  });

  it('stores buyRate as a 0..1 ratio for formatPct across multiple clicks', () => {
    const events: AnalyticsEventRecord[] = [
      makeEvent({
        id: 'c1',
        eventType: 'click',
        linkId: 'dir_g1',
        slug: 'direct:google:intent',
        attributionSource: 'direct_ad',
        adPlatform: 'google',
      }),
      makeEvent({
        id: 'c2',
        eventType: 'click',
        linkId: 'dir_g1',
        slug: 'direct:google:intent',
        attributionSource: 'direct_ad',
        adPlatform: 'google',
      }),
      makeEvent({
        id: 's1',
        eventType: 'sale',
        linkId: 'dir_g1',
        slug: 'direct:google:intent',
        attributionSource: 'direct_ad',
        adPlatform: 'google',
        saleStatus: 'paid',
        saleAmountCents: 5000,
      }),
    ];

    const channels = aggregateChannels(events, []);
    expect(channels[0]!.buyRate).toBeCloseTo(0.5);
    expect(formatPct(channels[0]!.buyRate)).toBe('50.0%');

    const campaigns = aggregateDirectCampaigns(events);
    expect(campaigns[0]!.buyRate).toBeCloseTo(0.5);
    expect(formatPct(campaigns[0]!.buyRate)).toBe('50.0%');
  });
});
