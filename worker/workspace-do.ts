import type { BaseWorkerEnv } from './worker-env.js';
import type {
  AbTestStatsResponse,
  AbVariant,
  AdConversionLogRecord,
  AdFeedbackConfig,
  AdSpendEntryRecord,
  AgentActivityRecord,
  AgentKeyRecord,
  AnalyticsEventRecord,
  AnalyticsSaleRecord,
  CustomDomainRecord,
  CustomerAttributionRecord,
  DigestPreview,
  EngagementSummary,
  FolderRecord,
  GeoRules,
  HijackFlagRecord,
  HijackReason,
  HijackResolution,
  PartnerCodeAttributionMode,
  PartnerCommissionRecord,
  PartnerCommissionStatus,
  PartnerCommissionType,
  PartnerPayoutRail,
  PartnerRecord,
  PartnersDashboardResponse,
  PayoutBatchRecord,
  PublicCreatorPortalPayload,
  PublicReportConfig,
  PublicSponsorReportPayload,
  QrStyleConfig,
  SaleLedgerRecord,
  SaleStatus,
  SavedViewRecord,
  ShortLinkRecord,
  ShopifyIntegrationConfig,
  StripeIntegrationConfig,
  StripeWebhookEventLog,
  TagRecord,
  UtmTemplateRecord,
} from './types.js';

import { buildGoogleAdsOfflineCsv, parseAdSpendCsv } from './ad-feedback.js';
import { decryptSecret, encryptSecret, isCurrentSecretVersion } from './auth-crypto.js';
import { handleAuthStoreRequest } from './auth-store.js';
import { isProductionEnv } from './cf-access.js';
import { computeDigestPreview, type DigestEventRow } from './digest.js';
import { classifyDirectVisit } from './direct-attribution.js';
import {
  build1099SummaryCsv,
  buildPayoutCsv,
  computePartnerCommissionCents,
  computeRefundAdjustedCommissionCents,
  evaluateHijackRules,
  formatCommissionLabel,
  isPartnerOver1099Threshold,
  isPromoOnlyAttribution,
  type PayoutCsvRow,
} from './partners.js';
import { isReservedPlatformHost, normalizeHostname } from './registry.js';

export interface BrelEnv extends BaseWorkerEnv {
  WORKSPACES?: DurableObjectNamespace;
  APP_HOST?: string;
  SHORT_HOST?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  CF_ACCESS_JWKS_JSON?: string;
  CF_SAAS_ZONE_ID?: string;
  CF_API_TOKEN?: string;
  CUSTOM_DOMAIN_CNAME_TARGET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  OAUTH_SANDBOX_BASE?: string;
  OAUTH_SANDBOX_PUBLIC_BASE?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_BILLING_WEBHOOK_SECRET?: string;
  STRIPE_PRO_PRICE_MONTHLY?: string;
  STRIPE_PRO_PRICE_YEARLY?: string;
  STRIPE_STUDIO_PRICE_MONTHLY?: string;
  STRIPE_STUDIO_PRICE_YEARLY?: string;
  STRIPE_API_BASE?: string;
  STRIPE_PUBLIC_BASE?: string;
  SHOPIFY_WEBHOOK_SECRET?: string;
  SHOPIFY_API_KEY?: string;
  SHOPIFY_API_SECRET?: string;
  SHOPIFY_API_BASE?: string;
  SHOPIFY_PUBLIC_BASE?: string;
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  META_APP_ID?: string;
  META_APP_SECRET?: string;
  META_OAUTH_SANDBOX_BASE?: string;
  GOOGLE_ADS_DEVELOPER_TOKEN?: string;
  GOOGLE_ADS_OAUTH_SANDBOX_BASE?: string;
  DATA_ENCRYPTION_KEY?: string;
  DATA_ENCRYPTION_KEY_PREV?: string;
  RESEND_API_KEY?: string;
  SMTP_HOST?: string;
  SMTP_PORT?: string;
  SMTP_USER?: string;
  SMTP_PASS?: string;
  SMTP_FROM?: string;
  __TEST_SEND_EMAIL?: (msg: {
    to: string;
    subject: string;
    text: string;
    html: string;
    code: string;
  }) => Promise<void> | void;
}

function isAllowedProductionDestinationUrl(raw: unknown, appHost?: string, shortHost?: string): boolean {
  if (!isSafeHttpUrl(raw)) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return false;
  if (host.startsWith('[') || host.includes(':')) return false;
  if (!host.includes('.')) return false;
  if (isReservedPlatformHost(host, appHost, shortHost)) return false;
  return true;
}
import { seedWorkspaceDatabase } from './seed-data.js';
import {
  buildShopifyCustomPixelScript,
  computeShopifyPreTaxCents,
  computeShopifyRefundCents,
  extractShopifyAttributionHints,
  parseMoneyToCents,
  verifyShopifyHmac,
} from './shopify.js';
import {
  computePreTaxCheckoutCents,
  computePreTaxInvoiceCents,
  extractAttributionHints,
  verifyStripeSignature,
} from './stripe.js';
import {
  appendUtmParams,
  escapeHtml,
  generateRandomSlug,
  isSafeHttpUrl,
  normalizeSlug,
  parseUserAgent,
  readEdgeGeo,
  sha256Hex,
  timingSafeEqualHex,
} from './utils.js';

interface LinkRow extends Record<string, SqlStorageValue> {
  id: string;
  domain: string;
  key: string;
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  proxy: number;
  rewrite: number;
  do_index: number;
  archived: number;
  track_conversion: number;
  password_hash: string | null;
  expires_at: string | null;
  expired_url: string | null;
  ios: string | null;
  android: string | null;
  geo_json: string;
  test_variants_json: string;
  qr_style_json: string;
  ab_winner_index: number | null;
  ab_started_at: string | null;
  ab_ended_at: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_term: string | null;
  utm_content: string | null;
  promo_code: string | null;
  comments: string | null;
  folder_id: string | null;
  cost_cents: number | null;
  clicks: number;
  leads: number;
  sales: number;
  sale_amount_cents: number;
  last_clicked: string | null;
  created_at: string;
  updated_at: string;
}

function parseJsonSafe<T>(raw: string, fallback: T): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function sanitizeGeoRules(input: unknown): GeoRules {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const out: GeoRules = {};
  for (const [k, v] of Object.entries(input)) {
    const code = k.trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && isSafeHttpUrl(v)) {
      out[code] = v.trim();
    }
  }
  return out;
}

function sanitizeAbVariants(input: unknown): AbVariant[] {
  if (!Array.isArray(input)) {
    return [];
  }
  return input
    .map((v, idx) => {
      if (!v || typeof v !== 'object') return null;
      const rec = v as Record<string, unknown>;
      if (!isSafeHttpUrl(rec.url)) return null;
      const pct = Math.max(1, Math.min(100, Number(rec.percentage) || 50));
      const label =
        typeof rec.label === 'string' && rec.label.trim()
          ? rec.label.trim().slice(0, 60)
          : `Page ${String.fromCharCode(65 + idx)}`;
      return { label, url: rec.url.trim(), percentage: pct } as AbVariant;
    })
    .filter((x): x is AbVariant => x !== null)
    .slice(0, 6);
}

function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : fallback;
}

function sanitizeQrStyle(input: unknown): QrStyleConfig | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const rec = input as Record<string, unknown>;
  const logoMode: 'none' | 'initials' = rec.logoMode === 'none' ? 'none' : 'initials';
  const layout: 'plain' | 'card' = rec.layout === 'plain' ? 'plain' : 'card';
  return {
    fgColor: sanitizeHexColor(rec.fgColor, '#141413'),
    bgColor: sanitizeHexColor(rec.bgColor, '#FFFFFF'),
    logoMode,
    logoText: (typeof rec.logoText === 'string' ? rec.logoText.trim().slice(0, 4) : 'br') || 'br',
    layout,
    brandTitle: typeof rec.brandTitle === 'string' ? rec.brandTitle.trim().slice(0, 48) : '',
    caption: typeof rec.caption === 'string' ? rec.caption.trim().slice(0, 80) : 'Scan to shop',
  };
}

function computeParentCookieDomain(host: string): string {
  const clean = normalizeHostname(host);
  if (!clean) return '';
  const parts = clean.split('.');
  if (parts.length >= 3) {
    return `.${parts.slice(1).join('.')}`;
  }
  return '';
}

function sanitizeStr(raw: unknown, maxLen = 500): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().slice(0, maxLen);
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePromoCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  return /^[A-Z0-9_-]{2,40}$/.test(cleaned) ? cleaned : null;
}

function sanitizeCookieDomain(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0] ?? '';
  if (!cleaned) return '';
  return /^\.?[a-z0-9.-]{3,120}$/.test(cleaned) ? cleaned : '';
}

function buildMaskSecret(secret: string | null): string | null {
  if (!secret || secret.length < 8) return secret ? 'configured' : null;
  return `${secret.slice(0, 8)}••••${secret.slice(-4)}`;
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    out[key] = val;
  }
  return out;
}

export class LinkWorkspaceDO {
  private readonly state: DurableObjectState;
  private readonly env: BrelEnv;
  private initialized = false;

