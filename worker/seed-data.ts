import { generateRandomSlug, sha256Hex } from './utils.js';

interface SeedPlan {
  folders: Array<{ id: string; name: string; description: string }>;
  tags: Array<{ id: string; name: string; color: string }>;
  utmTemplates: Array<{
    id: string;
    name: string;
    utmSource: string;
    utmMedium: string;
    utmCampaign: string;
    utmTerm: string;
    utmContent: string;
  }>;
  links: Array<{
    id: string;
    key: string;
    url: string;
    title: string;
    description: string;
    image: string;
    folderId: string | null;
    tagIds: string[];
    trackConversion: boolean;
    proxy: boolean;
    ios?: string | null;
    android?: string | null;
    geo?: Record<string, string>;
    testVariants?: Array<{ url: string; percentage: number }>;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
    promoCode?: string | null;
    defaultProcessor?: 'stripe' | 'shopify';
    comments?: string | null;
    weight: number;
    leadRate: number;
    saleRate: number;
    avgOrderCents: number;
  }>;
}

const SEED_PLAN: SeedPlan = {
  folders: [
    { id: 'fld_bio', name: 'Creator Bio', description: 'Main profile links, portfolio, and booking calendar' },
    { id: 'fld_social', name: 'Social & Video', description: 'YouTube uploads, podcast episodes, and newsletter issues' },
    { id: 'fld_qr', name: 'Print & QR Flyers', description: 'Posters, flyers, business cards, and offline event booths' },
    { id: 'fld_shares', name: 'Shared Docs & Deals', description: 'Templates, client proposals, and digital products' },
  ],
  tags: [
    { id: 'tag_bio', name: 'Bio Link', color: '#f97316' },
    { id: 'tag_newsletter', name: 'Newsletter', color: '#3b82f6' },
    { id: 'tag_youtube', name: 'YouTube', color: '#ef4444' },
    { id: 'tag_qr', name: 'QR Flyer', color: '#10b981' },
    { id: 'tag_client', name: 'Client Share', color: '#8b5cf6' },
  ],
  utmTemplates: [
    {
      id: 'utm_bio',
      name: 'Instagram Link-in-Bio',
      utmSource: 'instagram',
      utmMedium: 'social',
      utmCampaign: 'profile-bio',
      utmTerm: '',
      utmContent: 'bio-cta',
    },
    {
      id: 'utm_youtube',
      name: 'YouTube Video Description',
      utmSource: 'youtube',
      utmMedium: 'video',
      utmCampaign: 'creator-channel',
      utmTerm: '',
      utmContent: 'pinned-link',
    },
    {
      id: 'utm_newsletter',
      name: 'Weekly Reader Digest',
      utmSource: 'substack',
      utmMedium: 'newsletter',
      utmCampaign: 'friday-issue',
      utmTerm: '',
      utmContent: 'top-story',
    },
    {
      id: 'utm_qr_flyer',
      name: 'Event Flyer QR Code',
      utmSource: 'flyer-qr',
      utmMedium: 'print',
      utmCampaign: 'local-workshop',
      utmTerm: '',
      utmContent: 'poster',
    },
  ],
  links: [
    {
      id: 'lnk_bio',
      key: 'bio',
      url: 'https://notion.so',
      title: 'My Portfolio & Shop — Creator Hub',
      description: 'Projects, templates, and contact links shared across Instagram and X.',
      image: '',
      folderId: 'fld_bio',
      tagIds: ['tag_bio'],
      trackConversion: true,
      proxy: true,
      geo: { JP: 'https://notion.so/?lang=ja', DE: 'https://notion.so/?lang=de' },
      testVariants: [
        { url: 'https://notion.so/?layout=cards', percentage: 50 },
        { url: 'https://notion.so/?layout=minimal', percentage: 50 },
      ],
      utmSource: 'instagram',
      utmMedium: 'social',
      utmCampaign: 'profile-bio',
      promoCode: 'SAVE20',
      defaultProcessor: 'stripe',
      comments: 'Main Instagram & TikTok bio link with regional translation',
      weight: 28,
      leadRate: 0.24,
      saleRate: 0.36,
      avgOrderCents: 4900,
    },
    {
      id: 'lnk_youtube',
      key: 'youtube-new',
      url: 'https://www.youtube.com',
      title: 'Latest Video Breakdown & Gear List',
      description: 'Full camera setup and downloadable checklist from this week’s episode.',
      image: '',
      folderId: 'fld_social',
      tagIds: ['tag_youtube', 'tag_bio'],
      trackConversion: true,
      proxy: false,
      utmSource: 'youtube',
      utmMedium: 'video',
      utmCampaign: 'creator-channel',
      promoCode: 'YOUTUBE15',
      defaultProcessor: 'stripe',
      comments: 'Pinned at the top of video descriptions',
      weight: 18,
      leadRate: 0.22,
      saleRate: 0.28,
      avgOrderCents: 3900,
    },
    {
      id: 'lnk_app',
      key: 'get-app',
      url: 'https://apps.apple.com',
      title: 'Install Companion App',
      description: 'Sends iPhone visitors to the App Store and Android users to Google Play automatically.',
      image: '',
      folderId: 'fld_bio',
      tagIds: ['tag_bio', 'tag_qr'],
      trackConversion: true,
      proxy: false,
      ios: 'https://apps.apple.com',
      android: 'https://play.google.com',
      utmSource: 'instagram',
      utmMedium: 'social',
      utmCampaign: 'mobile-download',
      comments: 'Auto-routes iPhone and Android visitors',
      weight: 14,
      leadRate: 0.19,
      saleRate: 0.22,
      avgOrderCents: 1900,
    },
    {
      id: 'lnk_flyer_qr',
      key: 'flyer-qr',
      url: 'https://lu.ma',
      title: 'Saturday Creative Workshop — RSVP',
      description: 'Dynamic QR code printed on neighborhood posters and table cards.',
      image: '',
      folderId: 'fld_qr',
      tagIds: ['tag_qr'],
      trackConversion: true,
      proxy: false,
      utmSource: 'flyer-qr',
      utmMedium: 'print',
      utmCampaign: 'local-workshop',
      promoCode: 'FLYER10',
      defaultProcessor: 'shopify',
      comments: 'Printed on 250 coffee-shop flyers',
      weight: 12,
      leadRate: 0.31,
      saleRate: 0.4,
      avgOrderCents: 6500,
    },
    {
      id: 'lnk_starter',
      key: 'starter-kit',
      url: 'https://gumroad.com',
      title: 'Creator Workspace Template Pack',
      description: 'Digital Notion & calendar planner shared in newsletters and tutorials.',
      image: '',
      folderId: 'fld_shares',
      tagIds: ['tag_newsletter', 'tag_client'],
      trackConversion: true,
      proxy: false,
      utmSource: 'substack',
      utmMedium: 'newsletter',
      utmCampaign: 'template-launch',
      promoCode: 'KIT20',
      defaultProcessor: 'shopify',
      comments: 'Tracks direct downloads and checkouts',
      weight: 10,
      leadRate: 0.26,
      saleRate: 0.45,
      avgOrderCents: 7900,
    },
    {
      id: 'lnk_podcast',
      key: 'podcast',
      url: 'https://open.spotify.com',
      title: 'Design & Side-Projects Podcast Ep. 12',
      description: 'Shareable audio episode link shared across social stories and show notes.',
      image: '',
      folderId: 'fld_social',
      tagIds: ['tag_newsletter'],
      trackConversion: false,
      proxy: false,
      utmSource: 'spotify',
      utmMedium: 'social',
      utmCampaign: 'ep-12',
      comments: 'Show notes & Instagram story swipe link',
      weight: 8,
      leadRate: 0.14,
      saleRate: 0.15,
      avgOrderCents: 2900,
    },
    {
      id: 'lnk_book_call',
      key: 'book-call',
      url: 'https://cal.com',
      title: 'Book a 15-Min Intro Call',
      description: 'Clean scheduling link for clients, collabs, and podcast guests.',
      image: '',
      folderId: 'fld_bio',
      tagIds: ['tag_client', 'tag_bio'],
      trackConversion: true,
      proxy: false,
      utmSource: 'linkedin',
      utmMedium: 'social',
      utmCampaign: 'intro-chat',
      comments: 'Shared in email signature and LinkedIn profile',
      weight: 6,
      leadRate: 0.35,
      saleRate: 0.3,
      avgOrderCents: 14900,
    },
    {
      id: 'lnk_newsletter',
      key: 'newsletter',
      url: 'https://substack.com',
      title: 'Friday Reader Digest Archive',
      description: 'Best finds of the week sent to subscribers every Friday morning.',
      image: '',
      folderId: 'fld_social',
      tagIds: ['tag_newsletter'],
      trackConversion: true,
      proxy: false,
      utmSource: 't.co',
      utmMedium: 'social',
      utmCampaign: 'friday-issue',
      comments: 'Weekly subscriber growth link',
      weight: 4,
      leadRate: 0.32,
      saleRate: 0.25,
      avgOrderCents: 4500,
    },
  ],
};

