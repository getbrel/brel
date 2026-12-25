import type {
  AnalyticsEventRecord,
  EngagementSummary,
  FolderRecord,
  PartnersDashboardResponse,
  PartnerRecord,
  PayoutBatchRecord,
  ShortLinkRecord,
} from './types.js';
import { claimSlugInRegistry, registerPartnerPortalToken, releaseSlugInRegistry } from './registry.js';
import { normalizeSlug } from './utils.js';
import type { BrelEnv } from './workspace-do.js';

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_PROTOCOL_VERSION = '2025-03-26';

const MCP_TOOLS = [
  {
    name: 'create_link',
    description:
      'Create a new tracked Brel short link for sharing anywhere (social bios, newsletters, docs, YouTube, flyers) with optional custom slug, title, password, expiration, phone OS routing, country redirects, split-test variants, and campaign source.',
    inputSchema: {
      type: 'object',
      required: ['url'],
      properties: {
        url: { type: 'string', description: 'Destination URL (https://...)' },
        slug: { type: 'string', description: 'Optional custom short name (e.g. "spring-drop")' },
        title: { type: 'string', description: 'Optional title or preview headline' },
        folder: { type: 'string', description: 'Optional collection/folder name (e.g. "Creator Bio")' },
        password: { type: 'string', description: 'Optional password required before redirecting' },
        expires_at: { type: 'string', description: 'Optional ISO expiration timestamp' },
        ios_url: { type: 'string', description: 'Destination override for iPhone/iPad visitors' },
        android_url: { type: 'string', description: 'Destination override for Android visitors' },
        country_urls: {
          type: 'object',
          additionalProperties: { type: 'string' },
          description: 'Map of 2-letter country codes (US, GB, JP, DE) to destination URLs',
        },
        ab_variants: {
          type: 'array',
          items: {
            type: 'object',
            required: ['url', 'percentage'],
            properties: { url: { type: 'string' }, percentage: { type: 'number' } },
          },
          description: 'Weighted split-test URLs',
        },
        source: { type: 'string', description: 'Optional campaign source (e.g. instagram, youtube)' },
        medium: { type: 'string', description: 'Optional campaign medium (e.g. social, newsletter)' },
        campaign: { type: 'string', description: 'Optional campaign name' },
        promo_code: { type: 'string', description: 'Optional uppercase promo or partner code (e.g. "SAVE20") for Stripe checkout fallback' },
        track_conversion: { type: 'boolean', description: 'Enable 90-day first-party click cookie attribution (default true)' },
        notes: { type: 'string', description: 'Optional personal note about this link' },
      },
    },
  },
  {
    name: 'list_links',
    description: 'List tracked short links in this Brel workspace with tap counts, goal conversions, and destinations.',
    inputSchema: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Search keyword across slug, destination URL, title, or notes' },
        archived: { type: 'boolean', description: 'Filter archived links when true, active links when false' },
        sort: { type: 'string', enum: ['clicks', 'sales', 'createdAt'], description: 'Sort order' },
        limit: { type: 'number', description: 'Max number of links to return (default 20)' },
      },
    },
  },
  {
    name: 'update_link',
    description:
      'Update an existing short link by slug or ID — change where it points without breaking your shared link or printed QR code, rename it, set/clear a password, or archive it.',
    inputSchema: {
      type: 'object',
      required: ['slug_or_id'],
      properties: {
        slug_or_id: { type: 'string', description: 'Short link slug (e.g. "bio") or link ID' },
        url: { type: 'string', description: 'New destination URL' },
        title: { type: 'string', description: 'New title' },
        password: { type: 'string', description: 'New password to protect the link' },
        clear_password: { type: 'boolean', description: 'Set true to remove password protection' },
        archived: { type: 'boolean', description: 'Set true to archive or false to unarchive' },
        promo_code: { type: 'string', description: 'Optional uppercase promo code (empty string to clear)' },
        track_conversion: { type: 'boolean', description: 'Enable or disable 90-day first-party click cookie attribution' },
        notes: { type: 'string', description: 'Updated note' },
      },
    },
  },
  {
    name: 'delete_link',
    description: 'Permanently delete a short link by slug or ID.',
    inputSchema: {
      type: 'object',
      required: ['slug_or_id'],
      properties: {
        slug_or_id: { type: 'string', description: 'Short link slug or ID to delete' },
      },
    },
  },
  {
    name: 'get_engagement_summary',
    description:
      'Get total taps, QR scans, signups, sales, top links, top countries/cities, social referrers, and devices for a time window (24h, 7d, 30d, 90d, all) or a specific link slug.',
    inputSchema: {
      type: 'object',
      properties: {
        interval: { type: 'string', enum: ['1h', '24h', '7d', '30d', '90d', 'all'], description: 'Time window (default 30d)' },
        slug: { type: 'string', description: 'Optional specific short link slug (e.g. "bio")' },
      },
    },
  },
  {
    name: 'get_recent_activity',
    description: 'Inspect the latest individual taps, QR scans, signups, and sales across your workspace or for one link.',
    inputSchema: {
      type: 'object',
      properties: {
        slug: { type: 'string', description: 'Optional short link slug filter' },
        type: { type: 'string', enum: ['all', 'click', 'lead', 'sale'], description: 'Activity type filter' },
        limit: { type: 'number', description: 'Max events to return (default 15, max 50)' },
      },
    },
  },
  {
    name: 'compare_links',
    description: 'Compare engagement (taps, signups, sales, revenue) across two or more short links side-by-side.',
    inputSchema: {
      type: 'object',
      required: ['slugs'],
      properties: {
        slugs: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of short link slugs to compare (e.g. ["bio", "youtube-new"])',
        },
        interval: { type: 'string', enum: ['24h', '7d', '30d', '90d', 'all'], description: 'Time window (default 30d)' },
      },
    },
  },
  {
    name: 'get_qr_code',
    description: 'Get the shareable short URL and scannable QR code link for any short link.',
    inputSchema: {
      type: 'object',
      required: ['slug'],
      properties: {
        slug: { type: 'string', description: 'Short link slug' },
      },
    },
  },
  {
    name: 'create_partner',
    description:
      'Onboard a creator or affiliate partner with a tracked short link, optional backup discount code, commission rate (percent or flat), refund hold days, and live mobile Creator Portal URL.',
    inputSchema: {
      type: 'object',
      required: ['display_name'],
      properties: {
        display_name: { type: 'string', description: 'Partner name (e.g. "Maya Lin")' },
        handle: { type: 'string', description: 'Social handle (e.g. "@maya")' },
        email: { type: 'string', description: 'Partner email for payout batch and 1099 summary' },
        country: { type: 'string', description: '2-letter country code (default "US")' },
        url: { type: 'string', description: 'Destination store URL for their tracked short link' },
        slug: { type: 'string', description: 'Optional short link slug (e.g. "maya")' },
        promo_code: { type: 'string', description: 'Optional uppercase backup discount code (e.g. "MAYA15")' },
        commission_type: { type: 'string', enum: ['percent', 'flat'], description: 'Percent of net sales or flat fee per order' },
        commission_pct: { type: 'number', description: 'Commission percent when commission_type is percent (e.g. 15)' },
        commission_flat_usd: { type: 'number', description: 'Flat payout USD per order when commission_type is flat' },
        hold_days: { type: 'number', description: 'Refund hold window in days (default 14)' },
        payout_method: { type: 'string', enum: ['wise', 'mercury_ach', 'paypal'], description: 'Preferred payout CSV rail' },
      },
    },
  },
  {
    name: 'list_partners',
    description: 'List active and paused partners with cleared/pending balances, net sales, backup codes, open hijack flags, and 1099 status.',
    inputSchema: {
      type: 'object',
      properties: {
        filter: { type: 'string', enum: ['all', 'ready', 'flagged', 'paused'], description: 'Optional status filter' },
      },
    },
  },
  {
    name: 'flag_check_hijacks',
    description: 'Check open anti-hijack and refund clawback flags (no-click coupon orders, leak bursts, self-referrals, and refunds) showing total cash protected.',
    inputSchema: {
      type: 'object',
      properties: {
        include_resolved: { type: 'boolean', description: 'Include previously blocked or dismissed flags' },
      },
    },
  },
  {
    name: 'draft_payout_batch',
    description: 'Draft a refund-adjusted payout batch from all cleared commissions at 0% Brel markup and return Wise, Mercury ACH, or PayPal CSV content.',
    inputSchema: {
      type: 'object',
      properties: {
        rail: { type: 'string', enum: ['wise', 'mercury_ach', 'paypal'], description: 'CSV payout rail (default wise)' },
        period_label: { type: 'string', description: 'Label such as "Dec 2026"' },
      },
    },
  },
];