  constructor(state: DurableObjectState, env: BrelEnv) {
    this.state = state;
    this.env = env;
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const info = this.state.storage.sql.exec(`PRAGMA table_info(${table})`).toArray();
    const exists = info.some((col) => String(col.name) === column);
    if (!exists) {
      this.state.storage.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private ensureSchema(): void {
    if (this.initialized) return;

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS links (
        id TEXT PRIMARY KEY,
        domain TEXT NOT NULL,
        key TEXT NOT NULL UNIQUE,
        url TEXT NOT NULL,
        title TEXT,
        description TEXT,
        image TEXT,
        proxy INTEGER NOT NULL DEFAULT 0,
        rewrite INTEGER NOT NULL DEFAULT 0,
        do_index INTEGER NOT NULL DEFAULT 1,
        archived INTEGER NOT NULL DEFAULT 0,
        track_conversion INTEGER NOT NULL DEFAULT 0,
        password_hash TEXT,
        expires_at TEXT,
        expired_url TEXT,
        ios TEXT,
        android TEXT,
        geo_json TEXT NOT NULL DEFAULT '{}',
        test_variants_json TEXT NOT NULL DEFAULT '[]',
        utm_source TEXT,
        utm_medium TEXT,
        utm_campaign TEXT,
        utm_term TEXT,
        utm_content TEXT,
        comments TEXT,
        folder_id TEXT,
        clicks INTEGER NOT NULL DEFAULT 0,
        leads INTEGER NOT NULL DEFAULT 0,
        sales INTEGER NOT NULL DEFAULT 0,
        sale_amount_cents INTEGER NOT NULL DEFAULT 0,
        last_clicked TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_links_key ON links(key)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_links_folder ON links(folder_id)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS tags (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        color TEXT NOT NULL,
        created_at TEXT NOT NULL
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS link_tags (
        link_id TEXT NOT NULL,
        tag_id TEXT NOT NULL,
        PRIMARY KEY (link_id, tag_id)
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE,
        description TEXT NOT NULL DEFAULT '',
        access_level TEXT NOT NULL DEFAULT 'write',
        created_at TEXT NOT NULL
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS utm_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        utm_source TEXT NOT NULL DEFAULT '',
        utm_medium TEXT NOT NULL DEFAULT '',
        utm_campaign TEXT NOT NULL DEFAULT '',
        utm_term TEXT NOT NULL DEFAULT '',
        utm_content TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        link_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        url TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        country TEXT NOT NULL,
        region TEXT NOT NULL,
        city TEXT NOT NULL,
        continent TEXT NOT NULL,
        device TEXT NOT NULL,
        browser TEXT NOT NULL,
        os TEXT NOT NULL,
        referer TEXT NOT NULL,
        referer_url TEXT NOT NULL,
        qr INTEGER NOT NULL DEFAULT 0,
        utm_source TEXT NOT NULL DEFAULT '',
        utm_medium TEXT NOT NULL DEFAULT '',
        utm_campaign TEXT NOT NULL DEFAULT '',
        colo TEXT NOT NULL,
        latency_ms INTEGER NOT NULL DEFAULT 1,
        route_reason TEXT NOT NULL DEFAULT 'default',
        customer_id TEXT NOT NULL DEFAULT '',
        event_name TEXT NOT NULL DEFAULT '',
        sale_amount_cents INTEGER NOT NULL DEFAULT 0
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_ts ON events(timestamp)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_link ON events(link_id)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS agent_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        prefix TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        last_used_at TEXT
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS agent_activity (
        id TEXT PRIMARY KEY,
        actor TEXT NOT NULL,
        action TEXT NOT NULL,
        link_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        summary TEXT NOT NULL,
        previous_json TEXT,
        next_json TEXT,
        undone INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_agent_activity_ts ON agent_activity(created_at)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS slug_registry (
        slug TEXT PRIMARY KEY,
        workspace_slug TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_slug_reg_ws ON slug_registry(workspace_slug)`);

    // Full click-to-purchase attribution & Stripe tables + idempotent column migrations
    this.ensureColumn('links', 'promo_code', 'TEXT');
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_links_promo ON links(promo_code)`);

    this.ensureColumn('events', 'click_id', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'invoice_id', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'payment_processor', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'sale_status', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'currency', "TEXT NOT NULL DEFAULT 'usd'");
    this.ensureColumn('events', 'tax_cents', 'INTEGER NOT NULL DEFAULT 0');
    this.ensureColumn('events', 'metadata_json', "TEXT NOT NULL DEFAULT '{}'");
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_click_id ON events(click_id)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS customers (
        id TEXT PRIMARY KEY,
        external_id TEXT UNIQUE,
        stripe_customer_id TEXT UNIQUE,
        email TEXT,
        name TEXT,
        click_id TEXT NOT NULL DEFAULT '',
        link_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        attribution_source TEXT NOT NULL DEFAULT 'click',
        promo_code TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_cust_stripe ON customers(stripe_customer_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_cust_ext ON customers(external_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_cust_email ON customers(email)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_cust_click ON customers(click_id)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS sales_records (
        id TEXT PRIMARY KEY,
        event_id TEXT NOT NULL,
        link_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        customer_id TEXT NOT NULL DEFAULT '',
        stripe_customer_id TEXT NOT NULL DEFAULT '',
        click_id TEXT NOT NULL DEFAULT '',
        invoice_id TEXT NOT NULL DEFAULT '',
        charge_id TEXT NOT NULL DEFAULT '',
        payment_intent_id TEXT NOT NULL DEFAULT '',
        checkout_session_id TEXT NOT NULL DEFAULT '',
        currency TEXT NOT NULL DEFAULT 'usd',
        gross_amount_cents INTEGER NOT NULL DEFAULT 0,
        tax_cents INTEGER NOT NULL DEFAULT 0,
        net_amount_cents INTEGER NOT NULL DEFAULT 0,
        refunded_cents INTEGER NOT NULL DEFAULT 0,
        effective_cents INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'paid',
        attribution_source TEXT NOT NULL DEFAULT 'click',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sales_inv ON sales_records(invoice_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sales_chg ON sales_records(charge_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sales_pi ON sales_records(payment_intent_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sales_cs ON sales_records(checkout_session_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sales_link ON sales_records(link_id)`);
    this.ensureColumn('sales_records', 'payment_processor', "TEXT NOT NULL DEFAULT 'stripe'");
    this.ensureColumn('sales_records', 'shopify_order_id', "TEXT NOT NULL DEFAULT ''");
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sales_shopify_order ON sales_records(shopify_order_id)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS stripe_events (
        id TEXT PRIMARY KEY,
        event_type TEXT NOT NULL,
        status TEXT NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        processed_at TEXT NOT NULL
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS integration_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS webhook_registry (
        token TEXT PRIMARY KEY,
        workspace_slug TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS subscriptions (
        id TEXT PRIMARY KEY,
        plan TEXT NOT NULL DEFAULT 'starter',
        status TEXT NOT NULL DEFAULT 'active',
        interval TEXT NOT NULL DEFAULT 'monthly',
        stripe_customer_id TEXT NOT NULL DEFAULT '',
        stripe_subscription_id TEXT NOT NULL DEFAULT '',
        current_period_end TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      )
    `);

    // Pro Features: Branded QR, A/B Split Testing, Custom Brand Domains & Sponsor Reports
    this.ensureColumn('links', 'qr_style_json', "TEXT NOT NULL DEFAULT '{}'");
    this.ensureColumn('links', 'ab_winner_index', 'INTEGER');
    this.ensureColumn('links', 'ab_started_at', 'TEXT');
    this.ensureColumn('links', 'ab_ended_at', 'TEXT');
    this.ensureColumn('links', 'cost_cents', 'INTEGER');
    this.ensureColumn('folders', 'cost_cents', 'INTEGER');
    this.ensureColumn('events', 'variant_index', 'INTEGER');
    this.ensureColumn('events', 'attribution_source', "TEXT NOT NULL DEFAULT 'shortlink'");
    this.ensureColumn('events', 'ad_platform', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'click_token_type', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'fbclid', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'gclid', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'ttclid', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'landing_path', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'referrer_host', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'utm_content', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('events', 'utm_term', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('sales_records', 'variant_index', 'INTEGER');
    this.ensureColumn('sales_records', 'ad_platform', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('sales_records', 'fbclid', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('sales_records', 'gclid', "TEXT NOT NULL DEFAULT ''");
    this.ensureColumn('sales_records', 'ttclid', "TEXT NOT NULL DEFAULT ''");
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_attr_src ON events(attribution_source)`);
    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS saved_views (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        filters_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_events_variant ON events(link_id, variant_index)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_sales_variant ON sales_records(link_id, variant_index)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS custom_domains (
        id TEXT PRIMARY KEY,
        hostname TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending',
        is_default INTEGER NOT NULL DEFAULT 0,
        root_redirect TEXT NOT NULL DEFAULT '',
        expired_redirect TEXT NOT NULL DEFAULT '',
        cname_target TEXT NOT NULL DEFAULT 'cname.brel.cc',
        cf_hostname_id TEXT NOT NULL DEFAULT '',
        last_checked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS public_reports (
        id TEXT PRIMARY KEY,
        token TEXT NOT NULL UNIQUE,
        link_id TEXT NOT NULL UNIQUE,
        slug TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 0,
        brand_name TEXT NOT NULL DEFAULT '',
        campaign_title TEXT NOT NULL DEFAULT '',
        show_clicks INTEGER NOT NULL DEFAULT 1,
        show_sales INTEGER NOT NULL DEFAULT 0,
        show_orders INTEGER NOT NULL DEFAULT 1,
        passcode_hash TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_public_reports_token ON public_reports(token)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_public_reports_slug ON public_reports(slug)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS domain_registry (
        hostname TEXT PRIMARY KEY,
        workspace_slug TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS report_registry (
        token TEXT PRIMARY KEY,
        workspace_slug TEXT NOT NULL,
        link_id TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      )
    `);

    // Brel v2 Step 1: Partners, Commissions, Hijack Flags, Payout Batches & Portal Registry
    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS partners (
        id TEXT PRIMARY KEY,
        slug TEXT NOT NULL,
        display_name TEXT NOT NULL,
        handle TEXT NOT NULL DEFAULT '',
        email TEXT NOT NULL DEFAULT '',
        country TEXT NOT NULL DEFAULT 'US',
        status TEXT NOT NULL DEFAULT 'active',
        commission_type TEXT NOT NULL DEFAULT 'percent',
        commission_bps INTEGER NOT NULL DEFAULT 1500,
        commission_flat_cents INTEGER NOT NULL DEFAULT 0,
        hold_days INTEGER NOT NULL DEFAULT 14,
        link_id TEXT NOT NULL DEFAULT '',
        promo_code TEXT NOT NULL DEFAULT '',
        payout_method TEXT NOT NULL DEFAULT 'wise',
        payout_recipient TEXT NOT NULL DEFAULT '',
        portal_token TEXT NOT NULL UNIQUE,
        portal_token_hash TEXT NOT NULL,
        self_buyer_keys_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_partners_link ON partners(link_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_partners_promo ON partners(promo_code)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_partners_portal ON partners(portal_token)`);
    this.ensureColumn('partners', 'code_attribution_mode', "TEXT NOT NULL DEFAULT 'allow_code_only'");

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS partner_commissions (
        id TEXT PRIMARY KEY,
        partner_id TEXT NOT NULL,
        sale_id TEXT NOT NULL UNIQUE,
        order_id TEXT NOT NULL DEFAULT '',
        link_id TEXT NOT NULL DEFAULT '',
        net_amount_cents INTEGER NOT NULL DEFAULT 0,
        commission_cents INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        clears_at TEXT NOT NULL,
        payout_batch_id TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_partner_comm_partner ON partner_commissions(partner_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_partner_comm_status ON partner_commissions(status)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_partner_comm_sale ON partner_commissions(sale_id)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS hijack_flags (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL,
        partner_id TEXT NOT NULL,
        reason TEXT NOT NULL,
        saved_cents INTEGER NOT NULL DEFAULT 0,
        details TEXT NOT NULL DEFAULT '',
        resolution TEXT NOT NULL DEFAULT 'open',
        created_at TEXT NOT NULL,
        resolved_at TEXT
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_hijack_flags_partner ON hijack_flags(partner_id)`);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_hijack_flags_resolution ON hijack_flags(resolution)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS payout_batches (
        id TEXT PRIMARY KEY,
        period_label TEXT NOT NULL,
        total_cents INTEGER NOT NULL DEFAULT 0,
        partner_count INTEGER NOT NULL DEFAULT 0,
        rail TEXT NOT NULL DEFAULT 'wise',
        status TEXT NOT NULL DEFAULT 'draft',
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        paid_at TEXT
      )
    `);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS partner_portal_registry (
        token TEXT PRIMARY KEY,
        workspace_slug TEXT NOT NULL,
        partner_id TEXT NOT NULL DEFAULT '',
        updated_at TEXT NOT NULL
      )
    `);

    // Brel v2 Step 2: Server-Side Ad Feedback Logs & Ad Spend
    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS ad_conversion_logs (
        id TEXT PRIMARY KEY,
        sale_id TEXT NOT NULL DEFAULT '',
        platform TEXT NOT NULL,
        event_id TEXT NOT NULL,
        click_token TEXT NOT NULL DEFAULT '',
        value_cents INTEGER NOT NULL DEFAULT 0,
        currency TEXT NOT NULL DEFAULT 'USD',
        status TEXT NOT NULL DEFAULT 'skipped',
        http_status INTEGER NOT NULL DEFAULT 0,
        error_message TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_ad_conv_sale_plat ON ad_conversion_logs(sale_id, platform)`);

    this.state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS ad_spend_entries (
        id TEXT PRIMARY KEY,
        spend_date TEXT NOT NULL,
        platform TEXT NOT NULL,
        campaign_name TEXT NOT NULL DEFAULT '',
        spend_cents INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    this.state.storage.sql.exec(`CREATE INDEX IF NOT EXISTS idx_ad_spend_date ON ad_spend_entries(spend_date)`);

    const geoMigrationDone = this.state.storage.sql
      .exec(`SELECT value FROM integration_settings WHERE key = 'migration_backfill_conversion_geo_v1' LIMIT 1`)
      .toArray()[0];
    if (!geoMigrationDone) {
      const legacyRows = this.state.storage.sql
        .exec(
          `SELECT id, click_id FROM events
           WHERE event_type IN ('lead', 'sale')
             AND country = 'US'
             AND region = 'US-CA'
             AND city = 'San Francisco'
             AND device = 'Desktop'
             AND browser = 'API'
             AND os = 'Other'`,
        )
        .toArray();
      for (const row of legacyRows) {
        const rowId = String(row.id ?? '');
        const clickId = String(row.click_id ?? '');
        const clickRow = clickId
          ? this.state.storage.sql
              .exec(
                `SELECT country, region, city, continent, device, browser, os, colo
                 FROM events WHERE click_id = ? AND event_type = 'click' ORDER BY timestamp DESC LIMIT 1`,
                clickId,
              )
              .toArray()[0]
          : undefined;
        if (clickRow) {
          this.state.storage.sql.exec(
            `UPDATE events SET country = ?, region = ?, city = ?, continent = ?, device = ?, browser = ?, os = ?, colo = ? WHERE id = ?`,
            String(clickRow.country ?? ''),
            String(clickRow.region ?? ''),
            String(clickRow.city ?? ''),
            String(clickRow.continent ?? ''),
            String(clickRow.device ?? ''),
            String(clickRow.browser ?? ''),
            String(clickRow.os ?? ''),
            String(clickRow.colo ?? ''),
            rowId,
          );
        } else {
          this.state.storage.sql.exec(
            `UPDATE events SET country = '', region = '', city = '', continent = '', device = '', browser = '', os = '', colo = '' WHERE id = ?`,
            rowId,
          );
        }
      }
      this.state.storage.sql.exec(
        `INSERT OR REPLACE INTO integration_settings (key, value, updated_at) VALUES ('migration_backfill_conversion_geo_v1', '1', ?)`,
        new Date().toISOString(),
      );
    }

    this.initialized = true;
  }

  private getSetting(key: string): string {
    const row = this.state.storage.sql
      .exec(`SELECT value FROM integration_settings WHERE key = ?`, key)
      .toArray()[0];
    return row && typeof row.value === 'string' ? row.value : '';
  }

  private setSetting(key: string, value: string): void {
    const now = new Date().toISOString();
    this.state.storage.sql.exec(
      `INSERT INTO integration_settings (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      key,
      value,
      now,
    );
  }

  private deleteSetting(key: string): void {
    this.state.storage.sql.exec(`DELETE FROM integration_settings WHERE key = ?`, key);
  }

  private resolveEncryptionKeys(request: Request): {
    primary: string;
    fallbacks: string[];
    doContextPrefix: string;
  } {
    const devFallback = isProductionEnv(this.env) ? '' : 'brel-local-dev-secret-change-in-prod';
    const headerEnc = request.headers.get('X-Brel-Encryption-Key')?.trim() || '';
    const envEnc = typeof this.env.DATA_ENCRYPTION_KEY === 'string' ? this.env.DATA_ENCRYPTION_KEY.trim() : '';
    const headerEncPrev = request.headers.get('X-Brel-Encryption-Key-Prev')?.trim() || '';
    const envEncPrev = typeof this.env.DATA_ENCRYPTION_KEY_PREV === 'string' ? this.env.DATA_ENCRYPTION_KEY_PREV.trim() : '';
    const headerSign = request.headers.get('X-Brel-Signing-Secret')?.trim() || '';
    const envSign = typeof this.env.APP_SIGNING_SECRET === 'string' ? this.env.APP_SIGNING_SECRET.trim() : '';

    const primary = headerEnc || envEnc || headerSign || envSign || devFallback;
    const fallbacks = Array.from(
      new Set([headerEncPrev, envEncPrev, headerSign, envSign, devFallback].filter((k) => k.length > 0 && k !== primary)),
    );
    return {
      primary,
      fallbacks,
      doContextPrefix: `do:${this.state.id.toString()}`,
    };
  }

  private async saveEncryptedSetting(
    encKey: string,
    prefixKey: string,
    legacyPlainKey: string | null,
    plaintext: string,
    keys: { primary: string; fallbacks: string[]; doContextPrefix: string },
    fieldName: string,
  ): Promise<void> {
    const trimmed = plaintext.trim();
    const enc = await encryptSecret(trimmed, keys.primary, `${keys.doContextPrefix}:${fieldName}`);
    this.setSetting(encKey, enc);
    this.setSetting(prefixKey, buildMaskSecret(trimmed) ?? 'configured');
    if (legacyPlainKey) this.deleteSetting(legacyPlainKey);
  }

  private async readEncryptedSetting(
    encKey: string,
    prefixKey: string,
    legacyPlainKey: string | null,
    keys: { primary: string; fallbacks: string[]; doContextPrefix: string },
    fieldName: string,
  ): Promise<string> {
    const enc = this.getSetting(encKey);
    if (enc) {
      const plaintext = await decryptSecret(enc, keys.primary, keys.fallbacks, `${keys.doContextPrefix}:${fieldName}`);
      if (!isCurrentSecretVersion(enc)) {
        const upgraded = await encryptSecret(plaintext, keys.primary, `${keys.doContextPrefix}:${fieldName}`);
        this.setSetting(encKey, upgraded);
        if (!this.getSetting(prefixKey)) {
          this.setSetting(prefixKey, buildMaskSecret(plaintext) ?? 'configured');
        }
      }
      return plaintext;
    }
    if (legacyPlainKey) {
      const legacy = this.getSetting(legacyPlainKey);
      if (legacy) {
        await this.saveEncryptedSetting(encKey, prefixKey, legacyPlainKey, legacy, keys, fieldName);
        return legacy;
      }
    }
    return '';
  }

  private getCookieDays(): number {
    const raw = Number(this.getSetting('cookie_days'));
    if (Number.isFinite(raw) && raw >= 1) {
      return Math.max(1, Math.min(365, Math.round(raw)));
    }
    return 90;
  }

  private ensureSitePixelToken(): string {
    let token = this.getSetting('site_pixel_token');
    if (!token) {
      token = `site_${generateRandomSlug(20)}`;
      this.setSetting('site_pixel_token', token);
    }
    return token;
  }

  private getStripeConfig(): StripeIntegrationConfig {
    let token = this.getSetting('stripe_webhook_token');
    if (!token) {
      token = `whk_${generateRandomSlug(24)}`;
      this.setSetting('stripe_webhook_token', token);
    }
    const sitePixelToken = this.ensureSitePixelToken();
    const storedEncSecret = this.getSetting('stripe_webhook_secret_enc');
    const legacyPlainSecret = this.getSetting('stripe_webhook_secret');
    const secretPrefixSetting = this.getSetting('stripe_webhook_secret_prefix');
    const envSecret = sanitizeStr(this.env.STRIPE_WEBHOOK_SECRET, 200) ?? '';
    const hasSecret = storedEncSecret.length > 0 || legacyPlainSecret.length > 0 || envSecret.length > 0;
    const apiKeyEnc = this.getSetting('stripe_api_key_enc');
    const apiKeyPrefix = this.getSetting('stripe_api_key_prefix') || null;
    return {
      configured: hasSecret || apiKeyEnc.length > 0,
      apiKeyConfigured: apiKeyEnc.length > 0,
      apiKeyPrefix,
      accountId: this.getSetting('stripe_account_id'),
      accountName: this.getSetting('stripe_account_name'),
      livemode: this.getSetting('stripe_livemode') === '1',
      webhookEndpointId: this.getSetting('stripe_webhook_endpoint_id'),
      webhookToken: token,
      webhookUrl: `/webhooks/stripe/${token}`,
      secretPrefix: secretPrefixSetting || buildMaskSecret(legacyPlainSecret || envSecret || null),
      cookieDays: this.getCookieDays(),
      cookieDomain: this.getSetting('cookie_domain'),
      scriptUrl: '/s/analytics.js',
      sitePixelToken,
      sitePixelUrl: `/api/pixel/site/${sitePixelToken}`,
    };
  }

  private getShopifyConfig(): ShopifyIntegrationConfig {
    let webhookToken = this.getSetting('shopify_webhook_token');
    if (!webhookToken) {
      webhookToken = `shpw_${generateRandomSlug(24)}`;
      this.setSetting('shopify_webhook_token', webhookToken);
    }
    let pixelToken = this.getSetting('shopify_pixel_token');
    if (!pixelToken) {
      pixelToken = `shpp_${generateRandomSlug(24)}`;
      this.setSetting('shopify_pixel_token', pixelToken);
    }
    const storedEncSecret = this.getSetting('shopify_webhook_secret_enc');
    const legacyPlainSecret = this.getSetting('shopify_webhook_secret');
    const secretPrefixSetting = this.getSetting('shopify_webhook_secret_prefix');
    const envSecret = sanitizeStr(this.env.SHOPIFY_WEBHOOK_SECRET, 200) ?? '';
    const hasSecret = storedEncSecret.length > 0 || legacyPlainSecret.length > 0 || envSecret.length > 0;
    const tokenEnc = this.getSetting('shopify_access_token_enc');
    const tokenPrefix = this.getSetting('shopify_access_token_prefix') || null;
    const registeredWebhooks = parseJsonSafe<string[]>(this.getSetting('shopify_registered_webhooks_json') || '[]', []);
    const webhookErrors = parseJsonSafe<string[]>(this.getSetting('shopify_webhook_errors_json') || '[]', []);
    return {
      configured: tokenEnc.length > 0 || hasSecret,
      oauthConfigured: Boolean(
        (this.env.SHOPIFY_API_KEY?.trim() && this.env.SHOPIFY_API_SECRET?.trim()) ||
          this.env.SHOPIFY_API_BASE?.trim(),
      ),
      accessTokenConfigured: tokenEnc.length > 0,
      accessTokenPrefix: tokenPrefix,
      shopDomain: this.getSetting('shopify_shop_domain'),
      shopName: this.getSetting('shopify_shop_name'),
      registeredWebhooks,
      webhookErrors,
      webPixelId: this.getSetting('shopify_web_pixel_id') || '',
      webhookToken,
      pixelToken,
      webhookUrl: `/webhooks/shopify/${webhookToken}`,
      pixelUrl: `/api/pixel/shopify/${pixelToken}`,
      secretPrefix: secretPrefixSetting || buildMaskSecret(legacyPlainSecret || envSecret || null),
      cookieDays: this.getCookieDays(),
    };
  }

  private recalculateLinkConversionTotals(linkId: string): void {
    const row = this.state.storage.sql
      .exec(
        `SELECT
          COALESCE(SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END), 0) AS leads,
          COALESCE(SUM(CASE WHEN event_type = 'sale' AND sale_status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS sales,
          COALESCE(SUM(CASE WHEN event_type = 'sale' THEN sale_amount_cents ELSE 0 END), 0) AS sale_amount_cents
        FROM events WHERE link_id = ?`,
        linkId,
      )
      .toArray()[0];

    this.state.storage.sql.exec(
      `UPDATE links SET leads = ?, sales = ?, sale_amount_cents = ? WHERE id = ?`,
      Number(row?.leads) || 0,
      Number(row?.sales) || 0,
      Number(row?.sale_amount_cents) || 0,
      linkId,
    );
  }

  private rowToCustomer(r: Record<string, SqlStorageValue>): CustomerAttributionRecord {
    return {
      id: String(r.id),
      externalId: r.external_id ? String(r.external_id) : null,
      stripeCustomerId: r.stripe_customer_id ? String(r.stripe_customer_id) : null,
      email: r.email ? String(r.email) : null,
      name: r.name ? String(r.name) : null,
      clickId: String(r.click_id ?? ''),
      linkId: String(r.link_id),
      slug: String(r.slug),
      attributionSource: String(r.attribution_source ?? 'click'),
      promoCode: r.promo_code ? String(r.promo_code) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  private findCustomerRow(params: {
    stripeCustomerId?: string | null;
    externalId?: string | null;
    email?: string | null;
    clickId?: string | null;
  }): Record<string, SqlStorageValue> | undefined {
    if (params.stripeCustomerId) {
      const r = this.state.storage.sql
        .exec(`SELECT * FROM customers WHERE stripe_customer_id = ? LIMIT 1`, params.stripeCustomerId)
        .toArray()[0];
      if (r) return r;
    }
    if (params.externalId) {
      const r = this.state.storage.sql
        .exec(`SELECT * FROM customers WHERE external_id = ? LIMIT 1`, params.externalId)
        .toArray()[0];
      if (r) return r;
    }
    if (params.clickId) {
      const r = this.state.storage.sql
        .exec(`SELECT * FROM customers WHERE click_id = ? ORDER BY updated_at DESC LIMIT 1`, params.clickId)
        .toArray()[0];
      if (r) return r;
    }
    if (params.email) {
      const r = this.state.storage.sql
        .exec(`SELECT * FROM customers WHERE LOWER(email) = LOWER(?) ORDER BY updated_at DESC LIMIT 1`, params.email)
        .toArray()[0];
      if (r) return r;
    }
    return undefined;
  }

  private upsertCustomerAttribution(input: {
    externalId?: string | null;
    stripeCustomerId?: string | null;
    email?: string | null;
    name?: string | null;
    clickId?: string | null;
    linkId: string;
    slug: string;
    attributionSource: string;
    promoCode?: string | null;
  }): CustomerAttributionRecord {
    const now = new Date().toISOString();
    const extId = sanitizeStr(input.externalId, 120);
    const stripeId = sanitizeStr(input.stripeCustomerId, 120);
    const email = sanitizeStr(input.email, 160);
    const name = sanitizeStr(input.name, 120);
    const clickId = sanitizeStr(input.clickId, 80) ?? '';
    const promo = normalizePromoCode(input.promoCode);

    const existing = this.findCustomerRow({
      stripeCustomerId: stripeId,
      externalId: extId,
      clickId: clickId || null,
      email,
    });

    if (existing) {
      const id = String(existing.id);
      let nextExt = existing.external_id ? String(existing.external_id) : null;
      if (extId && extId !== nextExt) {
        const collision = this.state.storage.sql
          .exec(`SELECT id FROM customers WHERE external_id = ? AND id != ? LIMIT 1`, extId, id)
          .toArray();
        if (collision.length === 0) nextExt = extId;
      }

      let nextStripe = existing.stripe_customer_id ? String(existing.stripe_customer_id) : null;
      if (stripeId && stripeId !== nextStripe) {
        const collision = this.state.storage.sql
          .exec(`SELECT id FROM customers WHERE stripe_customer_id = ? AND id != ? LIMIT 1`, stripeId, id)
          .toArray();
        if (collision.length === 0) nextStripe = stripeId;
      }

      const nextEmail = email ?? (existing.email ? String(existing.email) : null);
      const nextName = name ?? (existing.name ? String(existing.name) : null);
      const nextClickId = String(existing.click_id || clickId || '');
      const nextPromo = existing.promo_code ? String(existing.promo_code) : promo;

      this.state.storage.sql.exec(
        `UPDATE customers SET
          external_id = ?, stripe_customer_id = ?, email = ?, name = ?,
          click_id = ?, promo_code = ?, updated_at = ?
         WHERE id = ?`,
        nextExt,
        nextStripe,
        nextEmail,
        nextName,
        nextClickId,
        nextPromo,
        now,
        id,
      );
      const updated = this.state.storage.sql.exec(`SELECT * FROM customers WHERE id = ?`, id).toArray()[0]!;
      return this.rowToCustomer(updated);
    }

    const id = `cus_${generateRandomSlug(10)}`;
    this.state.storage.sql.exec(
      `INSERT INTO customers (
        id, external_id, stripe_customer_id, email, name, click_id,
        link_id, slug, attribution_source, promo_code, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      extId,
      stripeId,
      email,
      name,
      clickId,
      input.linkId,
      input.slug,
      input.attributionSource,
      promo,
      now,
      now,
    );
    const created = this.state.storage.sql.exec(`SELECT * FROM customers WHERE id = ?`, id).toArray()[0]!;
    return this.rowToCustomer(created);
  }

  private buildVirtualDirectLink(ev: Record<string, unknown>): LinkRow {
    const now = String(ev.timestamp ?? new Date().toISOString());
    return {
      id: String(ev.link_id),
      domain: 'direct',
      key: String(ev.slug),
      url: String(ev.url || ''),
      title: String(ev.utm_campaign || ev.slug),
      description: null,
      image: null,
      proxy: 0,
      rewrite: 0,
      do_index: 0,
      archived: 0,
      track_conversion: 1,
      password_hash: null,
      expires_at: null,
      expired_url: null,
      ios: null,
      android: null,
      geo_json: '{}',
      test_variants_json: '[]',
      qr_style_json: '{}',
      ab_winner_index: null,
      ab_started_at: null,
      ab_ended_at: null,
      utm_source: ev.utm_source ? String(ev.utm_source) : null,
      utm_medium: ev.utm_medium ? String(ev.utm_medium) : null,
      utm_campaign: ev.utm_campaign ? String(ev.utm_campaign) : null,
      utm_term: ev.utm_term ? String(ev.utm_term) : null,
      utm_content: ev.utm_content ? String(ev.utm_content) : null,
      promo_code: null,
      comments: null,
      folder_id: null,
      cost_cents: null,
      clicks: 0,
      leads: 0,
      sales: 0,
      sale_amount_cents: 0,
      last_clicked: now,
      created_at: now,
      updated_at: now,
    };
  }

  private resolveLinkOrDirectTarget(
    linkId: string,
    clickId?: string,
  ): { link: LinkRow; isDirect: boolean } | null {
    if (linkId && !linkId.startsWith('dir_')) {
      const link = this.state.storage.sql
        .exec(`SELECT * FROM links WHERE id = ?`, linkId)
        .toArray()[0] as LinkRow | undefined;
      if (link) return { link, isDirect: false };
    }
    if (clickId) {
      const clickEv = this.state.storage.sql
        .exec(
          `SELECT link_id, slug, url, timestamp, utm_source, utm_medium, utm_campaign, utm_term, utm_content, attribution_source
           FROM events WHERE (click_id = ? OR id = ?) AND attribution_source LIKE 'direct_%'
           ORDER BY timestamp DESC LIMIT 1`,
          clickId,
          clickId,
        )
        .toArray()[0];
      if (clickEv) {
        return { link: this.buildVirtualDirectLink(clickEv), isDirect: true };
      }
    }
    if (linkId && linkId.startsWith('dir_')) {
      const directEv = this.state.storage.sql
        .exec(
          `SELECT link_id, slug, url, timestamp, utm_source, utm_medium, utm_campaign, utm_term, utm_content, attribution_source
           FROM events WHERE link_id = ? AND attribution_source LIKE 'direct_%'
           ORDER BY timestamp DESC LIMIT 1`,
          linkId,
        )
        .toArray()[0];
      if (directEv) {
        return { link: this.buildVirtualDirectLink(directEv), isDirect: true };
      }
    }
    return null;
  }

  private recordDirectVisit(
    request: Request,
    body: Record<string, unknown>,
  ): { ok: true; handled: true; recorded: boolean; deduplicated?: boolean; clickId?: string; slug?: string; adPlatform?: string; attributionSource?: string } {
    const direct = classifyDirectVisit({
      url: body.url,
      referer: body.referer ?? request.headers.get('Referer') ?? '',
      utmSource: body.utmSource,
      utmMedium: body.utmMedium,
      utmCampaign: body.utmCampaign,
      utmContent: body.utmContent,
      utmTerm: body.utmTerm,
      fbclid: body.fbclid,
      gclid: body.gclid,
      ttclid: body.ttclid,
    });
    if (!direct) {
      return { ok: true, handled: true, recorded: false };
    }

    const rawClickId = sanitizeStr(body.clickId, 80);
    const clickId = rawClickId && /^[a-zA-Z0-9_-]{4,80}$/.test(rawClickId)
      ? rawClickId
      : `dir_${generateRandomSlug(14)}`;

    const existing = this.state.storage.sql
      .exec(`SELECT id FROM events WHERE click_id = ? AND event_type = 'click' LIMIT 1`, clickId)
      .toArray()[0];
    if (existing) {
      return {
        ok: true,
        handled: true,
        recorded: false,
        deduplicated: true,
        clickId,
        slug: direct.channelSlug,
        adPlatform: direct.adPlatform,
        attributionSource: direct.attributionSource,
      };
    }

    const edge = readEdgeGeo(request);
    const rawUa = request.headers.get('User-Agent');
    const ua = rawUa ? parseUserAgent(rawUa) : null;
    const hasClientUa = Boolean(
      ua &&
        ((ua.browser !== 'CLI' && ua.browser !== 'Other') ||
          ua.os !== 'Other' ||
          edge.deviceOverride ||
          edge.osOverride),
    );
    const now = new Date().toISOString();
    const eventId = `evt_${generateRandomSlug(10)}`;

    this.state.storage.sql.exec(
      `INSERT INTO events (
        id, event_type, link_id, slug, url, timestamp, country, region, city, continent,
        device, browser, os, referer, referer_url, qr, utm_source, utm_medium, utm_campaign,
        utm_content, utm_term, attribution_source, ad_platform, click_token_type,
        fbclid, gclid, ttclid, landing_path, referrer_host,
        colo, latency_ms, route_reason, customer_id, event_name, sale_amount_cents, click_id
      ) VALUES (?, 'click', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, '', '', 0, ?)`,
      eventId,
      direct.linkId,
      direct.channelSlug,
      direct.landingUrl,
      now,
      edge.country || '',
      edge.region || '',
      edge.city || '',
      edge.continent || '',
      hasClientUa ? (edge.deviceOverride ?? ua!.device) : '',
      hasClientUa ? ua!.browser : '',
      hasClientUa ? (edge.osOverride ?? ua!.os) : '',
      direct.referrerHost || direct.adPlatform,
      sanitizeStr(body.referer, 300) ?? '',
      direct.utmSource,
      direct.utmMedium,
      direct.utmCampaign,
      direct.utmContent,
      direct.utmTerm,
      direct.attributionSource,
      direct.adPlatform,
      direct.clickTokenType,
      direct.fbclid,
      direct.gclid,
      direct.ttclid,
      direct.landingPath,
      direct.referrerHost,
      edge.colo || '',
      direct.attributionSource,
      clickId,
    );

    return {
      ok: true,
      handled: true,
      recorded: true,
      clickId,
      slug: direct.channelSlug,
      adPlatform: direct.adPlatform,
      attributionSource: direct.attributionSource,
    };
  }

  private resolveAttribution(hints: {
    customerExternalId?: string | null;
    stripeCustomerId?: string | null;
    clickId?: string | null;
    email?: string | null;
    promoCodes?: string[];
    slug?: string | null;
    linkId?: string | null;
  }): {
    link: LinkRow;
    isDirect: boolean;
    clickId: string;
    customerRecord: CustomerAttributionRecord | null;
    attributionSource: string;
    matchedPromoCode: string | null;
  } | null {
    // 1. Customer external ID -> customer_identity
    if (hints.customerExternalId) {
      const cust = this.findCustomerRow({ externalId: hints.customerExternalId });
      if (cust) {
        const resolved = this.resolveLinkOrDirectTarget(String(cust.link_id), String(cust.click_id || hints.clickId || ''));
        if (resolved) {
          return {
            link: resolved.link,
            isDirect: resolved.isDirect,
            clickId: String(cust.click_id || hints.clickId || ''),
            customerRecord: this.rowToCustomer(cust),
            attributionSource: String(cust.attribution_source || 'customer_identity').startsWith('direct_')
              ? String(cust.attribution_source)
              : 'customer_identity',
            matchedPromoCode: cust.promo_code ? String(cust.promo_code) : null,
          };
        }
      }
    }

    // 2. Stripe customer ID -> stripe_customer
    if (hints.stripeCustomerId) {
      const cust = this.findCustomerRow({ stripeCustomerId: hints.stripeCustomerId });
      if (cust) {
        const resolved = this.resolveLinkOrDirectTarget(String(cust.link_id), String(cust.click_id || hints.clickId || ''));
        if (resolved) {
          return {
            link: resolved.link,
            isDirect: resolved.isDirect,
            clickId: String(cust.click_id || hints.clickId || ''),
            customerRecord: this.rowToCustomer(cust),
            attributionSource: String(cust.attribution_source || 'customer_identity').startsWith('direct_')
              ? String(cust.attribution_source)
              : 'customer_identity',
            matchedPromoCode: cust.promo_code ? String(cust.promo_code) : null,
          };
        }
      }
    }

    // 3. Explicit clickId (cookie brel_id / client_reference_id / metadata)
    if (hints.clickId) {
      const clickEv = this.state.storage.sql
        .exec(
          `SELECT link_id, click_id, id, slug, url, timestamp, utm_source, utm_medium, utm_campaign, utm_term, utm_content, attribution_source
           FROM events WHERE click_id = ? OR id = ? ORDER BY timestamp DESC LIMIT 1`,
          hints.clickId,
          hints.clickId,
        )
        .toArray()[0];
      if (clickEv) {
        const resolved = this.resolveLinkOrDirectTarget(String(clickEv.link_id), String(clickEv.click_id || hints.clickId));
        if (resolved) {
          const evAttr = String(clickEv.attribution_source || '');
          return {
            link: resolved.link,
            isDirect: resolved.isDirect,
            clickId: String(clickEv.click_id || hints.clickId),
            customerRecord: null,
            attributionSource: resolved.isDirect && evAttr.startsWith('direct_') ? evAttr : 'click_cookie',
            matchedPromoCode: null,
          };
        }
      }
    }

    // 4. Promo code fallback
    for (const rawCode of hints.promoCodes ?? []) {
      const code = normalizePromoCode(rawCode);
      if (!code) continue;
      const link = this.state.storage.sql
        .exec(`SELECT * FROM links WHERE UPPER(promo_code) = ? LIMIT 1`, code)
        .toArray()[0] as LinkRow | undefined;
      if (link) {
        return {
          link,
          isDirect: false,
          clickId: hints.clickId ?? '',
          customerRecord: null,
          attributionSource: 'promo_code',
          matchedPromoCode: code,
        };
      }
    }

    // 5. Email fallback on known attributed customers
    if (hints.email) {
      const cust = this.findCustomerRow({ email: hints.email });
      if (cust) {
        const resolved = this.resolveLinkOrDirectTarget(String(cust.link_id), String(cust.click_id || hints.clickId || ''));
        if (resolved) {
          return {
            link: resolved.link,
            isDirect: resolved.isDirect,
            clickId: String(cust.click_id || hints.clickId || ''),
            customerRecord: this.rowToCustomer(cust),
            attributionSource: String(cust.attribution_source || 'customer_email').startsWith('direct_')
              ? String(cust.attribution_source)
              : 'customer_email',
            matchedPromoCode: cust.promo_code ? String(cust.promo_code) : null,
          };
        }
      }
    }

    // 6. Explicit linkId or slug fallback
    if (hints.linkId) {
      const resolved = this.resolveLinkOrDirectTarget(hints.linkId, hints.clickId ?? undefined);
      if (resolved) {
        return {
          link: resolved.link,
          isDirect: resolved.isDirect,
          clickId: hints.clickId ?? '',
          customerRecord: null,
          attributionSource: resolved.isDirect ? 'direct_utm' : hints.clickId ? 'click_cookie' : 'direct',
          matchedPromoCode: null,
        };
      }
    }
    if (hints.slug) {
      const slug = normalizeSlug(hints.slug);
      if (slug) {
        const link = this.state.storage.sql.exec(`SELECT * FROM links WHERE key = ?`, slug).toArray()[0] as LinkRow | undefined;
        if (link) {
          return {
            link,
            isDirect: false,
            clickId: hints.clickId ?? '',
            customerRecord: null,
            attributionSource: hints.clickId ? 'click_cookie' : 'direct',
            matchedPromoCode: null,
          };
        }
      }
    }

    return null;
  }

  private recordLeadOrSale(params: {
    eventType: 'lead' | 'sale';
    link: LinkRow;
    isDirect?: boolean;
    clickId: string;
    customerExternalId?: string | null;
    stripeCustomerId?: string | null;
    email?: string | null;
    name?: string | null;
    attributionSource: string;
    promoCode?: string | null;
    eventName: string;
    grossCents: number;
    taxCents: number;
    netCents: number;
    currency?: string;
    paymentProcessor?: string;
    invoiceId?: string;
    chargeId?: string;
    paymentIntentId?: string;
    checkoutSessionId?: string;
    shopifyOrderId?: string;
    referer?: string;
    routeReason?: string;
    metadata?: Record<string, string>;
    country?: string;
    region?: string;
    city?: string;
    continent?: string;
    device?: string;
    browser?: string;
    os?: string;
    colo?: string;
  }): { eventId: string; saleRecordId?: string; customer: CustomerAttributionRecord } {
    const customer = this.upsertCustomerAttribution({
      externalId: params.customerExternalId,
      stripeCustomerId: params.stripeCustomerId,
      email: params.email,
      name: params.name,
      clickId: params.clickId,
      linkId: params.link.id,
      slug: params.link.key,
      attributionSource: params.attributionSource,
      promoCode: params.promoCode,
    });

    const now = new Date().toISOString();
    const eventId = `evt_${generateRandomSlug(10)}`;
    const customerDisplayId =
      sanitizeStr(params.customerExternalId, 80) ??
      sanitizeStr(params.stripeCustomerId, 80) ??
      sanitizeStr(params.email, 120) ??
      customer.id;
    const currency = (params.currency || 'usd').toLowerCase().slice(0, 12);
    const processor = params.paymentProcessor || '';
    const invoiceId = params.invoiceId || '';
    const saleStatus: SaleStatus = params.eventType === 'sale' ? 'paid' : '';
    const metaJson = JSON.stringify(params.metadata ?? {});
    const resolvedClickId = params.clickId || customer.clickId || '';
    let variantIndex: number | null = null;
    let clickGeo: {
      country: string;
      region: string;
      city: string;
      continent: string;
      device: string;
      browser: string;
      os: string;
      colo: string;
    } | null = null;
    let inheritedDirect: {
      utmSource: string;
      utmMedium: string;
      utmCampaign: string;
      utmContent: string;
      utmTerm: string;
      attributionSource: string;
      adPlatform: string;
      clickTokenType: string;
      fbclid: string;
      gclid: string;
      ttclid: string;
      landingPath: string;
      referrerHost: string;
    } | null = null;
    if (resolvedClickId) {
      const clickRow = this.state.storage.sql
        .exec(
          `SELECT variant_index, country, region, city, continent, device, browser, os, colo,
                  utm_source, utm_medium, utm_campaign, utm_content, utm_term,
                  attribution_source, ad_platform, click_token_type, fbclid, gclid, ttclid,
                  landing_path, referrer_host
           FROM events WHERE click_id = ? AND event_type = 'click' ORDER BY timestamp DESC LIMIT 1`,
          resolvedClickId,
        )
        .toArray()[0];
      if (clickRow) {
        if (clickRow.variant_index !== null && clickRow.variant_index !== undefined) {
          const parsedVar = Number(clickRow.variant_index);
          if (Number.isInteger(parsedVar) && parsedVar >= 0) {
            variantIndex = parsedVar;
          }
        }
        clickGeo = {
          country: String(clickRow.country ?? ''),
          region: String(clickRow.region ?? ''),
          city: String(clickRow.city ?? ''),
          continent: String(clickRow.continent ?? ''),
          device: String(clickRow.device ?? ''),
          browser: String(clickRow.browser ?? ''),
          os: String(clickRow.os ?? ''),
          colo: String(clickRow.colo ?? ''),
        };
        inheritedDirect = {
          utmSource: String(clickRow.utm_source ?? ''),
          utmMedium: String(clickRow.utm_medium ?? ''),
          utmCampaign: String(clickRow.utm_campaign ?? ''),
          utmContent: String(clickRow.utm_content ?? ''),
          utmTerm: String(clickRow.utm_term ?? ''),
          attributionSource: String(clickRow.attribution_source ?? ''),
          adPlatform: String(clickRow.ad_platform ?? ''),
          clickTokenType: String(clickRow.click_token_type ?? ''),
          fbclid: String(clickRow.fbclid ?? ''),
          gclid: String(clickRow.gclid ?? ''),
          ttclid: String(clickRow.ttclid ?? ''),
          landingPath: String(clickRow.landing_path ?? ''),
          referrerHost: String(clickRow.referrer_host ?? ''),
        };
      }
    }
    const isDirect = Boolean(params.isDirect ?? params.link.id.startsWith('dir_'));
    const finalAttrSource =
      isDirect && inheritedDirect?.attributionSource?.startsWith('direct_')
        ? inheritedDirect.attributionSource
        : isDirect && params.attributionSource.startsWith('direct_')
          ? params.attributionSource
          : inheritedDirect?.attributionSource?.startsWith('direct_')
            ? inheritedDirect.attributionSource
            : params.attributionSource;

    this.state.storage.sql.exec(
      `INSERT INTO events (
        id, event_type, link_id, slug, url, timestamp, country, region, city, continent,
        device, browser, os, referer, referer_url, qr, utm_source, utm_medium, utm_campaign,
        utm_content, utm_term, attribution_source, ad_platform, click_token_type,
        fbclid, gclid, ttclid, landing_path, referrer_host,
        colo, latency_ms, route_reason, customer_id, event_name, sale_amount_cents,
        click_id, invoice_id, payment_processor, sale_status, currency, tax_cents, metadata_json, variant_index
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 2, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      eventId,
      params.eventType,
      params.link.id,
      params.link.key,
      params.link.url,
      now,
      clickGeo?.country || params.country || '',
      clickGeo?.region || params.region || '',
      clickGeo?.city || params.city || '',
      clickGeo?.continent || params.continent || '',
      clickGeo?.device || params.device || '',
      clickGeo?.browser || params.browser || '',
      clickGeo?.os || params.os || '',
      inheritedDirect?.referrerHost || params.referer || (processor === 'stripe' ? 'stripe.com' : 'api-webhook'),
      inheritedDirect?.utmSource || params.link.utm_source || '',
      inheritedDirect?.utmMedium || params.link.utm_medium || '',
      inheritedDirect?.utmCampaign || params.link.utm_campaign || '',
      inheritedDirect?.utmContent || params.link.utm_content || '',
      inheritedDirect?.utmTerm || params.link.utm_term || '',
      finalAttrSource || 'shortlink',
      inheritedDirect?.adPlatform || '',
      inheritedDirect?.clickTokenType || '',
      inheritedDirect?.fbclid || '',
      inheritedDirect?.gclid || '',
      inheritedDirect?.ttclid || '',
      inheritedDirect?.landingPath || '',
      inheritedDirect?.referrerHost || '',
      clickGeo?.colo || params.colo || '',
      params.routeReason ?? finalAttrSource,
      customerDisplayId,
      params.eventName,
      params.eventType === 'sale' ? params.netCents : 0,
      resolvedClickId,
      invoiceId,
      processor,
      saleStatus,
      currency,
      params.eventType === 'sale' ? params.taxCents : 0,
      metaJson,
      variantIndex,
    );

    let saleRecordId: string | undefined;
    if (params.eventType === 'sale') {
      saleRecordId = `sal_${generateRandomSlug(10)}`;
      this.state.storage.sql.exec(
        `INSERT INTO sales_records (
          id, event_id, link_id, slug, customer_id, stripe_customer_id, click_id,
          invoice_id, charge_id, payment_intent_id, checkout_session_id,
          payment_processor, shopify_order_id, currency,
          gross_amount_cents, tax_cents, net_amount_cents, refunded_cents, effective_cents,
          status, attribution_source, ad_platform, fbclid, gclid, ttclid,
          metadata_json, variant_index, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'paid', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        saleRecordId,
        eventId,
        params.link.id,
        params.link.key,
        customerDisplayId,
        params.stripeCustomerId ?? customer.stripeCustomerId ?? '',
        resolvedClickId,
        invoiceId,
        params.chargeId ?? '',
        params.paymentIntentId ?? '',
        params.checkoutSessionId ?? '',
        processor || 'stripe',
        params.shopifyOrderId ?? '',
        currency,
        params.grossCents,
        params.taxCents,
        params.netCents,
        params.netCents,
        finalAttrSource,
        inheritedDirect?.adPlatform || '',
        inheritedDirect?.fbclid || '',
        inheritedDirect?.gclid || '',
        inheritedDirect?.ttclid || '',
        metaJson,
        variantIndex,
        now,
        now,
      );
    }

    if (!isDirect) {
      this.recalculateLinkConversionTotals(params.link.id);
    }
    let conflictingChannel = '';
    if (isDirect || inheritedDirect?.attributionSource?.startsWith('direct_')) {
      const plat = (inheritedDirect?.adPlatform || '').toLowerCase();
      const med = (inheritedDirect?.utmMedium || '').toLowerCase();
      if (plat === 'meta') conflictingChannel = 'Meta Paid';
      else if (plat === 'google') conflictingChannel = 'Google Paid';
      else if (plat === 'tiktok') conflictingChannel = 'TikTok Paid';
      else if (plat === 'microsoft') conflictingChannel = 'Microsoft Paid';
      else if (
        plat === 'email' ||
        inheritedDirect?.attributionSource === 'direct_email' ||
        /^(email|sms|newsletter)$/i.test(med)
      ) {
        conflictingChannel = 'Email / SMS campaign';
      } else if (
        inheritedDirect?.attributionSource === 'direct_ad' ||
        /^(cpc|ppc|paid|paid_social|paid-social|paidsocial|cpm|display|shopping)$/i.test(med)
      ) {
        conflictingChannel = 'Paid Ad';
      }
    }

    if (params.eventType === 'sale' && saleRecordId) {
      this.evaluatePartnerCommissionForSale({
        saleRecordId,
        orderId: params.shopifyOrderId || invoiceId || params.checkoutSessionId || saleRecordId,
        linkId: params.link.id,
        isDirect,
        conflictingChannel,
        promoCode: params.promoCode ?? '',
        attributionSource: finalAttrSource,
        netCents: params.netCents,
        resolvedClickId,
        buyerKeys: [
          params.customerExternalId ?? '',
          params.stripeCustomerId ?? '',
          params.email ?? '',
          customer.id,
        ].filter(Boolean),
        nowIso: now,
      });
    }
    return { eventId, saleRecordId, customer };
  }

  private promoteClearedCommissions(nowIso = new Date().toISOString()): void {
    this.state.storage.sql.exec(
      `UPDATE partner_commissions SET status = 'cleared', updated_at = ?
       WHERE status = 'pending' AND clears_at <= ?`,
      nowIso,
      nowIso,
    );
  }

  private evaluatePartnerCommissionForSale(params: {
    saleRecordId: string;
    orderId: string;
    linkId: string;
    isDirect?: boolean;
    conflictingChannel?: string;
    promoCode: string;
    attributionSource: string;
    netCents: number;
    resolvedClickId: string;
    buyerKeys: string[];
    nowIso: string;
  }): void {
    const cleanPromo = (params.promoCode || '').trim().toUpperCase();
    const partnerRow = this.state.storage.sql
      .exec(
        `SELECT * FROM partners
         WHERE status = 'active'
           AND (
             (? != '' AND link_id = ?)
             OR (? != '' AND UPPER(promo_code) = ?)
           )
         ORDER BY CASE WHEN link_id = ? THEN 0 ELSE 1 END
         LIMIT 1`,
        params.linkId,
        params.linkId,
        cleanPromo,
        cleanPromo,
        params.linkId,
      )
      .toArray()[0];
    if (!partnerRow) return;

    const partnerId = String(partnerRow.id);
    const linkId = String(partnerRow.link_id || params.linkId);
    const commType: PartnerCommissionType = partnerRow.commission_type === 'flat' ? 'flat' : 'percent';
    const commBps = Number(partnerRow.commission_bps) || 0;
    const commFlat = Number(partnerRow.commission_flat_cents) || 0;
    const holdDays = Math.max(0, Math.min(90, Number(partnerRow.hold_days) || 0));
    const commissionCents = computePartnerCommissionCents(params.netCents, commType, commBps, commFlat);
    if (commissionCents <= 0) return;

    const existing = this.state.storage.sql
      .exec(`SELECT id FROM partner_commissions WHERE sale_id = ? LIMIT 1`, params.saleRecordId)
      .toArray()[0];
    if (existing) return;

    const nowMs = Date.parse(params.nowIso) || Date.now();
    const cutoff30d = new Date(nowMs - 30 * 86_400_000).toISOString();
    const cutoff7d = new Date(nowMs - 7 * 86_400_000).toISOString();

    let hasMatchingClickIn30Days = false;
    const partnerLinkId = String(partnerRow.link_id ?? '');
    if (params.resolvedClickId && partnerLinkId) {
      const clickHit = this.state.storage.sql
        .exec(
          `SELECT id FROM events WHERE click_id = ? AND link_id = ? AND event_type = 'click' AND timestamp >= ? LIMIT 1`,
          params.resolvedClickId,
          partnerLinkId,
          cutoff30d,
        )
        .toArray()[0];
      hasMatchingClickIn30Days = Boolean(clickHit);
    }

    const promoOrdersRow = this.state.storage.sql
      .exec(
        `SELECT COUNT(*) AS cnt FROM sales_records
         WHERE (link_id = ? OR (? != '' AND LOWER(attribution_source) LIKE '%promo%'))
           AND created_at >= ?
           AND (LOWER(attribution_source) LIKE '%promo%' OR LOWER(attribution_source) LIKE '%discount%' OR LOWER(attribution_source) LIKE '%coupon%')`,
        linkId,
        cleanPromo,
        cutoff7d,
      )
      .toArray()[0];
    const clickOrdersRow = this.state.storage.sql
      .exec(
        `SELECT COUNT(*) AS cnt FROM sales_records
         WHERE link_id = ? AND created_at >= ?
           AND LOWER(attribution_source) NOT LIKE '%promo%'
           AND LOWER(attribution_source) NOT LIKE '%discount%'
           AND LOWER(attribution_source) NOT LIKE '%coupon%'`,
        linkId,
        cutoff7d,
      )
      .toArray()[0];
    const clicks7dRow = this.state.storage.sql
      .exec(
        `SELECT COUNT(*) AS cnt FROM events WHERE link_id = ? AND event_type = 'click' AND timestamp >= ?`,
        linkId,
        cutoff7d,
      )
      .toArray()[0];

    const selfKeys = parseJsonSafe<string[]>(String(partnerRow.self_buyer_keys_json ?? '[]'), []);
    const recent7dPromoOnlyOrders =
      (Number(promoOrdersRow?.cnt) || 0) + (isPromoOnlyAttribution(params.attributionSource) ? 0 : 0);
    const codeAttributionMode: PartnerCodeAttributionMode =
      partnerRow.code_attribution_mode === 'require_click' ? 'require_click' : 'allow_code_only';
    const conflictingChannel =
      params.linkId !== linkId || params.isDirect ? params.conflictingChannel || '' : '';
    const hijack = evaluateHijackRules({
      attributionSource: params.attributionSource,
      hasMatchingClickIn30Days,
      codeAttributionMode,
      conflictingChannel,
      promoCode: cleanPromo,
      buyerKeys: params.buyerKeys,
      partnerSelfBuyerKeys: Array.isArray(selfKeys) ? selfKeys : [],
      partnerEmail: String(partnerRow.email ?? ''),
      recent7dPromoOnlyOrders,
      recent7dClickOrders: Number(clickOrdersRow?.cnt) || 0,
      recent7dLinkClicks: Number(clicks7dRow?.cnt) || 0,
    });

    const clearsAt = new Date(nowMs + holdDays * 86_400_000).toISOString();
    const status: PartnerCommissionStatus = hijack.flagged
      ? 'held_fraud'
      : holdDays === 0
        ? 'cleared'
        : 'pending';
    const commId = `pcm_${generateRandomSlug(10)}`;

    this.state.storage.sql.exec(
      `INSERT INTO partner_commissions (
        id, partner_id, sale_id, order_id, link_id, net_amount_cents, commission_cents,
        status, clears_at, payout_batch_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
      commId,
      partnerId,
      params.saleRecordId,
      params.orderId,
      params.linkId,
      params.netCents,
      commissionCents,
      status,
      clearsAt,
      params.nowIso,
      params.nowIso,
    );

    if (hijack.flagged && hijack.reason) {
      this.state.storage.sql.exec(
        `INSERT INTO hijack_flags (
          id, sale_id, partner_id, reason, saved_cents, details, resolution, created_at, resolved_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, NULL)`,
        `hjk_${generateRandomSlug(10)}`,
        params.saleRecordId,
        partnerId,
        hijack.reason,
        commissionCents,
        hijack.details ?? '',
        params.nowIso,
      );
    }
  }

  private reconcilePartnerCommissionForSale(
    saleRecordId: string,
    nextStatus: SaleStatus,
    nextEffectiveCents: number,
    originalNetCents: number,
  ): void {
    const commRow = this.state.storage.sql
      .exec(`SELECT * FROM partner_commissions WHERE sale_id = ? LIMIT 1`, saleRecordId)
      .toArray()[0];
    if (!commRow) return;
    const prevStatus = String(commRow.status) as PartnerCommissionStatus;
    if (prevStatus === 'paid' || prevStatus === 'held_fraud') return;

    const partnerRow = this.state.storage.sql
      .exec(`SELECT commission_type, commission_bps, commission_flat_cents FROM partners WHERE id = ? LIMIT 1`, String(commRow.partner_id))
      .toArray()[0];
    if (!partnerRow) return;

    const commType: PartnerCommissionType = partnerRow.commission_type === 'flat' ? 'flat' : 'percent';
    const commBps = Number(partnerRow.commission_bps) || 0;
    const commFlat = Number(partnerRow.commission_flat_cents) || 0;
    const prevCommCents = Number(commRow.commission_cents) || 0;
    const now = new Date().toISOString();

    if (nextStatus === 'refunded' || nextStatus === 'disputed' || nextStatus === 'dispute_lost') {
      if (prevStatus !== 'voided_refund' && prevCommCents > 0) {
        this.state.storage.sql.exec(
          `UPDATE partner_commissions SET status = 'voided_refund', commission_cents = 0, net_amount_cents = ?, updated_at = ? WHERE id = ?`,
          Math.max(0, Math.round(nextEffectiveCents)),
          now,
          String(commRow.id),
        );
        this.state.storage.sql.exec(
          `INSERT INTO hijack_flags (
            id, sale_id, partner_id, reason, saved_cents, details, resolution, created_at, resolved_at
          ) VALUES (?, ?, ?, 'refund_clawback', ?, ?, 'blocked', ?, ?)`,
          `hjk_${generateRandomSlug(10)}`,
          saleRecordId,
          String(commRow.partner_id),
          prevCommCents,
          nextStatus === 'refunded'
            ? 'Full refund reversed the commission automatically.'
            : 'Dispute reversed the commission automatically.',
          now,
          now,
        );
      }
      return;
    }

    if (nextStatus === 'partial_refund') {
      const nextComm = computeRefundAdjustedCommissionCents(
        originalNetCents,
        nextEffectiveCents,
        commType,
        commBps,
        commFlat,
      );
      const delta = Math.max(0, prevCommCents - nextComm);
      this.state.storage.sql.exec(
        `UPDATE partner_commissions SET commission_cents = ?, net_amount_cents = ?, updated_at = ? WHERE id = ?`,
        nextComm,
        Math.max(0, Math.round(nextEffectiveCents)),
        now,
        String(commRow.id),
      );
      if (delta > 0) {
        this.state.storage.sql.exec(
          `INSERT INTO hijack_flags (
            id, sale_id, partner_id, reason, saved_cents, details, resolution, created_at, resolved_at
          ) VALUES (?, ?, ?, 'refund_clawback', ?, ?, 'blocked', ?, ?)`,
          `hjk_${generateRandomSlug(10)}`,
          saleRecordId,
          String(commRow.partner_id),
          delta,
          'Partial refund adjusted the commission pro-rata.',
          now,
          now,
        );
      }
      return;
    }

    if (nextStatus === 'dispute_won' && prevStatus === 'voided_refund') {
      const restored = computeRefundAdjustedCommissionCents(
        originalNetCents,
        nextEffectiveCents,
        commType,
        commBps,
        commFlat,
      );
      const nextCommStatus: PartnerCommissionStatus =
        String(commRow.clears_at) <= now ? 'cleared' : 'pending';
      this.state.storage.sql.exec(
        `UPDATE partner_commissions SET status = ?, commission_cents = ?, net_amount_cents = ?, updated_at = ? WHERE id = ?`,
        nextCommStatus,
        restored,
        Math.max(0, Math.round(nextEffectiveCents)),
        now,
        String(commRow.id),
      );
    }
  }

  private buildPartnersDashboard(): PartnersDashboardResponse {
    const nowIso = new Date().toISOString();
    this.promoteClearedCommissions(nowIso);
    const year = new Date(nowIso).getUTCFullYear();
    const yearStart = `${year}-01-01T00:00:00.000Z`;

    const pRows = this.state.storage.sql
      .exec(`SELECT * FROM partners ORDER BY created_at DESC`)
      .toArray();
    const cRows = this.state.storage.sql
      .exec(`SELECT * FROM partner_commissions`)
      .toArray();
    const fRows = this.state.storage.sql
      .exec(`SELECT * FROM hijack_flags ORDER BY created_at DESC LIMIT 200`)
      .toArray();
    const bRows = this.state.storage.sql
      .exec(`SELECT * FROM payout_batches ORDER BY created_at DESC LIMIT 50`)
      .toArray();
    const lRows = this.state.storage.sql
      .exec(`SELECT id, key, clicks, sales, sale_amount_cents FROM links`)
      .toArray();

    const linkById = new Map<string, { key: string; clicks: number; sales: number; saleAmountCents: number }>();
    for (const lr of lRows) {
      linkById.set(String(lr.id), {
        key: String(lr.key ?? ''),
        clicks: Number(lr.clicks) || 0,
        sales: Number(lr.sales) || 0,
        saleAmountCents: Number(lr.sale_amount_cents) || 0,
      });
    }

    const partnerMap = new Map<string, PartnerRecord>();
    const partners: PartnerRecord[] = pRows.map((r) => {
      const linkInfo = linkById.get(String(r.link_id ?? ''));
      const rec: PartnerRecord = {
        id: String(r.id),
        slug: String(r.slug),
        displayName: String(r.display_name),
        handle: String(r.handle ?? ''),
        email: String(r.email ?? ''),
        country: String(r.country ?? 'US').toUpperCase(),
        status: r.status === 'paused' ? 'paused' : 'active',
        commissionType: r.commission_type === 'flat' ? 'flat' : 'percent',
        commissionBps: Number(r.commission_bps) || 0,
        commissionFlatCents: Number(r.commission_flat_cents) || 0,
        holdDays: Number(r.hold_days) || 0,
        linkId: String(r.link_id ?? ''),
        linkSlug: linkInfo?.key ?? String(r.slug ?? ''),
        promoCode: String(r.promo_code ?? ''),
        codeAttributionMode:
          r.code_attribution_mode === 'require_click' ? 'require_click' : 'allow_code_only',
        payoutMethod: (['wise', 'mercury_ach', 'paypal'].includes(String(r.payout_method))
          ? String(r.payout_method)
          : 'wise') as PartnerPayoutRail,
        payoutRecipient: String(r.payout_recipient ?? ''),
        portalToken: String(r.portal_token ?? ''),
        selfBuyerKeys: parseJsonSafe<string[]>(String(r.self_buyer_keys_json ?? '[]'), []),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        clicks: linkInfo?.clicks ?? 0,
        orders: 0,
        netSalesCents: 0,
        pendingCents: 0,
        clearedCents: 0,
        paidYtdCents: 0,
        heldFraudCents: 0,
        voidedRefundCents: 0,
        openFlagsCount: 0,
        requires1099: false,
      };
      partnerMap.set(rec.id, rec);
      return rec;
    });

    for (const cr of cRows) {
      const p = partnerMap.get(String(cr.partner_id));
      if (!p) continue;
      const st = String(cr.status) as PartnerCommissionStatus;
      const amt = Number(cr.commission_cents) || 0;
      const net = Number(cr.net_amount_cents) || 0;
      if (st !== 'voided_refund' && st !== 'held_fraud') {
        p.orders += 1;
        p.netSalesCents += net;
      }
      if (st === 'pending') p.pendingCents += amt;
      else if (st === 'cleared') p.clearedCents += amt;
      else if (st === 'held_fraud') p.heldFraudCents += amt;
      else if (st === 'voided_refund') p.voidedRefundCents += amt;
      else if (st === 'paid' && String(cr.updated_at || cr.created_at) >= yearStart) {
        p.paidYtdCents += amt;
      }
    }

    let cashProtectedCents = 0;
    let openFlagsCount = 0;
    const flags: HijackFlagRecord[] = fRows.map((fr) => {
      const p = partnerMap.get(String(fr.partner_id));
      const resolution = (['open', 'blocked', 'dismissed'].includes(String(fr.resolution))
        ? String(fr.resolution)
        : 'open') as HijackResolution;
      const saved = Number(fr.saved_cents) || 0;
      if (resolution === 'open') {
        openFlagsCount += 1;
        if (p) p.openFlagsCount += 1;
        cashProtectedCents += saved;
      } else if (resolution === 'blocked') {
        cashProtectedCents += saved;
      }
      return {
        id: String(fr.id),
        saleId: String(fr.sale_id),
        partnerId: String(fr.partner_id),
        partnerName: p?.displayName ?? 'Partner',
        partnerHandle: p?.handle ?? '',
        promoCode: p?.promoCode ?? '',
        reason: String(fr.reason) as HijackReason,
        savedCents: saved,
        details: String(fr.details ?? ''),
        resolution,
        createdAt: String(fr.created_at),
        resolvedAt: fr.resolved_at ? String(fr.resolved_at) : null,
      };
    });

    let activePartners = 0;
    let clearedCents = 0;
    let pendingCents = 0;
    let paidYtdCents = 0;
    let partnersOver1099Count = 0;
    for (const p of partners) {
      p.requires1099 = isPartnerOver1099Threshold(p.country, p.paidYtdCents);
      if (p.status === 'active') activePartners += 1;
      clearedCents += p.clearedCents;
      pendingCents += p.pendingCents;
      paidYtdCents += p.paidYtdCents;
      if (p.requires1099) partnersOver1099Count += 1;
    }

    const batches: PayoutBatchRecord[] = bRows.map((br) => ({
      id: String(br.id),
      periodLabel: String(br.period_label),
      totalCents: Number(br.total_cents) || 0,
      partnerCount: Number(br.partner_count) || 0,
      rail: (['wise', 'mercury_ach', 'paypal'].includes(String(br.rail))
        ? String(br.rail)
        : 'wise') as PartnerPayoutRail,
      status: (['draft', 'exported', 'paid'].includes(String(br.status))
        ? String(br.status)
        : 'draft') as PayoutBatchRecord['status'],
      notes: String(br.notes ?? ''),
      createdAt: String(br.created_at),
      paidAt: br.paid_at ? String(br.paid_at) : null,
    }));

    return {
      ok: true,
      partners,
      flags,
      batches,
      summary: {
        activePartners,
        clearedCents,
        pendingCents,
        paidYtdCents,
        cashProtectedCents,
        openFlagsCount,
        partnersOver1099Count,
        year,
      },
    };
  }

  private getAdFeedbackConfig(_request: Request): { config: AdFeedbackConfig } {
    const metaAccessEnc = this.getSetting('ad_meta_access_token_enc');
    const googleDevEnc = this.getSetting('ad_google_dev_token_enc');
    const googleAccessEnc = this.getSetting('ad_google_access_token_enc');

    const cutoff30d = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const logRows = this.state.storage.sql
      .exec(`SELECT * FROM ad_conversion_logs ORDER BY created_at DESC LIMIT 30`)
      .toArray();
    const metaCount = this.state.storage.sql
      .exec(`SELECT COUNT(*) AS cnt FROM ad_conversion_logs WHERE platform = 'meta' AND status = 'sent' AND created_at >= ?`, cutoff30d)
      .toArray()[0];
    const googleCount = this.state.storage.sql
      .exec(`SELECT COUNT(*) AS cnt FROM ad_conversion_logs WHERE platform = 'google' AND status = 'sent' AND created_at >= ?`, cutoff30d)
      .toArray()[0];
    const gclidOrdersRow = this.state.storage.sql
      .exec(
        `SELECT COUNT(*) AS cnt FROM sales_records
         WHERE gclid != '' AND status NOT IN ('refunded', 'disputed', 'dispute_lost') AND effective_cents > 0`,
      )
      .toArray()[0];

    const metaPixels = parseJsonSafe<Array<{ id: string; name: string }>>(
      this.getSetting('ad_meta_pixels_json'),
      [],
    );
    const googleAccounts = parseJsonSafe<Array<{ customerId: string; name: string }>>(
      this.getSetting('ad_google_accounts_json'),
      [],
    );
    const googleRefreshEnc = this.getSetting('ad_google_refresh_token_enc');

    const config: AdFeedbackConfig = {
      metaEnabled: this.getSetting('ad_meta_enabled') === '1',
      metaOAuthConfigured: false,
      metaConnected: Boolean(metaAccessEnc),
      metaAccountName: this.getSetting('ad_meta_account_name'),
      metaPixels: Array.isArray(metaPixels) ? metaPixels : [],
      metaPixelId: this.getSetting('ad_meta_pixel_id'),
      metaAccessTokenConfigured: Boolean(metaAccessEnc),
      metaAccessTokenPrefix: this.getSetting('ad_meta_access_token_prefix') || null,
      metaIncludeHashedEmail: this.getSetting('ad_meta_include_hashed_email') === '1',
      googleEnabled: this.getSetting('ad_google_enabled') === '1',
      googleOAuthConfigured: false,
      googleConnected: Boolean(googleAccessEnc || googleRefreshEnc),
      googleAccountName: this.getSetting('ad_google_account_name'),
      googleAccounts: Array.isArray(googleAccounts) ? googleAccounts : [],
      googleHasDeveloperToken: false,
      googleExportableGclidCount: Number(gclidOrdersRow?.cnt) || 0,
      googleCustomerId: this.getSetting('ad_google_customer_id'),
      googleConversionActionId: this.getSetting('ad_google_conversion_action_id'),
      googleDeveloperTokenConfigured: Boolean(googleDevEnc),
      googleDeveloperTokenPrefix: this.getSetting('ad_google_dev_token_prefix') || null,
      googleAccessTokenConfigured: Boolean(googleAccessEnc || googleRefreshEnc),
      googleAccessTokenPrefix: this.getSetting('ad_google_access_token_prefix') || null,
      sentMeta30d: Number(metaCount?.cnt) || 0,
      sentGoogle30d: Number(googleCount?.cnt) || 0,
      recentLogs: logRows.map((r) => ({
        id: String(r.id),
        saleId: String(r.sale_id ?? ''),
        platform: r.platform === 'google' ? 'google' : 'meta',
        eventId: String(r.event_id ?? ''),
        clickToken: String(r.click_token ?? ''),
        valueCents: Number(r.value_cents) || 0,
        currency: String(r.currency ?? 'USD'),
        status: (['sent', 'failed', 'skipped'].includes(String(r.status)) ? String(r.status) : 'skipped') as AdConversionLogRecord['status'],
        httpStatus: Number(r.http_status) || 0,
        errorMessage: String(r.error_message ?? ''),
        createdAt: String(r.created_at),
      })),
    };

    return { config };
  }

  private async resolveAdFeedbackSecrets(request: Request): Promise<{
    config: AdFeedbackConfig;
    metaAccessToken: string;
    googleDeveloperToken: string;
    googleAccessToken: string;
    googleRefreshToken: string;
    googleAccessExpiresAt: string;
  }> {
    const keys = this.resolveEncryptionKeys(request);
    const { config } = this.getAdFeedbackConfig(request);
    const metaEnc = this.getSetting('ad_meta_access_token_enc');
    const gDevEnc = this.getSetting('ad_google_dev_token_enc');
    const gAccEnc = this.getSetting('ad_google_access_token_enc');
    const gRefEnc = this.getSetting('ad_google_refresh_token_enc');
    const [metaAccessToken, googleDeveloperToken, googleAccessToken, googleRefreshToken] = await Promise.all([
      metaEnc ? decryptSecret(metaEnc, keys.primary, keys.fallbacks).then((v) => v ?? '') : Promise.resolve(''),
      gDevEnc ? decryptSecret(gDevEnc, keys.primary, keys.fallbacks).then((v) => v ?? '') : Promise.resolve(''),
      gAccEnc ? decryptSecret(gAccEnc, keys.primary, keys.fallbacks).then((v) => v ?? '') : Promise.resolve(''),
      gRefEnc ? decryptSecret(gRefEnc, keys.primary, keys.fallbacks).then((v) => v ?? '') : Promise.resolve(''),
    ]);
    return {
      config,
      metaAccessToken,
      googleDeveloperToken,
      googleAccessToken,
      googleRefreshToken,
      googleAccessExpiresAt: this.getSetting('ad_google_access_expires_at'),
    };
  }

  private getTagMap(): Map<string, string[]> {
    const rows = this.state.storage.sql.exec(`SELECT link_id, tag_id FROM link_tags`).toArray();
    const map = new Map<string, string[]>();
    for (const r of rows) {
      const linkId = String(r.link_id);
      const tagId = String(r.tag_id);
      const arr = map.get(linkId);
      if (arr) arr.push(tagId);
      else map.set(linkId, [tagId]);
    }
    return map;
  }

  private rowToLink(row: LinkRow, tagIds: string[]): ShortLinkRecord {
    return {
      id: row.id,
      domain: row.domain,
      key: row.key,
      url: row.url,
      title: row.title,
      description: row.description,
      image: row.image,
      proxy: Boolean(row.proxy),
      rewrite: Boolean(row.rewrite),
      doIndex: Boolean(row.do_index),
      archived: Boolean(row.archived),
      trackConversion: Boolean(row.track_conversion),
      hasPassword: Boolean(row.password_hash),
      expiresAt: row.expires_at,
      expiredUrl: row.expired_url,
      ios: row.ios,
      android: row.android,
      geo: parseJsonSafe<GeoRules>(row.geo_json, {}),
      testVariants: parseJsonSafe<AbVariant[]>(row.test_variants_json, []),
      qrStyle: row.qr_style_json && row.qr_style_json !== '{}' ? sanitizeQrStyle(parseJsonSafe<unknown>(row.qr_style_json, null)) : null,
      abWinnerIndex:
        row.ab_winner_index !== null && row.ab_winner_index !== undefined && Number.isInteger(Number(row.ab_winner_index))
          ? Number(row.ab_winner_index)
          : null,
      abStartedAt: row.ab_started_at ?? null,
      abEndedAt: row.ab_ended_at ?? null,
      utmSource: row.utm_source,
      utmMedium: row.utm_medium,
      utmCampaign: row.utm_campaign,
      utmTerm: row.utm_term,
      utmContent: row.utm_content,
      promoCode: row.promo_code ?? null,
      comments: row.comments,
      folderId: row.folder_id,
      costCents:
        row.cost_cents !== null && row.cost_cents !== undefined && Number.isFinite(Number(row.cost_cents))
          ? Number(row.cost_cents)
          : null,
      tagIds,
      clicks: Number(row.clicks) || 0,
      leads: Number(row.leads) || 0,
      sales: Number(row.sales) || 0,
      saleAmountCents: Number(row.sale_amount_cents) || 0,
      lastClicked: row.last_clicked,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private listLinks(url: URL): ShortLinkRecord[] {
    this.ensureSchema();
    const search = (url.searchParams.get('search') ?? '').trim().toLowerCase();
    const folderId = url.searchParams.get('folderId');
    const tagId = url.searchParams.get('tagId');
    const archivedParam = url.searchParams.get('archived');
    const sortBy = url.searchParams.get('sort') ?? 'createdAt';

    const orderSql =
      sortBy === 'clicks'
        ? 'clicks DESC, created_at DESC'
        : sortBy === 'sales'
          ? 'sale_amount_cents DESC, sales DESC, created_at DESC'
          : sortBy === 'lastClicked'
            ? 'COALESCE(last_clicked, created_at) DESC'
            : 'created_at DESC';

    const rows = this.state.storage.sql
      .exec(`SELECT * FROM links ORDER BY ${orderSql}`)
      .toArray() as LinkRow[];
    const tagMap = this.getTagMap();

    return rows
      .map((r) => this.rowToLink(r, tagMap.get(r.id) ?? []))
      .filter((link) => {
        if (archivedParam === 'true' && !link.archived) return false;
        if (archivedParam === 'false' && link.archived) return false;
        if (folderId && folderId !== 'all') {
          if (folderId === 'unsorted' && link.folderId !== null) return false;
          if (folderId !== 'unsorted' && link.folderId !== folderId) return false;
        }
        if (tagId && tagId !== 'all' && !link.tagIds.includes(tagId)) return false;
        if (search) {
          const hay = `${link.key} ${link.url} ${link.title ?? ''} ${link.comments ?? ''}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });
  }

  private setLinkTags(linkId: string, tagIds: unknown): void {
    if (!Array.isArray(tagIds)) return;
    this.state.storage.sql.exec(`DELETE FROM link_tags WHERE link_id = ?`, linkId);
    for (const raw of tagIds) {
      if (typeof raw === 'string' && raw.trim()) {
        this.state.storage.sql.exec(
          `INSERT OR IGNORE INTO link_tags (link_id, tag_id) VALUES (?, ?)`,
          linkId,
          raw.trim(),
        );
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    this.ensureSchema();
    const url = new URL(request.url);
    const path = url.pathname;

    if (path.startsWith('/auth-store/')) {
      const keys = this.resolveEncryptionKeys(request);
      return handleAuthStoreRequest(this.state.storage.sql, request, keys.primary, keys.fallbacks);
    }

    // ─── BILLING / SUBSCRIPTION STATE ─────────────────────────────────────────
    const getPlanQuotas = (plan: 'free' | 'pro' | 'studio') => {
      if (plan === 'studio') {
        return { linkLimit: null, clickLimit: 250_000, domainLimit: 5, seats: 1, revenuePreviewDays: null };
      }
      if (plan === 'pro') {
        return { linkLimit: null, clickLimit: 25_000, domainLimit: 1, seats: 1, revenuePreviewDays: null };
      }
      return { linkLimit: 0, clickLimit: 0, domainLimit: 0, seats: 1, revenuePreviewDays: null };
    };
    const normalizePlan = (raw: unknown, status?: unknown): 'free' | 'pro' | 'studio' => {
      const st = String(status ?? 'active').toLowerCase();
      if (st === 'canceled' || st === 'unpaid' || st === 'incomplete_expired') return 'free';
      const val = String(raw ?? 'free').toLowerCase();
      if (val === 'studio') return 'studio';
      if (val === 'pro') return 'pro';
      return 'free';
    };
    const getCurrentPlan = (): 'free' | 'pro' | 'studio' => {
      const subRow = this.state.storage.sql
        .exec(`SELECT plan, status FROM subscriptions WHERE id = 'current' LIMIT 1`)
        .toArray()[0];
      return normalizePlan(subRow?.plan, subRow?.status);
    };

    if (path === '/billing/status' && request.method === 'GET') {
      const row = this.state.storage.sql
        .exec(`SELECT * FROM subscriptions WHERE id = 'current' LIMIT 1`)
        .toArray()[0];
      const status = row ? String(row.status) : 'active';
      const plan = normalizePlan(row?.plan, status);
      return Response.json({
        ok: true,
        plan,
        status,
        interval: row && String(row.interval) === 'yearly' ? 'yearly' : 'monthly',
        ...getPlanQuotas(plan),
        stripeCustomerId: row ? String(row.stripe_customer_id ?? '') : '',
        stripeSubscriptionId: row ? String(row.stripe_subscription_id ?? '') : '',
        currentPeriodEnd: row ? String(row.current_period_end ?? '') : '',
        updatedAt: row ? String(row.updated_at) : '',
      });
    }

    if (path === '/billing/subscription' && request.method === 'PUT') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const status = sanitizeStr(body.status, 32) ?? 'active';
      const plan = normalizePlan(body.plan, status);
      const interval = body.interval === 'yearly' ? 'yearly' : 'monthly';
      const stripeCustomerId = sanitizeStr(body.stripeCustomerId, 120) ?? '';
      const stripeSubscriptionId = sanitizeStr(body.stripeSubscriptionId, 120) ?? '';
      const currentPeriodEnd = sanitizeStr(body.currentPeriodEnd, 64) ?? '';
      const now = new Date().toISOString();

      this.state.storage.sql.exec(
        `INSERT INTO subscriptions (
          id, plan, status, interval, stripe_customer_id, stripe_subscription_id, current_period_end, updated_at
        ) VALUES ('current', ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           plan = excluded.plan,
           status = excluded.status,
           interval = excluded.interval,
           stripe_customer_id = COALESCE(NULLIF(excluded.stripe_customer_id, ''), subscriptions.stripe_customer_id),
           stripe_subscription_id = COALESCE(NULLIF(excluded.stripe_subscription_id, ''), subscriptions.stripe_subscription_id),
           current_period_end = COALESCE(NULLIF(excluded.current_period_end, ''), subscriptions.current_period_end),
           updated_at = excluded.updated_at`,
        plan,
        status,
        interval,
        stripeCustomerId,
        stripeSubscriptionId,
        currentPeriodEnd,
        now,
      );
      return Response.json({
        ok: true,
        plan,
        status,
        interval,
        ...getPlanQuotas(plan),
        stripeCustomerId,
        stripeSubscriptionId,
        currentPeriodEnd,
        updatedAt: now,
      });
    }

    // ─── LINKS CRUD ────────────────────────────────────────────────────────────
    if (path === '/links' && request.method === 'GET') {
      const links = this.listLinks(url);
      return Response.json({ ok: true, links });
    }

    if (path === '/links' && request.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return Response.json({ ok: false, code: 'INVALID_JSON', message: 'Invalid JSON body.' }, { status: 400 });
      }

      if (!isSafeHttpUrl(body.url)) {
        return Response.json(
          { ok: false, code: 'INVALID_URL', message: 'Destination URL must be a valid http(s) URL.' },
          { status: 400 },
        );
      }

      if (isProductionEnv(this.env)) {
        const subRow = this.state.storage.sql
          .exec(`SELECT plan, status FROM subscriptions WHERE id = 'current' LIMIT 1`)
          .toArray()[0];
        const activePlan = normalizePlan(subRow?.plan, subRow?.status);
        if (activePlan === 'free') {
          return Response.json(
            {
              ok: false,
              code: 'PLAN_UPGRADE_REQUIRED',
              message: 'Start your 14 day free trial ($0 today) in Plan & Billing to activate live links.',
            },
            { status: 402 },
          );
        }
        if (!isAllowedProductionDestinationUrl(body.url, this.env.APP_HOST, this.env.SHORT_HOST)) {
          return Response.json(
            {
              ok: false,
              code: 'UNSAFE_DESTINATION_URL',
              message: 'Destination URL must be a public domain and cannot point to an IP address or back to Brel.',
            },
            { status: 400 },
          );
        }
      }

      let key = normalizeSlug(body.key);
      if (!key) {
        key = generateRandomSlug(7);
      }

      const existing = this.state.storage.sql.exec(`SELECT id FROM links WHERE key = ?`, key).toArray();
      if (existing.length > 0) {
        return Response.json(
          { ok: false, code: 'KEY_EXISTS', message: `Short slug "${key}" already exists in this workspace.` },
          { status: 409 },
        );
      }

      const promoCode = normalizePromoCode(body.promoCode);
      if (promoCode) {
        const promoConflict = this.state.storage.sql
          .exec(`SELECT id FROM links WHERE UPPER(promo_code) = ?`, promoCode)
          .toArray();
        if (promoConflict.length > 0) {
          return Response.json(
            { ok: false, code: 'PROMO_EXISTS', message: `Promo code "${promoCode}" is already assigned to another link.` },
            { status: 409 },
          );
        }
      }

      const id = `lnk_${generateRandomSlug(10)}`;
      const now = new Date().toISOString();
      const domain = sanitizeStr(body.domain, 120) ?? 'brel.cc';
      const passwordRaw = sanitizeStr(body.password, 120);
      const passwordHash = passwordRaw ? await sha256Hex(passwordRaw) : null;
      const expiredUrl = isSafeHttpUrl(body.expiredUrl) ? body.expiredUrl.trim() : null;
      const ios = isSafeHttpUrl(body.ios) ? body.ios.trim() : null;
      const android = isSafeHttpUrl(body.android) ? body.android.trim() : null;
      const image = isSafeHttpUrl(body.image) ? body.image.trim() : null;
      const geoJson = JSON.stringify(sanitizeGeoRules(body.geo));
      const cleanVariants = sanitizeAbVariants(body.testVariants);
      const testVariantsJson = JSON.stringify(cleanVariants);
      const qrStyleObj = sanitizeQrStyle(body.qrStyle);
      const qrStyleJson = qrStyleObj ? JSON.stringify(qrStyleObj) : '{}';
      const abStartedAt = cleanVariants.length >= 2 ? now : null;
      const costCents =
        body.costCents === null || body.costCents === undefined || body.costCents === ''
          ? null
          : Number.isFinite(Number(body.costCents)) && Number(body.costCents) >= 0 && Number(body.costCents) <= 1_000_000_000
            ? Math.round(Number(body.costCents))
            : null;

      this.state.storage.sql.exec(
        `INSERT INTO links (
          id, domain, key, url, title, description, image, proxy, rewrite, do_index, archived,
          track_conversion, password_hash, expires_at, expired_url, ios, android, geo_json,
          test_variants_json, qr_style_json, ab_started_at, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
          promo_code, comments, folder_id, cost_cents, clicks, leads, sales, sale_amount_cents, last_clicked, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, NULL, ?, ?)`,
        id,
        domain,
        key,
        body.url.trim(),
        sanitizeStr(body.title, 200),
        sanitizeStr(body.description, 400),
        image,
        body.proxy ? 1 : 0,
        body.rewrite ? 1 : 0,
        body.doIndex === false ? 0 : 1,
        body.trackConversion ? 1 : 0,
        passwordHash,
        sanitizeStr(body.expiresAt, 64),
        expiredUrl,
        ios,
        android,
        geoJson,
        testVariantsJson,
        qrStyleJson,
        abStartedAt,
        sanitizeStr(body.utmSource, 100),
        sanitizeStr(body.utmMedium, 100),
        sanitizeStr(body.utmCampaign, 100),
        sanitizeStr(body.utmTerm, 100),
        sanitizeStr(body.utmContent, 100),
        promoCode,
        sanitizeStr(body.comments, 500),
        sanitizeStr(body.folderId, 64),
        costCents,
        now,
        now,
      );

      this.setLinkTags(id, body.tagIds);
      const createdRow = this.state.storage.sql.exec(`SELECT * FROM links WHERE id = ?`, id).toArray()[0] as LinkRow;
      const tagMap = this.getTagMap();
      return Response.json({ ok: true, link: this.rowToLink(createdRow, tagMap.get(id) ?? []) }, { status: 201 });
    }

    if (path.startsWith('/links/') && path !== '/links/bulk' && request.method === 'PATCH') {
      const id = path.slice('/links/'.length);
      const existingRows = this.state.storage.sql.exec(`SELECT * FROM links WHERE id = ?`, id).toArray() as LinkRow[];
      if (existingRows.length === 0) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Link not found.' }, { status: 404 });
      }
      const prev = existingRows[0]!;
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return Response.json({ ok: false, code: 'INVALID_JSON', message: 'Invalid JSON body.' }, { status: 400 });
      }

      const nextUrl = body.url !== undefined ? (isSafeHttpUrl(body.url) ? body.url.trim() : null) : prev.url;
      if (!nextUrl) {
        return Response.json({ ok: false, code: 'INVALID_URL', message: 'Invalid destination URL.' }, { status: 400 });
      }

      let nextKey = prev.key;
      if (body.key !== undefined) {
        const norm = normalizeSlug(body.key);
        if (!norm) {
          return Response.json({ ok: false, code: 'INVALID_KEY', message: 'Invalid short slug.' }, { status: 400 });
        }
        if (norm !== prev.key) {
          const conflict = this.state.storage.sql.exec(`SELECT id FROM links WHERE key = ? AND id != ?`, norm, id).toArray();
          if (conflict.length > 0) {
            return Response.json({ ok: false, code: 'KEY_EXISTS', message: `Slug "${norm}" already exists.` }, { status: 409 });
          }
          nextKey = norm;
        }
      }

      let nextPasswordHash = prev.password_hash;
      if (body.password !== undefined) {
        const pw = sanitizeStr(body.password, 120);
        nextPasswordHash = pw ? await sha256Hex(pw) : null;
      }

      let nextPromoCode = prev.promo_code ?? null;
      if (body.promoCode !== undefined) {
        const normPromo = normalizePromoCode(body.promoCode);
        if (normPromo) {
          const promoConflict = this.state.storage.sql
            .exec(`SELECT id FROM links WHERE UPPER(promo_code) = ? AND id != ?`, normPromo, id)
            .toArray();
          if (promoConflict.length > 0) {
            return Response.json(
              { ok: false, code: 'PROMO_EXISTS', message: `Promo code "${normPromo}" is already assigned.` },
              { status: 409 },
            );
          }
        }
        nextPromoCode = normPromo;
      }

      const prevVariants = parseJsonSafe<AbVariant[]>(prev.test_variants_json, []);
      const nextVariants =
        body.testVariants !== undefined ? sanitizeAbVariants(body.testVariants) : prevVariants;
      let nextAbWinner: number | null =
        prev.ab_winner_index !== null && prev.ab_winner_index !== undefined ? Number(prev.ab_winner_index) : null;
      let nextAbStartedAt: string | null = prev.ab_started_at ?? null;
      let nextAbEndedAt: string | null = prev.ab_ended_at ?? null;
      const now = new Date().toISOString();
      if (body.testVariants !== undefined) {
        if (nextVariants.length >= 2 && prevVariants.length < 2) {
          nextAbStartedAt = now;
          nextAbWinner = null;
          nextAbEndedAt = null;
        } else if (nextVariants.length < 2) {
          nextAbWinner = null;
          nextAbStartedAt = null;
          nextAbEndedAt = null;
        }
      }
      const nextQrStyleJson =
        body.qrStyle !== undefined
          ? (body.qrStyle === null ? '{}' : JSON.stringify(sanitizeQrStyle(body.qrStyle) ?? {}))
          : (prev.qr_style_json ?? '{}');
      const nextCostCents =
        body.costCents !== undefined
          ? body.costCents === null || body.costCents === ''
            ? null
            : Number.isFinite(Number(body.costCents)) && Number(body.costCents) >= 0 && Number(body.costCents) <= 1_000_000_000
              ? Math.round(Number(body.costCents))
              : null
          : prev.cost_cents ?? null;

      this.state.storage.sql.exec(
        `UPDATE links SET
          key = ?, url = ?, title = ?, description = ?, image = ?,
          proxy = ?, rewrite = ?, do_index = ?, archived = ?, track_conversion = ?,
          password_hash = ?, expires_at = ?, expired_url = ?, ios = ?, android = ?,
          geo_json = ?, test_variants_json = ?, qr_style_json = ?, ab_winner_index = ?, ab_started_at = ?, ab_ended_at = ?,
          utm_source = ?, utm_medium = ?, utm_campaign = ?,
          utm_term = ?, utm_content = ?, promo_code = ?, comments = ?, folder_id = ?, cost_cents = ?, updated_at = ?
         WHERE id = ?`,
        nextKey,
        nextUrl,
        body.title !== undefined ? sanitizeStr(body.title, 200) : prev.title,
        body.description !== undefined ? sanitizeStr(body.description, 400) : prev.description,
        body.image !== undefined ? (isSafeHttpUrl(body.image) ? body.image.trim() : null) : prev.image,
        body.proxy !== undefined ? (body.proxy ? 1 : 0) : prev.proxy,
        body.rewrite !== undefined ? (body.rewrite ? 1 : 0) : prev.rewrite,
        body.doIndex !== undefined ? (body.doIndex ? 1 : 0) : prev.do_index,
        body.archived !== undefined ? (body.archived ? 1 : 0) : prev.archived,
        body.trackConversion !== undefined ? (body.trackConversion ? 1 : 0) : prev.track_conversion,
        nextPasswordHash,
        body.expiresAt !== undefined ? sanitizeStr(body.expiresAt, 64) : prev.expires_at,
        body.expiredUrl !== undefined ? (isSafeHttpUrl(body.expiredUrl) ? body.expiredUrl.trim() : null) : prev.expired_url,
        body.ios !== undefined ? (isSafeHttpUrl(body.ios) ? body.ios.trim() : null) : prev.ios,
        body.android !== undefined ? (isSafeHttpUrl(body.android) ? body.android.trim() : null) : prev.android,
        body.geo !== undefined ? JSON.stringify(sanitizeGeoRules(body.geo)) : prev.geo_json,
        JSON.stringify(nextVariants),
        nextQrStyleJson,
        nextAbWinner,
        nextAbStartedAt,
        nextAbEndedAt,
        body.utmSource !== undefined ? sanitizeStr(body.utmSource, 100) : prev.utm_source,
        body.utmMedium !== undefined ? sanitizeStr(body.utmMedium, 100) : prev.utm_medium,
        body.utmCampaign !== undefined ? sanitizeStr(body.utmCampaign, 100) : prev.utm_campaign,
        body.utmTerm !== undefined ? sanitizeStr(body.utmTerm, 100) : prev.utm_term,
        body.utmContent !== undefined ? sanitizeStr(body.utmContent, 100) : prev.utm_content,
        nextPromoCode,
        body.comments !== undefined ? sanitizeStr(body.comments, 500) : prev.comments,
        body.folderId !== undefined ? sanitizeStr(body.folderId, 64) : prev.folder_id,
        nextCostCents,
        now,
        id,
      );

      if (body.tagIds !== undefined) {
        this.setLinkTags(id, body.tagIds);
      }

      const updatedRow = this.state.storage.sql.exec(`SELECT * FROM links WHERE id = ?`, id).toArray()[0] as LinkRow;
      const tagMap = this.getTagMap();
      return Response.json({ ok: true, link: this.rowToLink(updatedRow, tagMap.get(id) ?? []) });
    }

    if (path.startsWith('/links/') && path !== '/links/bulk' && request.method === 'DELETE') {
      const id = path.slice('/links/'.length);
      this.state.storage.sql.exec(`DELETE FROM link_tags WHERE link_id = ?`, id);
      this.state.storage.sql.exec(`DELETE FROM links WHERE id = ?`, id);
      return Response.json({ ok: true });
    }

    if (path === '/links/bulk' && request.method === 'POST') {
      let body: Record<string, unknown>;
      try {
        body = (await request.json()) as Record<string, unknown>;
      } catch {
        return Response.json({ ok: false, code: 'INVALID_JSON', message: 'Invalid JSON.' }, { status: 400 });
      }
      const action = typeof body.action === 'string' ? body.action : '';
      const ids = Array.isArray(body.ids)
        ? body.ids.filter((x): x is string => typeof x === 'string' && x.length > 0)
        : [];
      if (ids.length === 0) {
        return Response.json({ ok: false, code: 'EMPTY_IDS', message: 'No link IDs supplied.' }, { status: 400 });
      }
      if (action === 'unarchive' && isProductionEnv(this.env)) {
        const subRow = this.state.storage.sql
          .exec(`SELECT plan, status FROM subscriptions WHERE id = 'current' LIMIT 1`)
          .toArray()[0];
        if (normalizePlan(subRow?.plan, subRow?.status) === 'free') {
          return Response.json(
            {
              ok: false,
              code: 'PLAN_UPGRADE_REQUIRED',
              message: 'Start your 14 day free trial ($0 today) in Plan & Billing to activate live links.',
            },
            { status: 402 },
          );
        }
      }
      const now = new Date().toISOString();
      for (const id of ids) {
        if (action === 'archive') {
          this.state.storage.sql.exec(`UPDATE links SET archived = 1, updated_at = ? WHERE id = ?`, now, id);
        } else if (action === 'unarchive') {
          this.state.storage.sql.exec(`UPDATE links SET archived = 0, updated_at = ? WHERE id = ?`, now, id);
        } else if (action === 'delete') {
          this.state.storage.sql.exec(`DELETE FROM link_tags WHERE link_id = ?`, id);
          this.state.storage.sql.exec(`DELETE FROM links WHERE id = ?`, id);
        } else if (action === 'move_folder') {
          const folderId = sanitizeStr(body.folderId, 64);
          this.state.storage.sql.exec(`UPDATE links SET folder_id = ?, updated_at = ? WHERE id = ?`, folderId, now, id);
        } else if (action === 'add_tag') {
          const tagId = sanitizeStr(body.tagId, 64);
          if (tagId) {
            this.state.storage.sql.exec(`INSERT OR IGNORE INTO link_tags (link_id, tag_id) VALUES (?, ?)`, id, tagId);
          }
        }
      }
      return Response.json({ ok: true, updated: ids.length });
    }

    // ─── TAGS, FOLDERS, UTM TEMPLATES ──────────────────────────────────────────
    if (path === '/tags' && request.method === 'GET') {
      const rows = this.state.storage.sql.exec(`SELECT id, name, color, created_at FROM tags ORDER BY name ASC`).toArray();
      const tags: TagRecord[] = rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        color: String(r.color),
        createdAt: String(r.created_at),
      }));
      return Response.json({ ok: true, tags });
    }

    if (path === '/tags' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const name = sanitizeStr(body.name, 40);
      if (!name) return Response.json({ ok: false, message: 'Tag name required.' }, { status: 400 });
      const color = /^#[0-9a-f]{6}$/i.test(String(body.color ?? '')) ? String(body.color) : '#3b82f6';
      const id = `tag_${generateRandomSlug(8)}`;
      const now = new Date().toISOString();
      try {
        this.state.storage.sql.exec(`INSERT INTO tags (id, name, color, created_at) VALUES (?, ?, ?, ?)`, id, name, color, now);
      } catch {
        return Response.json({ ok: false, message: 'Tag already exists.' }, { status: 409 });
      }
      return Response.json({ ok: true, tag: { id, name, color, createdAt: now } }, { status: 201 });
    }

    if (path.startsWith('/tags/') && request.method === 'DELETE') {
      const id = path.slice('/tags/'.length);
      this.state.storage.sql.exec(`DELETE FROM link_tags WHERE tag_id = ?`, id);
      this.state.storage.sql.exec(`DELETE FROM tags WHERE id = ?`, id);
      return Response.json({ ok: true });
    }

    if (path === '/folders' && request.method === 'GET') {
      const rows = this.state.storage.sql
        .exec(`SELECT id, name, description, access_level, cost_cents, created_at FROM folders ORDER BY name ASC`)
        .toArray();
      const folders: FolderRecord[] = rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        description: String(r.description),
        accessLevel: String(r.access_level) === 'read' ? 'read' : 'write',
        costCents:
          r.cost_cents !== null && r.cost_cents !== undefined && Number.isFinite(Number(r.cost_cents))
            ? Number(r.cost_cents)
            : null,
        createdAt: String(r.created_at),
      }));
      return Response.json({ ok: true, folders });
    }

    if (path === '/folders' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const name = sanitizeStr(body.name, 50);
      if (!name) return Response.json({ ok: false, message: 'Folder name required.' }, { status: 400 });
      const description = sanitizeStr(body.description, 200) ?? '';
      const costCents =
        body.costCents === null || body.costCents === undefined || body.costCents === ''
          ? null
          : Number.isFinite(Number(body.costCents)) && Number(body.costCents) >= 0 && Number(body.costCents) <= 1_000_000_000
            ? Math.round(Number(body.costCents))
            : null;
      const id = `fld_${generateRandomSlug(8)}`;
      const now = new Date().toISOString();
      try {
        this.state.storage.sql.exec(
          `INSERT INTO folders (id, name, description, access_level, cost_cents, created_at) VALUES (?, ?, ?, 'write', ?, ?)`,
          id,
          name,
          description,
          costCents,
          now,
        );
      } catch {
        return Response.json({ ok: false, message: 'Folder already exists.' }, { status: 409 });
      }
      return Response.json({ ok: true, folder: { id, name, description, accessLevel: 'write', costCents, createdAt: now } }, { status: 201 });
    }

    if (path.startsWith('/folders/') && request.method === 'PATCH') {
      const id = path.slice('/folders/'.length);
      const prev = this.state.storage.sql
        .exec(`SELECT id, name, description, access_level, cost_cents, created_at FROM folders WHERE id = ? LIMIT 1`, id)
        .toArray()[0];
      if (!prev) return Response.json({ ok: false, message: 'Folder not found.' }, { status: 404 });
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const nextName = body.name !== undefined ? sanitizeStr(body.name, 50) : String(prev.name);
      if (!nextName) return Response.json({ ok: false, message: 'Folder name required.' }, { status: 400 });
      const nextDesc = body.description !== undefined ? sanitizeStr(body.description, 200) ?? '' : String(prev.description ?? '');
      const prevCost =
        prev.cost_cents !== null && prev.cost_cents !== undefined && Number.isFinite(Number(prev.cost_cents))
          ? Number(prev.cost_cents)
          : null;
      const nextCost =
        body.costCents !== undefined
          ? body.costCents === null || body.costCents === ''
            ? null
            : Number.isFinite(Number(body.costCents)) && Number(body.costCents) >= 0 && Number(body.costCents) <= 1_000_000_000
              ? Math.round(Number(body.costCents))
              : null
          : prevCost;
      try {
        this.state.storage.sql.exec(
          `UPDATE folders SET name = ?, description = ?, cost_cents = ? WHERE id = ?`,
          nextName,
          nextDesc,
          nextCost,
          id,
        );
      } catch {
        return Response.json({ ok: false, message: 'Folder already exists.' }, { status: 409 });
      }
      return Response.json({
        ok: true,
        folder: {
          id,
          name: nextName,
          description: nextDesc,
          accessLevel: String(prev.access_level) === 'read' ? 'read' : 'write',
          costCents: nextCost,
          createdAt: String(prev.created_at),
        } satisfies FolderRecord,
      });
    }

    if (path.startsWith('/folders/') && request.method === 'DELETE') {
      const id = path.slice('/folders/'.length);
      this.state.storage.sql.exec(`UPDATE links SET folder_id = NULL WHERE folder_id = ?`, id);
      this.state.storage.sql.exec(`DELETE FROM folders WHERE id = ?`, id);
      return Response.json({ ok: true });
    }

    if (path === '/utm-templates' && request.method === 'GET') {
      const rows = this.state.storage.sql.exec(`SELECT * FROM utm_templates ORDER BY created_at DESC`).toArray();
      const templates: UtmTemplateRecord[] = rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        utmSource: String(r.utm_source),
        utmMedium: String(r.utm_medium),
        utmCampaign: String(r.utm_campaign),
        utmTerm: String(r.utm_term),
        utmContent: String(r.utm_content),
        createdAt: String(r.created_at),
      }));
      return Response.json({ ok: true, templates });
    }

    if (path === '/utm-templates' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const name = sanitizeStr(body.name, 60);
      if (!name) return Response.json({ ok: false, message: 'Template name required.' }, { status: 400 });
      const id = `utm_${generateRandomSlug(8)}`;
      const now = new Date().toISOString();
      const template: UtmTemplateRecord = {
        id,
        name,
        utmSource: sanitizeStr(body.utmSource, 80) ?? '',
        utmMedium: sanitizeStr(body.utmMedium, 80) ?? '',
        utmCampaign: sanitizeStr(body.utmCampaign, 80) ?? '',
        utmTerm: sanitizeStr(body.utmTerm, 80) ?? '',
        utmContent: sanitizeStr(body.utmContent, 80) ?? '',
        createdAt: now,
      };
      this.state.storage.sql.exec(
        `INSERT INTO utm_templates (id, name, utm_source, utm_medium, utm_campaign, utm_term, utm_content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        template.id,
        template.name,
        template.utmSource,
        template.utmMedium,
        template.utmCampaign,
        template.utmTerm,
        template.utmContent,
        template.createdAt,
      );
      return Response.json({ ok: true, template }, { status: 201 });
    }

    if (path.startsWith('/utm-templates/') && request.method === 'DELETE') {
      const id = path.slice('/utm-templates/'.length);
      this.state.storage.sql.exec(`DELETE FROM utm_templates WHERE id = ?`, id);
      return Response.json({ ok: true });
    }

    // ─── REDIRECT & PASSWORD UNLOCK ────────────────────────────────────────────
    if (path.startsWith('/redirect/')) {
      const rest = path.slice('/redirect/'.length);
      const isUnlock = rest.endsWith('/unlock');
      const rawSlug = isUnlock ? rest.slice(0, -'/unlock'.length) : rest;
      const slug = normalizeSlug(decodeURIComponent(rawSlug));

      if (!slug) {
        return new Response('Short link not found.', { status: 404 });
      }

      const rows = this.state.storage.sql.exec(`SELECT * FROM links WHERE key = ?`, slug).toArray() as LinkRow[];
      if (rows.length === 0) {
        return new Response(
          `<!doctype html><html><body style="font-family:sans-serif;padding:48px;text-align:center"><h2>404 — Short link <code>/${escapeHtml(slug)}</code> not found</h2><p><a href="/">Return to Brel</a></p></body></html>`,
          { status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }

      const link = rows[0]!;
      const customHostHeader = normalizeHostname(
        request.headers.get('X-Brel-Custom-Host') || '',
      );
      if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) {
        if (link.expired_url && isSafeHttpUrl(link.expired_url)) {
          return new Response(null, { status: 302, headers: { Location: link.expired_url, 'Cache-Control': 'no-store' } });
        }
        // Fallback safety net from custom domain (or default domain)
        const domainRow = customHostHeader
          ? this.state.storage.sql
              .exec(`SELECT expired_redirect FROM custom_domains WHERE hostname = ? LIMIT 1`, customHostHeader)
              .toArray()[0]
          : this.state.storage.sql
              .exec(`SELECT expired_redirect FROM custom_domains WHERE is_default = 1 AND expired_redirect != '' LIMIT 1`)
              .toArray()[0];
        const fallbackExpired = domainRow ? String(domainRow.expired_redirect ?? '') : '';
        if (fallbackExpired && isSafeHttpUrl(fallbackExpired)) {
          return new Response(null, { status: 302, headers: { Location: fallbackExpired, 'Cache-Control': 'no-store' } });
        }
        return new Response(
          `<!doctype html><html><body style="font-family:sans-serif;padding:48px;text-align:center"><h2>Link Expired</h2><p>This short link expired at ${escapeHtml(link.expires_at)}.</p></body></html>`,
          { status: 410, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
        );
      }

      // Password protection check
      if (link.password_hash) {
        const cookieName = `brel_unlock_${link.id}`;
        const expectedUnlockToken = await sha256Hex(`${link.id}:${link.password_hash}:unlocked`);
        const cookies = parseCookies(request.headers.get('Cookie'));
        let authorized = timingSafeEqualHex(cookies[cookieName] ?? '', expectedUnlockToken);

        if (!authorized && isUnlock && request.method === 'POST') {
          const form = await request.formData().catch(() => null);
          const candidate = typeof form?.get('password') === 'string' ? String(form.get('password')) : '';
          const candidateHash = await sha256Hex(candidate);
          if (timingSafeEqualHex(candidateHash, link.password_hash)) {
            authorized = true;
            const redirectTarget = `/r/${encodeURIComponent(slug)}${url.search}`;
            const isHttps = request.headers.get('X-Forwarded-Proto') === 'https';
            const unlockAttrs = [
              `${cookieName}=${expectedUnlockToken}`,
              `Path=/r/${encodeURIComponent(slug)}`,
              'HttpOnly',
              'SameSite=Lax',
              'Max-Age=3600',
              ...(isHttps ? ['Secure'] : []),
            ].join('; ');
            return new Response(null, {
              status: 303,
              headers: {
                Location: redirectTarget,
                'Set-Cookie': unlockAttrs,
                'Cache-Control': 'no-store',
              },
            });
          }
        }

        if (!authorized) {
          const errMsg = isUnlock ? '<p style="color:#dc2626;font-size:14px">Incorrect password. Try again.</p>' : '';
          const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Password Required — Brel</title></head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#fafafa;font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#171717">
  <form method="POST" action="/r/${escapeHtml(encodeURIComponent(slug))}/unlock${escapeHtml(url.search)}" style="width:100%;max-width:360px;background:#fff;border:1px solid #e5e5e5;border-radius:16px;padding:28px;box-shadow:0 4px 20px rgba(0,0,0,0.04)">
    <div style="font-size:12px;font-weight:600;color:#737373;margin-bottom:6px">BREL PROTECTED LINK</div>
    <h1 style="margin:0 0 8px;font-size:20px">Enter password to continue</h1>
    <p style="margin:0 0 16px;font-size:13px;color:#525252">Short link <code>/r/${escapeHtml(slug)}</code> is password protected.</p>
    ${errMsg}
    <input name="password" type="password" required autofocus placeholder="Password" style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #d4d4d4;border-radius:8px;font-size:14px;margin-bottom:12px" />
    <button type="submit" style="width:100%;padding:10px 14px;border:none;border-radius:8px;background:#171717;color:#fff;font-size:14px;font-weight:600;cursor:pointer">Unlock Link</button>
  </form>
</body></html>`;
          return new Response(html, { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
        }
      }

      const startedAt = Date.now();
      const ua = parseUserAgent(request.headers.get('User-Agent'));
      const edge = readEdgeGeo(request);
      const effectiveOs = edge.osOverride ?? ua.os;
      const effectiveDevice = edge.deviceOverride ?? ua.device;

      // Serve custom OG cards to social link-preview crawlers when proxy/metadata is set
      if (ua.isSocialBot && (link.proxy || link.title || link.image)) {
        const ogTitle = escapeHtml(link.title ?? link.key);
        const ogDesc = escapeHtml(link.description ?? '');
        const ogImage = link.image && isSafeHttpUrl(link.image) ? escapeHtml(link.image) : '';
        const ogHtml = `<!doctype html><html><head><meta charset="utf-8"><title>${ogTitle}</title>
<meta property="og:title" content="${ogTitle}" />
<meta property="og:description" content="${ogDesc}" />
${ogImage ? `<meta property="og:image" content="${ogImage}" />` : ''}
<meta name="twitter:card" content="summary_large_image" />
<meta name="twitter:title" content="${ogTitle}" />
<meta name="twitter:description" content="${ogDesc}" />
${ogImage ? `<meta name="twitter:image" content="${ogImage}" />` : ''}
</head><body><p>${ogTitle}</p></body></html>`;
        return new Response(ogHtml, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      // Smart Edge Routing precedence: Geo -> Device OS -> A/B Variants (Winner or Sticky) -> Default URL
      const geoRules = parseJsonSafe<GeoRules>(link.geo_json, {});
      const abVariants = parseJsonSafe<AbVariant[]>(link.test_variants_json, []);
      let targetUrl = link.url;
      let routeReason = 'default';
      let chosenVariantIndex: number | null = null;
      let setStickyAbCookie = false;

      if (edge.country && geoRules[edge.country] && isSafeHttpUrl(geoRules[edge.country])) {
        targetUrl = geoRules[edge.country]!;
        routeReason = `geo:${edge.country}`;
      } else if (effectiveOs === 'iOS' && link.ios && isSafeHttpUrl(link.ios)) {
        targetUrl = link.ios;
        routeReason = 'device:iOS';
      } else if (effectiveOs === 'Android' && link.android && isSafeHttpUrl(link.android)) {
        targetUrl = link.android;
        routeReason = 'device:Android';
      } else if (abVariants.length >= 2) {
        const winnerIdx =
          link.ab_winner_index !== null && link.ab_winner_index !== undefined
            ? Number(link.ab_winner_index)
            : null;
        if (winnerIdx !== null && Number.isInteger(winnerIdx) && abVariants[winnerIdx]) {
          targetUrl = abVariants[winnerIdx]!.url;
          chosenVariantIndex = winnerIdx;
          routeReason = 'ab:winner';
        } else {
          const reqCookies = parseCookies(request.headers.get('Cookie'));
          const stickyCookieName = `brel_ab_${link.key}`;
          const existingRaw = reqCookies[stickyCookieName];
          const existingIdx = existingRaw !== undefined ? Number(existingRaw) : NaN;
          if (Number.isInteger(existingIdx) && existingIdx >= 0 && existingIdx < abVariants.length) {
            chosenVariantIndex = existingIdx;
            targetUrl = abVariants[existingIdx]!.url;
            routeReason = `ab:variant-${existingIdx + 1}`;
          } else {
            const totalPct = abVariants.reduce((sum, v) => sum + v.percentage, 0);
            let roll = Math.random() * Math.max(1, totalPct);
            let picked = 0;
            for (let i = 0; i < abVariants.length; i += 1) {
              roll -= abVariants[i]!.percentage;
              if (roll <= 0) {
                picked = i;
                break;
              }
            }
            chosenVariantIndex = picked;
            targetUrl = abVariants[picked]!.url;
            routeReason = `ab:variant-${picked + 1}`;
            setStickyAbCookie = true;
          }
        }
      } else if (abVariants.length === 1) {
        targetUrl = abVariants[0]!.url;
        chosenVariantIndex = 0;
        routeReason = 'ab:variant-1';
      }

      targetUrl = appendUtmParams(targetUrl, {
        utmSource: link.utm_source,
        utmMedium: link.utm_medium,
        utmCampaign: link.utm_campaign,
        utmTerm: link.utm_term,
        utmContent: link.utm_content,
      });

      const isQr = url.searchParams.get('qr') === '1' ? 1 : 0;
      const refHeader = request.headers.get('Referer') ?? '';
      let refererHost = isQr ? 'qr-scan' : '(direct)';
      if (!isQr && refHeader) {
        try {
          refererHost = new URL(refHeader).hostname.replace(/^www\./, '');
        } catch {
          refererHost = '(direct)';
        }
      }

      const clickId = `clk_${generateRandomSlug(14)}`;
      const clickTs = new Date().toISOString();
      const latencyMs = Math.max(1, Date.now() - startedAt);
      const cookieDays = this.getCookieDays();
      const cookieDomain = this.getSetting('cookie_domain');

      if (link.track_conversion === 1) {
        try {
          const parsedTarget = new URL(targetUrl);
          if (!parsedTarget.searchParams.has('brel_id')) {
            parsedTarget.searchParams.set('brel_id', clickId);
          }
          if (
            (parsedTarget.hostname === 'buy.stripe.com' ||
              parsedTarget.hostname.endsWith('.buy.stripe.com') ||
              parsedTarget.hostname === 'checkout.stripe.com') &&
            !parsedTarget.searchParams.has('client_reference_id')
          ) {
            parsedTarget.searchParams.set('client_reference_id', `brel_id_${clickId}`);
          }
          targetUrl = parsedTarget.toString();
        } catch {
          // Keep targetUrl unchanged if URL serialization fails
        }
      }

      this.state.storage.sql.exec(
        `INSERT INTO events (
          id, event_type, link_id, slug, url, timestamp, country, region, city, continent,
          device, browser, os, referer, referer_url, qr, utm_source, utm_medium, utm_campaign,
          colo, latency_ms, route_reason, customer_id, event_name, sale_amount_cents, click_id, variant_index
        ) VALUES (?, 'click', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', 0, ?, ?)`,
        clickId,
        link.id,
        link.key,
        targetUrl,
        clickTs,
        edge.country,
        edge.region,
        edge.city,
        edge.continent,
        effectiveDevice,
        ua.browser,
        effectiveOs,
        refererHost,
        refHeader,
        isQr,
        link.utm_source ?? '',
        link.utm_medium ?? '',
        link.utm_campaign ?? '',
        edge.colo,
        latencyMs,
        routeReason,
        clickId,
        chosenVariantIndex,
      );

      this.state.storage.sql.exec(
        `UPDATE links SET clicks = clicks + 1, last_clicked = ? WHERE id = ?`,
        clickTs,
        link.id,
      );

      const headers = new Headers({
        'Cache-Control': 'no-store',
        'X-Edge-Colo': edge.colo,
        'X-Edge-Latency-Ms': String(latencyMs),
        'X-Route-Reason': routeReason,
        'X-Click-Id': clickId,
      });
      const isHttps = request.headers.get('X-Forwarded-Proto') === 'https' || url.protocol === 'https:';
      const effectiveCookieDomain =
        cookieDomain || (customHostHeader ? computeParentCookieDomain(customHostHeader) : '');
      if (link.track_conversion === 1) {
        const cookieSegs = [
          `brel_id=${encodeURIComponent(clickId)}`,
          'Path=/',
          `Max-Age=${cookieDays * 86400}`,
          'SameSite=Lax',
          ...(isHttps ? ['Secure'] : []),
          ...(effectiveCookieDomain ? [`Domain=${effectiveCookieDomain}`] : []),
        ];
        headers.append('Set-Cookie', cookieSegs.join('; '));
      }
      if (setStickyAbCookie && chosenVariantIndex !== null) {
        const abSegs = [
          `brel_ab_${link.key}=${chosenVariantIndex}`,
          'Path=/',
          `Max-Age=${90 * 86400}`,
          'SameSite=Lax',
          ...(isHttps ? ['Secure'] : []),
        ];
        headers.append('Set-Cookie', abSegs.join('; '));
      }
      if (!link.do_index) {
        headers.set('X-Robots-Tag', 'noindex, nofollow');
      }

      if (link.rewrite) {
        headers.set('Content-Type', 'text/html; charset=utf-8');
        const safeTarget = escapeHtml(targetUrl);
        const safeTitle = escapeHtml(link.title ?? link.key);
        const cloakHtml = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safeTitle}</title></head>
<body style="margin:0;height:100vh;display:flex;flex-direction:column;font-family:sans-serif">
  <div style="display:flex;align-items:center;justify-content:space-between;padding:6px 14px;background:#171717;color:#fafafa;font-size:12px">
    <span>Shared via Brel</span>
    <a href="${safeTarget}" rel="noopener noreferrer" style="color:#fb923c;text-decoration:none;font-weight:600">Open destination ↗</a>
  </div>
  <iframe src="${safeTarget}" style="flex:1;border:0;width:100%;height:100%" referrerpolicy="no-referrer"></iframe>
</body></html>`;
        return new Response(cloakHtml, { status: 200, headers });
      }

      headers.set('Location', targetUrl);
      return new Response(null, { status: 302, headers });
    }

    // ─── CONVERSION ATTRIBUTION (LEADS & SALES) ────────────────────────────────
    if ((path === '/track/lead' || path === '/track/sale') && request.method === 'POST') {
      const isSale = path === '/track/sale';
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const rawClickId = sanitizeStr(body.clickId ?? body.ltId ?? body.dubId, 80);
      const rawExternalId = sanitizeStr(body.customerExternalId ?? body.customerId, 120);
      const rawEmail = sanitizeStr(body.customerEmail ?? body.email, 160);
      const rawName = sanitizeStr(body.customerName ?? body.name, 120);
      const rawPromo = normalizePromoCode(body.promoCode ?? body.couponCode);
      const rawSlug = normalizeSlug(body.slug);
      const rawLinkId = sanitizeStr(body.linkId, 64);
      const invoiceId = sanitizeStr(body.invoiceId, 120) ?? '';
      const currency = (sanitizeStr(body.currency, 12) ?? 'usd').toLowerCase();
      const processor = sanitizeStr(body.paymentProcessor, 40) ?? '';

      if (isSale && invoiceId) {
        const cutoff = new Date(Date.now() - 7 * 86400_000).toISOString();
        const dupRow = this.state.storage.sql
          .exec(`SELECT id, event_id FROM sales_records WHERE invoice_id = ? AND created_at >= ? LIMIT 1`, invoiceId, cutoff)
          .toArray()[0];
        if (dupRow) {
          return Response.json({
            ok: true,
            deduplicated: true,
            invoiceId,
            eventId: String(dupRow.event_id),
            saleRecordId: String(dupRow.id),
          });
        }
      }

      const attr = this.resolveAttribution({
        customerExternalId: rawExternalId,
        clickId: rawClickId,
        email: rawEmail,
        promoCodes: rawPromo ? [rawPromo] : [],
        slug: rawSlug,
        linkId: rawLinkId,
      });

      if (!attr) {
        return Response.json(
          { ok: false, code: 'LINK_NOT_FOUND', message: 'Provide valid clickId, customerExternalId, promoCode, slug, or linkId.' },
          { status: 404 },
        );
      }

      const edge = readEdgeGeo(request);
      const rawUa = request.headers.get('User-Agent');
      const ua = rawUa ? parseUserAgent(rawUa) : null;
      const hasRealClientUa = Boolean(
        ua && ((ua.browser !== 'CLI' && ua.browser !== 'Other') || ua.os !== 'Other' || edge.deviceOverride || edge.osOverride),
      );
      const grossCents = isSale ? Math.max(0, Math.round(Number(body.amountCents ?? body.amount ?? 4900) || 0)) : 0;
      const taxCents = isSale ? Math.max(0, Math.round(Number(body.taxCents) || 0)) : 0;
      const netCents = isSale ? Math.max(0, grossCents - taxCents) : 0;
      const eventName = sanitizeStr(body.eventName, 80) ?? (isSale ? 'Checkout Completed' : 'Sign Up');
      const metadata: Record<string, string> = {};
      if (body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)) {
        for (const [k, v] of Object.entries(body.metadata as Record<string, unknown>).slice(0, 20)) {
          const val = sanitizeStr(v, 200);
          if (k && val !== null) metadata[k.slice(0, 64)] = val;
        }
      }

      const recorded = this.recordLeadOrSale({
        eventType: isSale ? 'sale' : 'lead',
        link: attr.link,
        clickId: attr.clickId,
        customerExternalId: rawExternalId ?? `cus_${generateRandomSlug(8)}`,
        email: rawEmail,
        name: rawName,
        attributionSource: attr.attributionSource,
        promoCode: attr.matchedPromoCode ?? rawPromo,
        eventName,
        grossCents,
        taxCents,
        netCents,
        currency,
        paymentProcessor: processor,
        invoiceId,
        metadata,
        country: edge.country || undefined,
        region: edge.region || undefined,
        city: edge.city || undefined,
        continent: edge.continent || undefined,
        device: hasRealClientUa ? (edge.deviceOverride ?? ua!.device) : undefined,
        browser: hasRealClientUa ? ua!.browser : undefined,
        os: hasRealClientUa ? (edge.osOverride ?? ua!.os) : undefined,
        colo: edge.colo || undefined,
      });

      return Response.json(
        {
          ok: true,
          eventId: recorded.eventId,
          saleRecordId: recorded.saleRecordId,
          eventType: isSale ? 'sale' : 'lead',
          slug: attr.link.key,
          clickId: recorded.customer.clickId || attr.clickId,
          customerId: recorded.customer.externalId ?? recorded.customer.id,
          customerExternalId: recorded.customer.externalId,
          amountCents: netCents,
          taxCents,
          attributionSource: attr.attributionSource,
        },
        { status: 201 },
      );
    }

    // ─── STRIPE INTEGRATIONS & WEBHOOKS ───────────────────────────────────────
    if (path === '/integrations/stripe' && request.method === 'GET') {
      return Response.json({ ok: true, config: this.getStripeConfig() });
    }

    if (path === '/integrations/stripe' && request.method === 'PUT') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      if (body.clearSecret === true) {
        this.deleteSetting('stripe_webhook_secret_enc');
        this.deleteSetting('stripe_webhook_secret_prefix');
        this.deleteSetting('stripe_webhook_secret');
      } else if (typeof body.webhookSecret === 'string' && body.webhookSecret.trim().length > 0) {
        const keys = this.resolveEncryptionKeys(request);
        await this.saveEncryptedSetting(
          'stripe_webhook_secret_enc',
          'stripe_webhook_secret_prefix',
          'stripe_webhook_secret',
          body.webhookSecret.trim().slice(0, 200),
          keys,
          'stripe_webhook_secret',
        );
      }
      if (body.cookieDays !== undefined) {
        const parsedDays = Math.round(Number(body.cookieDays));
        if (Number.isFinite(parsedDays) && parsedDays >= 1 && parsedDays <= 365) {
          this.setSetting('cookie_days', String(parsedDays));
        }
      }
      if (body.cookieDomain !== undefined) {
        this.setSetting('cookie_domain', sanitizeCookieDomain(body.cookieDomain));
      }
      return Response.json({ ok: true, config: this.getStripeConfig() });
    }

    if (path === '/integrations/stripe/rotate-url' && request.method === 'POST') {
      const oldToken = this.getSetting('stripe_webhook_token');
      const newToken = `whk_${generateRandomSlug(24)}`;
      this.setSetting('stripe_webhook_token', newToken);
      return Response.json({ ok: true, oldToken, newToken, config: this.getStripeConfig() });
    }

    if (path === '/integrations/stripe/conversions' && request.method === 'GET') {
      const custRows = this.state.storage.sql
        .exec(`SELECT * FROM customers ORDER BY updated_at DESC LIMIT 50`)
        .toArray();
      const salesRows = this.state.storage.sql
        .exec(`SELECT * FROM sales_records ORDER BY created_at DESC LIMIT 50`)
        .toArray();
      const webhookRows = this.state.storage.sql
        .exec(`SELECT * FROM stripe_events ORDER BY processed_at DESC LIMIT 25`)
        .toArray();

      const totRow = this.state.storage.sql
        .exec(
          `SELECT
            COALESCE(SUM(gross_amount_cents), 0) AS gross_cents,
            COALESCE(SUM(tax_cents), 0) AS tax_cents,
            COALESCE(SUM(CASE WHEN status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN effective_cents ELSE 0 END), 0) AS net_revenue_cents,
            COALESCE(SUM(CASE WHEN payment_processor != 'shopify' AND status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN effective_cents ELSE 0 END), 0) AS stripe_revenue_cents,
            COALESCE(SUM(CASE WHEN payment_processor = 'shopify' AND status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN effective_cents ELSE 0 END), 0) AS shopify_revenue_cents,
            COALESCE(SUM(refunded_cents), 0) AS refunded_cents,
            COALESCE(SUM(CASE WHEN status IN ('disputed', 'dispute_lost') THEN MAX(0, net_amount_cents - refunded_cents) ELSE 0 END), 0) AS disputed_cents,
            COALESCE(SUM(CASE WHEN status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS active_sales,
            COALESCE(SUM(CASE WHEN payment_processor != 'shopify' AND status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS stripe_sales,
            COALESCE(SUM(CASE WHEN payment_processor = 'shopify' AND status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS shopify_sales,
            COALESCE(SUM(CASE WHEN status IN ('refunded', 'partial_refund') THEN 1 ELSE 0 END), 0) AS refunded_sales,
            COALESCE(SUM(CASE WHEN status IN ('disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS disputed_sales
          FROM sales_records`,
        )
        .toArray()[0];

      const custCountRow = this.state.storage.sql
        .exec(`SELECT COUNT(*) AS cnt FROM customers`)
        .toArray()[0];

      const sales: SaleLedgerRecord[] = salesRows.map((r) => ({
        id: String(r.id),
        eventId: String(r.event_id),
        linkId: String(r.link_id),
        slug: String(r.slug),
        customerId: String(r.customer_id),
        stripeCustomerId: String(r.stripe_customer_id),
        clickId: String(r.click_id),
        invoiceId: String(r.invoice_id),
        chargeId: String(r.charge_id),
        paymentIntentId: String(r.payment_intent_id),
        checkoutSessionId: String(r.checkout_session_id),
        paymentProcessor: String(r.payment_processor ?? 'stripe'),
        shopifyOrderId: String(r.shopify_order_id ?? ''),
        currency: String(r.currency),
        grossAmountCents: Number(r.gross_amount_cents) || 0,
        taxCents: Number(r.tax_cents) || 0,
        netAmountCents: Number(r.net_amount_cents) || 0,
        refundedCents: Number(r.refunded_cents) || 0,
        effectiveCents: Number(r.effective_cents) || 0,
        status: String(r.status) as SaleStatus,
        attributionSource: String(r.attribution_source),
        metadata: parseJsonSafe<Record<string, string>>(String(r.metadata_json ?? '{}'), {}),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

      const webhookEvents: StripeWebhookEventLog[] = webhookRows.map((r) => ({
        id: String(r.id),
        eventType: String(r.event_type),
        status: String(r.status),
        summary: String(r.summary),
        processedAt: String(r.processed_at),
      }));

      return Response.json({
        ok: true,
        summary: {
          grossCents: Number(totRow?.gross_cents) || 0,
          taxCents: Number(totRow?.tax_cents) || 0,
          netRevenueCents: Number(totRow?.net_revenue_cents) || 0,
          stripeRevenueCents: Number(totRow?.stripe_revenue_cents) || 0,
          shopifyRevenueCents: Number(totRow?.shopify_revenue_cents) || 0,
          refundedCents: Number(totRow?.refunded_cents) || 0,
          disputedCents: Number(totRow?.disputed_cents) || 0,
          activeSales: Number(totRow?.active_sales) || 0,
          stripeSales: Number(totRow?.stripe_sales) || 0,
          shopifySales: Number(totRow?.shopify_sales) || 0,
          refundedSales: Number(totRow?.refunded_sales) || 0,
          disputedSales: Number(totRow?.disputed_sales) || 0,
          attributedCustomers: Number(custCountRow?.cnt) || 0,
        },
        customers: custRows.map((r) => this.rowToCustomer(r)),
        sales,
        webhookEvents,
      });
    }

    if (path === '/integrations/stripe/credentials' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        apiKey?: string;
        accountId?: string;
        accountName?: string;
        livemode?: boolean;
        webhookEndpointId?: string;
        webhookSecret?: string;
      };
      const keys = this.resolveEncryptionKeys(request);
      if (body.apiKey) {
        await this.saveEncryptedSetting(
          'stripe_api_key_enc',
          'stripe_api_key_prefix',
          null,
          body.apiKey.trim(),
          keys,
          'stripe_api_key',
        );
      }
      if (body.accountId !== undefined) this.setSetting('stripe_account_id', sanitizeStr(body.accountId, 120) ?? '');
      if (body.accountName !== undefined) this.setSetting('stripe_account_name', sanitizeStr(body.accountName, 160) ?? '');
      if (body.livemode !== undefined) this.setSetting('stripe_livemode', body.livemode ? '1' : '0');
      if (body.webhookEndpointId !== undefined) {
        this.setSetting('stripe_webhook_endpoint_id', sanitizeStr(body.webhookEndpointId, 120) ?? '');
      }
      if (body.webhookSecret) {
        await this.saveEncryptedSetting(
          'stripe_webhook_secret_enc',
          'stripe_webhook_secret_prefix',
          'stripe_webhook_secret',
          body.webhookSecret.trim().slice(0, 200),
          keys,
          'stripe_webhook_secret',
        );
      }
      return Response.json({ ok: true, config: this.getStripeConfig() });
    }

    if (path === '/integrations/stripe/secret-key' && request.method === 'GET') {
      const enc = this.getSetting('stripe_api_key_enc');
      if (!enc) return Response.json({ ok: false, message: 'Stripe API key not connected.' }, { status: 404 });
      const keys = this.resolveEncryptionKeys(request);
      try {
        const apiKey = await this.readEncryptedSetting(
          'stripe_api_key_enc',
          'stripe_api_key_prefix',
          null,
          keys,
          'stripe_api_key',
        );
        return Response.json({ ok: true, apiKey });
      } catch {
        return Response.json({ ok: false, message: 'Failed to decrypt Stripe API key.' }, { status: 500 });
      }
    }

    if (path === '/integrations/stripe' && request.method === 'DELETE') {
      for (const k of [
        'stripe_api_key_enc',
        'stripe_api_key_prefix',
        'stripe_account_id',
        'stripe_account_name',
        'stripe_livemode',
        'stripe_webhook_endpoint_id',
        'stripe_webhook_secret_enc',
        'stripe_webhook_secret_prefix',
        'stripe_webhook_secret',
      ]) {
        this.deleteSetting(k);
      }
      return Response.json({ ok: true, config: this.getStripeConfig() });
    }

    if (path === '/integrations/stripe/ingest-sync' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        sessions?: Array<Record<string, unknown>>;
        invoices?: Array<Record<string, unknown>>;
      };
      const sessions = Array.isArray(body.sessions) ? body.sessions : [];
      const invoices = Array.isArray(body.invoices) ? body.invoices : [];
      let imported = 0;
      let skipped = 0;
      let unattributed = 0;

      for (const obj of sessions) {
        if (obj.payment_status !== 'paid' && obj.status !== 'complete') continue;
        const checkoutSessionId = sanitizeStr(obj.id, 120) ?? '';
        const invoiceId = sanitizeStr(obj.invoice, 120) ?? '';
        const dup = this.state.storage.sql
          .exec(
            `SELECT id FROM sales_records
             WHERE (? != '' AND invoice_id = ?) OR (? != '' AND checkout_session_id = ?)
             LIMIT 1`,
            invoiceId,
            invoiceId,
            checkoutSessionId,
            checkoutSessionId,
          )
          .toArray()[0];
        if (dup) {
          skipped += 1;
          continue;
        }
        const hints = extractAttributionHints(obj);
        const attr = this.resolveAttribution(hints);
        if (!attr) {
          unattributed += 1;
          continue;
        }
        const { grossCents, taxCents, netCents } = computePreTaxCheckoutCents(obj);
        if (netCents <= 0) {
          skipped += 1;
          continue;
        }
        this.recordLeadOrSale({
          eventType: 'sale',
          link: attr.link,
          clickId: attr.clickId || hints.clickId || '',
          customerExternalId: hints.customerExternalId,
          stripeCustomerId: hints.stripeCustomerId,
          email: hints.email,
          name: hints.name,
          attributionSource: attr.attributionSource,
          promoCode: attr.matchedPromoCode || hints.promoCodes[0] || null,
          eventName: obj.mode === 'subscription' ? 'Subscription Checkout (Sync)' : 'Stripe Checkout (Sync)',
          grossCents,
          taxCents,
          netCents,
          currency: (sanitizeStr(obj.currency, 12) ?? 'usd').toLowerCase(),
          paymentProcessor: 'stripe',
          invoiceId,
          paymentIntentId: sanitizeStr(obj.payment_intent, 120) ?? '',
          checkoutSessionId,
          metadata: { ...hints.metadata, synced: 'true' },
        });
        this.state.storage.sql.exec(
          `INSERT OR IGNORE INTO stripe_events (id, event_type, status, summary, processed_at) VALUES (?, 'stripe.sync.session', 'processed', ?, ?)`,
          `sync_cs_${checkoutSessionId || generateRandomSlug(8)}`,
          `Synced checkout ${checkoutSessionId} $${(netCents / 100).toFixed(2)} pre-tax on /r/${attr.link.key}`,
          new Date().toISOString(),
        );
        imported += 1;
      }

      for (const obj of invoices) {
        const invoiceId = sanitizeStr(obj.id, 120) ?? '';
        if (invoiceId) {
          const dup = this.state.storage.sql
            .exec(`SELECT id FROM sales_records WHERE invoice_id = ? LIMIT 1`, invoiceId)
            .toArray()[0];
          if (dup) {
            skipped += 1;
            continue;
          }
        }
        const hints = extractAttributionHints(obj);
        const attr = this.resolveAttribution(hints);
        if (!attr) {
          unattributed += 1;
          continue;
        }
        const { grossCents, taxCents, netCents } = computePreTaxInvoiceCents(obj);
        if (netCents <= 0) {
          skipped += 1;
          continue;
        }
        this.recordLeadOrSale({
          eventType: 'sale',
          link: attr.link,
          clickId: attr.clickId || hints.clickId || '',
          customerExternalId: hints.customerExternalId,
          stripeCustomerId: hints.stripeCustomerId,
          email: hints.email,
          name: hints.name,
          attributionSource: attr.attributionSource,
          promoCode: attr.matchedPromoCode || hints.promoCodes[0] || null,
          eventName: obj.billing_reason === 'subscription_cycle' ? 'Subscription Renewal (Sync)' : 'Invoice Paid (Sync)',
          grossCents,
          taxCents,
          netCents,
          currency: (sanitizeStr(obj.currency, 12) ?? 'usd').toLowerCase(),
          paymentProcessor: 'stripe',
          invoiceId,
          chargeId: sanitizeStr(obj.charge, 120) ?? '',
          paymentIntentId: sanitizeStr(obj.payment_intent, 120) ?? '',
          metadata: { ...hints.metadata, synced: 'true' },
        });
        this.state.storage.sql.exec(
          `INSERT OR IGNORE INTO stripe_events (id, event_type, status, summary, processed_at) VALUES (?, 'stripe.sync.invoice', 'processed', ?, ?)`,
          `sync_in_${invoiceId || generateRandomSlug(8)}`,
          `Synced invoice ${invoiceId} $${(netCents / 100).toFixed(2)} pre-tax on /r/${attr.link.key}`,
          new Date().toISOString(),
        );
        imported += 1;
      }

      return Response.json({ ok: true, imported, skipped, unattributed });
    }

    if (path === '/webhooks/stripe' && request.method === 'POST') {
      const keys = this.resolveEncryptionKeys(request);
      let storedSecret = '';
      try {
        storedSecret = await this.readEncryptedSetting(
          'stripe_webhook_secret_enc',
          'stripe_webhook_secret_prefix',
          'stripe_webhook_secret',
          keys,
          'stripe_webhook_secret',
        );
      } catch {
        return Response.json(
          { ok: false, code: 'STRIPE_SECRET_DECRYPT_FAILED', message: 'Failed to decrypt Stripe signing secret.' },
          { status: 500 },
        );
      }
      const envSecret = sanitizeStr(this.env.STRIPE_WEBHOOK_SECRET, 200) ?? '';
      const secret = storedSecret || envSecret;
      if (!secret) {
        return Response.json(
          { ok: false, code: 'STRIPE_SECRET_NOT_CONFIGURED', message: 'Stripe signing secret not configured.' },
          { status: 503 },
        );
      }

      const rawBody = await request.text();
      const sigHeader = request.headers.get('Stripe-Signature');
      const verified = await verifyStripeSignature(rawBody, sigHeader, secret);
      if (!verified.ok) {
        return Response.json(
          { ok: false, code: 'INVALID_STRIPE_SIGNATURE', message: verified.reason || 'Invalid Stripe signature.' },
          { status: 401 },
        );
      }

      let stripeEvt: { id?: string; type?: string; data?: { object?: Record<string, unknown> } };
      try {
        stripeEvt = JSON.parse(rawBody) as typeof stripeEvt;
      } catch {
        return Response.json({ ok: false, code: 'INVALID_JSON', message: 'Malformed Stripe JSON.' }, { status: 400 });
      }

      const stripeEvtId = sanitizeStr(stripeEvt.id, 120);
      const eventType = sanitizeStr(stripeEvt.type, 100) ?? 'unknown';
      const obj = stripeEvt.data?.object;
      if (!stripeEvtId || !obj || typeof obj !== 'object') {
        return Response.json({ ok: false, code: 'INVALID_EVENT', message: 'Missing Stripe event id or data.object.' }, { status: 400 });
      }

      const existingEvt = this.state.storage.sql
        .exec(`SELECT id FROM stripe_events WHERE id = ?`, stripeEvtId)
        .toArray();
      if (existingEvt.length > 0) {
        return Response.json({ ok: true, duplicate: true, eventId: stripeEvtId, eventType });
      }

      const logStripeEvent = (status: string, summary: string) => {
        this.state.storage.sql.exec(
          `INSERT INTO stripe_events (id, event_type, status, summary, processed_at) VALUES (?, ?, ?, ?, ?)`,
          stripeEvtId,
          eventType,
          status,
          summary.slice(0, 300),
          new Date().toISOString(),
        );
      };

      const hints = extractAttributionHints(obj);

      if (eventType === 'customer.created' || eventType === 'customer.updated') {
        const attr = this.resolveAttribution(hints);
        if (!attr) {
          logStripeEvent('ignored', `Customer ${hints.stripeCustomerId ?? 'unknown'} without prior attribution.`);
          return Response.json({ ok: true, handled: true, attributed: false, eventType });
        }
        const cust = this.upsertCustomerAttribution({
          externalId: hints.customerExternalId,
          stripeCustomerId: hints.stripeCustomerId,
          email: hints.email,
          name: hints.name,
          clickId: attr.clickId || hints.clickId,
          linkId: attr.link.id,
          slug: attr.link.key,
          attributionSource: attr.attributionSource,
          promoCode: attr.matchedPromoCode,
        });
        logStripeEvent('processed', `Bound Stripe customer ${cust.stripeCustomerId ?? cust.id} to /r/${attr.link.key}`);
        return Response.json({ ok: true, handled: true, attributed: true, slug: attr.link.key, customer: cust });
      }

      if (eventType === 'checkout.session.completed') {
        const attr = this.resolveAttribution(hints);
        if (!attr) {
          logStripeEvent('ignored', 'Checkout completed without click ID, customer match, or promo code.');
          return Response.json({ ok: true, handled: false, attributed: false, eventType });
        }
        const { grossCents, taxCents, netCents } = computePreTaxCheckoutCents(obj);
        const invoiceId = sanitizeStr(obj.invoice, 120) ?? '';
        const checkoutSessionId = sanitizeStr(obj.id, 120) ?? '';
        const paymentIntentId = sanitizeStr(obj.payment_intent, 120) ?? '';
        const currency = (sanitizeStr(obj.currency, 12) ?? 'usd').toLowerCase();

        if (netCents === 0 && (obj.mode === 'subscription' || obj.payment_status === 'no_payment_required')) {
          const rec = this.recordLeadOrSale({
            eventType: 'lead',
            link: attr.link,
            clickId: attr.clickId || hints.clickId || '',
            customerExternalId: hints.customerExternalId,
            stripeCustomerId: hints.stripeCustomerId,
            email: hints.email,
            name: hints.name,
            attributionSource: attr.attributionSource,
            promoCode: attr.matchedPromoCode,
            eventName: 'Free Trial Started',
            grossCents: 0,
            taxCents: 0,
            netCents: 0,
            currency,
            paymentProcessor: 'stripe',
            invoiceId,
            metadata: hints.metadata,
          });
          logStripeEvent('processed', `Trial lead recorded on /r/${attr.link.key} via ${attr.attributionSource}`);
          return Response.json({ ok: true, handled: true, eventType: 'lead', slug: attr.link.key, eventId: rec.eventId });
        }

        const dup = this.state.storage.sql
          .exec(
            `SELECT id, event_id FROM sales_records
             WHERE (invoice_id != '' AND invoice_id = ?)
                OR (checkout_session_id != '' AND checkout_session_id = ?)
             LIMIT 1`,
            invoiceId,
            checkoutSessionId,
          )
          .toArray()[0];
        if (dup) {
          logStripeEvent('deduplicated', `Skipped duplicate checkout/invoice ${invoiceId || checkoutSessionId}`);
          return Response.json({ ok: true, handled: true, deduplicated: true, saleRecordId: String(dup.id) });
        }

        const rec = this.recordLeadOrSale({
          eventType: 'sale',
          link: attr.link,
          clickId: attr.clickId || hints.clickId || '',
          customerExternalId: hints.customerExternalId,
          stripeCustomerId: hints.stripeCustomerId,
          email: hints.email,
          name: hints.name,
          attributionSource: attr.attributionSource,
          promoCode: attr.matchedPromoCode || hints.promoCodes[0] || null,
          eventName: obj.mode === 'subscription' ? 'Subscription Checkout' : 'Checkout Completed',
          grossCents,
          taxCents,
          netCents,
          currency,
          paymentProcessor: 'stripe',
          invoiceId,
          paymentIntentId,
          checkoutSessionId,
          metadata: hints.metadata,
        });
        logStripeEvent('processed', `Checkout $${(netCents / 100).toFixed(2)} pre-tax on /r/${attr.link.key} (${attr.attributionSource})`);
        return Response.json({
          ok: true,
          handled: true,
          eventType: 'sale',
          slug: attr.link.key,
          netCents,
          taxCents,
          attributionSource: attr.attributionSource,
          saleRecordId: rec.saleRecordId,
        });
      }

      if (eventType === 'invoice.paid') {
        const invoiceId = sanitizeStr(obj.id, 120) ?? '';
        const chargeId = sanitizeStr(obj.charge, 120) ?? '';
        const paymentIntentId = sanitizeStr(obj.payment_intent, 120) ?? '';
        const billingReason = sanitizeStr(obj.billing_reason, 64) ?? '';
        const currency = (sanitizeStr(obj.currency, 12) ?? 'usd').toLowerCase();

        if (invoiceId) {
          const existingSale = this.state.storage.sql
            .exec(`SELECT id, charge_id, payment_intent_id FROM sales_records WHERE invoice_id = ? LIMIT 1`, invoiceId)
            .toArray()[0];
          if (existingSale) {
            this.state.storage.sql.exec(
              `UPDATE sales_records SET
                charge_id = COALESCE(NULLIF(charge_id, ''), ?),
                payment_intent_id = COALESCE(NULLIF(payment_intent_id, ''), ?),
                updated_at = ?
               WHERE id = ?`,
              chargeId,
              paymentIntentId,
              new Date().toISOString(),
              String(existingSale.id),
            );
            logStripeEvent('deduplicated', `Invoice ${invoiceId} already attributed via Checkout (enriched charge ID).`);
            return Response.json({ ok: true, handled: true, deduplicated: true, invoiceId });
          }
        }

        const attr = this.resolveAttribution(hints);
        if (!attr) {
          logStripeEvent('ignored', `Invoice ${invoiceId || 'unknown'} without prior attribution.`);
          return Response.json({ ok: true, handled: false, attributed: false, eventType });
        }

        const { grossCents, taxCents, netCents } = computePreTaxInvoiceCents(obj);
        if (netCents === 0 && (billingReason === 'subscription_create' || billingReason === 'manual')) {
          const rec = this.recordLeadOrSale({
            eventType: 'lead',
            link: attr.link,
            clickId: attr.clickId || hints.clickId || '',
            customerExternalId: hints.customerExternalId,
            stripeCustomerId: hints.stripeCustomerId,
            email: hints.email,
            name: hints.name,
            attributionSource: attr.attributionSource,
            promoCode: attr.matchedPromoCode,
            eventName: 'Free Trial Invoice',
            grossCents: 0,
            taxCents: 0,
            netCents: 0,
            currency,
            paymentProcessor: 'stripe',
            invoiceId,
            metadata: hints.metadata,
          });
          logStripeEvent('processed', `Free trial invoice attributed to /r/${attr.link.key}`);
          return Response.json({ ok: true, handled: true, eventType: 'lead', slug: attr.link.key, eventId: rec.eventId });
        }

        const rec = this.recordLeadOrSale({
          eventType: 'sale',
          link: attr.link,
          clickId: attr.clickId || hints.clickId || '',
          customerExternalId: hints.customerExternalId,
          stripeCustomerId: hints.stripeCustomerId,
          email: hints.email,
          name: hints.name,
          attributionSource: attr.attributionSource,
          promoCode: attr.matchedPromoCode || hints.promoCodes[0] || null,
          eventName: billingReason === 'subscription_cycle' ? 'Subscription Renewal' : 'Invoice Paid',
          grossCents,
          taxCents,
          netCents,
          currency,
          paymentProcessor: 'stripe',
          invoiceId,
          chargeId,
          paymentIntentId,
          metadata: hints.metadata,
        });
        logStripeEvent('processed', `Invoice ${invoiceId} $${(netCents / 100).toFixed(2)} pre-tax on /r/${attr.link.key}`);
        return Response.json({
          ok: true,
          handled: true,
          eventType: 'sale',
          slug: attr.link.key,
          netCents,
          taxCents,
          saleRecordId: rec.saleRecordId,
        });
      }

      if (eventType === 'charge.refunded') {
        const chargeId = sanitizeStr(obj.id, 120) ?? '';
        const paymentIntentId = sanitizeStr(obj.payment_intent, 120) ?? '';
        const invoiceId = sanitizeStr(obj.invoice, 120) ?? '';
        const saleRow = this.state.storage.sql
          .exec(
            `SELECT * FROM sales_records
             WHERE (? != '' AND charge_id = ?)
                OR (? != '' AND payment_intent_id = ?)
                OR (? != '' AND invoice_id = ?)
             ORDER BY created_at DESC LIMIT 1`,
            chargeId,
            chargeId,
            paymentIntentId,
            paymentIntentId,
            invoiceId,
            invoiceId,
          )
          .toArray()[0];

        if (!saleRow) {
          logStripeEvent('ignored', `Refund for unattributed charge ${chargeId}`);
          return Response.json({ ok: true, handled: false, eventType });
        }

        const netCents = Number(saleRow.net_amount_cents) || 0;
        const grossOrig = Number(saleRow.gross_amount_cents) || netCents;
        const chargeAmount = Math.max(0, Math.round(Number(obj.amount) || grossOrig));
        const amountRefunded = Math.max(0, Math.round(Number(obj.amount_refunded) || 0));
        const isFull = obj.refunded === true || (chargeAmount > 0 && amountRefunded >= chargeAmount);

        const nextRefundedCents = isFull
          ? netCents
          : chargeAmount > 0
            ? Math.min(netCents, Math.max(0, Math.round((netCents * amountRefunded) / chargeAmount)))
            : Math.min(netCents, amountRefunded);
        const nextEffectiveCents = Math.max(0, netCents - nextRefundedCents);
        const nextStatus: SaleStatus = nextEffectiveCents === 0 ? 'refunded' : 'partial_refund';
        const now = new Date().toISOString();

        this.state.storage.sql.exec(
          `UPDATE sales_records SET refunded_cents = ?, effective_cents = ?, status = ?, updated_at = ? WHERE id = ?`,
          nextRefundedCents,
          nextEffectiveCents,
          nextStatus,
          now,
          String(saleRow.id),
        );
        this.state.storage.sql.exec(
          `UPDATE events SET sale_status = ?, sale_amount_cents = ? WHERE id = ?`,
          nextStatus,
          nextEffectiveCents,
          String(saleRow.event_id),
        );
        this.recalculateLinkConversionTotals(String(saleRow.link_id));
        this.reconcilePartnerCommissionForSale(
          String(saleRow.id),
          nextStatus,
          nextEffectiveCents,
          netCents,
        );
        logStripeEvent('processed', `Charge ${chargeId} ${nextStatus}: effective $${(nextEffectiveCents / 100).toFixed(2)}`);
        return Response.json({
          ok: true,
          handled: true,
          status: nextStatus,
          effectiveCents: nextEffectiveCents,
          refundedCents: nextRefundedCents,
        });
      }

      if (eventType === 'charge.dispute.created' || eventType === 'charge.dispute.closed') {
        const chargeId = sanitizeStr(obj.charge, 120) ?? '';
        const paymentIntentId = sanitizeStr(obj.payment_intent, 120) ?? '';
        const saleRow = this.state.storage.sql
          .exec(
            `SELECT * FROM sales_records
             WHERE (? != '' AND charge_id = ?)
                OR (? != '' AND payment_intent_id = ?)
             ORDER BY created_at DESC LIMIT 1`,
            chargeId,
            chargeId,
            paymentIntentId,
            paymentIntentId,
          )
          .toArray()[0];

        if (!saleRow) {
          logStripeEvent('ignored', `Dispute ${eventType} for unattributed charge ${chargeId}`);
          return Response.json({ ok: true, handled: false, eventType });
        }

        const now = new Date().toISOString();
        const netCents = Number(saleRow.net_amount_cents) || 0;
        const refundedCents = Number(saleRow.refunded_cents) || 0;
        let nextStatus: SaleStatus;
        let nextEffectiveCents: number;

        if (eventType === 'charge.dispute.created') {
          nextStatus = 'disputed';
          nextEffectiveCents = 0;
        } else {
          const outcome = sanitizeStr(obj.status, 40)?.toLowerCase() ?? '';
          if (outcome === 'won' || outcome === 'warning_closed') {
            nextEffectiveCents = Math.max(0, netCents - refundedCents);
            nextStatus = nextEffectiveCents === 0 && refundedCents > 0 ? 'refunded' : 'dispute_won';
          } else {
            nextEffectiveCents = 0;
            nextStatus = 'dispute_lost';
          }
        }

        this.state.storage.sql.exec(
          `UPDATE sales_records SET status = ?, effective_cents = ?, updated_at = ? WHERE id = ?`,
          nextStatus,
          nextEffectiveCents,
          now,
          String(saleRow.id),
        );
        this.state.storage.sql.exec(
          `UPDATE events SET sale_status = ?, sale_amount_cents = ? WHERE id = ?`,
          nextStatus,
          nextEffectiveCents,
          String(saleRow.event_id),
        );
        this.recalculateLinkConversionTotals(String(saleRow.link_id));
        this.reconcilePartnerCommissionForSale(
          String(saleRow.id),
          nextStatus,
          nextEffectiveCents,
          netCents,
        );
        logStripeEvent('processed', `Dispute ${eventType} (${nextStatus}): effective $${(nextEffectiveCents / 100).toFixed(2)}`);
        return Response.json({
          ok: true,
          handled: true,
          status: nextStatus,
          effectiveCents: nextEffectiveCents,
        });
      }

      logStripeEvent('ignored', `Unhandled event type ${eventType}`);
      return Response.json({ ok: true, handled: false, eventType });
    }

    // ─── SHOPIFY WEB PIXEL + WEBHOOK INTEGRATION ──────────────────────────────
    if (path === '/integrations/shopify' && request.method === 'GET') {
      return Response.json({ ok: true, config: this.getShopifyConfig() });
    }

    if (path === '/integrations/shopify' && request.method === 'PUT') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      if (body.clearSecret === true) {
        this.deleteSetting('shopify_webhook_secret_enc');
        this.deleteSetting('shopify_webhook_secret_prefix');
        this.deleteSetting('shopify_webhook_secret');
      } else if (typeof body.webhookSecret === 'string' && body.webhookSecret.trim().length > 0) {
        const keys = this.resolveEncryptionKeys(request);
        await this.saveEncryptedSetting(
          'shopify_webhook_secret_enc',
          'shopify_webhook_secret_prefix',
          'shopify_webhook_secret',
          body.webhookSecret.trim().slice(0, 200),
          keys,
          'shopify_webhook_secret',
        );
      }
      if (body.shopDomain !== undefined) {
        this.setSetting('shopify_shop_domain', sanitizeCookieDomain(body.shopDomain));
      }
      if (body.cookieDays !== undefined) {
        const parsedDays = Math.round(Number(body.cookieDays));
        if (Number.isFinite(parsedDays) && parsedDays >= 1 && parsedDays <= 365) {
          this.setSetting('cookie_days', String(parsedDays));
        }
      }
      return Response.json({ ok: true, config: this.getShopifyConfig() });
    }

    if (path === '/integrations/shopify/rotate-url' && request.method === 'POST') {
      const oldWebhookToken = this.getSetting('shopify_webhook_token');
      const oldPixelToken = this.getSetting('shopify_pixel_token');
      const newWebhookToken = `shpw_${generateRandomSlug(24)}`;
      const newPixelToken = `shpp_${generateRandomSlug(24)}`;
      this.setSetting('shopify_webhook_token', newWebhookToken);
      this.setSetting('shopify_pixel_token', newPixelToken);
      return Response.json({
        ok: true,
        oldWebhookToken,
        oldPixelToken,
        config: this.getShopifyConfig(),
      });
    }

    if (path === '/integrations/shopify/credentials' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        shopDomain?: string;
        shopName?: string;
        accessToken?: string;
        refreshToken?: string;
        accessTokenExpiresAt?: number;
        refreshTokenExpiresAt?: number;
        clearRefreshToken?: boolean;
        webhookSecret?: string;
        registeredWebhooks?: string[];
        webhookErrors?: string[];
        webPixelId?: string | null;
      };
      const keys = this.resolveEncryptionKeys(request);
      if (body.accessToken) {
        await this.saveEncryptedSetting(
          'shopify_access_token_enc',
          'shopify_access_token_prefix',
          null,
          body.accessToken.trim(),
          keys,
          'shopify_access_token',
        );
      }
      if (body.clearRefreshToken) {
        for (const k of [
          'shopify_refresh_token_enc',
          'shopify_refresh_token_prefix',
          'shopify_access_token_expires_at',
          'shopify_refresh_token_expires_at',
        ]) {
          this.deleteSetting(k);
        }
      } else {
        if (body.refreshToken && body.refreshToken.trim()) {
          await this.saveEncryptedSetting(
            'shopify_refresh_token_enc',
            'shopify_refresh_token_prefix',
            null,
            body.refreshToken.trim(),
            keys,
            'shopify_refresh_token',
          );
        }
        if (typeof body.accessTokenExpiresAt === 'number' && Number.isFinite(body.accessTokenExpiresAt) && body.accessTokenExpiresAt > 0) {
          this.setSetting('shopify_access_token_expires_at', String(Math.round(body.accessTokenExpiresAt)));
        }
        if (typeof body.refreshTokenExpiresAt === 'number' && Number.isFinite(body.refreshTokenExpiresAt) && body.refreshTokenExpiresAt > 0) {
          this.setSetting('shopify_refresh_token_expires_at', String(Math.round(body.refreshTokenExpiresAt)));
        }
      }
      if (body.shopDomain !== undefined) {
        this.setSetting('shopify_shop_domain', sanitizeCookieDomain(body.shopDomain));
      }
      if (body.shopName !== undefined) {
        this.setSetting('shopify_shop_name', sanitizeStr(body.shopName, 160) ?? '');
      }
      if (body.webhookSecret) {
        await this.saveEncryptedSetting(
          'shopify_webhook_secret_enc',
          'shopify_webhook_secret_prefix',
          'shopify_webhook_secret',
          body.webhookSecret.trim().slice(0, 200),
          keys,
          'shopify_webhook_secret',
        );
      }
      if (Array.isArray(body.registeredWebhooks)) {
        this.setSetting('shopify_registered_webhooks_json', JSON.stringify(body.registeredWebhooks.slice(0, 10)));
      }
      if (Array.isArray(body.webhookErrors)) {
        const cleanErrors = body.webhookErrors
          .map((e) => sanitizeStr(e, 300))
          .filter((e): e is string => Boolean(e))
          .slice(0, 10);
        this.setSetting('shopify_webhook_errors_json', JSON.stringify(cleanErrors));
      }
      if (typeof body.webPixelId === 'string') {
        this.setSetting('shopify_web_pixel_id', sanitizeStr(body.webPixelId, 160) ?? '');
      }
      return Response.json({ ok: true, config: this.getShopifyConfig() });
    }

    if (path === '/integrations/shopify/secret-token' && request.method === 'GET') {
      const enc = this.getSetting('shopify_access_token_enc');
      if (!enc) return Response.json({ ok: false, message: 'Shopify access token not connected.' }, { status: 404 });
      const keys = this.resolveEncryptionKeys(request);
      try {
        const accessToken = await this.readEncryptedSetting(
          'shopify_access_token_enc',
          'shopify_access_token_prefix',
          null,
          keys,
          'shopify_access_token',
        );
        let refreshToken = '';
        if (this.getSetting('shopify_refresh_token_enc')) {
          refreshToken = await this.readEncryptedSetting(
            'shopify_refresh_token_enc',
            'shopify_refresh_token_prefix',
            null,
            keys,
            'shopify_refresh_token',
          );
        }
        const accessTokenExpiresAt = Number(this.getSetting('shopify_access_token_expires_at') || '0') || 0;
        const refreshTokenExpiresAt = Number(this.getSetting('shopify_refresh_token_expires_at') || '0') || 0;
        return Response.json({
          ok: true,
          accessToken,
          refreshToken,
          accessTokenExpiresAt,
          refreshTokenExpiresAt,
          shopDomain: this.getSetting('shopify_shop_domain'),
        });
      } catch {
        return Response.json({ ok: false, message: 'Failed to decrypt Shopify access token.' }, { status: 500 });
      }
    }

    if (path === '/integrations/shopify' && request.method === 'DELETE') {
      for (const k of [
        'shopify_access_token_enc',
        'shopify_access_token_prefix',
        'shopify_refresh_token_enc',
        'shopify_refresh_token_prefix',
        'shopify_access_token_expires_at',
        'shopify_refresh_token_expires_at',
        'shopify_shop_domain',
        'shopify_shop_name',
        'shopify_webhook_secret_enc',
        'shopify_webhook_secret_prefix',
        'shopify_webhook_secret',
        'shopify_registered_webhooks_json',
        'shopify_webhook_errors_json',
        'shopify_web_pixel_id',
      ]) {
        this.deleteSetting(k);
      }
      return Response.json({ ok: true, config: this.getShopifyConfig() });
    }

    if (path === '/integrations/shopify/ingest-sync' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        orders?: Array<Record<string, unknown>>;
      };
      const orders = Array.isArray(body.orders) ? body.orders : [];
      let imported = 0;
      let skipped = 0;
      let unattributed = 0;

      for (const order of orders) {
        const hints = extractShopifyAttributionHints(order);
        if (hints.shopifyOrderId) {
          const dup = this.state.storage.sql
            .exec(`SELECT id FROM sales_records WHERE shopify_order_id = ? LIMIT 1`, hints.shopifyOrderId)
            .toArray()[0];
          if (dup) {
            skipped += 1;
            continue;
          }
        }
        const attr = this.resolveAttribution({
          clickId: hints.clickId,
          customerExternalId: hints.customerExternalId,
          email: hints.email,
          promoCodes: hints.promoCodes,
        });
        if (!attr) {
          unattributed += 1;
          continue;
        }
        const { grossCents, taxCents, netCents } = computeShopifyPreTaxCents(order);
        if (netCents <= 0) {
          skipped += 1;
          continue;
        }
        this.recordLeadOrSale({
          eventType: 'sale',
          link: attr.link,
          clickId: attr.clickId || hints.clickId || '',
          customerExternalId: hints.customerExternalId,
          email: hints.email,
          name: hints.name,
          attributionSource: attr.attributionSource,
          promoCode: attr.matchedPromoCode || hints.promoCodes[0] || null,
          eventName: 'Shopify Order (Sync)',
          grossCents,
          taxCents,
          netCents,
          currency: hints.currency,
          paymentProcessor: 'shopify',
          shopifyOrderId: hints.shopifyOrderId,
          referer: 'shopify.com',
          metadata: { ...hints.metadata, synced: 'true' },
        });
        this.state.storage.sql.exec(
          `INSERT OR IGNORE INTO stripe_events (id, event_type, status, summary, processed_at) VALUES (?, 'shopify.sync.order', 'processed', ?, ?)`,
          `sync_shp_${hints.shopifyOrderId || generateRandomSlug(8)}`,
          `Synced Shopify order #${hints.shopifyOrderId} $${(netCents / 100).toFixed(2)} pre-tax on /r/${attr.link.key}`,
          new Date().toISOString(),
        );
        imported += 1;
      }

      return Response.json({ ok: true, imported, skipped, unattributed });
    }

    if (path === '/pixel/site' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      return Response.json(this.recordDirectVisit(request, body));
    }

    if (path === '/pixel/shopify' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const eventType = sanitizeStr(body.eventType, 40) ?? 'page_viewed';
      if (eventType === 'page_viewed') {
        const rawClick = sanitizeStr(body.clickId, 80) ?? '';
        const shouldRecordDirect =
          body.isDirect === true ||
          !rawClick ||
          rawClick.startsWith('dir_') ||
          !this.state.storage.sql
            .exec(`SELECT 1 FROM events WHERE click_id = ? LIMIT 1`, rawClick)
            .toArray()[0];
        if (shouldRecordDirect) {
          const directRes = this.recordDirectVisit(request, body);
          if (directRes.recorded || directRes.deduplicated) {
            return Response.json({ ...directRes, eventType });
          }
        }
        return Response.json({ ok: true, handled: true, recorded: false, eventType });
      }

      const hints = extractShopifyAttributionHints(body);
      const attr = this.resolveAttribution({
        clickId: hints.clickId,
        customerExternalId: hints.customerExternalId,
        email: hints.email,
        promoCodes: hints.promoCodes,
      });

      if (!attr) {
        return Response.json({ ok: true, handled: false, attributed: false, eventType });
      }

      const pixelEdge = readEdgeGeo(request);
      const pixelRawUa = request.headers.get('User-Agent');
      const pixelUa = pixelRawUa ? parseUserAgent(pixelRawUa) : null;
      const pixelHasClientUa = Boolean(
        pixelUa &&
          ((pixelUa.browser !== 'CLI' && pixelUa.browser !== 'Other') ||
            pixelUa.os !== 'Other' ||
            pixelEdge.deviceOverride ||
            pixelEdge.osOverride),
      );
      const pixelFallbackGeo = {
        country: pixelEdge.country || undefined,
        region: pixelEdge.region || undefined,
        city: pixelEdge.city || undefined,
        continent: pixelEdge.continent || undefined,
        device: pixelHasClientUa ? (pixelEdge.deviceOverride ?? pixelUa!.device) : undefined,
        browser: pixelHasClientUa ? pixelUa!.browser : undefined,
        os: pixelHasClientUa ? (pixelEdge.osOverride ?? pixelUa!.os) : undefined,
        colo: pixelEdge.colo || undefined,
      };

      if (eventType === 'checkout_started') {
        const custExt = hints.customerExternalId ?? (hints.checkoutToken ? `chk_${hints.checkoutToken.slice(0, 24)}` : null);
        const rec = this.recordLeadOrSale({
          eventType: 'lead',
          link: attr.link,
          clickId: attr.clickId || hints.clickId || '',
          customerExternalId: custExt,
          email: hints.email,
          name: hints.name,
          attributionSource: attr.attributionSource === 'click_cookie' ? 'shopify_pixel' : attr.attributionSource,
          promoCode: attr.matchedPromoCode,
          eventName: 'Shopify Checkout Started',
          grossCents: 0,
          taxCents: 0,
          netCents: 0,
          paymentProcessor: 'shopify',
          referer: 'shopify.com',
          metadata: { checkoutToken: hints.checkoutToken },
          ...pixelFallbackGeo,
        });
        return Response.json({ ok: true, handled: true, eventType: 'lead', slug: attr.link.key, eventId: rec.eventId });
      }

      if (eventType === 'checkout_completed') {
        const orderId = (typeof body.orderId === 'number' ? String(body.orderId) : sanitizeStr(body.orderId, 120)) || hints.shopifyOrderId || hints.checkoutToken;
        if (orderId) {
          const dup = this.state.storage.sql
            .exec(`SELECT id FROM sales_records WHERE shopify_order_id = ? LIMIT 1`, orderId)
            .toArray()[0];
          if (dup) {
            return Response.json({ ok: true, handled: true, deduplicated: true, saleRecordId: String(dup.id) });
          }
        }

        const taxCents = parseMoneyToCents(body.totalTaxAmount);
        const subtotalCents = parseMoneyToCents(body.subtotalAmount);
        const totalCents = parseMoneyToCents(body.totalAmount);
        const netCents = subtotalCents > 0 ? subtotalCents : Math.max(0, totalCents - taxCents);
        const grossCents = totalCents > 0 ? totalCents : netCents + taxCents;

        const rec = this.recordLeadOrSale({
          eventType: 'sale',
          link: attr.link,
          clickId: attr.clickId || hints.clickId || '',
          customerExternalId: hints.customerExternalId,
          email: hints.email,
          name: hints.name,
          attributionSource: attr.attributionSource === 'click_cookie' ? 'shopify_pixel' : attr.attributionSource,
          promoCode: attr.matchedPromoCode || hints.promoCodes[0] || null,
          eventName: 'Shopify Checkout Completed',
          grossCents,
          taxCents,
          netCents,
          currency: hints.currency,
          paymentProcessor: 'shopify',
          shopifyOrderId: orderId,
          referer: 'shopify.com',
          metadata: { ...hints.metadata, via: 'shopify_web_pixel', orderId },
          ...pixelFallbackGeo,
        });

        const logId = `shp_px_${generateRandomSlug(10)}`;
        this.state.storage.sql.exec(
          `INSERT INTO stripe_events (id, event_type, status, summary, processed_at) VALUES (?, 'shopify.checkout_completed', 'processed', ?, ?)`,
          logId,
          `Pixel checkout $${(netCents / 100).toFixed(2)} pre-tax on /r/${attr.link.key} (Order ${orderId || 'pixel'})`,
          new Date().toISOString(),
        );

        return Response.json({
          ok: true,
          handled: true,
          eventType: 'sale',
          slug: attr.link.key,
          netCents,
          taxCents,
          saleRecordId: rec.saleRecordId,
        });
      }

      return Response.json({ ok: true, handled: false, eventType });
    }

    if (path === '/webhooks/shopify' && request.method === 'POST') {
      const keys = this.resolveEncryptionKeys(request);
      let storedSecret = '';
      try {
        storedSecret = await this.readEncryptedSetting(
          'shopify_webhook_secret_enc',
          'shopify_webhook_secret_prefix',
          'shopify_webhook_secret',
          keys,
          'shopify_webhook_secret',
        );
      } catch {
        return Response.json(
          { ok: false, code: 'SHOPIFY_SECRET_DECRYPT_FAILED', message: 'Failed to decrypt Shopify signing secret.' },
          { status: 500 },
        );
      }
      const envSecret = sanitizeStr(this.env.SHOPIFY_WEBHOOK_SECRET, 200) ?? '';
      const secret = storedSecret || envSecret;
      if (!secret) {
        return Response.json(
          { ok: false, code: 'SHOPIFY_SECRET_NOT_CONFIGURED', message: 'Shopify webhook secret not configured.' },
          { status: 503 },
        );
      }

      const rawBody = await request.text();
      const hmacHeader = request.headers.get('X-Shopify-Hmac-Sha256');
      const verified = await verifyShopifyHmac(rawBody, hmacHeader, secret);
      if (!verified.ok) {
        return Response.json(
          { ok: false, code: 'INVALID_SHOPIFY_SIGNATURE', message: verified.reason || 'Invalid Shopify HMAC.' },
          { status: 401 },
        );
      }

      let obj: Record<string, unknown>;
      try {
        obj = JSON.parse(rawBody) as Record<string, unknown>;
      } catch {
        return Response.json({ ok: false, code: 'INVALID_JSON', message: 'Malformed Shopify webhook JSON.' }, { status: 400 });
      }

      const topic = sanitizeStr(request.headers.get('X-Shopify-Topic'), 80)?.toLowerCase() || 'orders/paid';
      const rawObjId = typeof obj.id === 'number' ? String(obj.id) : sanitizeStr(obj.id, 80);
      const webhookId = sanitizeStr(request.headers.get('X-Shopify-Webhook-Id'), 120)
        || `shp_${topic.replace(/[^a-z0-9]/g, '_')}_${rawObjId ?? generateRandomSlug(8)}`;

      const existingLog = this.state.storage.sql
        .exec(`SELECT id FROM stripe_events WHERE id = ?`, webhookId)
        .toArray();
      if (existingLog.length > 0) {
        return Response.json({ ok: true, duplicate: true, webhookId, topic });
      }

      const logShopifyEvent = (status: string, summary: string) => {
        this.state.storage.sql.exec(
          `INSERT INTO stripe_events (id, event_type, status, summary, processed_at) VALUES (?, ?, ?, ?, ?)`,
          webhookId,
          `shopify.${topic}`,
          status,
          summary.slice(0, 300),
          new Date().toISOString(),
        );
      };

      if (topic === 'orders/paid' || topic === 'orders/create') {
        const finStatus = sanitizeStr(obj.financial_status, 40)?.toLowerCase() ?? 'paid';
        if (topic === 'orders/create' && finStatus === 'voided') {
          logShopifyEvent('ignored', `Order ${String(obj.id ?? '')} voided on creation.`);
          return Response.json({ ok: true, handled: false, topic });
        }

        const hints = extractShopifyAttributionHints(obj);
        if (hints.shopifyOrderId) {
          const dupSale = this.state.storage.sql
            .exec(`SELECT id FROM sales_records WHERE shopify_order_id = ? LIMIT 1`, hints.shopifyOrderId)
            .toArray()[0];
          if (dupSale) {
            logShopifyEvent('deduplicated', `Order #${hints.shopifyOrderId} already attributed (Web Pixel / prior webhook).`);
            return Response.json({ ok: true, handled: true, deduplicated: true, saleRecordId: String(dupSale.id) });
          }
        }

        const attr = this.resolveAttribution({
          clickId: hints.clickId,
          customerExternalId: hints.customerExternalId,
          email: hints.email,
          promoCodes: hints.promoCodes,
        });

        if (!attr) {
          logShopifyEvent('ignored', `Shopify order #${hints.shopifyOrderId || 'unknown'} without cookie, customer match, or discount code.`);
          return Response.json({ ok: true, handled: false, attributed: false, topic });
        }

        const { grossCents, taxCents, netCents } = computeShopifyPreTaxCents(obj);
        const rec = this.recordLeadOrSale({
          eventType: 'sale',
          link: attr.link,
          clickId: attr.clickId || hints.clickId || '',
          customerExternalId: hints.customerExternalId,
          email: hints.email,
          name: hints.name,
          attributionSource: attr.attributionSource,
          promoCode: attr.matchedPromoCode || hints.promoCodes[0] || null,
          eventName: topic === 'orders/paid' ? 'Shopify Order Paid' : 'Shopify Order Created',
          grossCents,
          taxCents,
          netCents,
          currency: hints.currency,
          paymentProcessor: 'shopify',
          shopifyOrderId: hints.shopifyOrderId,
          referer: 'shopify.com',
          metadata: hints.metadata,
        });

        logShopifyEvent('processed', `Shopify Order #${hints.shopifyOrderId || 'n/a'} $${(netCents / 100).toFixed(2)} pre-tax on /r/${attr.link.key}`);
        return Response.json({
          ok: true,
          handled: true,
          eventType: 'sale',
          slug: attr.link.key,
          netCents,
          taxCents,
          attributionSource: attr.attributionSource,
          saleRecordId: rec.saleRecordId,
        });
      }

      if (topic === 'refunds/create') {
        const orderId = (typeof obj.order_id === 'number' ? String(obj.order_id) : sanitizeStr(obj.order_id, 120)) ?? '';
        const saleRow = orderId
          ? this.state.storage.sql
              .exec(`SELECT * FROM sales_records WHERE shopify_order_id = ? LIMIT 1`, orderId)
              .toArray()[0]
          : undefined;

        if (!saleRow) {
          logShopifyEvent('ignored', `Shopify refund for unattributed order #${orderId || 'unknown'}`);
          return Response.json({ ok: true, handled: false, topic });
        }

        const netCents = Number(saleRow.net_amount_cents) || 0;
        const grossCents = Number(saleRow.gross_amount_cents) || netCents;
        const prevRefunded = Number(saleRow.refunded_cents) || 0;
        const deltaRefund = computeShopifyRefundCents(obj, netCents, grossCents);
        const nextRefundedCents = Math.min(netCents, prevRefunded + deltaRefund);
        const nextEffectiveCents = Math.max(0, netCents - nextRefundedCents);
        const nextStatus: SaleStatus = nextEffectiveCents === 0 ? 'refunded' : 'partial_refund';
        const now = new Date().toISOString();

        this.state.storage.sql.exec(
          `UPDATE sales_records SET refunded_cents = ?, effective_cents = ?, status = ?, updated_at = ? WHERE id = ?`,
          nextRefundedCents,
          nextEffectiveCents,
          nextStatus,
          now,
          String(saleRow.id),
        );
        this.state.storage.sql.exec(
          `UPDATE events SET sale_status = ?, sale_amount_cents = ? WHERE id = ?`,
          nextStatus,
          nextEffectiveCents,
          String(saleRow.event_id),
        );
        this.recalculateLinkConversionTotals(String(saleRow.link_id));
        this.reconcilePartnerCommissionForSale(
          String(saleRow.id),
          nextStatus,
          nextEffectiveCents,
          netCents,
        );
        logShopifyEvent('processed', `Shopify Order #${orderId} ${nextStatus}: effective $${(nextEffectiveCents / 100).toFixed(2)}`);
        return Response.json({
          ok: true,
          handled: true,
          status: nextStatus,
          effectiveCents: nextEffectiveCents,
          refundedCents: nextRefundedCents,
        });
      }

      logShopifyEvent('ignored', `Unhandled Shopify webhook topic ${topic}`);
      return Response.json({ ok: true, handled: false, topic });
    }

    // ─── EVENTS FEED FOR DUCKDB-WASM & FALLBACK SUMMARY ───────────────────────
    if (path === '/events' && request.method === 'GET') {
      const limit = Math.max(1, Math.min(5000, Number(url.searchParams.get('limit')) || 3000));
      const rows = this.state.storage.sql
        .exec(`SELECT * FROM events ORDER BY timestamp DESC LIMIT ?`, limit)
        .toArray();
      const events: AnalyticsEventRecord[] = rows.map((r) => ({
        id: String(r.id),
        eventType: String(r.event_type) as AnalyticsEventRecord['eventType'],
        linkId: String(r.link_id),
        slug: String(r.slug),
        url: String(r.url),
        timestamp: String(r.timestamp),
        country: String(r.country),
        region: String(r.region),
        city: String(r.city),
        continent: String(r.continent),
        device: String(r.device),
        browser: String(r.browser),
        os: String(r.os),
        referer: String(r.referer),
        refererUrl: String(r.referer_url),
        qr: Number(r.qr) || 0,
        utmSource: String(r.utm_source),
        utmMedium: String(r.utm_medium),
        utmCampaign: String(r.utm_campaign),
        utmContent: r.utm_content ? String(r.utm_content) : undefined,
        utmTerm: r.utm_term ? String(r.utm_term) : undefined,
        attributionSource: r.attribution_source ? String(r.attribution_source) : undefined,
        adPlatform: r.ad_platform ? String(r.ad_platform) : undefined,
        clickTokenType: r.click_token_type ? String(r.click_token_type) : undefined,
        landingPath: r.landing_path ? String(r.landing_path) : undefined,
        referrerHost: r.referrer_host ? String(r.referrer_host) : undefined,
        colo: String(r.colo),
        latencyMs: Number(r.latency_ms) || 1,
        routeReason: String(r.route_reason),
        customerId: String(r.customer_id),
        eventName: String(r.event_name),
        saleAmountCents: Number(r.sale_amount_cents) || 0,
        clickId: r.click_id ? String(r.click_id) : undefined,
        invoiceId: r.invoice_id ? String(r.invoice_id) : undefined,
        paymentProcessor: r.payment_processor ? String(r.payment_processor) : undefined,
        saleStatus: (r.sale_status ? String(r.sale_status) : '') as SaleStatus,
        currency: r.currency ? String(r.currency) : undefined,
        taxCents: Number(r.tax_cents) || 0,
      }));
      return Response.json({ ok: true, count: events.length, events });
    }

    // ─── ZERO-PII SALES FEED FOR ANALYTICS / DUCKDB-WASM ──────────────────────
    if (path === '/sales' && request.method === 'GET') {
      const limit = Math.max(1, Math.min(5000, Number(url.searchParams.get('limit')) || 2000));
      const rows = this.state.storage.sql
        .exec(
          `SELECT id, event_id, link_id, slug, customer_id, click_id, invoice_id,
                  payment_processor, shopify_order_id, currency, gross_amount_cents,
                  tax_cents, net_amount_cents, refunded_cents, effective_cents,
                  status, attribution_source, ad_platform, created_at, updated_at
           FROM sales_records ORDER BY created_at DESC LIMIT ?`,
          limit,
        )
        .toArray();
      const fnv1aHex = (input: string): string => {
        let h = 0x811c9dc5;
        for (let i = 0; i < input.length; i += 1) {
          h ^= input.charCodeAt(i);
          h = Math.imul(h, 0x01000193);
        }
        return (h >>> 0).toString(16).padStart(8, '0');
      };
      const toBuyerKey = (raw: unknown): string => {
        const str = typeof raw === 'string' ? raw.trim() : '';
        if (!str) return '';
        if (str.includes('@')) return `buyer_${fnv1aHex(str.toLowerCase())}`;
        return str;
      };
      // Compute lifetime buyer purchase sequence chronologically across kept orders.
      const lostStatuses = new Set(['refunded', 'disputed', 'dispute_lost']);
      const allChronRows = this.state.storage.sql
        .exec(`SELECT id, customer_id, status FROM sales_records ORDER BY created_at ASC, id ASC`)
        .toArray();
      const buyerCounts = new Map<string, number>();
      const orderNumberById = new Map<string, number>();
      for (const cr of allChronRows) {
        const sid = String(cr.id);
        const bk = toBuyerKey(cr.customer_id);
        const st = String(cr.status ?? '');
        if (!bk || lostStatuses.has(st)) {
          orderNumberById.set(sid, 1);
          continue;
        }
        const nextNum = (buyerCounts.get(bk) ?? 0) + 1;
        buyerCounts.set(bk, nextNum);
        orderNumberById.set(sid, nextNum);
      }
      const sales: AnalyticsSaleRecord[] = rows.map((r) => {
        const sid = String(r.id);
        const orderNum = orderNumberById.get(sid) ?? 1;
        return {
          id: sid,
          eventId: String(r.event_id),
          linkId: String(r.link_id),
          slug: String(r.slug),
          buyerKey: toBuyerKey(r.customer_id),
          clickId: String(r.click_id ?? ''),
          invoiceId: String(r.invoice_id ?? ''),
          paymentProcessor: String(r.payment_processor ?? 'stripe'),
          shopifyOrderId: String(r.shopify_order_id ?? ''),
          currency: String(r.currency ?? 'usd'),
          grossAmountCents: Number(r.gross_amount_cents) || 0,
          taxCents: Number(r.tax_cents) || 0,
          netAmountCents: Number(r.net_amount_cents) || 0,
          refundedCents: Number(r.refunded_cents) || 0,
          effectiveCents: Number(r.effective_cents) || 0,
          status: String(r.status) as SaleStatus,
          attributionSource: String(r.attribution_source ?? ''),
          adPlatform: r.ad_platform ? String(r.ad_platform) : undefined,
          buyerOrderNumber: orderNum,
          isRepeatBuyer: orderNum >= 2,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        };
      });
      return Response.json({ ok: true, count: sales.length, sales });
    }

    // ─── SAVED VIEWS (AGENCIES & REPEAT CHECKS) ───────────────────────────────
    if (path === '/saved-views' && request.method === 'GET') {
      const rows = this.state.storage.sql
        .exec(`SELECT id, name, filters_json, created_at, updated_at FROM saved_views ORDER BY created_at DESC LIMIT 50`)
        .toArray();
      const views: SavedViewRecord[] = rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        filters: parseJsonSafe<Record<string, string>>(String(r.filters_json ?? '{}'), {}),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));
      return Response.json({ ok: true, views });
    }

    if (path === '/saved-views' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { name?: unknown; filters?: unknown };
      const name = sanitizeStr(body.name, 60);
      if (!name) return Response.json({ ok: false, message: 'Enter a name for this saved view.' }, { status: 400 });
      const allowedFilterKeys = new Set([
        'interval', 'slug', 'url', 'country', 'region', 'city', 'continent',
        'device', 'browser', 'os', 'referer', 'utmSource', 'utmMedium',
        'utmCampaign', 'colo', 'qr', 'folderId', 'tagId',
      ]);
      const cleanFilters: Record<string, string> = {};
      if (body.filters && typeof body.filters === 'object' && !Array.isArray(body.filters)) {
        for (const [k, v] of Object.entries(body.filters as Record<string, unknown>)) {
          if (allowedFilterKeys.has(k) && typeof v === 'string' && v.trim()) {
            cleanFilters[k] = v.trim().slice(0, 180);
          }
        }
      }
      const id = `svw_${generateRandomSlug(8)}`;
      const now = new Date().toISOString();
      this.state.storage.sql.exec(
        `INSERT INTO saved_views (id, name, filters_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
        id,
        name,
        JSON.stringify(cleanFilters),
        now,
        now,
      );
      return Response.json(
        { ok: true, view: { id, name, filters: cleanFilters, createdAt: now, updatedAt: now } satisfies SavedViewRecord },
        { status: 201 },
      );
    }

    if (path.startsWith('/saved-views/') && request.method === 'DELETE') {
      const id = path.slice('/saved-views/'.length);
      this.state.storage.sql.exec(`DELETE FROM saved_views WHERE id = ?`, id);
      return Response.json({ ok: true });
    }

    // ─── MONDAY MORNING WEEKLY DIGEST ─────────────────────────────────────────
    const buildDigestState = (): { enabled: boolean; email: string; lastSentWeek: string; preview: DigestPreview } => {
      const enabled = this.getSetting('digest_enabled') === '1';
      const email = this.getSetting('digest_email');
      const lastSentWeek = this.getSetting('digest_last_sent_week');
      const cutoffIso = new Date(Date.now() - 14 * 86_400_000).toISOString();
      const rows = this.state.storage.sql
        .exec(
          `SELECT event_type, slug, timestamp, device, sale_status, sale_amount_cents
           FROM events WHERE timestamp >= ? ORDER BY timestamp DESC LIMIT 5000`,
          cutoffIso,
        )
        .toArray();
      const digestEvents: DigestEventRow[] = rows.map((r) => ({
        eventType: String(r.event_type ?? ''),
        slug: String(r.slug ?? ''),
        timestamp: String(r.timestamp ?? ''),
        device: String(r.device ?? ''),
        saleStatus: String(r.sale_status ?? ''),
        saleAmountCents: Number(r.sale_amount_cents) || 0,
      }));
      return { enabled, email, lastSentWeek, preview: computeDigestPreview(digestEvents) };
    };

    if (path === '/digest/settings' && request.method === 'GET') {
      return Response.json({ ok: true, ...buildDigestState() });
    }

    if (path === '/digest/settings' && request.method === 'PUT') {
      const body = (await request.json().catch(() => ({}))) as { enabled?: unknown; email?: unknown };
      const enabled = Boolean(body.enabled);
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
      if (enabled && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return Response.json({ ok: false, message: 'Enter a valid email address for the weekly summary.' }, { status: 400 });
      }
      this.setSetting('digest_enabled', enabled ? '1' : '0');
      if (email) this.setSetting('digest_email', email);
      return Response.json({ ok: true, ...buildDigestState() });
    }

    if (path === '/digest/preview' && request.method === 'POST') {
      return Response.json({ ok: true, ...buildDigestState() });
    }

    if (path === '/digest/mark-sent' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { week?: string };
      if (typeof body.week === 'string' && body.week.trim()) {
        this.setSetting('digest_last_sent_week', body.week.trim().slice(0, 16));
      }
      return Response.json({ ok: true });
    }

    if (path === '/analytics/summary' && request.method === 'GET') {
      const row = this.state.storage.sql
        .exec(
          `SELECT
             SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) AS clicks,
             SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END) AS leads,
             SUM(CASE WHEN event_type = 'sale' AND sale_status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END) AS sales,
             SUM(sale_amount_cents) AS sale_amount_cents
           FROM events`,
        )
        .toArray()[0];
      return Response.json({
        ok: true,
        clicks: Number(row?.clicks) || 0,
        leads: Number(row?.leads) || 0,
        sales: Number(row?.sales) || 0,
        saleAmountCents: Number(row?.sale_amount_cents) || 0,
      });
    }

    if (path === '/seed' && request.method === 'POST') {
      const domain = sanitizeStr(url.searchParams.get('domain'), 120) ?? 'brel.cc';
      const seeded = await seedWorkspaceDatabase(this.state.storage.sql, domain);
      return Response.json({ ok: true, ...seeded });
    }

    if (path === '/reset' && request.method === 'POST') {
      this.state.storage.sql.exec('DELETE FROM events');
      this.state.storage.sql.exec('DELETE FROM sales_records');
      this.state.storage.sql.exec('DELETE FROM customers');
      this.state.storage.sql.exec('DELETE FROM stripe_events');
      this.state.storage.sql.exec('DELETE FROM link_tags');
      this.state.storage.sql.exec('DELETE FROM links');
      this.state.storage.sql.exec('DELETE FROM tags');
      this.state.storage.sql.exec('DELETE FROM folders');
      this.state.storage.sql.exec('DELETE FROM utm_templates');
      this.state.storage.sql.exec('DELETE FROM partner_commissions');
      this.state.storage.sql.exec('DELETE FROM hijack_flags');
      this.state.storage.sql.exec('DELETE FROM payout_batches');
      this.state.storage.sql.exec('DELETE FROM partners');
      this.state.storage.sql.exec('DELETE FROM ad_conversion_logs');
      this.state.storage.sql.exec('DELETE FROM ad_spend_entries');
      return Response.json({ ok: true });
    }

    // ─── AGENT KEYS FOR MCP ACCESS ────────────────────────────────────────────
    if (path === '/agent-keys' && request.method === 'GET') {
      const rows = this.state.storage.sql
        .exec(`SELECT id, name, prefix, created_at, last_used_at FROM agent_keys ORDER BY created_at DESC`)
        .toArray();
      const keys: AgentKeyRecord[] = rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        prefix: String(r.prefix),
        createdAt: String(r.created_at),
        lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
      }));
      return Response.json({ ok: true, keys });
    }

    if (path === '/agent-keys' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const name = sanitizeStr(body.name, 60) ?? 'AI Agent';
      const ws = (sanitizeStr(url.searchParams.get('workspace'), 32) ?? 'personal').replace(/[^a-z0-9-]/gi, '-');
      const token = `lt_${ws}_${generateRandomSlug(28)}`;
      const prefix = `${token.slice(0, 14)}…${token.slice(-4)}`;
      const tokenHash = await sha256Hex(token);
      const id = `key_${generateRandomSlug(10)}`;
      const now = new Date().toISOString();

      this.state.storage.sql.exec(
        `INSERT INTO agent_keys (id, name, prefix, token_hash, created_at, last_used_at) VALUES (?, ?, ?, ?, ?, NULL)`,
        id,
        name,
        prefix,
        tokenHash,
        now,
      );

      const key: AgentKeyRecord = { id, name, prefix, createdAt: now, lastUsedAt: null };
      return Response.json({ ok: true, key, token }, { status: 201 });
    }

    if (path.startsWith('/agent-keys/') && path !== '/agent-keys/verify' && request.method === 'DELETE') {
      const id = path.slice('/agent-keys/'.length);
      this.state.storage.sql.exec(`DELETE FROM agent_keys WHERE id = ?`, id);
      return Response.json({ ok: true });
    }

    if (path === '/agent-keys/verify' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
      if (!rawToken) {
        return Response.json({ ok: false, message: 'Missing token.' }, { status: 401 });
      }
      const tokenHash = await sha256Hex(rawToken);
      const rows = this.state.storage.sql
        .exec(`SELECT id, name, token_hash FROM agent_keys`)
        .toArray();
      const matched = rows.find((r) => timingSafeEqualHex(String(r.token_hash), tokenHash));
      if (!matched) {
        return Response.json({ ok: false, message: 'Invalid or revoked agent key.' }, { status: 401 });
      }
      const keyId = String(matched.id);
      const now = new Date().toISOString();
      this.state.storage.sql.exec(`UPDATE agent_keys SET last_used_at = ? WHERE id = ?`, now, keyId);
      return Response.json({ ok: true, keyId, name: String(matched.name) });
    }

    // ─── AGENT ACTIVITY LEDGER & 1-CLICK UNDO ──────────────────────────────────
    if (path === '/agent-activity' && request.method === 'GET') {
      const rows = this.state.storage.sql
        .exec(
          `SELECT id, actor, action, link_id, slug, summary, previous_json, next_json, undone, created_at
           FROM agent_activity
           ORDER BY created_at DESC
           LIMIT 30`,
        )
        .toArray();
      const activities: AgentActivityRecord[] = rows.map((r) => ({
        id: String(r.id),
        actor: String(r.actor),
        action: String(r.action) as AgentActivityRecord['action'],
        linkId: String(r.link_id),
        slug: String(r.slug),
        summary: String(r.summary),
        previousJson: r.previous_json ? String(r.previous_json) : null,
        nextJson: r.next_json ? String(r.next_json) : null,
        undone: Number(r.undone) === 1,
        createdAt: String(r.created_at),
      }));
      return Response.json({ ok: true, activities });
    }

    if (path === '/agent-activity' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const id = `act_${generateRandomSlug(10)}`;
      const now = new Date().toISOString();
      const actor = typeof body.actor === 'string' && body.actor.trim() ? body.actor.trim() : 'AI Agent';
      const action =
        body.action === 'update_link' || body.action === 'delete_link' ? body.action : 'create_link';
      const linkId = typeof body.linkId === 'string' ? body.linkId : '';
      const slug = typeof body.slug === 'string' ? body.slug : '';
      const summary = typeof body.summary === 'string' ? body.summary : `${action} /r/${slug}`;
      const previousJson = typeof body.previousJson === 'string' ? body.previousJson : null;
      const nextJson = typeof body.nextJson === 'string' ? body.nextJson : null;

      this.state.storage.sql.exec(
        `INSERT INTO agent_activity (id, actor, action, link_id, slug, summary, previous_json, next_json, undone, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        id,
        actor,
        action,
        linkId,
        slug,
        summary,
        previousJson,
        nextJson,
        now,
      );

      const activity: AgentActivityRecord = {
        id,
        actor,
        action,
        linkId,
        slug,
        summary,
        previousJson,
        nextJson,
        undone: false,
        createdAt: now,
      };
      return Response.json({ ok: true, activity }, { status: 201 });
    }

    if (path.startsWith('/agent-activity/') && path.endsWith('/undo') && request.method === 'POST') {
      const id = decodeURIComponent(path.slice('/agent-activity/'.length, -'/undo'.length));
      const row = this.state.storage.sql
        .exec(
          `SELECT id, actor, action, link_id, slug, summary, previous_json, next_json, undone, created_at
           FROM agent_activity WHERE id = ?`,
          id,
        )
        .toArray()[0];
      if (!row) {
        return Response.json({ ok: false, message: 'Activity entry not found.' }, { status: 404 });
      }
      const action = String(row.action) as AgentActivityRecord['action'];
      const currentlyUndone = Number(row.undone) === 1;
      const nextUndone = !currentlyUndone;
      const prevLink = row.previous_json ? parseJsonSafe<ShortLinkRecord | null>(String(row.previous_json), null) : null;
      const nextLink = row.next_json ? parseJsonSafe<ShortLinkRecord | null>(String(row.next_json), null) : null;
      const linkId = String(row.link_id);
      const slug = String(row.slug);
      let slugAction: 'claim' | 'release' | 'none' = 'none';

      const insertLinkSnapshot = (snap: ShortLinkRecord) => {
        const now = new Date().toISOString();
        this.state.storage.sql.exec(
          `INSERT OR REPLACE INTO links (
            id, domain, key, url, title, description, image, proxy, rewrite, do_index, archived,
            track_conversion, password_hash, expires_at, expired_url, ios, android, geo_json,
            test_variants_json, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
            promo_code, comments, folder_id, clicks, leads, sales, sale_amount_cents, last_clicked, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          snap.id,
          snap.domain || 'brel.cc',
          snap.key,
          snap.url,
          snap.title ?? null,
          snap.description ?? null,
          snap.image ?? null,
          snap.proxy ? 1 : 0,
          snap.rewrite ? 1 : 0,
          snap.doIndex ? 1 : 0,
          snap.archived ? 1 : 0,
          snap.trackConversion ? 1 : 0,
          snap.expiresAt ?? null,
          snap.expiredUrl ?? null,
          snap.ios ?? null,
          snap.android ?? null,
          JSON.stringify(snap.geo ?? {}),
          JSON.stringify(snap.testVariants ?? []),
          snap.utmSource ?? null,
          snap.utmMedium ?? null,
          snap.utmCampaign ?? null,
          snap.utmTerm ?? null,
          snap.utmContent ?? null,
          snap.promoCode ?? null,
          snap.comments ?? null,
          snap.folderId ?? null,
          Number(snap.clicks) || 0,
          Number(snap.leads) || 0,
          Number(snap.sales) || 0,
          Number(snap.saleAmountCents) || 0,
          snap.lastClicked ?? null,
          snap.createdAt || now,
          now,
        );
      };

      if (action === 'create_link') {
        if (nextUndone) {
          this.state.storage.sql.exec(`DELETE FROM links WHERE id = ? OR key = ?`, linkId, slug);
          slugAction = 'release';
        } else if (nextLink) {
          insertLinkSnapshot(nextLink);
          slugAction = 'claim';
        }
      } else if (action === 'delete_link') {
        if (nextUndone && prevLink) {
          insertLinkSnapshot(prevLink);
          slugAction = 'claim';
        } else {
          this.state.storage.sql.exec(`DELETE FROM links WHERE id = ? OR key = ?`, linkId, slug);
          slugAction = 'release';
        }
      } else if (action === 'update_link') {
        const snap = nextUndone ? prevLink : nextLink;
        if (snap) {
          this.state.storage.sql.exec(
            `UPDATE links SET url = ?, title = ?, archived = ?, promo_code = ?, track_conversion = ?, comments = ?, updated_at = ?
             WHERE id = ? OR key = ?`,
            snap.url,
            snap.title ?? null,
            snap.archived ? 1 : 0,
            snap.promoCode ?? null,
            snap.trackConversion ? 1 : 0,
            snap.comments ?? null,
            new Date().toISOString(),
            linkId,
            slug,
          );
        }
      }

      this.state.storage.sql.exec(
        `UPDATE agent_activity SET undone = ? WHERE id = ?`,
        nextUndone ? 1 : 0,
        id,
      );

      const activity: AgentActivityRecord = {
        id,
        actor: String(row.actor),
        action,
        linkId,
        slug,
        summary: String(row.summary),
        previousJson: row.previous_json ? String(row.previous_json) : null,
        nextJson: row.next_json ? String(row.next_json) : null,
        undone: nextUndone,
        createdAt: String(row.created_at),
      };
      return Response.json({ ok: true, activity, linkId, slug, slugAction });
    }

    // ─── CONSUMER / MCP ENGAGEMENT SUMMARY ────────────────────────────────────
    if (path === '/engagement/summary' && request.method === 'GET') {
      const interval = url.searchParams.get('interval') ?? '30d';
      const slug = normalizeSlug(url.searchParams.get('slug'));
      const msMap: Record<string, number> = {
        '1h': 3600_000,
        '24h': 86400_000,
        '7d': 7 * 86400_000,
        '30d': 30 * 86400_000,
        '90d': 90 * 86400_000,
      };
      const sinceIso = msMap[interval] ? new Date(Date.now() - msMap[interval]).toISOString() : '';

      const whereParts: string[] = [];
      const args: SqlStorageValue[] = [];
      if (sinceIso) {
        whereParts.push(`timestamp >= ?`);
        args.push(sinceIso);
      }
      if (slug) {
        whereParts.push(`slug = ?`);
        args.push(slug);
      }
      const whereSql = whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
      const clickWhereSql = whereParts.length > 0 ? `${whereSql} AND event_type = 'click'` : `WHERE event_type = 'click'`;

      const tot = this.state.storage.sql
        .exec(
          `SELECT
            COALESCE(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END), 0) AS clicks,
            COALESCE(SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END), 0) AS leads,
            COALESCE(SUM(CASE WHEN event_type = 'sale' AND sale_status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS sales,
            COALESCE(SUM(sale_amount_cents), 0) AS sale_amount_cents,
            COALESCE(SUM(CASE WHEN event_type = 'click' AND qr = 1 THEN 1 ELSE 0 END), 0) AS qr_scans,
            COALESCE(SUM(CASE WHEN event_type = 'click' AND (LOWER(browser) LIKE '%safari%' OR LOWER(os) = 'ios') THEN 1 ELSE 0 END), 0) AS safari_clicks
          FROM events ${whereSql}`,
          ...args,
        )
        .toArray()[0];

      const topLinksRows = this.state.storage.sql
        .exec(
          `SELECT
            slug,
            COALESCE(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END), 0) AS clicks,
            COALESCE(SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END), 0) AS leads,
            COALESCE(SUM(CASE WHEN event_type = 'sale' AND sale_status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS sales,
            COALESCE(SUM(sale_amount_cents), 0) AS sale_amount_cents
          FROM events ${whereSql}
          GROUP BY slug
          ORDER BY clicks DESC, sale_amount_cents DESC
          LIMIT 8`,
          ...args,
        )
        .toArray();

      const topCountriesRows = this.state.storage.sql
        .exec(
          `SELECT country, COUNT(*) AS clicks FROM events ${clickWhereSql} AND country != '' GROUP BY country ORDER BY clicks DESC LIMIT 6`,
          ...args,
        )
        .toArray();

      const topCitiesRows = this.state.storage.sql
        .exec(
          `SELECT city, country, COUNT(*) AS clicks FROM events ${clickWhereSql} AND city != '' GROUP BY city, country ORDER BY clicks DESC LIMIT 6`,
          ...args,
        )
        .toArray();

      const topSourcesRows = this.state.storage.sql
        .exec(
          `SELECT referer AS source, COUNT(*) AS clicks FROM events ${clickWhereSql} GROUP BY referer ORDER BY clicks DESC LIMIT 6`,
          ...args,
        )
        .toArray();

      const topDevicesRows = this.state.storage.sql
        .exec(
          `SELECT device, COUNT(*) AS clicks FROM events ${clickWhereSql} AND device != '' GROUP BY device ORDER BY clicks DESC LIMIT 5`,
          ...args,
        )
        .toArray();

      const topCampaignRows = this.state.storage.sql
        .exec(
          `SELECT utm_campaign AS campaign, COUNT(*) AS clicks FROM events ${clickWhereSql} AND utm_campaign != '' GROUP BY utm_campaign ORDER BY clicks DESC LIMIT 5`,
          ...args,
        )
        .toArray();

      const totalClicksCount = Number(tot?.clicks) || 0;
      const safariClicksCount = Number(tot?.safari_clicks) || 0;
      const safariClickPct =
        totalClicksCount > 0 ? Math.round((safariClicksCount / totalClicksCount) * 100) : 0;

      const summary: EngagementSummary = {
        interval,
        clicks: totalClicksCount,
        leads: Number(tot?.leads) || 0,
        sales: Number(tot?.sales) || 0,
        saleAmountCents: Number(tot?.sale_amount_cents) || 0,
        qrScans: Number(tot?.qr_scans) || 0,
        safariClicks: safariClicksCount,
        safariClickPct,
        topLinks: topLinksRows.map((r) => ({
          key: String(r.slug),
          clicks: Number(r.clicks) || 0,
          leads: Number(r.leads) || 0,
          sales: Number(r.sales) || 0,
          saleAmountCents: Number(r.sale_amount_cents) || 0,
        })),
        topCountries: topCountriesRows.map((r) => ({
          country: String(r.country),
          clicks: Number(r.clicks) || 0,
        })),
        topCities: topCitiesRows.map((r) => ({
          city: String(r.city),
          country: String(r.country),
          clicks: Number(r.clicks) || 0,
        })),
        topSources: topSourcesRows.map((r) => ({
          source: String(r.source),
          clicks: Number(r.clicks) || 0,
        })),
        topDevices: topDevicesRows.map((r) => ({
          device: String(r.device),
          clicks: Number(r.clicks) || 0,
        })),
        topCampaigns: topCampaignRows.map((r) => ({
          campaign: String(r.campaign),
          clicks: Number(r.clicks) || 0,
        })),
      };

      return Response.json({ ok: true, summary });
    }

    // ─── PRO FEATURES: CUSTOM BRAND DOMAINS ───────────────────────────────────
    const cnameTargetDefault =
      sanitizeStr(this.env.CUSTOM_DOMAIN_CNAME_TARGET, 120) ?? 'cname.brel.cc';
    const domainRowToRecord = (row: Record<string, SqlStorageValue>): CustomDomainRecord => {
      const host = String(row.hostname);
      const cntRow = this.state.storage.sql
        .exec(`SELECT COUNT(*) AS cnt FROM links WHERE LOWER(domain) = ?`, host.toLowerCase())
        .toArray()[0];
      return {
        id: String(row.id),
        hostname: host,
        status: String(row.status) === 'active' ? 'active' : 'pending',
        isDefault: Number(row.is_default) === 1,
        rootRedirect: String(row.root_redirect ?? ''),
        expiredRedirect: String(row.expired_redirect ?? ''),
        cnameTarget: String(row.cname_target ?? cnameTargetDefault),
        cfHostnameId: String(row.cf_hostname_id ?? ''),
        linkCount: Number(cntRow?.cnt) || 0,
        lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
    };

    if (path === '/domains' && request.method === 'GET') {
      const rows = this.state.storage.sql
        .exec(`SELECT * FROM custom_domains ORDER BY is_default DESC, created_at ASC`)
        .toArray();
      return Response.json({ ok: true, domains: rows.map(domainRowToRecord), cnameTarget: cnameTargetDefault });
    }

    if (path === '/domains' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const hostname = normalizeHostname(body.hostname);
      if (!hostname) {
        return Response.json({ ok: false, code: 'INVALID_DOMAIN', message: 'Enter a valid subdomain like go.yourstore.com.' }, { status: 400 });
      }
      if (isReservedPlatformHost(hostname, this.env.APP_HOST, this.env.SHORT_HOST)) {
        return Response.json(
          { ok: false, code: 'RESERVED_DOMAIN', message: `${hostname} is reserved by Brel. Use your own domain like go.yourbrand.com.` },
          { status: 400 },
        );
      }
      const subRow = this.state.storage.sql
        .exec(`SELECT plan, status FROM subscriptions WHERE id = 'current' LIMIT 1`)
        .toArray()[0];
      const activePlan = normalizePlan(subRow?.plan, subRow?.status);
      const quotas = getPlanQuotas(activePlan);
      const countRow = this.state.storage.sql.exec(`SELECT COUNT(*) AS cnt FROM custom_domains`).toArray()[0];
      const currentCount = Number(countRow?.cnt) || 0;
      const enforceLimit = isProductionEnv(this.env) || activePlan !== 'free';
      if (enforceLimit && currentCount >= quotas.domainLimit) {
        return Response.json(
          {
            ok: false,
            code: 'PLAN_UPGRADE_REQUIRED',
            message:
              activePlan === 'free'
                ? 'Custom brand domains require Brel Pro (3 domains) or Studio (15 domains).'
                : `You have reached the ${quotas.domainLimit}-domain limit on Brel ${activePlan === 'studio' ? 'Studio' : 'Pro'}.`,
          },
          { status: 402 },
        );
      }
      const existing = this.state.storage.sql
        .exec(`SELECT id FROM custom_domains WHERE hostname = ?`, hostname)
        .toArray()[0];
      if (existing) {
        return Response.json({ ok: false, code: 'DOMAIN_EXISTS', message: `${hostname} is already added.` }, { status: 409 });
      }
      const id = `dom_${generateRandomSlug(10)}`;
      const now = new Date().toISOString();
      const rootRedirect = isSafeHttpUrl(body.rootRedirect) ? body.rootRedirect.trim() : '';
      const expiredRedirect = isSafeHttpUrl(body.expiredRedirect) ? body.expiredRedirect.trim() : '';
      const isDefault = currentCount === 0 ? 1 : 0;

      this.state.storage.sql.exec(
        `INSERT INTO custom_domains (
          id, hostname, status, is_default, root_redirect, expired_redirect, cname_target, cf_hostname_id, last_checked_at, created_at, updated_at
        ) VALUES (?, ?, 'pending', ?, ?, ?, ?, '', NULL, ?, ?)`,
        id,
        hostname,
        isDefault,
        rootRedirect,
        expiredRedirect,
        cnameTargetDefault,
        now,
        now,
      );
      const created = this.state.storage.sql.exec(`SELECT * FROM custom_domains WHERE id = ?`, id).toArray()[0]!;
      return Response.json({ ok: true, domain: domainRowToRecord(created) }, { status: 201 });
    }

    if (path.startsWith('/domains/') && path.endsWith('/verify') && request.method === 'POST') {
      const id = decodeURIComponent(path.slice('/domains/'.length, -'/verify'.length));
      const row = this.state.storage.sql.exec(`SELECT * FROM custom_domains WHERE id = ?`, id).toArray()[0];
      if (!row) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Domain not found.' }, { status: 404 });
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const hostname = String(row.hostname);
      const cnameTarget = String(row.cname_target || cnameTargetDefault).toLowerCase().replace(/\.+$/, '');
      const now = new Date().toISOString();
      let nextStatus: 'pending' | 'active' = String(row.status) === 'active' ? 'active' : 'pending';
      let cfHostnameId = String(row.cf_hostname_id ?? '');
      let message = 'Still updating — DNS changes usually take 2–10 minutes.';

      const isDevHostname =
        !isProductionEnv(this.env) &&
        (body.devVerify === true ||
          hostname.endsWith('.local') ||
          hostname.endsWith('.test') ||
          hostname.endsWith('.example'));

      if (isDevHostname) {
        nextStatus = 'active';
        message = `${hostname} is connected and secured.`;
      } else if (this.env.CF_SAAS_ZONE_ID?.trim() && this.env.CF_API_TOKEN?.trim()) {
        const zoneId = this.env.CF_SAAS_ZONE_ID.trim();
        const token = this.env.CF_API_TOKEN.trim();
        try {
          let cfRes: Response;
          if (!cfHostnameId) {
            cfRes = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/custom_hostnames`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                hostname,
                ssl: { method: 'http', type: 'dv' },
              }),
            });
          } else {
            cfRes = await fetch(
              `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/custom_hostnames/${encodeURIComponent(cfHostnameId)}`,
              { headers: { Authorization: `Bearer ${token}` } },
            );
          }
          const cfData = (await cfRes.json().catch(() => ({}))) as {
            result?: { id?: string; status?: string; ssl?: { status?: string } };
          };
          if (cfData.result?.id) cfHostnameId = cfData.result.id;
          if (cfData.result?.status === 'active' || cfData.result?.ssl?.status === 'active') {
            nextStatus = 'active';
            message = `${hostname} is connected and secured.`;
          }
        } catch {
          message = 'Could not reach Cloudflare right now. Try again in a moment.';
        }
      } else {
        try {
          const dohRes = await fetch(
            `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=CNAME`,
            { headers: { Accept: 'application/dns-json' } },
          );
          const dohData = (await dohRes.json().catch(() => ({}))) as {
            Answer?: Array<{ type?: number; data?: string }>;
          };
          const matched = (dohData.Answer ?? []).some((ans) => {
            const val = String(ans.data ?? '').toLowerCase().replace(/\.+$/, '');
            return ans.type === 5 && (val === cnameTarget || val.endsWith(`.${cnameTarget}`));
          });
          if (matched) {
            nextStatus = 'active';
            message = `${hostname} is connected and secured.`;
          }
        } catch {
          message = 'DNS lookup timed out. Please try again shortly.';
        }
      }

      this.state.storage.sql.exec(
        `UPDATE custom_domains SET status = ?, cf_hostname_id = ?, last_checked_at = ?, updated_at = ? WHERE id = ?`,
        nextStatus,
        cfHostnameId,
        now,
        now,
        id,
      );
      const updated = this.state.storage.sql.exec(`SELECT * FROM custom_domains WHERE id = ?`, id).toArray()[0]!;
      return Response.json({ ok: true, domain: domainRowToRecord(updated), message });
    }

    if (path.startsWith('/domains/') && request.method === 'PATCH') {
      const id = decodeURIComponent(path.slice('/domains/'.length));
      const row = this.state.storage.sql.exec(`SELECT * FROM custom_domains WHERE id = ?`, id).toArray()[0];
      if (!row) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Domain not found.' }, { status: 404 });
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const now = new Date().toISOString();
      if (body.isDefault === true) {
        this.state.storage.sql.exec(`UPDATE custom_domains SET is_default = 0`);
      }
      const rootRedirect =
        body.rootRedirect !== undefined
          ? (isSafeHttpUrl(body.rootRedirect) ? body.rootRedirect.trim() : '')
          : String(row.root_redirect ?? '');
      const expiredRedirect =
        body.expiredRedirect !== undefined
          ? (isSafeHttpUrl(body.expiredRedirect) ? body.expiredRedirect.trim() : '')
          : String(row.expired_redirect ?? '');
      const isDefault = body.isDefault === true ? 1 : body.isDefault === false ? 0 : Number(row.is_default);

      this.state.storage.sql.exec(
        `UPDATE custom_domains SET is_default = ?, root_redirect = ?, expired_redirect = ?, updated_at = ? WHERE id = ?`,
        isDefault,
        rootRedirect,
        expiredRedirect,
        now,
        id,
      );
      const updated = this.state.storage.sql.exec(`SELECT * FROM custom_domains WHERE id = ?`, id).toArray()[0]!;
      return Response.json({ ok: true, domain: domainRowToRecord(updated) });
    }

    if (path.startsWith('/domains/') && request.method === 'DELETE') {
      const id = decodeURIComponent(path.slice('/domains/'.length));
      const row = this.state.storage.sql.exec(`SELECT hostname, is_default FROM custom_domains WHERE id = ?`, id).toArray()[0];
      if (!row) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Domain not found.' }, { status: 404 });
      }
      const hostname = String(row.hostname);
      this.state.storage.sql.exec(`DELETE FROM custom_domains WHERE id = ?`, id);
      if (Number(row.is_default) === 1) {
        const nextRow = this.state.storage.sql.exec(`SELECT id FROM custom_domains ORDER BY created_at ASC LIMIT 1`).toArray()[0];
        if (nextRow) {
          this.state.storage.sql.exec(`UPDATE custom_domains SET is_default = 1 WHERE id = ?`, String(nextRow.id));
        }
      }
      return Response.json({ ok: true, hostname });
    }

    if (path === '/custom-domain-root' && request.method === 'GET') {
      const host = normalizeHostname(url.searchParams.get('host') ?? '');
      const row = host
        ? this.state.storage.sql
            .exec(`SELECT root_redirect FROM custom_domains WHERE hostname = ? LIMIT 1`, host)
            .toArray()[0]
        : null;
      const target = row ? String(row.root_redirect ?? '') : '';
      if (target && isSafeHttpUrl(target)) {
        return new Response(null, { status: 302, headers: { Location: target, 'Cache-Control': 'no-store' } });
      }
      return Response.json({ ok: true, redirect: null });
    }

    // ─── PRO FEATURES: SHAREABLE SPONSOR REPORTS ──────────────────────────────
    const reportRowToConfig = (row: Record<string, SqlStorageValue>): PublicReportConfig => ({
      id: String(row.id),
      token: String(row.token),
      linkId: String(row.link_id),
      slug: String(row.slug),
      enabled: Number(row.enabled) === 1,
      brandName: String(row.brand_name ?? ''),
      campaignTitle: String(row.campaign_title ?? ''),
      showClicks: Number(row.show_clicks) === 1,
      showSales: Number(row.show_sales) === 1,
      showOrders: Number(row.show_orders) === 1,
      hasPasscode: Boolean(row.passcode_hash),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    });

    if (path.startsWith('/links/') && path.endsWith('/report') && request.method === 'GET') {
      const linkId = decodeURIComponent(path.slice('/links/'.length, -'/report'.length));
      const link = this.state.storage.sql.exec(`SELECT id, key, title FROM links WHERE id = ?`, linkId).toArray()[0];
      if (!link) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Link not found.' }, { status: 404 });
      }
      const row = this.state.storage.sql.exec(`SELECT * FROM public_reports WHERE link_id = ?`, linkId).toArray()[0];
      return Response.json({
        ok: true,
        report: row ? reportRowToConfig(row) : null,
      });
    }

    if (path.startsWith('/links/') && path.endsWith('/report') && request.method === 'PUT') {
      const linkId = decodeURIComponent(path.slice('/links/'.length, -'/report'.length));
      const link = this.state.storage.sql.exec(`SELECT id, key, title FROM links WHERE id = ?`, linkId).toArray()[0];
      if (!link) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Link not found.' }, { status: 404 });
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const existing = this.state.storage.sql.exec(`SELECT * FROM public_reports WHERE link_id = ?`, linkId).toArray()[0];
      const now = new Date().toISOString();
      const id = existing ? String(existing.id) : `rpt_${generateRandomSlug(10)}`;
      const token = existing ? String(existing.token) : `${String(link.key)}-${generateRandomSlug(6)}`;
      const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing ? Number(existing.enabled) : 1;
      const brandName =
        body.brandName !== undefined
          ? sanitizeStr(body.brandName, 80) ?? ''
          : existing
            ? String(existing.brand_name ?? '')
            : '';
      const campaignTitle =
        body.campaignTitle !== undefined
          ? sanitizeStr(body.campaignTitle, 120) ?? ''
          : existing
            ? String(existing.campaign_title ?? '')
            : String(link.title ?? '');
      const showClicks = body.showClicks !== undefined ? (body.showClicks ? 1 : 0) : existing ? Number(existing.show_clicks) : 1;
      const showSales = body.showSales !== undefined ? (body.showSales ? 1 : 0) : existing ? Number(existing.show_sales) : 0;
      const showOrders = body.showOrders !== undefined ? (body.showOrders ? 1 : 0) : existing ? Number(existing.show_orders) : 1;

      let passcodeHash: string | null = existing?.passcode_hash ? String(existing.passcode_hash) : null;
      if (body.clearPasscode === true) {
        passcodeHash = null;
      } else if (typeof body.passcode === 'string' && body.passcode.trim().length > 0) {
        passcodeHash = await sha256Hex(body.passcode.trim());
      }

      this.state.storage.sql.exec(
        `INSERT INTO public_reports (
          id, token, link_id, slug, enabled, brand_name, campaign_title,
          show_clicks, show_sales, show_orders, passcode_hash, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(link_id) DO UPDATE SET
          slug = excluded.slug,
          enabled = excluded.enabled,
          brand_name = excluded.brand_name,
          campaign_title = excluded.campaign_title,
          show_clicks = excluded.show_clicks,
          show_sales = excluded.show_sales,
          show_orders = excluded.show_orders,
          passcode_hash = excluded.passcode_hash,
          updated_at = excluded.updated_at`,
        id,
        token,
        linkId,
        String(link.key),
        enabled,
        brandName,
        campaignTitle,
        showClicks,
        showSales,
        showOrders,
        passcodeHash,
        existing ? String(existing.created_at) : now,
        now,
      );
      const saved = this.state.storage.sql.exec(`SELECT * FROM public_reports WHERE link_id = ?`, linkId).toArray()[0]!;
      return Response.json({ ok: true, report: reportRowToConfig(saved) });
    }

    if (path.startsWith('/public-report-by-slug/') && request.method === 'GET') {
      const slug = normalizeSlug(decodeURIComponent(path.slice('/public-report-by-slug/'.length)));
      const row = this.state.storage.sql.exec(`SELECT token FROM public_reports WHERE slug = ? LIMIT 1`, slug).toArray()[0];
      if (!row) return Response.json({ ok: false, code: 'NOT_FOUND' }, { status: 404 });
      return Response.json({ ok: true, token: String(row.token) });
    }

    if (path.startsWith('/public-report/') && path.endsWith('/verify-passcode') && request.method === 'POST') {
      const token = decodeURIComponent(path.slice('/public-report/'.length, -'/verify-passcode'.length));
      const row = this.state.storage.sql.exec(`SELECT * FROM public_reports WHERE token = ? LIMIT 1`, token).toArray()[0];
      if (!row || Number(row.enabled) !== 1) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Report not available.' }, { status: 404 });
      }
      if (!row.passcode_hash) {
        return Response.json({ ok: true });
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const candidate = typeof body.passcode === 'string' ? body.passcode.trim() : '';
      const candidateHash = await sha256Hex(candidate);
      if (!timingSafeEqualHex(candidateHash, String(row.passcode_hash))) {
        return Response.json({ ok: false, code: 'WRONG_PASSCODE', message: 'Incorrect passcode. Please try again.' }, { status: 401 });
      }
      return Response.json({ ok: true });
    }

    if (path.startsWith('/public-report/') && request.method === 'GET') {
      const token = decodeURIComponent(path.slice('/public-report/'.length));
      const row = this.state.storage.sql.exec(`SELECT * FROM public_reports WHERE token = ? LIMIT 1`, token).toArray()[0];
      if (!row) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Report not found.' }, { status: 404 });
      }
      const rawInt = url.searchParams.get('interval');
      const interval: '7d' | '30d' | 'all' = rawInt === '7d' || rawInt === 'all' ? rawInt : '30d';
      const base: PublicSponsorReportPayload = {
        ok: true,
        brandName: String(row.brand_name ?? ''),
        campaignTitle: String(row.campaign_title ?? ''),
        slug: String(row.slug),
        interval,
        showClicks: Number(row.show_clicks) === 1,
        showSales: Number(row.show_sales) === 1,
        showOrders: Number(row.show_orders) === 1,
      };
      if (Number(row.enabled) !== 1) {
        return Response.json({ ...base, disabled: true });
      }
      if (row.passcode_hash && request.headers.get('X-Report-Unlocked') !== '1') {
        return Response.json({ ...base, locked: true });
      }

      const linkId = String(row.link_id);
      const cutoffMs = interval === '7d' ? 7 * 86400_000 : interval === '30d' ? 30 * 86400_000 : 0;
      const cutoffIso = cutoffMs > 0 ? new Date(Date.now() - cutoffMs).toISOString() : '';

      const evRows = cutoffIso
        ? this.state.storage.sql
            .exec(
              `SELECT event_type, timestamp, country, referer, sale_amount_cents, sale_status
               FROM events WHERE link_id = ? AND timestamp >= ? ORDER BY timestamp ASC`,
              linkId,
              cutoffIso,
            )
            .toArray()
        : this.state.storage.sql
            .exec(
              `SELECT event_type, timestamp, country, referer, sale_amount_cents, sale_status
               FROM events WHERE link_id = ? ORDER BY timestamp ASC`,
              linkId,
            )
            .toArray();

      let clicks = 0;
      let orders = 0;
      let salesCents = 0;
      const bucketMap = new Map<string, { clicks: number; salesCents: number }>();
      const countryMap = new Map<string, number>();
      const sourceMap = new Map<string, number>();

      for (const ev of evRows) {
        const type = String(ev.event_type);
        const day = String(ev.timestamp ?? '').slice(0, 10) || 'unknown';
        const b = bucketMap.get(day) ?? { clicks: 0, salesCents: 0 };
        if (type === 'click') {
          clicks += 1;
          b.clicks += 1;
          const cc = String(ev.country || 'US');
          countryMap.set(cc, (countryMap.get(cc) ?? 0) + 1);
          const src = String(ev.referer || '(direct)');
          sourceMap.set(src, (sourceMap.get(src) ?? 0) + 1);
        } else if (type === 'sale') {
          const st = String(ev.sale_status || '');
          if (st !== 'refunded' && st !== 'dispute_lost') {
            orders += 1;
            const amt = Number(ev.sale_amount_cents) || 0;
            salesCents += amt;
            b.salesCents += amt;
          }
        }
        bucketMap.set(day, b);
      }

      const totals: NonNullable<PublicSponsorReportPayload['totals']> = {
        clicks: base.showClicks ? clicks : 0,
        orders: base.showOrders ? orders : 0,
        salesCents: base.showSales ? salesCents : 0,
        conversionPct: base.showOrders && clicks > 0 ? Number(((orders / clicks) * 100).toFixed(1)) : 0,
        epcCents: base.showSales && clicks > 0 ? Math.round(salesCents / clicks) : 0,
      };

      return Response.json({
        ...base,
        totals,
        series: Array.from(bucketMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([bucket, vals]) => ({
            bucket,
            clicks: base.showClicks ? vals.clicks : 0,
            salesCents: base.showSales ? vals.salesCents : 0,
          })),
        topCountries: base.showClicks
          ? Array.from(countryMap.entries())
              .sort((a, b) => b[1] - a[1])
              .slice(0, 6)
              .map(([country, c]) => ({ country, clicks: c }))
          : [],
        topSources: base.showClicks
          ? Array.from(sourceMap.entries())
              .sort((a, b) => b[1] - a[1])
              .slice(0, 6)
              .map(([source, c]) => ({ source, clicks: c }))
          : [],
      });
    }

    // ─── PRO FEATURES: A/B SPLIT TESTING STATS & WINNER PICK ──────────────────
    if (path.startsWith('/links/') && path.endsWith('/ab-stats') && request.method === 'GET') {
      const linkId = decodeURIComponent(path.slice('/links/'.length, -'/ab-stats'.length));
      const rows = this.state.storage.sql.exec(`SELECT * FROM links WHERE id = ?`, linkId).toArray() as LinkRow[];
      if (rows.length === 0) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Link not found.' }, { status: 404 });
      }
      const link = rows[0]!;
      const abVariants = parseJsonSafe<AbVariant[]>(link.test_variants_json, []);
      const winnerIdx =
        link.ab_winner_index !== null && link.ab_winner_index !== undefined ? Number(link.ab_winner_index) : null;
      const status: AbTestStatsResponse['status'] =
        abVariants.length < 2 ? 'none' : winnerIdx !== null ? 'winner' : 'running';

      const clickCounts = new Map<number, number>();
      const leadCounts = new Map<number, number>();
      const evRows = this.state.storage.sql
        .exec(`SELECT event_type, variant_index FROM events WHERE link_id = ? AND variant_index IS NOT NULL`, linkId)
        .toArray();
      for (const r of evRows) {
        const vi = Number(r.variant_index);
        if (!Number.isInteger(vi) || vi < 0) continue;
        if (String(r.event_type) === 'click') clickCounts.set(vi, (clickCounts.get(vi) ?? 0) + 1);
        else if (String(r.event_type) === 'lead') leadCounts.set(vi, (leadCounts.get(vi) ?? 0) + 1);
      }

      const orderCounts = new Map<number, number>();
      const saleTotals = new Map<number, number>();
      const saleRows = this.state.storage.sql
        .exec(
          `SELECT variant_index, effective_cents, status FROM sales_records WHERE link_id = ? AND variant_index IS NOT NULL`,
          linkId,
        )
        .toArray();
      for (const r of saleRows) {
        const st = String(r.status || '');
        if (st === 'refunded' || st === 'dispute_lost') continue;
        const vi = Number(r.variant_index);
        if (!Number.isInteger(vi) || vi < 0) continue;
        orderCounts.set(vi, (orderCounts.get(vi) ?? 0) + 1);
        saleTotals.set(vi, (saleTotals.get(vi) ?? 0) + (Number(r.effective_cents) || 0));
      }

      const variants = abVariants.map((v, idx) => {
        const clicks = clickCounts.get(idx) ?? 0;
        const leads = leadCounts.get(idx) ?? 0;
        const orders = orderCounts.get(idx) ?? 0;
        const saleAmountCents = saleTotals.get(idx) ?? 0;
        return {
          index: idx,
          label: v.label || `Page ${String.fromCharCode(65 + idx)}`,
          url: v.url,
          percentage: winnerIdx !== null ? (idx === winnerIdx ? 100 : 0) : v.percentage,
          clicks,
          leads,
          orders,
          saleAmountCents,
          epcCents: clicks > 0 ? Math.round(saleAmountCents / clicks) : 0,
          conversionPct: clicks > 0 ? Number(((orders / clicks) * 100).toFixed(1)) : 0,
        };
      });

      const totalClicks = variants.reduce((s, v) => s + v.clicks, 0);
      const minRecommendedClicks = 60;
      const ranked = [...variants].sort((a, b) => {
        if (b.epcCents !== a.epcCents) return b.epcCents - a.epcCents;
        if (b.saleAmountCents !== a.saleAmountCents) return b.saleAmountCents - a.saleAmountCents;
        return b.clicks - a.clicks;
      });
      const leadingIndex = ranked.length >= 2 && totalClicks > 0 ? ranked[0]!.index : null;
      const extraSalesCents =
        ranked.length >= 2 ? Math.max(0, ranked[0]!.saleAmountCents - ranked[1]!.saleAmountCents) : 0;

      const payload: AbTestStatsResponse = {
        ok: true,
        linkId: link.id,
        slug: link.key,
        status,
        startedAt: link.ab_started_at ?? null,
        endedAt: link.ab_ended_at ?? null,
        winnerIndex: winnerIdx,
        totalClicks,
        minRecommendedClicks,
        earlyData: totalClicks < minRecommendedClicks,
        leadingIndex,
        extraSalesCents,
        variants,
      };
      return Response.json(payload);
    }

    if (path.startsWith('/links/') && path.endsWith('/ab-winner') && request.method === 'POST') {
      const linkId = decodeURIComponent(path.slice('/links/'.length, -'/ab-winner'.length));
      const rows = this.state.storage.sql.exec(`SELECT * FROM links WHERE id = ?`, linkId).toArray() as LinkRow[];
      if (rows.length === 0) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Link not found.' }, { status: 404 });
      }
      const link = rows[0]!;
      const abVariants = parseJsonSafe<AbVariant[]>(link.test_variants_json, []);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const now = new Date().toISOString();

      if (body.reset === true) {
        this.state.storage.sql.exec(
          `UPDATE links SET ab_winner_index = NULL, ab_started_at = ?, ab_ended_at = NULL, updated_at = ? WHERE id = ?`,
          now,
          now,
          linkId,
        );
      } else {
        const winnerIndex = Number(body.winnerIndex);
        if (!Number.isInteger(winnerIndex) || winnerIndex < 0 || !abVariants[winnerIndex]) {
          return Response.json({ ok: false, code: 'INVALID_WINNER', message: 'Choose a valid page to win.' }, { status: 400 });
        }
        this.state.storage.sql.exec(
          `UPDATE links SET url = ?, ab_winner_index = ?, ab_ended_at = ?, updated_at = ? WHERE id = ?`,
          abVariants[winnerIndex]!.url,
          winnerIndex,
          now,
          now,
          linkId,
        );
      }
      const updated = this.state.storage.sql.exec(`SELECT * FROM links WHERE id = ?`, linkId).toArray()[0] as LinkRow;
      const tagMap = this.getTagMap();
      return Response.json({ ok: true, link: this.rowToLink(updated, tagMap.get(linkId) ?? []) });
    }

    // ─── GLOBAL PUBLIC SLUG, WEBHOOK, DOMAIN & REPORT REGISTRY ────────────────
    if (path.startsWith('/registry/domain/')) {
      const hostname = normalizeHostname(decodeURIComponent(path.slice('/registry/domain/'.length)));
      if (!hostname) {
        return Response.json({ ok: false, message: 'Invalid domain name.' }, { status: 400 });
      }
      if (request.method === 'GET') {
        const row = this.state.storage.sql
          .exec(`SELECT workspace_slug FROM domain_registry WHERE hostname = ?`, hostname)
          .toArray()[0];
        if (!row) {
          return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Domain not registered.' }, { status: 404 });
        }
        return Response.json({ ok: true, workspaceSlug: String(row.workspace_slug) });
      }
      if (request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const ws = sanitizeStr(body.workspaceSlug, 64);
        if (!ws) {
          return Response.json({ ok: false, message: 'workspaceSlug required.' }, { status: 400 });
        }
        const existing = this.state.storage.sql
          .exec(`SELECT workspace_slug FROM domain_registry WHERE hostname = ?`, hostname)
          .toArray()[0];
        if (existing && String(existing.workspace_slug) !== ws) {
          return Response.json(
            { ok: false, code: 'DOMAIN_EXISTS', message: `Domain "${hostname}" is already connected to another account.` },
            { status: 409 },
          );
        }
        this.state.storage.sql.exec(
          `INSERT INTO domain_registry (hostname, workspace_slug, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(hostname) DO UPDATE SET workspace_slug = excluded.workspace_slug, updated_at = excluded.updated_at`,
          hostname,
          ws,
          new Date().toISOString(),
        );
        return Response.json({ ok: true, hostname, workspaceSlug: ws });
      }
      if (request.method === 'DELETE') {
        const ws = sanitizeStr(url.searchParams.get('workspaceSlug'), 64);
        if (ws) {
          this.state.storage.sql.exec(`DELETE FROM domain_registry WHERE hostname = ? AND workspace_slug = ?`, hostname, ws);
        } else {
          this.state.storage.sql.exec(`DELETE FROM domain_registry WHERE hostname = ?`, hostname);
        }
        return Response.json({ ok: true });
      }
    }

    if (path.startsWith('/registry/report/')) {
      const token = decodeURIComponent(path.slice('/registry/report/'.length)).trim();
      if (!token) {
        return Response.json({ ok: false, message: 'Report token required.' }, { status: 400 });
      }
      if (request.method === 'GET') {
        const row = this.state.storage.sql
          .exec(`SELECT workspace_slug, link_id FROM report_registry WHERE token = ?`, token)
          .toArray()[0];
        if (!row) {
          return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Report not found.' }, { status: 404 });
        }
        return Response.json({ ok: true, workspaceSlug: String(row.workspace_slug), linkId: String(row.link_id ?? '') });
      }
      if (request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const ws = sanitizeStr(body.workspaceSlug, 64);
        const linkId = sanitizeStr(body.linkId, 64) ?? '';
        if (!ws) {
          return Response.json({ ok: false, message: 'workspaceSlug required.' }, { status: 400 });
        }
        this.state.storage.sql.exec(
          `INSERT INTO report_registry (token, workspace_slug, link_id, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(token) DO UPDATE SET workspace_slug = excluded.workspace_slug, link_id = excluded.link_id, updated_at = excluded.updated_at`,
          token,
          ws,
          linkId,
          new Date().toISOString(),
        );
        return Response.json({ ok: true, token, workspaceSlug: ws });
      }
      if (request.method === 'DELETE') {
        const ws = sanitizeStr(url.searchParams.get('workspaceSlug'), 64);
        if (ws) {
          this.state.storage.sql.exec(`DELETE FROM report_registry WHERE token = ? AND workspace_slug = ?`, token, ws);
        } else {
          this.state.storage.sql.exec(`DELETE FROM report_registry WHERE token = ?`, token);
        }
        return Response.json({ ok: true });
      }
    }

    if (path.startsWith('/registry/webhook/')) {
      const token = decodeURIComponent(path.slice('/registry/webhook/'.length)).trim();
      if (!token) {
        return Response.json({ ok: false, message: 'Webhook token required.' }, { status: 400 });
      }
      if (request.method === 'GET') {
        const row = this.state.storage.sql
          .exec(`SELECT workspace_slug FROM webhook_registry WHERE token = ?`, token)
          .toArray()[0];
        if (!row) {
          return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Webhook token not registered.' }, { status: 404 });
        }
        return Response.json({ ok: true, workspaceSlug: String(row.workspace_slug) });
      }
      if (request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const ws = sanitizeStr(body.workspaceSlug, 64);
        if (!ws) {
          return Response.json({ ok: false, message: 'workspaceSlug required.' }, { status: 400 });
        }
        this.state.storage.sql.exec(
          `INSERT INTO webhook_registry (token, workspace_slug, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(token) DO UPDATE SET workspace_slug = excluded.workspace_slug, updated_at = excluded.updated_at`,
          token,
          ws,
          new Date().toISOString(),
        );
        return Response.json({ ok: true, token, workspaceSlug: ws });
      }
      if (request.method === 'DELETE') {
        const ws = sanitizeStr(url.searchParams.get('workspaceSlug'), 64);
        if (ws) {
          this.state.storage.sql.exec(`DELETE FROM webhook_registry WHERE token = ? AND workspace_slug = ?`, token, ws);
        } else {
          this.state.storage.sql.exec(`DELETE FROM webhook_registry WHERE token = ?`, token);
        }
        return Response.json({ ok: true });
      }
    }

    if (path === '/registry/bulk-set' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const ws = sanitizeStr(body.workspaceSlug, 64);
      const slugs = Array.isArray(body.slugs) ? body.slugs : [];
      const force = body.force === true;
      if (!ws) {
        return Response.json({ ok: false, message: 'workspaceSlug required.' }, { status: 400 });
      }
      const now = new Date().toISOString();
      let registered = 0;
      let skipped = 0;
      for (const raw of slugs) {
        const s = normalizeSlug(raw);
        if (!s) continue;
        if (force) {
          this.state.storage.sql.exec(
            `INSERT INTO slug_registry (slug, workspace_slug, updated_at) VALUES (?, ?, ?)
             ON CONFLICT(slug) DO UPDATE SET workspace_slug = excluded.workspace_slug, updated_at = excluded.updated_at`,
            s,
            ws,
            now,
          );
          registered += 1;
        } else {
          const existing = this.state.storage.sql
            .exec(`SELECT workspace_slug FROM slug_registry WHERE slug = ?`, s)
            .toArray()[0];
          if (existing && String(existing.workspace_slug) !== ws) {
            skipped += 1;
          } else {
            this.state.storage.sql.exec(
              `INSERT INTO slug_registry (slug, workspace_slug, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(slug) DO UPDATE SET workspace_slug = excluded.workspace_slug, updated_at = excluded.updated_at`,
              s,
              ws,
              now,
            );
            registered += 1;
          }
        }
      }
      return Response.json({ ok: true, registered, skipped });
    }

    if (path.startsWith('/registry/partner-portal/')) {
      const token = decodeURIComponent(path.slice('/registry/partner-portal/'.length)).trim();
      if (!token) {
        return Response.json({ ok: false, message: 'Portal token required.' }, { status: 400 });
      }
      if (request.method === 'GET') {
        const row = this.state.storage.sql
          .exec(`SELECT workspace_slug, partner_id FROM partner_portal_registry WHERE token = ?`, token)
          .toArray()[0];
        if (!row) {
          return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Creator portal not found.' }, { status: 404 });
        }
        return Response.json({ ok: true, workspaceSlug: String(row.workspace_slug), partnerId: String(row.partner_id ?? '') });
      }
      if (request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const ws = sanitizeStr(body.workspaceSlug, 64);
        const partnerId = sanitizeStr(body.partnerId, 64) ?? '';
        if (!ws) {
          return Response.json({ ok: false, message: 'workspaceSlug required.' }, { status: 400 });
        }
        this.state.storage.sql.exec(
          `INSERT INTO partner_portal_registry (token, workspace_slug, partner_id, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT(token) DO UPDATE SET workspace_slug = excluded.workspace_slug, partner_id = excluded.partner_id, updated_at = excluded.updated_at`,
          token,
          ws,
          partnerId,
          new Date().toISOString(),
        );
        return Response.json({ ok: true, token, workspaceSlug: ws });
      }
      if (request.method === 'DELETE') {
        const ws = sanitizeStr(url.searchParams.get('workspaceSlug'), 64);
        if (ws) {
          this.state.storage.sql.exec(`DELETE FROM partner_portal_registry WHERE token = ? AND workspace_slug = ?`, token, ws);
        } else {
          this.state.storage.sql.exec(`DELETE FROM partner_portal_registry WHERE token = ?`, token);
        }
        return Response.json({ ok: true });
      }
    }

    // ─── BREL V2 STEP 1: PARTNERS, HIJACK FLAGS, PAYOUT BATCHES & PORTAL ─────
    if (path === '/partners' && request.method === 'GET') {
      return Response.json(this.buildPartnersDashboard());
    }

    if (path === '/partners' && request.method === 'POST') {
      if (isProductionEnv(this.env) && getCurrentPlan() === 'free') {
        return Response.json(
          {
            ok: false,
            code: 'PLAN_UPGRADE_REQUIRED',
            message: 'Start your 14-day free trial ($0 today) in Plan & Billing to add live partners.',
          },
          { status: 402 },
        );
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const displayName = sanitizeStr(body.displayName, 80);
      if (!displayName) {
        return Response.json({ ok: false, message: 'Partner name is required.' }, { status: 400 });
      }
      const handleRaw = sanitizeStr(body.handle, 50) ?? displayName.toLowerCase().replace(/[^a-z0-9]+/g, '');
      const handle = handleRaw.startsWith('@') ? handleRaw : `@${handleRaw}`;
      const slug = normalizeSlug(String(body.slug ?? handleRaw.replace(/^@/, ''))) ?? generateRandomSlug(6);
      const email = sanitizeStr(body.email, 120) ?? '';
      const country = (sanitizeStr(body.country, 8) ?? 'US').toUpperCase();
      const status: 'active' | 'paused' = body.status === 'paused' ? 'paused' : 'active';
      const commissionType: PartnerCommissionType = body.commissionType === 'flat' ? 'flat' : 'percent';
      const commissionBps = Math.max(0, Math.min(10_000, Math.round(Number(body.commissionBps ?? 1500) || 0)));
      const commissionFlatCents = Math.max(0, Math.round(Number(body.commissionFlatCents ?? 0) || 0));
      const holdDays = Math.max(0, Math.min(90, Math.round(Number(body.holdDays ?? 14) || 0)));
      const promoCode = normalizePromoCode(body.promoCode) ?? '';
      const codeAttributionMode: PartnerCodeAttributionMode =
        body.codeAttributionMode === 'require_click' ? 'require_click' : 'allow_code_only';
      const payoutMethod: PartnerPayoutRail = ['wise', 'mercury_ach', 'paypal'].includes(String(body.payoutMethod))
        ? (String(body.payoutMethod) as PartnerPayoutRail)
        : 'wise';
      const payoutRecipient = sanitizeStr(body.payoutRecipient, 120) ?? email;
      const selfBuyerKeys = Array.isArray(body.selfBuyerKeys)
        ? body.selfBuyerKeys.map((x) => sanitizeStr(x, 120)).filter((x): x is string => Boolean(x))
        : [];
      let linkId = sanitizeStr(body.linkId, 64) ?? '';
      const destUrl = isSafeHttpUrl(body.url) ? String(body.url).trim() : '';
      const now = new Date().toISOString();

      if (!linkId && destUrl) {
        const existingSlug = this.state.storage.sql
          .exec(`SELECT id FROM links WHERE LOWER(key) = LOWER(?) LIMIT 1`, slug)
          .toArray()[0];
        if (existingSlug) {
          linkId = String(existingSlug.id);
          if (promoCode) {
            this.state.storage.sql.exec(`UPDATE links SET promo_code = ?, updated_at = ? WHERE id = ?`, promoCode, now, linkId);
          }
        } else {
          linkId = `lnk_${generateRandomSlug(10)}`;
          const domain = sanitizeStr(body.domain, 120) ?? 'brel.cc';
          this.state.storage.sql.exec(
            `INSERT INTO links (
              id, domain, key, url, title, description, image, proxy, rewrite, do_index, archived,
              track_conversion, password_hash, expires_at, expired_url, ios, android, geo_json,
              test_variants_json, utm_source, utm_medium, utm_campaign, utm_term, utm_content,
              promo_code, comments, folder_id, clicks, leads, sales, sale_amount_cents, last_clicked, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, '', '', 0, 0, 0, 0, 1, NULL, NULL, NULL, NULL, NULL, '{}', '[]', 'partner', 'creator', ?, NULL, NULL, ?, ?, NULL, 0, 0, 0, 0, NULL, ?, ?)`,
            linkId,
            domain,
            slug,
            destUrl,
            `${displayName} (${handle})`,
            slug,
            promoCode || null,
            `Partner link for ${displayName}`,
            now,
            now,
          );
        }
      } else if (linkId && promoCode) {
        this.state.storage.sql.exec(`UPDATE links SET promo_code = ?, updated_at = ? WHERE id = ?`, promoCode, now, linkId);
      }

      const id = `prt_${generateRandomSlug(10)}`;
      const portalToken = `pt_${generateRandomSlug(18)}`;
      const portalTokenHash = await sha256Hex(portalToken);
      this.state.storage.sql.exec(
        `INSERT INTO partners (
          id, slug, display_name, handle, email, country, status,
          commission_type, commission_bps, commission_flat_cents, hold_days,
          link_id, promo_code, code_attribution_mode, payout_method, payout_recipient,
          portal_token, portal_token_hash, self_buyer_keys_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        slug,
        displayName,
        handle,
        email,
        country,
        status,
        commissionType,
        commissionBps,
        commissionFlatCents,
        holdDays,
        linkId,
        promoCode,
        codeAttributionMode,
        payoutMethod,
        payoutRecipient,
        portalToken,
        portalTokenHash,
        JSON.stringify(selfBuyerKeys),
        now,
        now,
      );

      const dash = this.buildPartnersDashboard();
      const created = dash.partners.find((p) => p.id === id) ?? null;
      return Response.json({ ok: true, partner: created, slugCreated: slug }, { status: 201 });
    }

    if (path.startsWith('/partners/flags/') && path.endsWith('/resolve') && request.method === 'POST') {
      const flagId = decodeURIComponent(path.slice('/partners/flags/'.length, -'/resolve'.length));
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const resolution: HijackResolution = body.resolution === 'dismissed' ? 'dismissed' : 'blocked';
      const flagRow = this.state.storage.sql
        .exec(`SELECT * FROM hijack_flags WHERE id = ? LIMIT 1`, flagId)
        .toArray()[0];
      if (!flagRow) {
        return Response.json({ ok: false, message: 'Flag not found.' }, { status: 404 });
      }
      const now = new Date().toISOString();
      this.state.storage.sql.exec(
        `UPDATE hijack_flags SET resolution = ?, resolved_at = ? WHERE id = ?`,
        resolution,
        now,
        flagId,
      );
      if (resolution === 'dismissed') {
        const commRow = this.state.storage.sql
          .exec(`SELECT id, status, clears_at FROM partner_commissions WHERE sale_id = ? LIMIT 1`, String(flagRow.sale_id))
          .toArray()[0];
        if (commRow && commRow.status === 'held_fraud') {
          const nextSt: PartnerCommissionStatus = String(commRow.clears_at) <= now ? 'cleared' : 'pending';
          this.state.storage.sql.exec(
            `UPDATE partner_commissions SET status = ?, updated_at = ? WHERE id = ?`,
            nextSt,
            now,
            String(commRow.id),
          );
        }
      } else {
        this.state.storage.sql.exec(
          `UPDATE partner_commissions SET status = 'held_fraud', updated_at = ? WHERE sale_id = ? AND status IN ('pending', 'cleared')`,
          now,
          String(flagRow.sale_id),
        );
      }
      return Response.json({ ok: true, id: flagId, resolution });
    }

    if (path.startsWith('/partners/') && request.method === 'PATCH') {
      const partnerId = decodeURIComponent(path.slice('/partners/'.length));
      const existing = this.state.storage.sql
        .exec(`SELECT * FROM partners WHERE id = ? LIMIT 1`, partnerId)
        .toArray()[0];
      if (!existing) {
        return Response.json({ ok: false, message: 'Partner not found.' }, { status: 404 });
      }
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const displayName = sanitizeStr(body.displayName, 80) ?? String(existing.display_name);
      const handleRaw = sanitizeStr(body.handle, 50) ?? String(existing.handle);
      const handle = handleRaw.startsWith('@') || !handleRaw ? handleRaw : `@${handleRaw}`;
      const email = body.email !== undefined ? sanitizeStr(body.email, 120) ?? '' : String(existing.email);
      const country = body.country !== undefined ? (sanitizeStr(body.country, 8) ?? 'US').toUpperCase() : String(existing.country);
      const status = body.status === 'paused' ? 'paused' : body.status === 'active' ? 'active' : String(existing.status);
      const commissionType: PartnerCommissionType =
        body.commissionType === 'flat' ? 'flat' : body.commissionType === 'percent' ? 'percent' : (existing.commission_type === 'flat' ? 'flat' : 'percent');
      const commissionBps =
        body.commissionBps !== undefined
          ? Math.max(0, Math.min(10_000, Math.round(Number(body.commissionBps) || 0)))
          : Number(existing.commission_bps);
      const commissionFlatCents =
        body.commissionFlatCents !== undefined
          ? Math.max(0, Math.round(Number(body.commissionFlatCents) || 0))
          : Number(existing.commission_flat_cents);
      const holdDays =
        body.holdDays !== undefined
          ? Math.max(0, Math.min(90, Math.round(Number(body.holdDays) || 0)))
          : Number(existing.hold_days);
      const promoCode =
        body.promoCode !== undefined ? normalizePromoCode(body.promoCode) ?? '' : String(existing.promo_code ?? '');
      const codeAttributionMode: PartnerCodeAttributionMode =
        body.codeAttributionMode === 'require_click'
          ? 'require_click'
          : body.codeAttributionMode === 'allow_code_only'
            ? 'allow_code_only'
            : existing.code_attribution_mode === 'require_click'
              ? 'require_click'
              : 'allow_code_only';
      const payoutMethod: PartnerPayoutRail =
        body.payoutMethod && ['wise', 'mercury_ach', 'paypal'].includes(String(body.payoutMethod))
          ? (String(body.payoutMethod) as PartnerPayoutRail)
          : (String(existing.payout_method) as PartnerPayoutRail);
      const payoutRecipient =
        body.payoutRecipient !== undefined ? sanitizeStr(body.payoutRecipient, 120) ?? '' : String(existing.payout_recipient ?? '');
      const now = new Date().toISOString();

      this.state.storage.sql.exec(
        `UPDATE partners SET
          display_name = ?, handle = ?, email = ?, country = ?, status = ?,
          commission_type = ?, commission_bps = ?, commission_flat_cents = ?, hold_days = ?,
          promo_code = ?, code_attribution_mode = ?, payout_method = ?, payout_recipient = ?, updated_at = ?
         WHERE id = ?`,
        displayName,
        handle,
        email,
        country,
        status,
        commissionType,
        commissionBps,
        commissionFlatCents,
        holdDays,
        promoCode,
        codeAttributionMode,
        payoutMethod,
        payoutRecipient,
        now,
        partnerId,
      );
      const linkId = String(existing.link_id ?? '');
      if (linkId && body.promoCode !== undefined) {
        this.state.storage.sql.exec(
          `UPDATE links SET promo_code = ?, updated_at = ? WHERE id = ?`,
          promoCode || null,
          now,
          linkId,
        );
      }
      const dash = this.buildPartnersDashboard();
      return Response.json({ ok: true, partner: dash.partners.find((p) => p.id === partnerId) ?? null });
    }

    if (path.startsWith('/partners/') && request.method === 'DELETE') {
      const partnerId = decodeURIComponent(path.slice('/partners/'.length));
      const existing = this.state.storage.sql
        .exec(`SELECT portal_token FROM partners WHERE id = ? LIMIT 1`, partnerId)
        .toArray()[0];
      if (!existing) {
        return Response.json({ ok: false, message: 'Partner not found.' }, { status: 404 });
      }
      this.state.storage.sql.exec(`DELETE FROM partners WHERE id = ?`, partnerId);
      return Response.json({ ok: true, portalToken: String(existing.portal_token ?? '') });
    }

    if (path === '/payouts/batches' && request.method === 'POST') {
      const nowIso = new Date().toISOString();
      this.promoteClearedCommissions(nowIso);
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const rail: PartnerPayoutRail = ['wise', 'mercury_ach', 'paypal'].includes(String(body.rail))
        ? (String(body.rail) as PartnerPayoutRail)
        : 'wise';
      const periodLabel =
        sanitizeStr(body.periodLabel, 60) ??
        new Date(nowIso).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
      const notes = sanitizeStr(body.notes, 200) ?? '';
      const filterIds = Array.isArray(body.partnerIds)
        ? new Set(body.partnerIds.map((x) => String(x)).filter(Boolean))
        : null;

      const clearedRows = this.state.storage.sql
        .exec(
          `SELECT c.id, c.partner_id, c.commission_cents, p.display_name, p.handle, p.email, p.payout_recipient
           FROM partner_commissions c
           JOIN partners p ON p.id = c.partner_id
           WHERE c.status = 'cleared' AND (c.payout_batch_id = '' OR c.payout_batch_id IS NULL)`,
        )
        .toArray();

      const byPartner = new Map<string, PayoutCsvRow>();
      const commIds: string[] = [];
      let totalCents = 0;

      for (const r of clearedRows) {
        const pid = String(r.partner_id);
        if (filterIds && !filterIds.has(pid)) continue;
        const amt = Number(r.commission_cents) || 0;
        if (amt <= 0) continue;
        commIds.push(String(r.id));
        totalCents += amt;
        const cur = byPartner.get(pid);
        if (cur) {
          cur.amountCents += amt;
        } else {
          byPartner.set(pid, {
            partnerId: pid,
            displayName: String(r.display_name),
            handle: String(r.handle ?? ''),
            email: String(r.email ?? ''),
            payoutRecipient: String(r.payout_recipient ?? ''),
            amountCents: amt,
          });
        }
      }

      const rows = Array.from(byPartner.values()).sort((a, b) => b.amountCents - a.amountCents);
      if (rows.length === 0) {
        return Response.json({ ok: false, message: 'No cleared commissions are ready to pay out yet.' }, { status: 400 });
      }

      const batchId = `bat_${generateRandomSlug(10)}`;
      this.state.storage.sql.exec(
        `INSERT INTO payout_batches (id, period_label, total_cents, partner_count, rail, status, notes, created_at, paid_at)
         VALUES (?, ?, ?, ?, ?, 'exported', ?, ?, NULL)`,
        batchId,
        periodLabel,
        totalCents,
        rows.length,
        rail,
        notes,
        nowIso,
      );
      for (const cid of commIds) {
        this.state.storage.sql.exec(
          `UPDATE partner_commissions SET payout_batch_id = ?, updated_at = ? WHERE id = ?`,
          batchId,
          nowIso,
          cid,
        );
      }

      const csv = buildPayoutCsv(rail, rows, periodLabel);
      return Response.json({
        ok: true,
        batch: {
          id: batchId,
          periodLabel,
          totalCents,
          partnerCount: rows.length,
          rail,
          status: 'exported',
          notes,
          createdAt: nowIso,
          paidAt: null,
        } satisfies PayoutBatchRecord,
        rows,
        csv,
      }, { status: 201 });
    }

    if (path.startsWith('/payouts/batches/') && path.endsWith('/csv') && request.method === 'GET') {
      const batchId = decodeURIComponent(path.slice('/payouts/batches/'.length, -'/csv'.length));
      const batchRow = this.state.storage.sql
        .exec(`SELECT * FROM payout_batches WHERE id = ? LIMIT 1`, batchId)
        .toArray()[0];
      if (!batchRow) {
        return Response.json({ ok: false, message: 'Payout batch not found.' }, { status: 404 });
      }
      const railParam = url.searchParams.get('rail') || String(batchRow.rail);
      const rail: PartnerPayoutRail = ['wise', 'mercury_ach', 'paypal'].includes(railParam)
        ? (railParam as PartnerPayoutRail)
        : 'wise';
      const cRows = this.state.storage.sql
        .exec(
          `SELECT c.partner_id, SUM(c.commission_cents) AS total_cents, p.display_name, p.handle, p.email, p.payout_recipient
           FROM partner_commissions c
           JOIN partners p ON p.id = c.partner_id
           WHERE c.payout_batch_id = ?
           GROUP BY c.partner_id`,
          batchId,
        )
        .toArray();
      const rows: PayoutCsvRow[] = cRows.map((r) => ({
        partnerId: String(r.partner_id),
        displayName: String(r.display_name),
        handle: String(r.handle ?? ''),
        email: String(r.email ?? ''),
        payoutRecipient: String(r.payout_recipient ?? ''),
        amountCents: Number(r.total_cents) || 0,
      }));
      const csv = buildPayoutCsv(rail, rows, String(batchRow.period_label));
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="brel-payout-${rail}-${batchId}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    if (path.startsWith('/payouts/batches/') && path.endsWith('/mark-paid') && request.method === 'POST') {
      const batchId = decodeURIComponent(path.slice('/payouts/batches/'.length, -'/mark-paid'.length));
      const batchRow = this.state.storage.sql
        .exec(`SELECT * FROM payout_batches WHERE id = ? LIMIT 1`, batchId)
        .toArray()[0];
      if (!batchRow) {
        return Response.json({ ok: false, message: 'Payout batch not found.' }, { status: 404 });
      }
      const now = new Date().toISOString();
      this.state.storage.sql.exec(
        `UPDATE payout_batches SET status = 'paid', paid_at = ? WHERE id = ?`,
        now,
        batchId,
      );
      this.state.storage.sql.exec(
        `UPDATE partner_commissions SET status = 'paid', updated_at = ? WHERE payout_batch_id = ? AND status IN ('cleared', 'pending')`,
        now,
        batchId,
      );
      return Response.json({ ok: true, id: batchId, status: 'paid', paidAt: now });
    }

    if (path === '/payouts/1099-summary.csv' && request.method === 'GET') {
      const dash = this.buildPartnersDashboard();
      const year = Number(url.searchParams.get('year')) || dash.summary.year;
      const csv = build1099SummaryCsv(
        year,
        dash.partners.map((p) => ({
          displayName: p.displayName,
          handle: p.handle,
          country: p.country,
          email: p.email,
          payoutMethod: p.payoutMethod,
          paidYtdCents: p.paidYtdCents,
        })),
      );
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="brel-1099-summary-${year}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    if (path.startsWith('/public-partner/') && request.method === 'GET') {
      const token = decodeURIComponent(path.slice('/public-partner/'.length)).trim();
      const nowIso = new Date().toISOString();
      this.promoteClearedCommissions(nowIso);
      const pRow = this.state.storage.sql
        .exec(`SELECT * FROM partners WHERE portal_token = ? LIMIT 1`, token)
        .toArray()[0];
      if (!pRow) {
        return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Creator portal not found.' }, { status: 404 });
      }
      const partnerId = String(pRow.id);
      const yearStart = `${new Date(nowIso).getUTCFullYear()}-01-01T00:00:00.000Z`;
      const linkRow = pRow.link_id
        ? this.state.storage.sql
            .exec(`SELECT domain, key, clicks FROM links WHERE id = ? LIMIT 1`, String(pRow.link_id))
            .toArray()[0]
        : undefined;
      const slug = String(linkRow?.key ?? pRow.slug ?? '');
      const domain = String(linkRow?.domain ?? 'brel.cc');
      const shortDisplay = `${domain}/${slug}`;
      const shortUrl = domain.startsWith('localhost') || domain.startsWith('127.0.0.1') ? `http://${domain}/r/${slug}` : `https://${shortDisplay}`;

      const cRows = this.state.storage.sql
        .exec(
          `SELECT id, net_amount_cents, commission_cents, status, clears_at, created_at, updated_at
           FROM partner_commissions WHERE partner_id = ? ORDER BY created_at DESC LIMIT 50`,
          partnerId,
        )
        .toArray();
      const blockedRow = this.state.storage.sql
        .exec(
          `SELECT COUNT(*) AS cnt FROM hijack_flags WHERE partner_id = ? AND resolution IN ('open', 'blocked')`,
          partnerId,
        )
        .toArray()[0];

      let orders = 0;
      let netSalesCents = 0;
      let pendingCents = 0;
      let clearedCents = 0;
      let paidYtdCents = 0;
      for (const cr of cRows) {
        const st = String(cr.status) as PartnerCommissionStatus;
        const amt = Number(cr.commission_cents) || 0;
        const net = Number(cr.net_amount_cents) || 0;
        if (st !== 'voided_refund' && st !== 'held_fraud') {
          orders += 1;
          netSalesCents += net;
        }
        if (st === 'pending') pendingCents += amt;
        else if (st === 'cleared') clearedCents += amt;
        else if (st === 'paid' && String(cr.updated_at || cr.created_at) >= yearStart) {
          paidYtdCents += amt;
        }
      }

      const payload: PublicCreatorPortalPayload = {
        ok: true,
        brandName: this.getSetting('shopify_shop_name') || this.getSetting('stripe_account_name') || 'Partner Program',
        partnerName: String(pRow.display_name),
        handle: String(pRow.handle ?? ''),
        shortUrl,
        shortDisplay,
        promoCode: String(pRow.promo_code ?? ''),
        commissionLabel: formatCommissionLabel(
          pRow.commission_type === 'flat' ? 'flat' : 'percent',
          Number(pRow.commission_bps) || 0,
          Number(pRow.commission_flat_cents) || 0,
        ),
        holdDays: Number(pRow.hold_days) || 14,
        status: pRow.status === 'paused' ? 'paused' : 'active',
        totals: {
          clicks: Number(linkRow?.clicks) || 0,
          orders,
          netSalesCents,
          pendingCents,
          clearedCents,
          paidYtdCents,
          blockedHijacksCount: Number(blockedRow?.cnt) || 0,
        },
        recentCommissions: cRows
          .filter((cr) => String(cr.status) !== 'held_fraud')
          .slice(0, 20)
          .map((cr) => ({
          id: String(cr.id),
          date: String(cr.created_at).slice(0, 10),
          netAmountCents: Number(cr.net_amount_cents) || 0,
          commissionCents: Number(cr.commission_cents) || 0,
          status: String(cr.status) as PartnerCommissionStatus,
          clearsAt: String(cr.clears_at).slice(0, 10),
        })),
      };
      return Response.json(payload, { headers: { 'Cache-Control': 'no-store' } });
    }

    // ─── BREL V2 STEP 2: AD FEEDBACK & AD SPEND ──────────────────────────────────
    if (path === '/integrations/ad-feedback' && request.method === 'GET') {
      const { config } = this.getAdFeedbackConfig(request);
      return Response.json({ ok: true, config });
    }

    if (path === '/integrations/ad-feedback/secrets' && request.method === 'GET') {
      const resolved = await this.resolveAdFeedbackSecrets(request);
      return Response.json({ ok: true, ...resolved });
    }

    if (path === '/integrations/ad-feedback' && request.method === 'PUT') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const isDisconnectOnly =
        (body.clearMetaToken === true || body.clearGoogleTokens === true) &&
        body.metaEnabled !== true &&
        body.googleEnabled !== true &&
        !body.metaAccessToken &&
        !body.googleAccessToken;
      if (isProductionEnv(this.env) && !isDisconnectOnly && getCurrentPlan() !== 'studio') {
        return Response.json(
          {
            ok: false,
            code: 'STUDIO_REQUIRED',
            message: 'Meta Conversions API and Google Ads sync are included on Brel Studio ($65/mo billed yearly).',
          },
          { status: 402 },
        );
      }
      const keys = this.resolveEncryptionKeys(request);
      if (typeof body.metaEnabled === 'boolean') this.setSetting('ad_meta_enabled', body.metaEnabled ? '1' : '0');
      if (typeof body.metaPixelId === 'string') {
        const clean = body.metaPixelId.trim().replace(/[^0-9]/g, '');
        this.setSetting('ad_meta_pixel_id', clean);
      }
      if (typeof body.metaIncludeHashedEmail === 'boolean') {
        this.setSetting('ad_meta_include_hashed_email', body.metaIncludeHashedEmail ? '1' : '0');
      }
      if (typeof body.metaAccessToken === 'string' && body.metaAccessToken.trim()) {
        const tok = body.metaAccessToken.trim();
        this.setSetting('ad_meta_access_token_enc', await encryptSecret(tok, keys.primary));
        this.setSetting('ad_meta_access_token_prefix', buildMaskSecret(tok) ?? 'configured');
      }
      if (body.clearMetaToken === true) {
        this.setSetting('ad_meta_access_token_enc', '');
        this.setSetting('ad_meta_access_token_prefix', '');
        this.setSetting('ad_meta_account_name', '');
        this.setSetting('ad_meta_pixels_json', '[]');
        this.setSetting('ad_meta_enabled', '0');
      }
      if (typeof body.metaAccountName === 'string') {
        this.setSetting('ad_meta_account_name', body.metaAccountName.trim().slice(0, 120));
      }
      if (Array.isArray(body.metaPixels)) {
        const cleanPixels = body.metaPixels
          .map((p) => {
            if (!p || typeof p !== 'object') return null;
            const rec = p as Record<string, unknown>;
            const id = typeof rec.id === 'string' ? rec.id.replace(/[^0-9]/g, '') : '';
            const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 80) : '';
            return id ? { id, name: name || `Dataset ${id}` } : null;
          })
          .filter((x): x is { id: string; name: string } => x !== null)
          .slice(0, 50);
        this.setSetting('ad_meta_pixels_json', JSON.stringify(cleanPixels));
      }

      if (typeof body.googleEnabled === 'boolean') this.setSetting('ad_google_enabled', body.googleEnabled ? '1' : '0');
      if (typeof body.googleAccountName === 'string') {
        this.setSetting('ad_google_account_name', body.googleAccountName.trim().slice(0, 120));
      }
      if (Array.isArray(body.googleAccounts)) {
        const cleanAccts = body.googleAccounts
          .map((a) => {
            if (!a || typeof a !== 'object') return null;
            const rec = a as Record<string, unknown>;
            const customerId = typeof rec.customerId === 'string' ? rec.customerId.replace(/[^0-9]/g, '') : '';
            const name = typeof rec.name === 'string' ? rec.name.trim().slice(0, 80) : '';
            return customerId ? { customerId, name: name || `Account ${customerId}` } : null;
          })
          .filter((x): x is { customerId: string; name: string } => x !== null)
          .slice(0, 50);
        this.setSetting('ad_google_accounts_json', JSON.stringify(cleanAccts));
      }
      if (typeof body.googleCustomerId === 'string') {
        this.setSetting('ad_google_customer_id', body.googleCustomerId.trim().slice(0, 32));
      }
      if (typeof body.googleConversionActionId === 'string') {
        this.setSetting('ad_google_conversion_action_id', body.googleConversionActionId.trim().slice(0, 80));
      }
      if (typeof body.googleDeveloperToken === 'string' && body.googleDeveloperToken.trim()) {
        const tok = body.googleDeveloperToken.trim();
        this.setSetting('ad_google_dev_token_enc', await encryptSecret(tok, keys.primary));
        this.setSetting('ad_google_dev_token_prefix', buildMaskSecret(tok) ?? 'configured');
      }
      if (typeof body.googleAccessToken === 'string' && body.googleAccessToken.trim()) {
        const tok = body.googleAccessToken.trim();
        this.setSetting('ad_google_access_token_enc', await encryptSecret(tok, keys.primary));
        this.setSetting('ad_google_access_token_prefix', buildMaskSecret(tok) ?? 'configured');
      }
      if (typeof body.googleRefreshToken === 'string' && body.googleRefreshToken.trim()) {
        const tok = body.googleRefreshToken.trim();
        this.setSetting('ad_google_refresh_token_enc', await encryptSecret(tok, keys.primary));
      }
      if (typeof body.googleAccessExpiresAt === 'string') {
        this.setSetting('ad_google_access_expires_at', body.googleAccessExpiresAt.trim().slice(0, 40));
      }
      if (body.clearGoogleTokens === true) {
        this.setSetting('ad_google_dev_token_enc', '');
        this.setSetting('ad_google_dev_token_prefix', '');
        this.setSetting('ad_google_access_token_enc', '');
        this.setSetting('ad_google_access_token_prefix', '');
        this.setSetting('ad_google_refresh_token_enc', '');
        this.setSetting('ad_google_access_expires_at', '');
        this.setSetting('ad_google_account_name', '');
        this.setSetting('ad_google_accounts_json', '[]');
        this.setSetting('ad_google_enabled', '0');
      }

      const { config } = this.getAdFeedbackConfig(request);
      return Response.json({ ok: true, config });
    }

    if (path === '/integrations/google-ads/conversions.csv' && request.method === 'GET') {
      if (isProductionEnv(this.env) && getCurrentPlan() !== 'studio') {
        return Response.json(
          {
            ok: false,
            code: 'STUDIO_REQUIRED',
            message: 'Google Ads offline conversion CSV exports are included on Brel Studio ($65/mo billed yearly).',
          },
          { status: 402 },
        );
      }
      const convName = sanitizeStr(url.searchParams.get('name'), 80) ?? 'Brel Purchase';
      const rows = this.state.storage.sql
        .exec(
          `SELECT gclid, created_at, effective_cents, currency FROM sales_records
           WHERE gclid != '' AND status NOT IN ('refunded', 'disputed', 'dispute_lost') AND effective_cents > 0
           ORDER BY created_at DESC LIMIT 1000`,
        )
        .toArray();
      const csv = buildGoogleAdsOfflineCsv(
        convName,
        rows.map((r) => ({
          gclid: String(r.gclid),
          conversionTimeIso: String(r.created_at),
          netCents: Number(r.effective_cents) || 0,
          currency: String(r.currency || 'USD'),
        })),
      );
      return new Response(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="brel-google-ads-conversions.csv"',
          'Cache-Control': 'no-store',
        },
      });
    }

    if (path.startsWith('/sales/') && path.endsWith('/ad-feedback-context') && request.method === 'GET') {
      const saleId = decodeURIComponent(path.slice('/sales/'.length, -'/ad-feedback-context'.length));
      const row = this.state.storage.sql
        .exec(`SELECT id, net_amount_cents, currency, fbclid, gclid, created_at FROM sales_records WHERE id = ? LIMIT 1`, saleId)
        .toArray()[0];
      if (!row) {
        return Response.json({ ok: false }, { status: 404 });
      }
      return Response.json({
        ok: true,
        sale: {
          id: String(row.id),
          netCents: Number(row.net_amount_cents) || 0,
          currency: String(row.currency || 'usd'),
          fbclid: String(row.fbclid || ''),
          gclid: String(row.gclid || ''),
          createdAt: String(row.created_at || new Date().toISOString()),
        },
      });
    }

    if (path === '/ad-conversion-logs' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const saleId = sanitizeStr(body.saleId, 80) ?? '';
      const platform = body.platform === 'google' ? 'google' : 'meta';
      if (saleId) {
        const existing = this.state.storage.sql
          .exec(`SELECT id FROM ad_conversion_logs WHERE sale_id = ? AND platform = ? AND status = 'sent' LIMIT 1`, saleId, platform)
          .toArray()[0];
        if (existing) {
          return Response.json({ ok: true, deduped: true });
        }
      }
      const id = `acl_${generateRandomSlug(10)}`;
      const now = new Date().toISOString();
      this.state.storage.sql.exec(
        `INSERT INTO ad_conversion_logs (
          id, sale_id, platform, event_id, click_token, value_cents, currency, status, http_status, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        saleId,
        platform,
        sanitizeStr(body.eventId, 120) ?? id,
        sanitizeStr(body.clickToken, 180) ?? '',
        Math.max(0, Math.round(Number(body.valueCents) || 0)),
        (sanitizeStr(body.currency, 8) ?? 'USD').toUpperCase(),
        ['sent', 'failed', 'skipped'].includes(String(body.status)) ? String(body.status) : 'skipped',
        Math.round(Number(body.httpStatus) || 0),
        sanitizeStr(body.errorMessage, 240) ?? '',
        now,
      );
      return Response.json({ ok: true, id });
    }

    if (path === '/ad-spend' && request.method === 'GET') {
      const rows = this.state.storage.sql
        .exec(`SELECT * FROM ad_spend_entries ORDER BY spend_date DESC, created_at DESC LIMIT 200`)
        .toArray();
      const entries: AdSpendEntryRecord[] = rows.map((r) => ({
        id: String(r.id),
        spendDate: String(r.spend_date),
        platform: (['meta', 'google', 'tiktok'].includes(String(r.platform)) ? String(r.platform) : 'other') as AdSpendEntryRecord['platform'],
        campaignName: String(r.campaign_name ?? ''),
        spendCents: Number(r.spend_cents) || 0,
        notes: String(r.notes ?? ''),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));
      return Response.json({ ok: true, entries });
    }

    if (path === '/ad-spend' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const spendDate = sanitizeStr(body.spendDate, 16) ?? new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(spendDate)) {
        return Response.json({ ok: false, message: 'Date must be YYYY-MM-DD.' }, { status: 400 });
      }
      const platform = ['meta', 'google', 'tiktok'].includes(String(body.platform)) ? String(body.platform) : 'other';
      const spendCents = Math.round(Number(body.spendCents) || 0);
      if (spendCents <= 0) {
        return Response.json({ ok: false, message: 'Spend amount must be greater than $0.' }, { status: 400 });
      }
      const campaignName = sanitizeStr(body.campaignName, 120) ?? '';
      const notes = sanitizeStr(body.notes, 200) ?? '';
      const id = `spd_${generateRandomSlug(10)}`;
      const now = new Date().toISOString();
      this.state.storage.sql.exec(
        `INSERT INTO ad_spend_entries (id, spend_date, platform, campaign_name, spend_cents, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        spendDate,
        platform,
        campaignName,
        spendCents,
        notes,
        now,
        now,
      );
      return Response.json({
        ok: true,
        entry: { id, spendDate, platform, campaignName, spendCents, notes, createdAt: now, updatedAt: now },
      }, { status: 201 });
    }

    if (path === '/ad-spend/import-csv' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const csvText = typeof body.csv === 'string' ? body.csv : '';
      const parsed = parseAdSpendCsv(csvText);
      const now = new Date().toISOString();
      for (const row of parsed.rows) {
        this.state.storage.sql.exec(
          `INSERT INTO ad_spend_entries (id, spend_date, platform, campaign_name, spend_cents, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          `spd_${generateRandomSlug(10)}`,
          row.spendDate,
          row.platform,
          row.campaignName,
          row.spendCents,
          row.notes,
          now,
          now,
        );
      }
      return Response.json({ ok: true, imported: parsed.rows.length, skipped: parsed.skipped });
    }

    if (path.startsWith('/ad-spend/') && request.method === 'DELETE') {
      const id = decodeURIComponent(path.slice('/ad-spend/'.length));
      this.state.storage.sql.exec(`DELETE FROM ad_spend_entries WHERE id = ?`, id);
      return Response.json({ ok: true });
    }

    if (path === '/registry/clear-workspace' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const ws = sanitizeStr(body.workspaceSlug, 64);
      if (ws) {
        this.state.storage.sql.exec(`DELETE FROM slug_registry WHERE workspace_slug = ?`, ws);
      }
      return Response.json({ ok: true });
    }

    if (path.startsWith('/registry/')) {
      const slug = normalizeSlug(decodeURIComponent(path.slice('/registry/'.length)));
      if (!slug) {
        return Response.json({ ok: false, message: 'Invalid slug.' }, { status: 400 });
      }
      if (request.method === 'GET') {
        const row = this.state.storage.sql
          .exec(`SELECT workspace_slug FROM slug_registry WHERE slug = ?`, slug)
          .toArray()[0];
        if (!row) {
          return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Slug not registered.' }, { status: 404 });
        }
        return Response.json({ ok: true, workspaceSlug: String(row.workspace_slug) });
      }
      if (request.method === 'PUT') {
        const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
        const ws = sanitizeStr(body.workspaceSlug, 64);
        const force = body.force === true;
        if (!ws) {
          return Response.json({ ok: false, message: 'workspaceSlug required.' }, { status: 400 });
        }
        const existing = this.state.storage.sql
          .exec(`SELECT workspace_slug FROM slug_registry WHERE slug = ?`, slug)
          .toArray()[0];
        if (existing && String(existing.workspace_slug) !== ws && !force) {
          return Response.json(
            { ok: false, code: 'KEY_EXISTS', message: `Short slug "${slug}" is already claimed.` },
            { status: 409 },
          );
        }
        const now = new Date().toISOString();
        this.state.storage.sql.exec(
          `INSERT INTO slug_registry (slug, workspace_slug, updated_at) VALUES (?, ?, ?)
           ON CONFLICT(slug) DO UPDATE SET workspace_slug = excluded.workspace_slug, updated_at = excluded.updated_at`,
          slug,
          ws,
          now,
        );
        return Response.json({ ok: true, slug, workspaceSlug: ws });
      }
      if (request.method === 'DELETE') {
        const ws = sanitizeStr(url.searchParams.get('workspaceSlug'), 64);
        if (ws) {
          this.state.storage.sql.exec(`DELETE FROM slug_registry WHERE slug = ? AND workspace_slug = ?`, slug, ws);
        } else {
          this.state.storage.sql.exec(`DELETE FROM slug_registry WHERE slug = ?`, slug);
        }
        return Response.json({ ok: true });
      }
    }

    return Response.json({ ok: false, code: 'NOT_FOUND', message: 'DO route not found.' }, { status: 404 });
  }
}