const GEO_POOL = [
  { country: 'US', region: 'US-CA', city: 'San Francisco', continent: 'NA', colo: 'SJC', weight: 32 },
  { country: 'US', region: 'US-NY', city: 'New York', continent: 'NA', colo: 'EWR', weight: 14 },
  { country: 'CA', region: 'CA-ON', city: 'Toronto', continent: 'NA', colo: 'YYZ', weight: 11 },
  { country: 'GB', region: 'GB-LND', city: 'London', continent: 'EU', colo: 'LHR', weight: 10 },
  { country: 'DE', region: 'DE-BE', city: 'Berlin', continent: 'EU', colo: 'FRA', weight: 8 },
  { country: 'JP', region: 'JP-13', city: 'Tokyo', continent: 'AS', colo: 'NRT', weight: 7 },
  { country: 'FR', region: 'FR-IDF', city: 'Paris', continent: 'EU', colo: 'CDG', weight: 5 },
  { country: 'SG', region: 'SG-01', city: 'Singapore', continent: 'AS', colo: 'SIN', weight: 4 },
  { country: 'IN', region: 'IN-KA', city: 'Bengaluru', continent: 'AS', colo: 'BLR', weight: 4 },
  { country: 'AU', region: 'AU-NSW', city: 'Sydney', continent: 'OC', colo: 'SYD', weight: 3 },
  { country: 'BR', region: 'BR-SP', city: 'Sao Paulo', continent: 'SA', colo: 'GRU', weight: 2 },
];