const MCP_RESOURCES = [
  {
    uri: 'brel://links',
    name: 'Workspace Short Links',
    description: 'All active short links and destinations in this Brel workspace',
    mimeType: 'application/json',
  },
  {
    uri: 'brel://engagement/30d',
    name: '30-Day Engagement Summary',
    description: 'Summary of taps, QR scans, top countries, social sources, and conversions over the past 30 days',
    mimeType: 'application/json',
  },
];

const MCP_PROMPTS = [
  {
    name: 'weekly_engagement_digest',
    description: 'Ask your agent for a clear plain-English weekly summary of what worked best across your links',
    arguments: [
      { name: 'interval', description: 'Window such as 7d or 30d (defaults to 7d)', required: false },
    ],
  },
  {
    name: 'launch_link_kit',
    description: 'Have your agent generate tracked short links & QR links for Instagram, YouTube, and a flyer for one destination URL',
    arguments: [
      { name: 'url', description: 'Destination URL you are promoting', required: true },
      { name: 'campaign', description: 'Short name for the launch or campaign', required: true },
    ],
  },
];

async function doJson<T>(
  stub: DurableObjectStub,
  internalPath: string,
  init?: RequestInit,
): Promise<{ status: number; data: T & { ok?: boolean; message?: string } }> {
  const res = await stub.fetch(
    new Request(`https://workspace.internal${internalPath}`, {
      ...init,
      redirect: 'manual',
    }),
  );
  const data = (await res.json().catch(() => ({}))) as T & { ok?: boolean; message?: string };
  return { status: res.status, data };
}

