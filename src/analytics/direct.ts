import type { AnalyticsEventRecord, ShortLinkRecord } from '../api.js';
import { LOST_SALE_STATUSES } from './insights.js';

export interface ChannelGroupRow {
  key: string;
  label: string;
  howCaught: string;
  clicks: number;
  orders: number;
  buyRate: number;
  netCents: number;
  isDirect: boolean;
  adPlatform: string;
}

export interface DirectCampaignRow {
  slug: string;
  linkId: string;
  campaignLabel: string;
  adPlatform: string;
  platformLabel: string;
  howCaught: string;
  landingPath: string;
  clicks: number;
  orders: number;
  buyRate: number;
  netCents: number;
  hasClickToken: boolean;
}

const LOST_SET = new Set<string>(LOST_SALE_STATUSES);

const PLATFORM_META: Record<string, { label: string; howCaught: string }> = {
  meta: { label: 'Meta Paid Ads', howCaught: 'Direct Meta ad link' },
  google: { label: 'Google Search Ads', howCaught: 'Direct Google ad link' },
  tiktok: { label: 'TikTok Ads', howCaught: 'Direct TikTok ad link' },
  email: { label: 'Email', howCaught: 'Direct email link' },
  ai: { label: 'ChatGPT & AI Referrals', howCaught: 'Auto-tagged visit' },
  other: { label: 'Other Direct Links', howCaught: 'Direct campaign link' },
};

export function isDirectEvent(ev: AnalyticsEventRecord): boolean {
  return Boolean(
    (ev.attributionSource && ev.attributionSource.startsWith('direct_')) ||
      (ev.slug && ev.slug.startsWith('direct:')) ||
      (ev.linkId && ev.linkId.startsWith('dir_')),
  );
}

function platformForEvent(ev: AnalyticsEventRecord): string {
  if (ev.adPlatform && PLATFORM_META[ev.adPlatform]) return ev.adPlatform;
  if (ev.slug.startsWith('direct:')) {
    const seg = ev.slug.split(':')[1] || '';
    if (PLATFORM_META[seg]) return seg;
  }
  return 'other';
}

function humanizeCampaignSlug(slug: string, utmCampaign: string): string {
  if (utmCampaign.trim()) return utmCampaign.trim();
  if (slug.startsWith('direct:')) {
    const parts = slug.split(':');
    return parts.slice(2).join(':') || parts[1] || slug;
  }
  return slug;
}

function toSafeLandingPath(url: string, explicitPath?: string): string {
  if (explicitPath) return explicitPath;
  if (!url) return '/';
  try {
    return new URL(url).pathname || '/';
  } catch {
    return '/';
  }
}

export function aggregateChannels(
  events: AnalyticsEventRecord[],
  links: ShortLinkRecord[],
): ChannelGroupRow[] {
  const buckets = new Map<string, ChannelGroupRow>();
  const ensureBucket = (key: string, label: string, howCaught: string, isDirect: boolean, adPlatform: string) => {
    let row = buckets.get(key);
    if (!row) {
      row = {
        key,
        label,
        howCaught,
        clicks: 0,
        orders: 0,
        buyRate: 0,
        netCents: 0,
        isDirect,
        adPlatform,
      };
      buckets.set(key, row);
    }
    return row;
  };

  for (const ev of events) {
    const direct = isDirectEvent(ev);
    const plat = direct ? platformForEvent(ev) : 'shortlink';
    const meta = direct ? (PLATFORM_META[plat] ?? PLATFORM_META.other) : null;
    const row = direct
      ? ensureBucket(plat, meta!.label, meta!.howCaught, true, plat)
      : ensureBucket('shortlink', 'Creators & Short Links', 'Creator link and code', false, 'shortlink');

    if (ev.eventType === 'click') {
      row.clicks += 1;
    } else if (ev.eventType === 'sale') {
      if (!LOST_SET.has(ev.saleStatus ?? '')) {
        row.orders += 1;
      }
      row.netCents += Number(ev.saleAmountCents) || 0;
    }
  }

  // If workspace has links with zero recent events yet, keep the short links row visible.
  if (!buckets.has('shortlink') && links.length > 0) {
    ensureBucket('shortlink', 'Creators & Short Links', 'Creator link and code', false, 'shortlink');
  }

  const out = Array.from(buckets.values()).map((r) => ({
    ...r,
    buyRate: r.clicks > 0 ? r.orders / r.clicks : 0,
  }));

  out.sort((a, b) => b.netCents - a.netCents || b.clicks - a.clicks);
  return out;
}

export function aggregateDirectCampaigns(events: AnalyticsEventRecord[]): DirectCampaignRow[] {
  const buckets = new Map<string, DirectCampaignRow>();

  for (const ev of events) {
    if (!isDirectEvent(ev)) continue;
    const plat = platformForEvent(ev);
    const meta = PLATFORM_META[plat] ?? { label: 'Other Direct Links', howCaught: 'Direct campaign link' };
    let row = buckets.get(ev.slug);
    if (!row) {
      row = {
        slug: ev.slug,
        linkId: ev.linkId,
        campaignLabel: humanizeCampaignSlug(ev.slug, ev.utmCampaign),
        adPlatform: plat,
        platformLabel: meta.label,
        howCaught: meta.howCaught,
        landingPath: toSafeLandingPath(ev.url, ev.landingPath),
        clicks: 0,
        orders: 0,
        buyRate: 0,
        netCents: 0,
        hasClickToken: false,
      };
      buckets.set(ev.slug, row);
    }

    if (ev.clickTokenType && ['fbclid', 'gclid', 'gbraid', 'wbraid', 'ttclid', 'msclkid'].includes(ev.clickTokenType)) {
      row.hasClickToken = true;
    }
    if (ev.eventType === 'click') {
      row.clicks += 1;
    } else if (ev.eventType === 'sale') {
      if (!LOST_SET.has(ev.saleStatus ?? '')) {
        row.orders += 1;
      }
      row.netCents += Number(ev.saleAmountCents) || 0;
    }
  }

  return Array.from(buckets.values())
    .map((r) => ({
      ...r,
      buyRate: r.clicks > 0 ? r.orders / r.clicks : 0,
    }))
    .sort((a, b) => b.netCents - a.netCents || b.clicks - a.clicks);
}