const UA_POOL = [
  { device: 'Desktop', browser: 'Chrome', os: 'macOS', weight: 34 },
  { device: 'Mobile', browser: 'Safari', os: 'iOS', weight: 26 },
  { device: 'Mobile', browser: 'Chrome', os: 'Android', weight: 17 },
  { device: 'Desktop', browser: 'Chrome', os: 'Windows', weight: 11 },
  { device: 'Desktop', browser: 'Safari', os: 'macOS', weight: 6 },
  { device: 'Desktop', browser: 'Firefox', os: 'Linux', weight: 4 },
  { device: 'Tablet', browser: 'Safari', os: 'iOS', weight: 2 },
];

const REFERER_POOL = [
  { referer: 'instagram.com', refererUrl: 'https://www.instagram.com/', weight: 26 },
  { referer: 'youtube.com', refererUrl: 'https://www.youtube.com/', weight: 22 },
  { referer: 't.co', refererUrl: 'https://t.co/shared-post', weight: 16 },
  { referer: 'linkedin.com', refererUrl: 'https://www.linkedin.com/feed/', weight: 11 },
  { referer: 'google.com', refererUrl: 'https://www.google.com/', weight: 10 },
  { referer: '(direct)', refererUrl: '', weight: 15 },
];

function createRng(seedInit = 20261217) {
  let s = seedInit >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function pickWeighted<T extends { weight: number }>(items: T[], rand: () => number): T {
  const total = items.reduce((acc, item) => acc + item.weight, 0);
  let target = rand() * total;
  for (const item of items) {
    target -= item.weight;
    if (target <= 0) return item;
  }
  return items[items.length - 1]!;
}

export async function seedWorkspaceDatabase(sql: SqlStorage, domain: string): Promise<{ links: number; events: number }> {
  const now = Date.now();
  const rand = createRng(4829173);

  sql.exec('DELETE FROM events');
  sql.exec('DELETE FROM sales_records');
  sql.exec('DELETE FROM customers');
  sql.exec('DELETE FROM stripe_events');
  sql.exec('DELETE FROM link_tags');
  sql.exec('DELETE FROM links');
  sql.exec('DELETE FROM tags');
  sql.exec('DELETE FROM folders');
  sql.exec('DELETE FROM utm_templates');

  const nowIso = new Date(now).toISOString();

  for (const folder of SEED_PLAN.folders) {
    const costCents = folder.id === 'fld_qr' ? 15000 : null;
    sql.exec(
      `INSERT INTO folders (id, name, description, access_level, cost_cents, created_at) VALUES (?, ?, ?, 'write', ?, ?)`,
      folder.id,
      folder.name,
      folder.description,
      costCents,
      nowIso,
    );
  }

  for (const tag of SEED_PLAN.tags) {
    sql.exec(
      `INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)`,
      tag.id,
      tag.name,
      tag.color,
      nowIso,
    );
  }

  for (const tmpl of SEED_PLAN.utmTemplates) {
    sql.exec(
      `INSERT INTO utm_templates (id, name, utm_source, utm_medium, utm_campaign, utm_term, utm_content, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      tmpl.id,
      tmpl.name,
      tmpl.utmSource,
      tmpl.utmMedium,
      tmpl.utmCampaign,
      tmpl.utmTerm,
      tmpl.utmContent,
      nowIso,
    );
  }

  const demoPasswordHash = await sha256Hex('preview2026');
  const extraProtectedId = 'lnk_pitch';
  const protectedCreated = new Date(now - 10 * 86400_000).toISOString();

  const linkStats = new Map<string, { clicks: number; leads: number; sales: number; saleAmountCents: number; lastClicked: string }>();

  for (const l of SEED_PLAN.links) {
    const createdAt = new Date(now - Math.floor(rand() * 25 + 5) * 86400_000).toISOString();
    const costCents = l.id === 'lnk_youtube' ? 25000 : null;
    sql.exec(
      `INSERT INTO links (
        id, domain, key, url, title, description, image, proxy, rewrite, do_index, archived,
        track_conversion, password_hash, expires_at, expired_url, ios, android, geo_json,
        test_variants_json, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
        promo_code, comments, folder_id, cost_cents, clicks, leads, sales, sale_amount_cents, last_clicked, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, ?, NULL, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, 0, 0, 0, 0, NULL, ?, ?)`,
      l.id,
      domain,
      l.key,
      l.url,
      l.title,
      l.description,
      l.image,
      l.proxy ? 1 : 0,
      l.trackConversion ? 1 : 0,
      l.ios ?? null,
      l.android ?? null,
      JSON.stringify(l.geo ?? {}),
      JSON.stringify(l.testVariants ?? []),
      l.utmSource ?? null,
      l.utmMedium ?? null,
      l.utmCampaign ?? null,
      l.promoCode ?? null,
      l.comments ?? null,
      l.folderId,
      costCents,
      createdAt,
      nowIso,
    );
    for (const tagId of l.tagIds) {
      sql.exec(`INSERT INTO link_tags (link_id, tag_id) VALUES (?, ?)`, l.id, tagId);
    }
    linkStats.set(l.id, { clicks: 0, leads: 0, sales: 0, saleAmountCents: 0, lastClicked: createdAt });
  }

  // Insert one password-protected link ("pitch-deck")
  sql.exec(
    `INSERT INTO links (
      id, domain, key, url, title, description, image, proxy, rewrite, do_index, archived,
      track_conversion, password_hash, expires_at, expired_url, ios, android, geo_json,
      test_variants_json, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
      comments, folder_id, clicks, leads, sales, sale_amount_cents, last_clicked, created_at, updated_at
    ) VALUES (?, ?, 'pitch-deck', 'https://figma.com', 'Client & Sponsor Proposal (Password: preview2026)', 'Shared proposal link — password is preview2026', '', 1, 0, 0, 0, 1, ?, NULL, NULL, NULL, NULL, '{}', '[]', 'email', 'direct', 'client-proposal', NULL, NULL, 'Password is preview2026', 'fld_shares', 18, 4, 1, 14900, ?, ?, ?)`,
    extraProtectedId,
    domain,
    demoPasswordHash,
    nowIso,
    protectedCreated,
    nowIso,
  );
  sql.exec(`INSERT INTO link_tags (link_id, tag_id) VALUES (?, 'tag_client')`, extraProtectedId);

  // Generate 1,100 realistic taps + signups/sales over 30 days
  const TOTAL_CLICKS = 1100;
  let totalEvents = 0;
  const repeatCustomerPool: string[] = [];

  for (let i = 0; i < TOTAL_CLICKS; i += 1) {
    const link = pickWeighted(SEED_PLAN.links, rand);
    const geo = pickWeighted(GEO_POOL, rand);
    const ua = pickWeighted(UA_POOL, rand);
    const ref = pickWeighted(REFERER_POOL, rand);

    const dayBias = Math.pow(rand(), 1.45);
    const ageMs = Math.floor(dayBias * 30 * 86400_000);
    const clickTs = new Date(now - ageMs).toISOString();
    const isQr = link.key === 'flyer-qr' ? (rand() < 0.85 ? 1 : 0) : rand() < 0.14 ? 1 : 0;
    const latencyMs = Math.round(2 + rand() * 8);

    let routeReason = 'default';
    if (link.geo && link.geo[geo.country]) routeReason = `geo:${geo.country}`;
    else if (ua.os === 'iOS' && link.ios) routeReason = 'device:iOS';
    else if (ua.os === 'Android' && link.android) routeReason = 'device:Android';
    else if (link.testVariants && link.testVariants.length > 0) {
      routeReason = rand() < 0.5 ? 'ab:variant-1' : 'ab:variant-2';
    }

    const clickId = `evt_${generateRandomSlug(10)}`;
    sql.exec(
      `INSERT INTO events (
        id, event_type, link_id, slug, url, timestamp, country, region, city, continent,
        device, browser, os, referer, referer_url, qr, utm_source, utm_medium, utm_campaign,
        colo, latency_ms, route_reason, customer_id, event_name, sale_amount_cents
      ) VALUES (?, 'click', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', 0)`,
      clickId,
      link.id,
      link.key,
      link.url,
      clickTs,
      geo.country,
      geo.region,
      geo.city,
      geo.continent,
      ua.device,
      ua.browser,
      ua.os,
      isQr ? 'qr-scan' : ref.referer,
      isQr ? '' : ref.refererUrl,
      isQr,
      link.utmSource ?? '',
      link.utmMedium ?? '',
      link.utmCampaign ?? '',
      geo.colo,
      latencyMs,
      routeReason,
    );
    totalEvents += 1;

    const st = linkStats.get(link.id)!;
    st.clicks += 1;
    if (clickTs > st.lastClicked) st.lastClicked = clickTs;

    if (link.trackConversion && rand() < link.leadRate) {
      const reuseRepeat = repeatCustomerPool.length >= 6 && rand() < 0.24;
      const custId = reuseRepeat
        ? repeatCustomerPool[Math.floor(rand() * repeatCustomerPool.length)]!
        : `cus_${generateRandomSlug(8)}`;
      if (!reuseRepeat && repeatCustomerPool.length < 30) repeatCustomerPool.push(custId);
      const leadTs = new Date(Math.min(now, now - ageMs + Math.floor(rand() * 3600_000))).toISOString();
      sql.exec(
        `INSERT INTO events (
          id, event_type, link_id, slug, url, timestamp, country, region, city, continent,
          device, browser, os, referer, referer_url, qr, utm_source, utm_medium, utm_campaign,
          colo, latency_ms, route_reason, customer_id, event_name, sale_amount_cents
        ) VALUES (?, 'lead', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Signup', 0)`,
        `evt_${generateRandomSlug(10)}`,
        link.id,
        link.key,
        link.url,
        leadTs,
        geo.country,
        geo.region,
        geo.city,
        geo.continent,
        ua.device,
        ua.browser,
        ua.os,
        isQr ? 'qr-scan' : ref.referer,
        isQr ? '' : ref.refererUrl,
        isQr,
        link.utmSource ?? '',
        link.utmMedium ?? '',
        link.utmCampaign ?? '',
        geo.colo,
        latencyMs,
        routeReason,
        custId,
      );
      totalEvents += 1;
      st.leads += 1;

      if (rand() < link.saleRate) {
        const amountCents = Math.round(link.avgOrderCents * (0.65 + rand() * 0.8));
        const taxCents = Math.round(amountCents * 0.085);
        const grossCents = amountCents + taxCents;
        const saleTs = new Date(Math.min(now, now - ageMs + Math.floor(rand() * 86400_000))).toISOString();
        const processor = link.defaultProcessor ?? (rand() < 0.45 ? 'shopify' : 'stripe');
        const attrSource =
          processor === 'shopify'
            ? (rand() < 0.7 ? 'shopify_pixel' : 'click_cookie')
            : (rand() < 0.6 ? 'customer_identity' : 'click_cookie');
        const saleEventId = `evt_${generateRandomSlug(10)}`;
        const invoiceId = processor === 'stripe' ? `in_seed_${generateRandomSlug(8)}` : '';
        const shopifyOrderId = processor === 'shopify' ? String(5800000000 + totalEvents * 13 + Math.floor(rand() * 90)) : '';

        sql.exec(
          `INSERT INTO events (
            id, event_type, link_id, slug, url, timestamp, country, region, city, continent,
            device, browser, os, referer, referer_url, qr, utm_source, utm_medium, utm_campaign,
            colo, latency_ms, route_reason, customer_id, event_name, sale_amount_cents,
            click_id, invoice_id, payment_processor, sale_status, currency, tax_cents
          ) VALUES (?, 'sale', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', 'usd', ?)`,
          saleEventId,
          link.id,
          link.key,
          link.url,
          saleTs,
          geo.country,
          geo.region,
          geo.city,
          geo.continent,
          ua.device,
          ua.browser,
          ua.os,
          isQr ? 'qr-scan' : ref.referer,
          isQr ? '' : ref.refererUrl,
          isQr,
          link.utmSource ?? '',
          link.utmMedium ?? '',
          link.utmCampaign ?? '',
          geo.colo,
          latencyMs,
          routeReason,
          custId,
          processor === 'shopify' ? 'Shopify Order Paid' : 'Stripe Checkout',
          amountCents,
          clickId,
          invoiceId,
          processor,
          taxCents,
        );

        sql.exec(
          `INSERT INTO customers (
            id, external_id, stripe_customer_id, email, name, click_id,
            link_id, slug, attribution_source, promo_code, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO NOTHING`,
          custId,
          `${processor === 'shopify' ? 'shopify' : 'usr'}_${custId}`,
          processor === 'stripe' ? `cus_${generateRandomSlug(8)}` : null,
          `${custId}@gmail.com`,
          'Customer',
          clickId,
          link.id,
          link.key,
          attrSource,
          link.promoCode ?? null,
          leadTs,
          saleTs,
        );

        sql.exec(
          `INSERT INTO sales_records (
            id, event_id, link_id, slug, customer_id, stripe_customer_id, click_id,
            invoice_id, charge_id, payment_intent_id, checkout_session_id,
            payment_processor, shopify_order_id, currency,
            gross_amount_cents, tax_cents, net_amount_cents, refunded_cents, effective_cents,
            status, attribution_source, metadata_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', '', '', ?, ?, 'usd', ?, ?, ?, 0, ?, 'paid', ?, '{}', ?, ?)`,
          `sal_${generateRandomSlug(10)}`,
          saleEventId,
          link.id,
          link.key,
          custId,
          '',
          clickId,
          invoiceId,
          processor,
          shopifyOrderId,
          grossCents,
          taxCents,
          amountCents,
          amountCents,
          attrSource,
          saleTs,
          saleTs,
        );

        totalEvents += 1;
        st.sales += 1;
        st.saleAmountCents += amountCents;
      }
    }
  }

  for (const [linkId, st] of linkStats) {
    sql.exec(
      `UPDATE links SET clicks = ?, leads = ?, sales = ?, sale_amount_cents = ?, last_clicked = ? WHERE id = ?`,
      st.clicks,
      st.leads,
      st.sales,
      st.saleAmountCents,
      st.lastClicked,
      linkId,
    );
  }

  // Seed direct ad/UTM/AI visits so Home & Campaigns show direct capture out of the box.
  const directSeeds = [
    {
      linkId: 'dir_meta0001',
      slug: 'direct:meta:spring_retarget',
      url: 'https://demo-store.example/serum',
      landingPath: '/serum',
      adPlatform: 'meta',
      attrSource: 'direct_ad',
      tokenType: 'fbclid',
      utmSource: 'meta',
      utmMedium: 'paid_social',
      utmCampaign: 'spring_retarget',
      refererHost: 'facebook.com',
      clicks: 36,
      sales: 5,
      avgCents: 6800,
      fbclid: 'IwAR_sample_meta_1',
      gclid: '',
      ttclid: '',
    },
    {
      linkId: 'dir_goog0001',
      slug: 'direct:google:serum_high_intent',
      url: 'https://demo-store.example/bundle',
      landingPath: '/bundle',
      adPlatform: 'google',
      attrSource: 'direct_ad',
      tokenType: 'gclid',
      utmSource: 'google',
      utmMedium: 'cpc',
      utmCampaign: 'serum_high_intent',
      refererHost: 'google.com',
      clicks: 24,
      sales: 3,
      avgCents: 8400,
      fbclid: '',
      gclid: 'CjwK_sample_google_1',
      ttclid: '',
    },
    {
      linkId: 'dir_mail0001',
      slug: 'direct:email:welcome_flow',
      url: 'https://demo-store.example/starter',
      landingPath: '/starter',
      adPlatform: 'email',
      attrSource: 'direct_email',
      tokenType: 'utm',
      utmSource: 'klaviyo',
      utmMedium: 'email',
      utmCampaign: 'welcome_flow',
      refererHost: '',
      clicks: 18,
      sales: 2,
      avgCents: 5400,
      fbclid: '',
      gclid: '',
      ttclid: '',
    },
    {
      linkId: 'dir_ai000001',
      slug: 'direct:ai:chatgpt.com',
      url: 'https://demo-store.example/serum',
      landingPath: '/serum',
      adPlatform: 'ai',
      attrSource: 'direct_ai',
      tokenType: 'referrer',
      utmSource: 'chatgpt.com',
      utmMedium: 'ai_referral',
      utmCampaign: '',
      refererHost: 'chatgpt.com',
      clicks: 11,
      sales: 1,
      avgCents: 7200,
      fbclid: '',
      gclid: '',
      ttclid: '',
    },
  ];
  const nowMs = Date.now();
  for (const ds of directSeeds) {
    for (let i = 0; i < ds.clicks; i += 1) {
      const clickTs = new Date(nowMs - ((i * 19 + 3) % 27) * 86_400_000 - (i % 9) * 3_600_000).toISOString();
      const clickId = `dir_seed_${ds.adPlatform}_${i}`;
      const isMobile = i % 3 !== 0;
      sql.exec(
        `INSERT INTO events (
          id, event_type, link_id, slug, url, timestamp, country, region, city, continent,
          device, browser, os, referer, referer_url, qr, utm_source, utm_medium, utm_campaign,
          utm_content, utm_term, attribution_source, ad_platform, click_token_type,
          fbclid, gclid, ttclid, landing_path, referrer_host,
          colo, latency_ms, route_reason, customer_id, event_name, sale_amount_cents, click_id
        ) VALUES (?, 'click', ?, ?, ?, ?, 'US', 'CA', 'Los Angeles', 'NA', ?, ?, ?, ?, '', 0, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, 'LAX', 1, ?, '', '', 0, ?)`,
        `evt_${generateRandomSlug(10)}`,
        ds.linkId,
        ds.slug,
        ds.url,
        clickTs,
        isMobile ? 'Mobile' : 'Desktop',
        isMobile ? 'Safari' : 'Chrome',
        isMobile ? 'iOS' : 'macOS',
        ds.refererHost || ds.adPlatform,
        ds.utmSource,
        ds.utmMedium,
        ds.utmCampaign,
        ds.attrSource,
        ds.adPlatform,
        ds.tokenType,
        ds.fbclid,
        ds.gclid,
        ds.ttclid,
        ds.landingPath,
        ds.refererHost,
        ds.attrSource,
        clickId,
      );
      totalEvents += 1;

      if (i < ds.sales) {
        const saleTs = new Date(new Date(clickTs).getTime() + 4 * 3_600_000).toISOString();
        const saleEventId = `evt_${generateRandomSlug(10)}`;
        const custId = `dir_cust_${ds.adPlatform}_${i}`;
        const taxCents = Math.round(ds.avgCents * 0.08);
        const grossCents = ds.avgCents + taxCents;
        const orderId = `shp_dir_${ds.adPlatform}_${i}`;
        sql.exec(
          `INSERT INTO events (
            id, event_type, link_id, slug, url, timestamp, country, region, city, continent,
            device, browser, os, referer, referer_url, qr, utm_source, utm_medium, utm_campaign,
            utm_content, utm_term, attribution_source, ad_platform, click_token_type,
            fbclid, gclid, ttclid, landing_path, referrer_host,
            colo, latency_ms, route_reason, customer_id, event_name, sale_amount_cents,
            click_id, invoice_id, payment_processor, sale_status, currency, tax_cents
          ) VALUES (?, 'sale', ?, ?, ?, ?, 'US', 'CA', 'Los Angeles', 'NA', ?, ?, ?, ?, '', 0, ?, ?, ?, '', '', ?, ?, ?, ?, ?, ?, ?, ?, 'LAX', 2, ?, ?, 'Shopify Order Paid', ?, ?, ?, 'shopify', 'paid', 'usd', ?)`,
          saleEventId,
          ds.linkId,
          ds.slug,
          ds.url,
          saleTs,
          isMobile ? 'Mobile' : 'Desktop',
          isMobile ? 'Safari' : 'Chrome',
          isMobile ? 'iOS' : 'macOS',
          ds.refererHost || ds.adPlatform,
          ds.utmSource,
          ds.utmMedium,
          ds.utmCampaign,
          ds.attrSource,
          ds.adPlatform,
          ds.tokenType,
          ds.fbclid,
          ds.gclid,
          ds.ttclid,
          ds.landingPath,
          ds.refererHost,
          ds.attrSource,
          custId,
          ds.avgCents,
          clickId,
          orderId,
          taxCents,
        );
        sql.exec(
          `INSERT INTO sales_records (
            id, event_id, link_id, slug, customer_id, stripe_customer_id, click_id,
            invoice_id, charge_id, payment_intent_id, checkout_session_id,
            payment_processor, shopify_order_id, currency,
            gross_amount_cents, tax_cents, net_amount_cents, refunded_cents, effective_cents,
            status, attribution_source, ad_platform, fbclid, gclid, ttclid, metadata_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, '', ?, ?, '', '', '', 'shopify', ?, 'usd', ?, ?, ?, 0, ?, 'paid', ?, ?, ?, ?, ?, '{}', ?, ?)`,
          `sal_${generateRandomSlug(10)}`,
          saleEventId,
          ds.linkId,
          ds.slug,
          custId,
          clickId,
          orderId,
          orderId,
          grossCents,
          taxCents,
          ds.avgCents,
          ds.avgCents,
          ds.attrSource,
          ds.adPlatform,
          ds.fbclid,
          ds.gclid,
          ds.ttclid,
          saleTs,
          saleTs,
        );
        totalEvents += 1;
      }
    }
  }

  return { links: SEED_PLAN.links.length + 1, events: totalEvents };
}