function cleanSlugInput(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .replace(/^https?:\/\/[^/]+\/r\//i, '')
    .replace(/^\/?r\//i, '')
    .replace(/^\/+/, '');
}

async function resolveLinkBySlugOrId(
  stub: DurableObjectStub,
  slugOrId: string,
): Promise<ShortLinkRecord | null> {
  const { data } = await doJson<{ links: ShortLinkRecord[] }>(stub, '/links');
  const cleaned = cleanSlugInput(slugOrId);
  const norm = normalizeSlug(cleaned);
  return (
    (data.links ?? []).find(
      (l) => l.id === slugOrId.trim() || (norm !== null && l.key.toLowerCase() === norm.toLowerCase()),
    ) ?? null
  );
}

function toolOk(text: string, structuredContent: Record<string, unknown>) {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
  };
}

function toolErr(message: string) {
  return {
    isError: true,
    content: [{ type: 'text', text: message }],
  };
}

async function executeMcpTool(
  name: string,
  args: Record<string, unknown>,
  stub: DurableObjectStub,
  env: BrelEnv,
  workspaceSlug: string,
  origin: string,
  actorLabel = 'AI Agent',
) {
  const recordActivity = async (entry: {
    action: 'create_link' | 'update_link' | 'delete_link' | 'create_partner' | 'draft_payout_batch';
    linkId: string;
    slug: string;
    summary: string;
    previousJson?: string | null;
    nextJson?: string | null;
  }) => {
    await doJson(stub, '/agent-activity', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        actor: actorLabel,
        action: entry.action,
        linkId: entry.linkId,
        slug: entry.slug,
        summary: entry.summary,
        previousJson: entry.previousJson ?? null,
        nextJson: entry.nextJson ?? null,
      }),
    }).catch(() => {});
  };

  if (name === 'create_link') {
    let folderId: string | null = null;
    if (typeof args.folder === 'string' && args.folder.trim()) {
      const fRes = await doJson<{ folders: FolderRecord[] }>(stub, '/folders');
      const target = args.folder.trim().toLowerCase();
      const matched = (fRes.data.folders ?? []).find(
        (f) => f.id === args.folder || f.name.toLowerCase() === target,
      );
      if (matched) {
        folderId = matched.id;
      } else {
        const createdF = await doJson<{ folder?: FolderRecord }>(stub, '/folders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: args.folder.trim() }),
        });
        folderId = createdF.data.folder?.id ?? null;
      }
    }

    const requestedSlug = args.slug ? normalizeSlug(cleanSlugInput(args.slug)) : null;
    if (requestedSlug) {
      const claim = await claimSlugInRegistry(env, requestedSlug, workspaceSlug);
      if (!claim.ok) {
        return toolErr(claim.message || `Short slug "${requestedSlug}" is already taken.`);
      }
    }

    const payload = {
      url: args.url,
      key: args.slug ? cleanSlugInput(args.slug) : undefined,
      title: args.title,
      folderId,
      password: args.password,
      expiresAt: args.expires_at,
      ios: args.ios_url,
      android: args.android_url,
      geo: args.country_urls,
      testVariants: args.ab_variants,
      utmSource: args.source,
      utmMedium: args.medium,
      utmCampaign: args.campaign,
      promoCode: typeof args.promo_code === 'string' ? args.promo_code : undefined,
      comments: args.notes,
      trackConversion: typeof args.track_conversion === 'boolean' ? args.track_conversion : true,
    };

    const { status, data } = await doJson<{ link?: ShortLinkRecord }>(stub, '/links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (status >= 400 || !data.link) {
      if (requestedSlug && status !== 409) {
        await releaseSlugInRegistry(env, requestedSlug, workspaceSlug);
      }
      return toolErr(data.message || 'Could not create link.');
    }
    if (!requestedSlug) {
      await claimSlugInRegistry(env, data.link.key, workspaceSlug);
    }
    await recordActivity({
      action: 'create_link',
      linkId: data.link.id,
      slug: data.link.key,
      summary: `${actorLabel} created /r/${data.link.key} → ${data.link.url}`,
      nextJson: JSON.stringify(data.link),
    });
    const shortUrl = `${origin}/r/${data.link.key}`;
    const qrUrl = `${shortUrl}?qr=1`;
    return toolOk(
      `Created short link ${shortUrl} -> ${data.link.url}${data.link.title ? ` (${data.link.title})` : ''}. QR tap link: ${qrUrl}`,
      { link: data.link, shortUrl, qrUrl },
    );
  }

  if (name === 'list_links') {
    const qs = new URLSearchParams();
    if (typeof args.search === 'string' && args.search.trim()) qs.set('search', args.search.trim());
    if (typeof args.archived === 'boolean') qs.set('archived', String(args.archived));
    qs.set('sort', typeof args.sort === 'string' ? args.sort : 'clicks');

    const { data } = await doJson<{ links: ShortLinkRecord[] }>(
      stub,
      `/links?${qs.toString()}`,
    );
    const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));
    const slice = (data.links ?? []).slice(0, limit);
    if (slice.length === 0) {
      return toolOk('No links found matching your filters.', { count: 0, links: [] });
    }
    const lines = slice.map(
      (l) =>
        `• ${origin}/r/${l.key} -> ${l.url} (${l.clicks} taps, ${l.leads} goals${l.sales > 0 ? `, $${(l.saleAmountCents / 100).toFixed(0)} sales` : ''})`,
    );
    return toolOk(`Found ${slice.length} links:\n${lines.join('\n')}`, {
      count: slice.length,
      links: slice.map((l) => ({
        id: l.id,
        slug: l.key,
        shortUrl: `${origin}/r/${l.key}`,
        url: l.url,
        title: l.title,
        clicks: l.clicks,
        leads: l.leads,
        sales: l.sales,
        saleAmountCents: l.saleAmountCents,
        hasPassword: l.hasPassword,
      })),
    });
  }

  if (name === 'update_link') {
    const target = await resolveLinkBySlugOrId(stub, String(args.slug_or_id ?? ''));
    if (!target) {
      return toolErr(`No short link found matching "${String(args.slug_or_id ?? '')}".`);
    }
    const patch: Record<string, unknown> = {};
    if (typeof args.url === 'string') patch.url = args.url;
    if (typeof args.title === 'string') patch.title = args.title;
    if (typeof args.archived === 'boolean') patch.archived = args.archived;
    if (typeof args.promo_code === 'string') patch.promoCode = args.promo_code;
    if (typeof args.track_conversion === 'boolean') patch.trackConversion = args.track_conversion;
    if (typeof args.notes === 'string') patch.comments = args.notes;
    if (args.clear_password === true) patch.password = null;
    else if (typeof args.password === 'string' && args.password.trim()) patch.password = args.password.trim();

    const { status, data } = await doJson<{ link?: ShortLinkRecord }>(
      stub,
      `/links/${encodeURIComponent(target.id)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      },
    );
    if (status >= 400 || !data.link) {
      return toolErr(data.message || 'Could not update link.');
    }
    await recordActivity({
      action: 'update_link',
      linkId: data.link.id,
      slug: data.link.key,
      summary: `${actorLabel} updated /r/${data.link.key} → ${data.link.url}`,
      previousJson: JSON.stringify(target),
      nextJson: JSON.stringify(data.link),
    });
    const shortUrl = `${origin}/r/${data.link.key}`;
    return toolOk(`Updated ${shortUrl} -> ${data.link.url}.`, { link: data.link, shortUrl });
  }

  if (name === 'delete_link') {
    const target = await resolveLinkBySlugOrId(stub, String(args.slug_or_id ?? ''));
    if (!target) {
      return toolErr(`No short link found matching "${String(args.slug_or_id ?? '')}".`);
    }
    await doJson(stub, `/links/${encodeURIComponent(target.id)}`, { method: 'DELETE' });
    await releaseSlugInRegistry(env, target.key, workspaceSlug);
    await recordActivity({
      action: 'delete_link',
      linkId: target.id,
      slug: target.key,
      summary: `${actorLabel} deleted /r/${target.key}`,
      previousJson: JSON.stringify(target),
    });
    return toolOk(`Deleted short link /r/${target.key}.`, { deleted: true, slug: target.key });
  }

  if (name === 'get_engagement_summary') {
    const interval = typeof args.interval === 'string' ? args.interval : '30d';
    const qs = new URLSearchParams({ interval });
    const slug = cleanSlugInput(args.slug);
    if (slug) qs.set('slug', slug);

    const { data } = await doJson<{ summary: EngagementSummary }>(
      stub,
      `/engagement/summary?${qs.toString()}`,
    );
    const s = data.summary;
    const topLink = s.topLinks[0];
    const topCountry = s.topCountries[0];
    const topSource = s.topSources[0];
    const text = [
      `Engagement (${s.interval}${slug ? ` · /r/${slug}` : ''}):`,
      `• Total taps: ${s.clicks.toLocaleString()} (${s.qrScans.toLocaleString()} from QR scans)`,
      `• Goals / signups: ${s.leads.toLocaleString()} · Purchases: ${s.sales.toLocaleString()} ($${(s.saleAmountCents / 100).toLocaleString()})`,
      topLink ? `• Top link: /r/${topLink.key} (${topLink.clicks.toLocaleString()} taps)` : '',
      topCountry ? `• Top location: ${topCountry.country} (${topCountry.clicks.toLocaleString()} taps)` : '',
      topSource ? `• Top source: ${topSource.source} (${topSource.clicks.toLocaleString()} taps)` : '',
    ]
      .filter(Boolean)
      .join('\n');

    return toolOk(text, { summary: s });
  }

  if (name === 'get_recent_activity') {
    const limit = Math.max(1, Math.min(50, Number(args.limit) || 15));
    const slugFilter = cleanSlugInput(args.slug).toLowerCase();
    const typeFilter = typeof args.type === 'string' ? args.type : 'all';

    const { data } = await doJson<{ events: AnalyticsEventRecord[] }>(stub, '/events?limit=250');
    const filtered = (data.events ?? [])
      .filter((e) => (!slugFilter || e.slug.toLowerCase() === slugFilter))
      .filter((e) => (typeFilter === 'all' || e.eventType === typeFilter))
      .slice(0, limit);

    if (filtered.length === 0) {
      return toolOk('No recent activity matches those filters.', { events: [] });
    }
    const lines = filtered.map((e) => {
      const kind =
        e.eventType === 'sale'
          ? `Purchase ($${(e.saleAmountCents / 100).toFixed(0)})`
          : e.eventType === 'lead'
            ? 'Signup'
            : e.qr === 1
              ? 'QR Scan'
              : 'Tap';
      return `• ${kind} on /r/${e.slug} from ${e.city}, ${e.country} (${e.device} · ${e.referer}) at ${e.timestamp}`;
    });
    return toolOk(`Latest ${filtered.length} events:\n${lines.join('\n')}`, {
      count: filtered.length,
      events: filtered.map((e) => ({
        id: e.id,
        type: e.eventType,
        slug: e.slug,
        city: e.city,
        country: e.country,
        device: e.device,
        os: e.os,
        source: e.referer,
        qr: e.qr === 1,
        amountCents: e.saleAmountCents,
        timestamp: e.timestamp,
      })),
    });
  }

  if (name === 'compare_links') {
    const rawSlugs = Array.isArray(args.slugs) ? args.slugs : [];
    const slugs = rawSlugs.map(cleanSlugInput).filter(Boolean).slice(0, 6);
    if (slugs.length === 0) {
      return toolErr('Pass at least one link slug in "slugs".');
    }
    const interval = typeof args.interval === 'string' ? args.interval : '30d';
    const comparisons = await Promise.all(
      slugs.map(async (slug) => {
        const { data } = await doJson<{ summary: EngagementSummary }>(
          stub,
          `/engagement/summary?interval=${encodeURIComponent(interval)}&slug=${encodeURIComponent(slug)}`,
        );
        const s = data.summary;
        return {
          slug,
          shortUrl: `${origin}/r/${slug}`,
          clicks: s.clicks,
          qrScans: s.qrScans,
          leads: s.leads,
          sales: s.sales,
          saleAmountCents: s.saleAmountCents,
          topCountry: s.topCountries[0]?.country ?? '—',
          topSource: s.topSources[0]?.source ?? '—',
        };
      }),
    );

    const lines = comparisons.map(
      (c) =>
        `• /r/${c.slug}: ${c.clicks.toLocaleString()} taps (${c.qrScans} QR), ${c.leads} goals, ${c.sales} sales ($${(c.saleAmountCents / 100).toLocaleString()}) · Top: ${c.topCountry} via ${c.topSource}`,
    );
    return toolOk(`Link comparison (${interval}):\n${lines.join('\n')}`, { interval, comparisons });
  }

  if (name === 'get_qr_code') {
    const slug = cleanSlugInput(args.slug);
    const link = await resolveLinkBySlugOrId(stub, slug);
    if (!link) {
      return toolErr(`No short link found matching "${slug}".`);
    }
    const shortUrl = `${origin}/r/${link.key}`;
    const qrUrl = `${shortUrl}?qr=1`;
    return toolOk(
      `Share link: ${shortUrl}\nQR scan link: ${qrUrl}\nDestination: ${link.url}\nTotal taps so far: ${link.clicks}`,
      { slug: link.key, shortUrl, qrUrl, destinationUrl: link.url, clicks: link.clicks },
    );
  }

  if (name === 'create_partner') {
    const displayName = typeof args.display_name === 'string' ? args.display_name.trim() : '';
    if (!displayName) return toolErr('display_name is required.');
    const commType = args.commission_type === 'flat' ? 'flat' : 'percent';
    const pct = Number(args.commission_pct);
    const flatUsd = Number(args.commission_flat_usd);
    const commissionBps = commType === 'percent' ? Math.round((Number.isFinite(pct) && pct >= 0 ? pct : 15) * 100) : 0;
    const commissionFlatCents = commType === 'flat' && Number.isFinite(flatUsd) && flatUsd >= 0 ? Math.round(flatUsd * 100) : 0;
    const res = await doJson<{ partner?: PartnerRecord; slugCreated?: string }>(stub, '/partners', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName,
        handle: typeof args.handle === 'string' ? args.handle : undefined,
        email: typeof args.email === 'string' ? args.email : undefined,
        country: typeof args.country === 'string' ? args.country : 'US',
        url: typeof args.url === 'string' ? args.url : undefined,
        slug: typeof args.slug === 'string' ? args.slug : undefined,
        promoCode: typeof args.promo_code === 'string' ? args.promo_code : undefined,
        commissionType: commType,
        commissionBps,
        commissionFlatCents,
        holdDays: Number.isFinite(Number(args.hold_days)) ? Number(args.hold_days) : 14,
        payoutMethod: typeof args.payout_method === 'string' ? args.payout_method : 'wise',
      }),
    });
    if (res.status >= 400 || !res.data.partner) {
      return toolErr(res.data.message || 'Could not create partner.');
    }
    const p = res.data.partner;
    if (res.data.slugCreated) {
      await claimSlugInRegistry(env, res.data.slugCreated, workspaceSlug, false);
    }
    await registerPartnerPortalToken(env, p.portalToken, workspaceSlug, p.id);
    await recordActivity({
      action: 'create_partner',
      linkId: p.linkId || p.id,
      slug: p.linkSlug || p.slug,
      summary: `Onboarded partner ${p.displayName} (${p.handle})`,
    });
    const portalUrl = `${origin}/p/${p.portalToken}`;
    return toolOk(
      `Created partner ${p.displayName} (${p.handle}).\nShort link: ${origin}/r/${p.linkSlug}\nBackup code: ${p.promoCode || 'None'}\nCreator portal: ${portalUrl}`,
      { partner: p, portalUrl },
    );
  }

  if (name === 'list_partners') {
    const res = await doJson<PartnersDashboardResponse>(stub, '/partners');
    if (res.status >= 400) return toolErr('Could not load partners.');
    const filter = typeof args.filter === 'string' ? args.filter : 'all';
    const filtered = (res.data.partners ?? []).filter((p) => {
      if (filter === 'ready') return p.clearedCents > 0;
      if (filter === 'flagged') return p.openFlagsCount > 0;
      if (filter === 'paused') return p.status === 'paused';
      return true;
    });
    const lines = filtered.map(
      (p) =>
        `• ${p.displayName} (${p.handle}) · code ${p.promoCode || 'none'} · cleared $${(p.clearedCents / 100).toFixed(2)} · pending $${(p.pendingCents / 100).toFixed(2)} · flags ${p.openFlagsCount}`,
    );
    return toolOk(
      filtered.length > 0 ? `Partners (${filtered.length}):\n${lines.join('\n')}` : 'No matching partners found.',
      { summary: res.data.summary, partners: filtered },
    );
  }

  if (name === 'flag_check_hijacks') {
    const res = await doJson<PartnersDashboardResponse>(stub, '/partners');
    if (res.status >= 400) return toolErr('Could not load hijack flags.');
    const includeResolved = args.include_resolved === true;
    const flags = (res.data.flags ?? []).filter((f) => includeResolved || f.resolution === 'open');
    const saved = (res.data.summary?.cashProtectedCents ?? 0) / 100;
    const lines = flags.map(
      (f) => `• [${f.resolution}] ${f.partnerName} (${f.reason}): $${(f.savedCents / 100).toFixed(2)} · ${f.details}`,
    );
    return toolOk(
      `Cash protected: $${saved.toFixed(2)}. Flags (${flags.length}):\n${lines.join('\n') || 'None open.'}`,
      { cashProtectedCents: res.data.summary?.cashProtectedCents ?? 0, flags },
    );
  }

  if (name === 'draft_payout_batch') {
    const rail = typeof args.rail === 'string' && ['wise', 'mercury_ach', 'paypal'].includes(args.rail) ? args.rail : 'wise';
    const res = await doJson<{ batch?: PayoutBatchRecord; csv?: string }>(stub, '/payouts/batches', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rail,
        periodLabel: typeof args.period_label === 'string' ? args.period_label : undefined,
      }),
    });
    if (res.status >= 400 || !res.data.batch) {
      return toolErr(res.data.message || 'No cleared commissions ready to pay out.');
    }
    const b = res.data.batch;
    await recordActivity({
      action: 'draft_payout_batch',
      linkId: b.id,
      slug: b.id,
      summary: `Drafted ${rail} payout batch (${b.periodLabel}): $${(b.totalCents / 100).toFixed(2)}`,
    });
    return toolOk(
      `Drafted ${rail} batch "${b.periodLabel}" for ${b.partnerCount} partner(s): $${(b.totalCents / 100).toFixed(2)} (0% Brel markup).\n\n${res.data.csv ?? ''}`,
      { batch: b, csv: res.data.csv ?? '' },
    );
  }

  return toolErr(`Unknown tool: ${name}`);
}

export function getMcpDiscoveryInfo(origin: string) {
  return {
    ok: true,
    name: 'Brel MCP Server',
    protocolVersion: MCP_PROTOCOL_VERSION,
    endpoint: `${origin}/mcp`,
    transport: 'streamable-http',
    auth: 'Authorization: Bearer <agent_token>',
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
  };
}

export async function handleMcpRequest(
  request: Request,
  env: BrelEnv,
  workspaceSlug: string,
  origin: string,
  actorLabel = 'AI Agent',
): Promise<Response> {
  if (!env.WORKSPACES) {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Workspace storage unavailable.' } },
      { status: 503 },
    );
  }

  let body: JsonRpcRequest;
  try {
    body = (await request.json()) as JsonRpcRequest;
  } catch {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error: expected JSON-RPC object.' } },
      { status: 400 },
    );
  }

  const isNotification = body.id === undefined || body.id === null;
  const method = body.method ?? '';
  const params = (body.params ?? {}) as Record<string, unknown>;
  const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(workspaceSlug));

  if (method === 'notifications/initialized' || isNotification) {
    return new Response(null, { status: 202 });
  }

  let result: unknown;
  try {
    if (method === 'initialize') {
      result = {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: { listChanged: false },
          resources: { listChanged: false },
          prompts: { listChanged: false },
        },
        serverInfo: { name: 'Brel', version: '1.0.0' },
        instructions:
          'You are connected to the user’s Brel workspace. Use these tools to create short links, check revenue & engagement across social bios/newsletters/docs/QR flyers, compare campaign performance, or update link destinations anytime.',
      };
    } else if (method === 'ping') {
      result = {};
    } else if (method === 'tools/list') {
      result = { tools: MCP_TOOLS };
    } else if (method === 'tools/call') {
      const toolName = typeof params.name === 'string' ? params.name : '';
      const toolArgs = (params.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {}) as Record<string, unknown>;
      result = await executeMcpTool(toolName, toolArgs, stub, env, workspaceSlug, origin, actorLabel);
    } else if (method === 'resources/list') {
      result = { resources: MCP_RESOURCES };
    } else if (method === 'resources/read') {
      const uri = typeof params.uri === 'string' ? params.uri : '';
      if (uri === 'brel://links') {
        const { data } = await doJson<{ links: ShortLinkRecord[] }>(stub, '/links');
        result = {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(data.links ?? [], null, 2),
            },
          ],
        };
      } else if (uri === 'brel://engagement/30d') {
        const { data } = await doJson<{ summary: EngagementSummary }>(
          stub,
          '/engagement/summary?interval=30d',
        );
        result = {
          contents: [
            {
              uri,
              mimeType: 'application/json',
              text: JSON.stringify(data.summary ?? {}, null, 2),
            },
          ],
        };
      } else {
        return Response.json(
          { jsonrpc: '2.0', id: body.id, error: { code: -32602, message: `Unknown resource URI: ${uri}` } },
          { status: 400 },
        );
      }
    } else if (method === 'prompts/list') {
      result = { prompts: MCP_PROMPTS };
    } else if (method === 'prompts/get') {
      const pName = typeof params.name === 'string' ? params.name : '';
      const pArgs = (params.arguments && typeof params.arguments === 'object'
        ? params.arguments
        : {}) as Record<string, string>;
      if (pName === 'weekly_engagement_digest') {
        const interval = pArgs.interval || '7d';
        result = {
          description: 'Plain-English summary of your top links and sources',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Call get_engagement_summary (interval="${interval}") and list_links, then give me a clear 5-bullet digest of what performed best, where visitors came from, and one recommendation to get more taps.`,
              },
            },
          ],
        };
      } else if (pName === 'launch_link_kit') {
        const url = pArgs.url || 'https://example.com';
        const campaign = pArgs.campaign || 'launch';
        result = {
          description: 'Create social, newsletter, and flyer QR links for one destination',
          messages: [
            {
              role: 'user',
              content: {
                type: 'text',
                text: `Create three tracked links pointing to ${url} for the "${campaign}" campaign: one for Instagram bio, one for YouTube description, and one for a printed QR flyer, then return all 3 share URLs plus the QR code link.`,
              },
            },
          ],
        };
      } else {
        return Response.json(
          { jsonrpc: '2.0', id: body.id, error: { code: -32602, message: `Unknown prompt: ${pName}` } },
          { status: 400 },
        );
      }
    } else {
      return Response.json(
        { jsonrpc: '2.0', id: body.id, error: { code: -32601, message: `Method not found: ${method}` } },
        { status: 404 },
      );
    }
  } catch (err) {
    return Response.json(
      {
        jsonrpc: '2.0',
        id: body.id,
        error: { code: -32603, message: err instanceof Error ? err.message : 'Internal MCP error' },
      },
      { status: 500 },
    );
  }

  return Response.json({
    jsonrpc: '2.0',
    id: body.id,
    result,
  });
}
