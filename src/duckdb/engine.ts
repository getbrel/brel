import * as duckdb from '@duckdb/duckdb-wasm';
import type {
  AnalyticsEventRecord,
  AnalyticsSaleRecord,
  FolderRecord,
  ShortLinkRecord,
  TagRecord,
} from '../api.js';
import {
  aggregateLinks,
  aggregateQrSplit,
  aggregateRates,
  aggregateTotals,
  LOST_SALE_STATUSES,
  REFUND_SALE_STATUSES,
  type LinkPerfRow,
  type PeriodTotals,
  type RateDimension,
  type RateRow,
  type TimeRange,
} from '../analytics/insights.js';
import {
  aggregateBuyingHeatmap,
  aggregateGroupRollup,
  aggregateMoneyWaterfall,
  aggregateRecovery,
  aggregateTimeToPurchase,
  buildHeatmapFromBuckets,
  EMPTY_HEATMAP,
  EMPTY_LAG,
  EMPTY_RECOVERY,
  EMPTY_WATERFALL,
  RECOVERY_LABELS,
  summarizeLagSeconds,
  type GroupBy,
  type GroupRollupRow,
  type HeatmapResult,
  type MoneyWaterfall,
  type RecoveryBucket,
  type RecoverySummary,
  type TimeToPurchaseResult,
} from '../analytics/phase2.js';
import {
  aggregateBuyerCohorts,
  aggregateLinkLtv,
  EMPTY_COHORTS,
  type BuyerCohortSummary,
  type LinkLtvRow,
} from '../analytics/phase3.js';

const LOST_SQL = LOST_SALE_STATUSES.map((s) => `'${s}'`).join(', ');
const REFUND_SQL = REFUND_SALE_STATUSES.map((s) => `'${s}'`).join(', ');

/** Shared aggregate columns for Phase 1 analytics (orders, refunds, net). */
const PERF_COLUMNS = `
  CAST(COALESCE(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS clicks,
  CAST(COALESCE(SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS leads,
  CAST(COALESCE(SUM(CASE WHEN event_type = 'sale' AND COALESCE(sale_status, '') NOT IN (${LOST_SQL}) THEN 1 ELSE 0 END), 0) AS DOUBLE) AS orders,
  CAST(COALESCE(SUM(CASE WHEN event_type = 'sale' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS all_orders,
  CAST(COALESCE(SUM(CASE WHEN event_type = 'sale' AND COALESCE(sale_status, '') IN (${REFUND_SQL}) THEN 1 ELSE 0 END), 0) AS DOUBLE) AS refunded_orders,
  CAST(COALESCE(SUM(CASE WHEN event_type = 'sale' THEN sale_amount_cents ELSE 0 END), 0) AS DOUBLE) AS net_cents`;

function rowToTotals(r: Record<string, unknown> | undefined): PeriodTotals {
  return {
    clicks: Number(r?.clicks) || 0,
    leads: Number(r?.leads) || 0,
    orders: Number(r?.orders) || 0,
    allOrders: Number(r?.all_orders) || 0,
    refundedOrders: Number(r?.refunded_orders) || 0,
    netCents: Number(r?.net_cents) || 0,
  };
}

const RATE_DIMENSION_COL: Record<RateDimension, string> = {
  device: 'device',
  os: 'os',
  browser: 'browser',
  country: 'country',
  city: 'city',
};

export type IntervalKey = '1h' | '24h' | '7d' | '30d' | '90d' | 'all';
export type MetricTab = 'clicks' | 'leads' | 'sales';
export type BreakdownDimension =
  | 'slug'
  | 'url'
  | 'country'
  | 'region'
  | 'city'
  | 'continent'
  | 'device'
  | 'browser'
  | 'os'
  | 'referer'
  | 'utmSource'
  | 'utmMedium'
  | 'utmCampaign'
  | 'colo'
  | 'qr';

export interface AnalyticsFilters {
  interval: IntervalKey;
  slug?: string;
  url?: string;
  country?: string;
  region?: string;
  city?: string;
  continent?: string;
  device?: string;
  browser?: string;
  os?: string;
  referer?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  colo?: string;
  qr?: string;
  folderId?: string;
  tagId?: string;
}

export interface OverviewTotals {
  clicks: number;
  leads: number;
  sales: number;
  saleAmountCents: number;
}

export interface TimeSeriesPoint {
  bucket: string;
  clicks: number;
  leads: number;
  sales: number;
  saleAmountCents: number;
}

export interface BreakdownRow {
  key: string;
  clicks: number;
  leads: number;
  sales: number;
  saleAmountCents: number;
  value: number;
}

export interface SqlQueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  durationMs: number;
  engine: 'duckdb-wasm' | 'fallback';
}

export interface EngineStatus {
  ready: boolean;
  initializing: boolean;
  engine: 'duckdb-wasm' | 'fallback';
  version: string;
  eventRows: number;
  linkRows: number;
  lastQueryMs: number;
  error: string | null;
}

const DIMENSION_COL: Record<BreakdownDimension, string> = {
  slug: 'slug',
  url: 'url',
  country: 'country',
  region: 'region',
  city: 'city',
  continent: 'continent',
  device: 'device',
  browser: 'browser',
  os: 'os',
  referer: 'referer',
  utmSource: 'utm_source',
  utmMedium: 'utm_medium',
  utmCampaign: 'utm_campaign',
  colo: 'colo',
  qr: 'CAST(qr AS VARCHAR)',
};

function escapeSqlLiteral(raw: string): string {
  return `'${raw.replaceAll('\0', '').replaceAll("'", "''")}'`;
}

function normalizeCell(val: unknown): unknown {
  if (typeof val === 'bigint') {
    return Number(val);
  }
  if (val instanceof Uint32Array && val.length === 4) {
    const low = BigInt(val[0] ?? 0) + (BigInt(val[1] ?? 0) << 32n);
    const high = BigInt(val[2] ?? 0) + (BigInt(val[3] ?? 0) << 32n);
    const combined = (high << 64n) + low;
    const maxSigned = 1n << 127n;
    return Number(combined >= maxSigned ? combined - (1n << 128n) : combined);
  }
  if (val instanceof Int32Array && val.length === 4) {
    const u = new Uint32Array(val.buffer, val.byteOffset, 4);
    const low = BigInt(u[0] ?? 0) + (BigInt(u[1] ?? 0) << 32n);
    const high = BigInt(u[2] ?? 0) + (BigInt(u[3] ?? 0) << 32n);
    const combined = (high << 64n) + low;
    const maxSigned = 1n << 127n;
    return Number(combined >= maxSigned ? combined - (1n << 128n) : combined);
  }
  if (val instanceof Date) {
    return val.toISOString();
  }
  return val;
}

function arrowToPlainRows(table: { toArray(): unknown[]; schema: { fields: Array<{ name: string }> } }): {
  columns: string[];
  rows: Record<string, unknown>[];
} {
  const columns = table.schema.fields.map((f) => f.name);
  const rawRows = table.toArray() as Array<{ toJSON(): Record<string, unknown> } | Record<string, unknown>>;
  const rows = rawRows.map((row) => {
    const obj = typeof (row as { toJSON?: unknown }).toJSON === 'function'
      ? (row as { toJSON(): Record<string, unknown> }).toJSON()
      : (row as Record<string, unknown>);
    const clean: Record<string, unknown> = {};
    for (const col of columns) {
      clean[col] = normalizeCell(obj[col]);
    }
    return clean;
  });
  return { columns, rows };
}

function toSqlTimestamp(ms: number): string {
  return `TIMESTAMP ${escapeSqlLiteral(new Date(ms).toISOString().replace('Z', ''))}`;
}

/**
 * Builds the WHERE clause for the dashboard filters. When `range` is given it
 * replaces the rolling interval cutoff (used for prior-period comparisons).
 */
export function buildWhereClause(filters: AnalyticsFilters, range?: TimeRange, tablePrefix = ''): string {
  const p = tablePrefix;
  const clauses: string[] = ['1=1'];

  if (range) {
    clauses.push(`${p}ts >= ${toSqlTimestamp(range.startMs)}`, `${p}ts < ${toSqlTimestamp(range.endMs)}`);
  } else if (filters.interval !== 'all') {
    const now = Date.now();
    const msMap: Record<Exclude<IntervalKey, 'all'>, number> = {
      '1h': 3600_000,
      '24h': 86400_000,
      '7d': 7 * 86400_000,
      '30d': 30 * 86400_000,
      '90d': 90 * 86400_000,
    };
    const cutoff = new Date(now - msMap[filters.interval]).toISOString().replace('Z', '');
    clauses.push(`${p}ts >= TIMESTAMP ${escapeSqlLiteral(cutoff)}`);
  }

  const eqMap: Array<[keyof AnalyticsFilters, string]> = [
    ['slug', 'slug'],
    ['url', 'url'],
    ['country', 'country'],
    ['region', 'region'],
    ['city', 'city'],
    ['continent', 'continent'],
    ['device', 'device'],
    ['browser', 'browser'],
    ['os', 'os'],
    ['referer', 'referer'],
    ['utmSource', 'utm_source'],
    ['utmMedium', 'utm_medium'],
    ['utmCampaign', 'utm_campaign'],
    ['colo', 'colo'],
  ];

  for (const [field, col] of eqMap) {
    const val = filters[field];
    if (typeof val === 'string' && val.length > 0) {
      if (val === '(none)') {
        clauses.push(`COALESCE(${p}${col}, '') = ''`);
      } else {
        clauses.push(`${p}${col} = ${escapeSqlLiteral(val)}`);
      }
    }
  }

  if (filters.qr === '0' || filters.qr === '1') {
    clauses.push(`${p}qr = ${filters.qr === '1' ? 1 : 0}`);
  }

  if (filters.folderId) {
    if (filters.folderId === '(none)') {
      clauses.push(`${p}link_id IN (SELECT id FROM links WHERE COALESCE(folder_id, '') = '')`);
    } else {
      clauses.push(`${p}link_id IN (SELECT id FROM links WHERE folder_id = ${escapeSqlLiteral(filters.folderId)})`);
    }
  }

  if (filters.tagId) {
    if (filters.tagId === '(none)') {
      clauses.push(`${p}link_id NOT IN (SELECT link_id FROM link_tags)`);
    } else {
      clauses.push(`${p}link_id IN (SELECT link_id FROM link_tags WHERE tag_id = ${escapeSqlLiteral(filters.tagId)})`);
    }
  }

  return clauses.join(' AND ');
}

function buildSalesWhereClause(filters: AnalyticsFilters, range?: TimeRange): string {
  const clauses: string[] = ['1=1'];

  if (range) {
    clauses.push(`s.created_at >= ${toSqlTimestamp(range.startMs)}`, `s.created_at < ${toSqlTimestamp(range.endMs)}`);
  } else if (filters.interval !== 'all') {
    const msMap: Record<Exclude<IntervalKey, 'all'>, number> = {
      '1h': 3600_000,
      '24h': 86400_000,
      '7d': 7 * 86400_000,
      '30d': 30 * 86400_000,
      '90d': 90 * 86400_000,
    };
    clauses.push(`s.created_at >= ${toSqlTimestamp(Date.now() - msMap[filters.interval])}`);
  }

  if (filters.slug) {
    if (filters.slug === '(none)') clauses.push(`COALESCE(s.slug, '') = ''`);
    else clauses.push(`s.slug = ${escapeSqlLiteral(filters.slug)}`);
  }

  if (filters.folderId) {
    if (filters.folderId === '(none)') {
      clauses.push(`s.link_id IN (SELECT id FROM links WHERE COALESCE(folder_id, '') = '')`);
    } else {
      clauses.push(`s.link_id IN (SELECT id FROM links WHERE folder_id = ${escapeSqlLiteral(filters.folderId)})`);
    }
  }

  if (filters.tagId) {
    if (filters.tagId === '(none)') {
      clauses.push(`s.link_id NOT IN (SELECT link_id FROM link_tags)`);
    } else {
      clauses.push(`s.link_id IN (SELECT link_id FROM link_tags WHERE tag_id = ${escapeSqlLiteral(filters.tagId)})`);
    }
  }

  const utmMap: Array<[keyof AnalyticsFilters, string]> = [
    ['utmSource', 'utm_source'],
    ['utmMedium', 'utm_medium'],
    ['utmCampaign', 'utm_campaign'],
  ];
  for (const [field, col] of utmMap) {
    const val = filters[field];
    if (typeof val === 'string' && val.length > 0) {
      const expr = `COALESCE(NULLIF(e.${col}, ''), l.${col}, '')`;
      if (val === '(none)') clauses.push(`${expr} = ''`);
      else clauses.push(`${expr} = ${escapeSqlLiteral(val)}`);
    }
  }

  const evMap: Array<[keyof AnalyticsFilters, string]> = [
    ['url', 'e.url'],
    ['country', 'e.country'],
    ['region', 'e.region'],
    ['city', 'e.city'],
    ['continent', 'e.continent'],
    ['device', 'e.device'],
    ['browser', 'e.browser'],
    ['os', 'e.os'],
    ['referer', 'e.referer'],
    ['colo', 'e.colo'],
  ];
  for (const [field, col] of evMap) {
    const val = filters[field];
    if (typeof val === 'string' && val.length > 0) {
      if (val === '(none)') clauses.push(`COALESCE(${col}, '') = ''`);
      else clauses.push(`${col} = ${escapeSqlLiteral(val)}`);
    }
  }

  if (filters.qr === '0' || filters.qr === '1') {
    clauses.push(`e.qr = ${filters.qr === '1' ? 1 : 0}`);
  }

  return clauses.join(' AND ');
}

function buildPrefixedEventsWhereClause(filters: AnalyticsFilters, range?: TimeRange): string {
  return buildWhereClause(filters, range, 'e.');
}

function getBucketFormat(interval: IntervalKey): { sqlExpr: string; labelStep: string } {
  if (interval === '1h') {
    return { sqlExpr: `strftime(ts, '%Y-%m-%d %H:%M')`, labelStep: 'minute' };
  }
  if (interval === '24h') {
    return { sqlExpr: `strftime(date_trunc('hour', ts), '%Y-%m-%d %H:00')`, labelStep: 'hour' };
  }
  return { sqlExpr: `strftime(date_trunc('day', ts), '%Y-%m-%d')`, labelStep: 'day' };
}

class EdgeDuckDbEngine {
  private db: duckdb.AsyncDuckDB | null = null;
  private conn: duckdb.AsyncDuckDBConnection | null = null;
  private initPromise: Promise<void> | null = null;
  private loadPromise: Promise<void> | null = null;
  private workerUrl: string | null = null;
  private version = 'initializing';
  private engineMode: 'duckdb-wasm' | 'fallback' = 'duckdb-wasm';
  private initError: string | null = null;
  private cachedEvents: AnalyticsEventRecord[] = [];
  private cachedLinks: ShortLinkRecord[] = [];
  private cachedSales: AnalyticsSaleRecord[] = [];
  private cachedFolders: FolderRecord[] = [];
  private cachedTags: TagRecord[] = [];
  private lastQueryMs = 0;

  async init(): Promise<void> {
    if (this.db && this.conn) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      try {
        const bundles = duckdb.getJsDelivrBundles();
        const bundle = await duckdb.selectBundle({
          mvp: bundles.mvp,
          eh: bundles.eh,
        });

        if (!bundle.mainWorker) {
          throw new Error('DuckDB bundle missing mainWorker URL.');
        }

        const workerBlob = new Blob([`importScripts("${bundle.mainWorker}");`], {
          type: 'text/javascript',
        });
        this.workerUrl = URL.createObjectURL(workerBlob);
        const worker = new Worker(this.workerUrl);
        const logger = new duckdb.VoidLogger();
        const db = new duckdb.AsyncDuckDB(logger, worker);

        await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
        const conn = await db.connect();
        await conn.query(`
          CREATE TABLE IF NOT EXISTS events (
            id VARCHAR, event_type VARCHAR, link_id VARCHAR, slug VARCHAR, url VARCHAR,
            ts TIMESTAMP, country VARCHAR, region VARCHAR, city VARCHAR, continent VARCHAR,
            device VARCHAR, browser VARCHAR, os VARCHAR, referer VARCHAR, referer_url VARCHAR,
            qr INTEGER, utm_source VARCHAR, utm_medium VARCHAR, utm_campaign VARCHAR,
            colo VARCHAR, latency_ms INTEGER, route_reason VARCHAR, customer_id VARCHAR,
            event_name VARCHAR, sale_amount_cents DOUBLE, sale_status VARCHAR, click_id VARCHAR,
            attribution_source VARCHAR, ad_platform VARCHAR, click_token_type VARCHAR,
            landing_path VARCHAR, referrer_host VARCHAR
          );
          CREATE TABLE IF NOT EXISTS links (
            id VARCHAR, domain VARCHAR, slug VARCHAR, url VARCHAR, title VARCHAR,
            folder_id VARCHAR, utm_source VARCHAR, utm_medium VARCHAR, utm_campaign VARCHAR,
            promo_code VARCHAR, cost_cents DOUBLE, track_conversion BOOLEAN, clicks INTEGER, leads INTEGER,
            sales INTEGER, sale_amount_cents DOUBLE, created_at TIMESTAMP
          );
          CREATE TABLE IF NOT EXISTS folders (
            id VARCHAR, name VARCHAR, cost_cents DOUBLE
          );
          CREATE TABLE IF NOT EXISTS tags (
            id VARCHAR, name VARCHAR, color VARCHAR
          );
          CREATE TABLE IF NOT EXISTS link_tags (
            link_id VARCHAR, tag_id VARCHAR
          );
          CREATE TABLE IF NOT EXISTS sales (
            id VARCHAR, event_id VARCHAR, link_id VARCHAR, slug VARCHAR, buyer_key VARCHAR,
            click_id VARCHAR, invoice_id VARCHAR, payment_processor VARCHAR, shopify_order_id VARCHAR,
            currency VARCHAR, gross_amount_cents DOUBLE, tax_cents DOUBLE, net_amount_cents DOUBLE,
            refunded_cents DOUBLE, effective_cents DOUBLE, status VARCHAR, attribution_source VARCHAR,
            buyer_order_number INTEGER, is_repeat_buyer BOOLEAN,
            created_at TIMESTAMP, updated_at TIMESTAMP
          );
        `);

        this.db = db;
        this.conn = conn;
        this.version = await db.getVersion();
        this.engineMode = 'duckdb-wasm';
        this.initError = null;
      } catch (err) {
        this.engineMode = 'fallback';
        this.version = 'js-fallback';
        this.initError = err instanceof Error ? err.message : String(err);
      }
    })();

    return this.initPromise;
  }

  getStatus(): EngineStatus {
    return {
      ready: Boolean(this.db || this.engineMode === 'fallback'),
      initializing: Boolean(this.initPromise && !this.db && this.engineMode !== 'fallback'),
      engine: this.engineMode,
      version: this.version,
      eventRows: this.cachedEvents.length,
      linkRows: this.cachedLinks.length,
      lastQueryMs: this.lastQueryMs,
      error: this.initError,
    };
  }

  async loadDataset(
    events: AnalyticsEventRecord[],
    links: ShortLinkRecord[],
    sales: AnalyticsSaleRecord[] = [],
    folders: FolderRecord[] = [],
    tags: TagRecord[] = [],
  ): Promise<void> {
    const run = (this.loadPromise ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        this.cachedEvents = events;
        this.cachedLinks = links;
        this.cachedSales = sales;
        this.cachedFolders = folders;
        this.cachedTags = tags;
        await this.init();

        if (!this.db || !this.conn) return;

        const mappedEvents = events.map((e) => ({
          id: e.id,
          event_type: e.eventType,
          link_id: e.linkId,
          slug: e.slug,
          url: e.url,
          ts: e.timestamp.replace('Z', ''),
          country: e.country,
          region: e.region,
          city: e.city,
          continent: e.continent,
          device: e.device,
          browser: e.browser,
          os: e.os,
          referer: e.referer,
          referer_url: e.refererUrl,
          qr: e.qr,
          utm_source: e.utmSource,
          utm_medium: e.utmMedium,
          utm_campaign: e.utmCampaign,
          colo: e.colo,
          latency_ms: e.latencyMs,
          route_reason: e.routeReason,
          customer_id: e.customerId,
          event_name: e.eventName,
          sale_amount_cents: e.saleAmountCents,
          sale_status: e.saleStatus ?? '',
          click_id: e.clickId ?? '',
          attribution_source: e.attributionSource ?? '',
          ad_platform: e.adPlatform ?? '',
          click_token_type: e.clickTokenType ?? '',
          landing_path: e.landingPath ?? '',
          referrer_host: e.referrerHost ?? '',
        }));

        const mappedLinks = links.map((l) => ({
          id: l.id,
          domain: l.domain,
          slug: l.key,
          url: l.url,
          title: l.title ?? '',
          folder_id: l.folderId ?? '',
          utm_source: l.utmSource ?? '',
          utm_medium: l.utmMedium ?? '',
          utm_campaign: l.utmCampaign ?? '',
          promo_code: l.promoCode ?? '',
          cost_cents: l.costCents ?? null,
          track_conversion: l.trackConversion,
          clicks: l.clicks,
          leads: l.leads,
          sales: l.sales,
          sale_amount_cents: l.saleAmountCents,
          created_at: l.createdAt.replace('Z', ''),
        }));

        const mappedFolders = folders.map((f) => ({ id: f.id, name: f.name, cost_cents: f.costCents ?? null }));
        const mappedTags = tags.map((t) => ({ id: t.id, name: t.name, color: t.color }));
        const mappedLinkTags: Array<{ link_id: string; tag_id: string }> = [];
        for (const l of links) {
          for (const tid of l.tagIds ?? []) {
            if (tid) mappedLinkTags.push({ link_id: l.id, tag_id: tid });
          }
        }
        const mappedSales = sales.map((s) => ({
          id: s.id,
          event_id: s.eventId,
          link_id: s.linkId,
          slug: s.slug,
          buyer_key: s.buyerKey,
          click_id: s.clickId,
          invoice_id: s.invoiceId,
          payment_processor: s.paymentProcessor,
          shopify_order_id: s.shopifyOrderId,
          currency: s.currency,
          gross_amount_cents: s.grossAmountCents,
          tax_cents: s.taxCents,
          net_amount_cents: s.netAmountCents,
          refunded_cents: s.refundedCents,
          effective_cents: s.effectiveCents,
          status: s.status ?? '',
          attribution_source: s.attributionSource ?? '',
          buyer_order_number: Number(s.buyerOrderNumber) || 1,
          is_repeat_buyer: Boolean(s.isRepeatBuyer),
          created_at: s.createdAt.replace('Z', ''),
          updated_at: s.updatedAt.replace('Z', ''),
        }));

        if (mappedEvents.length > 0) {
          await this.db.registerFileText('events.json', JSON.stringify(mappedEvents));
          try {
            await this.conn.query(`
              CREATE OR REPLACE TABLE events AS
              SELECT
                CAST(id AS VARCHAR) AS id,
                CAST(event_type AS VARCHAR) AS event_type,
                CAST(link_id AS VARCHAR) AS link_id,
                CAST(slug AS VARCHAR) AS slug,
                CAST(url AS VARCHAR) AS url,
                CAST(REPLACE(REPLACE(CAST(ts AS VARCHAR), 'Z', ''), '+00:00', '') AS TIMESTAMP) AS ts,
                CAST(country AS VARCHAR) AS country,
                CAST(region AS VARCHAR) AS region,
                CAST(city AS VARCHAR) AS city,
                CAST(continent AS VARCHAR) AS continent,
                CAST(device AS VARCHAR) AS device,
                CAST(browser AS VARCHAR) AS browser,
                CAST(os AS VARCHAR) AS os,
                CAST(referer AS VARCHAR) AS referer,
                CAST(referer_url AS VARCHAR) AS referer_url,
                CAST(qr AS INTEGER) AS qr,
                CAST(utm_source AS VARCHAR) AS utm_source,
                CAST(utm_medium AS VARCHAR) AS utm_medium,
                CAST(utm_campaign AS VARCHAR) AS utm_campaign,
                CAST(colo AS VARCHAR) AS colo,
                CAST(latency_ms AS INTEGER) AS latency_ms,
                CAST(route_reason AS VARCHAR) AS route_reason,
                CAST(customer_id AS VARCHAR) AS customer_id,
                CAST(event_name AS VARCHAR) AS event_name,
                CAST(sale_amount_cents AS DOUBLE) AS sale_amount_cents,
                CAST(sale_status AS VARCHAR) AS sale_status,
                CAST(click_id AS VARCHAR) AS click_id,
                CAST(COALESCE(attribution_source, '') AS VARCHAR) AS attribution_source,
                CAST(COALESCE(ad_platform, '') AS VARCHAR) AS ad_platform,
                CAST(COALESCE(click_token_type, '') AS VARCHAR) AS click_token_type,
                CAST(COALESCE(landing_path, '') AS VARCHAR) AS landing_path,
                CAST(COALESCE(referrer_host, '') AS VARCHAR) AS referrer_host
              FROM read_json_auto('events.json')
            `);
          } finally {
            await this.db.dropFile('events.json').catch(() => {});
          }
        } else {
          await this.conn.query(`
            CREATE OR REPLACE TABLE events (
              id VARCHAR, event_type VARCHAR, link_id VARCHAR, slug VARCHAR, url VARCHAR,
              ts TIMESTAMP, country VARCHAR, region VARCHAR, city VARCHAR, continent VARCHAR,
              device VARCHAR, browser VARCHAR, os VARCHAR, referer VARCHAR, referer_url VARCHAR,
              qr INTEGER, utm_source VARCHAR, utm_medium VARCHAR, utm_campaign VARCHAR,
              colo VARCHAR, latency_ms INTEGER, route_reason VARCHAR, customer_id VARCHAR,
              event_name VARCHAR, sale_amount_cents DOUBLE, sale_status VARCHAR, click_id VARCHAR,
              attribution_source VARCHAR, ad_platform VARCHAR, click_token_type VARCHAR,
              landing_path VARCHAR, referrer_host VARCHAR
            )
          `);
        }

        if (mappedLinks.length > 0) {
          await this.db.registerFileText('links.json', JSON.stringify(mappedLinks));
          try {
            await this.conn.query(`
              CREATE OR REPLACE TABLE links AS
              SELECT
                CAST(id AS VARCHAR) AS id,
                CAST(domain AS VARCHAR) AS domain,
                CAST(slug AS VARCHAR) AS slug,
                CAST(url AS VARCHAR) AS url,
                CAST(title AS VARCHAR) AS title,
                CAST(folder_id AS VARCHAR) AS folder_id,
                CAST(utm_source AS VARCHAR) AS utm_source,
                CAST(utm_medium AS VARCHAR) AS utm_medium,
                CAST(utm_campaign AS VARCHAR) AS utm_campaign,
                CAST(promo_code AS VARCHAR) AS promo_code,
                TRY_CAST(cost_cents AS DOUBLE) AS cost_cents,
                CAST(track_conversion AS BOOLEAN) AS track_conversion,
                CAST(clicks AS INTEGER) AS clicks,
                CAST(leads AS INTEGER) AS leads,
                CAST(sales AS INTEGER) AS sales,
                CAST(sale_amount_cents AS DOUBLE) AS sale_amount_cents,
                CAST(REPLACE(REPLACE(CAST(created_at AS VARCHAR), 'Z', ''), '+00:00', '') AS TIMESTAMP) AS created_at
              FROM read_json_auto('links.json')
            `);
          } finally {
            await this.db.dropFile('links.json').catch(() => {});
          }
        } else {
          await this.conn.query(`
            CREATE OR REPLACE TABLE links (
              id VARCHAR, domain VARCHAR, slug VARCHAR, url VARCHAR, title VARCHAR,
              folder_id VARCHAR, utm_source VARCHAR, utm_medium VARCHAR, utm_campaign VARCHAR,
              promo_code VARCHAR, cost_cents DOUBLE, track_conversion BOOLEAN, clicks INTEGER, leads INTEGER,
              sales INTEGER, sale_amount_cents DOUBLE, created_at TIMESTAMP
            )
          `);
        }

        if (mappedFolders.length > 0) {
          await this.db.registerFileText('folders.json', JSON.stringify(mappedFolders));
          try {
            await this.conn.query(`
              CREATE OR REPLACE TABLE folders AS
              SELECT CAST(id AS VARCHAR) AS id, CAST(name AS VARCHAR) AS name, TRY_CAST(cost_cents AS DOUBLE) AS cost_cents
              FROM read_json_auto('folders.json')
            `);
          } finally {
            await this.db.dropFile('folders.json').catch(() => {});
          }
        } else {
          await this.conn.query(`CREATE OR REPLACE TABLE folders (id VARCHAR, name VARCHAR, cost_cents DOUBLE)`);
        }

        if (mappedTags.length > 0) {
          await this.db.registerFileText('tags.json', JSON.stringify(mappedTags));
          try {
            await this.conn.query(`
              CREATE OR REPLACE TABLE tags AS
              SELECT CAST(id AS VARCHAR) AS id, CAST(name AS VARCHAR) AS name, CAST(color AS VARCHAR) AS color
              FROM read_json_auto('tags.json')
            `);
          } finally {
            await this.db.dropFile('tags.json').catch(() => {});
          }
        } else {
          await this.conn.query(`CREATE OR REPLACE TABLE tags (id VARCHAR, name VARCHAR, color VARCHAR)`);
        }

        if (mappedLinkTags.length > 0) {
          await this.db.registerFileText('link_tags.json', JSON.stringify(mappedLinkTags));
          try {
            await this.conn.query(`
              CREATE OR REPLACE TABLE link_tags AS
              SELECT CAST(link_id AS VARCHAR) AS link_id, CAST(tag_id AS VARCHAR) AS tag_id
              FROM read_json_auto('link_tags.json')
            `);
          } finally {
            await this.db.dropFile('link_tags.json').catch(() => {});
          }
        } else {
          await this.conn.query(`CREATE OR REPLACE TABLE link_tags (link_id VARCHAR, tag_id VARCHAR)`);
        }

        if (mappedSales.length > 0) {
          await this.db.registerFileText('sales.json', JSON.stringify(mappedSales));
          try {
            await this.conn.query(`
              CREATE OR REPLACE TABLE sales AS
              SELECT
                CAST(id AS VARCHAR) AS id,
                CAST(event_id AS VARCHAR) AS event_id,
                CAST(link_id AS VARCHAR) AS link_id,
                CAST(slug AS VARCHAR) AS slug,
                CAST(buyer_key AS VARCHAR) AS buyer_key,
                CAST(click_id AS VARCHAR) AS click_id,
                CAST(invoice_id AS VARCHAR) AS invoice_id,
                CAST(payment_processor AS VARCHAR) AS payment_processor,
                CAST(shopify_order_id AS VARCHAR) AS shopify_order_id,
                CAST(currency AS VARCHAR) AS currency,
                CAST(gross_amount_cents AS DOUBLE) AS gross_amount_cents,
                CAST(tax_cents AS DOUBLE) AS tax_cents,
                CAST(net_amount_cents AS DOUBLE) AS net_amount_cents,
                CAST(refunded_cents AS DOUBLE) AS refunded_cents,
                CAST(effective_cents AS DOUBLE) AS effective_cents,
                CAST(status AS VARCHAR) AS status,
                CAST(attribution_source AS VARCHAR) AS attribution_source,
                CAST(buyer_order_number AS INTEGER) AS buyer_order_number,
                CAST(is_repeat_buyer AS BOOLEAN) AS is_repeat_buyer,
                CAST(REPLACE(REPLACE(CAST(created_at AS VARCHAR), 'Z', ''), '+00:00', '') AS TIMESTAMP) AS created_at,
                CAST(REPLACE(REPLACE(CAST(updated_at AS VARCHAR), 'Z', ''), '+00:00', '') AS TIMESTAMP) AS updated_at
              FROM read_json_auto('sales.json')
            `);
          } finally {
            await this.db.dropFile('sales.json').catch(() => {});
          }
        } else {
          await this.conn.query(`
            CREATE OR REPLACE TABLE sales (
              id VARCHAR, event_id VARCHAR, link_id VARCHAR, slug VARCHAR, buyer_key VARCHAR,
              click_id VARCHAR, invoice_id VARCHAR, payment_processor VARCHAR, shopify_order_id VARCHAR,
              currency VARCHAR, gross_amount_cents DOUBLE, tax_cents DOUBLE, net_amount_cents DOUBLE,
              refunded_cents DOUBLE, effective_cents DOUBLE, status VARCHAR, attribution_source VARCHAR,
              buyer_order_number INTEGER, is_repeat_buyer BOOLEAN,
              created_at TIMESTAMP, updated_at TIMESTAMP
            )
          `);
        }
      });

    this.loadPromise = run;
    try {
      await run;
    } finally {
      if (this.loadPromise === run) {
        this.loadPromise = null;
      }
    }
  }

  private filterFallbackEvents(filters: AnalyticsFilters, range?: TimeRange): AnalyticsEventRecord[] {
    let cutoffMs = 0;
    let endMs = Number.POSITIVE_INFINITY;
    if (range) {
      cutoffMs = range.startMs;
      endMs = range.endMs;
    } else if (filters.interval !== 'all') {
      const msMap: Record<Exclude<IntervalKey, 'all'>, number> = {
        '1h': 3600_000,
        '24h': 86400_000,
        '7d': 7 * 86400_000,
        '30d': 30 * 86400_000,
        '90d': 90 * 86400_000,
      };
      cutoffMs = Date.now() - msMap[filters.interval];
    }

    const matchesFilter = (actual: string | undefined, expected: string | undefined): boolean => {
      if (!expected) return true;
      if (expected === '(none)') return !actual;
      return actual === expected;
    };

    const linkById = new Map<string, ShortLinkRecord>();
    for (const l of this.cachedLinks) linkById.set(l.id, l);

    return this.cachedEvents.filter((e) => {
      const tsMs = Date.parse(e.timestamp);
      if (cutoffMs && tsMs < cutoffMs) return false;
      if (tsMs >= endMs) return false;
      if (!matchesFilter(e.slug, filters.slug)) return false;
      if (!matchesFilter(e.url, filters.url)) return false;
      if (!matchesFilter(e.country, filters.country)) return false;
      if (!matchesFilter(e.region, filters.region)) return false;
      if (!matchesFilter(e.city, filters.city)) return false;
      if (!matchesFilter(e.continent, filters.continent)) return false;
      if (!matchesFilter(e.device, filters.device)) return false;
      if (!matchesFilter(e.browser, filters.browser)) return false;
      if (!matchesFilter(e.os, filters.os)) return false;
      if (!matchesFilter(e.referer, filters.referer)) return false;
      if (!matchesFilter(e.utmSource, filters.utmSource)) return false;
      if (!matchesFilter(e.utmMedium, filters.utmMedium)) return false;
      if (!matchesFilter(e.utmCampaign, filters.utmCampaign)) return false;
      if (!matchesFilter(e.colo, filters.colo)) return false;
      if (filters.qr && String(e.qr) !== filters.qr) return false;
      if (filters.folderId) {
        const fid = linkById.get(e.linkId)?.folderId ?? '';
        if (filters.folderId === '(none)' ? Boolean(fid) : fid !== filters.folderId) return false;
      }
      if (filters.tagId) {
        const tids = linkById.get(e.linkId)?.tagIds ?? [];
        if (filters.tagId === '(none)' ? tids.length > 0 : !tids.includes(filters.tagId)) return false;
      }
      return true;
    });
  }

  private filterFallbackSales(filters: AnalyticsFilters, range?: TimeRange): AnalyticsSaleRecord[] {
    let cutoffMs = 0;
    let endMs = Number.POSITIVE_INFINITY;
    if (range) {
      cutoffMs = range.startMs;
      endMs = range.endMs;
    } else if (filters.interval !== 'all') {
      const msMap: Record<Exclude<IntervalKey, 'all'>, number> = {
        '1h': 3600_000,
        '24h': 86400_000,
        '7d': 7 * 86400_000,
        '30d': 30 * 86400_000,
        '90d': 90 * 86400_000,
      };
      cutoffMs = Date.now() - msMap[filters.interval];
    }

    const linkById = new Map<string, ShortLinkRecord>();
    for (const l of this.cachedLinks) linkById.set(l.id, l);
    const evById = new Map<string, AnalyticsEventRecord>();
    for (const e of this.cachedEvents) evById.set(e.id, e);

    const matchesFilter = (actual: string | undefined, expected: string | undefined): boolean => {
      if (!expected) return true;
      if (expected === '(none)') return !actual;
      return actual === expected;
    };

    const hasEventOnlyFilter = Boolean(
      filters.url ||
        filters.country ||
        filters.region ||
        filters.city ||
        filters.continent ||
        filters.device ||
        filters.browser ||
        filters.os ||
        filters.referer ||
        filters.colo ||
        filters.qr,
    );

    return this.cachedSales.filter((s) => {
      const tsMs = Date.parse(s.createdAt);
      if (cutoffMs && tsMs < cutoffMs) return false;
      if (tsMs >= endMs) return false;
      if (!matchesFilter(s.slug, filters.slug)) return false;

      const link = linkById.get(s.linkId);
      if (filters.folderId) {
        const fid = link?.folderId ?? '';
        if (filters.folderId === '(none)' ? Boolean(fid) : fid !== filters.folderId) return false;
      }
      if (filters.tagId) {
        const tids = link?.tagIds ?? [];
        if (filters.tagId === '(none)' ? tids.length > 0 : !tids.includes(filters.tagId)) return false;
      }

      const ev = evById.get(s.eventId);
      if (!matchesFilter(ev?.utmSource || link?.utmSource || '', filters.utmSource)) return false;
      if (!matchesFilter(ev?.utmMedium || link?.utmMedium || '', filters.utmMedium)) return false;
      if (!matchesFilter(ev?.utmCampaign || link?.utmCampaign || '', filters.utmCampaign)) return false;

      if (hasEventOnlyFilter) {
        if (!ev) return false;
        if (!matchesFilter(ev.url, filters.url)) return false;
        if (!matchesFilter(ev.country, filters.country)) return false;
        if (!matchesFilter(ev.region, filters.region)) return false;
        if (!matchesFilter(ev.city, filters.city)) return false;
        if (!matchesFilter(ev.continent, filters.continent)) return false;
        if (!matchesFilter(ev.device, filters.device)) return false;
        if (!matchesFilter(ev.browser, filters.browser)) return false;
        if (!matchesFilter(ev.os, filters.os)) return false;
        if (!matchesFilter(ev.referer, filters.referer)) return false;
        if (!matchesFilter(ev.colo, filters.colo)) return false;
        if (filters.qr && String(ev.qr) !== filters.qr) return false;
      }

      return true;
    });
  }

  async getOverviewAndSeries(filters: AnalyticsFilters, range?: TimeRange): Promise<{
    totals: OverviewTotals;
    series: TimeSeriesPoint[];
    sql: string;
    durationMs: number;
    engine: 'duckdb-wasm' | 'fallback';
  }> {
    if (this.loadPromise) await this.loadPromise;
    await this.init();
    const started = performance.now();
    const where = buildWhereClause(filters, range);
    const { sqlExpr } = getBucketFormat(filters.interval);

    const totalsSql = `SELECT
      CAST(COALESCE(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS clicks,
      CAST(COALESCE(SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS leads,
      CAST(COALESCE(SUM(CASE WHEN event_type = 'sale' AND sale_status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS DOUBLE) AS sales,
      CAST(COALESCE(SUM(sale_amount_cents), 0) AS DOUBLE) AS sale_amount_cents
    FROM events WHERE ${where}`;

    const seriesSql = `SELECT
      ${sqlExpr} AS bucket,
      CAST(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) AS DOUBLE) AS clicks,
      CAST(SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END) AS DOUBLE) AS leads,
      CAST(SUM(CASE WHEN event_type = 'sale' AND sale_status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END) AS DOUBLE) AS sales,
      CAST(SUM(sale_amount_cents) AS DOUBLE) AS sale_amount_cents
    FROM events
    WHERE ${where}
    GROUP BY bucket
    ORDER BY bucket ASC`;

    if (this.conn && this.engineMode === 'duckdb-wasm') {
      const [totRes, serRes] = await Promise.all([
        this.conn.query(totalsSql),
        this.conn.query(seriesSql),
      ]);
      const totRows = arrowToPlainRows(totRes).rows;
      const t = totRows[0] ?? {};
      const serRows = arrowToPlainRows(serRes).rows;
      const durationMs = Number((performance.now() - started).toFixed(2));
      this.lastQueryMs = durationMs;

      return {
        totals: {
          clicks: Number(t.clicks) || 0,
          leads: Number(t.leads) || 0,
          sales: Number(t.sales) || 0,
          saleAmountCents: Number(t.sale_amount_cents) || 0,
        },
        series: serRows.map((r) => ({
          bucket: String(r.bucket ?? ''),
          clicks: Number(r.clicks) || 0,
          leads: Number(r.leads) || 0,
          sales: Number(r.sales) || 0,
          saleAmountCents: Number(r.sale_amount_cents) || 0,
        })),
        sql: seriesSql,
        durationMs,
        engine: 'duckdb-wasm',
      };
    }

    // Fallback JS aggregation
    const filtered = this.filterFallbackEvents(filters, range);
    const totals: OverviewTotals = { clicks: 0, leads: 0, sales: 0, saleAmountCents: 0 };
    const buckets = new Map<string, TimeSeriesPoint>();

    for (const ev of filtered) {
      const isExcludedSale =
        ev.saleStatus === 'refunded' || ev.saleStatus === 'disputed' || ev.saleStatus === 'dispute_lost';
      if (ev.eventType === 'click') totals.clicks += 1;
      if (ev.eventType === 'lead') totals.leads += 1;
      if (ev.eventType === 'sale') {
        if (!isExcludedSale) totals.sales += 1;
        totals.saleAmountCents += ev.saleAmountCents;
      }
      const key = filters.interval === '24h' ? ev.timestamp.slice(0, 13) + ':00' : ev.timestamp.slice(0, 10);
      const b = buckets.get(key) ?? { bucket: key, clicks: 0, leads: 0, sales: 0, saleAmountCents: 0 };
      if (ev.eventType === 'click') b.clicks += 1;
      if (ev.eventType === 'lead') b.leads += 1;
      if (ev.eventType === 'sale') {
        if (!isExcludedSale) b.sales += 1;
        b.saleAmountCents += ev.saleAmountCents;
      }
      buckets.set(key, b);
    }

    const durationMs = Number((performance.now() - started).toFixed(2));
    this.lastQueryMs = durationMs;
    return {
      totals,
      series: Array.from(buckets.values()).sort((a, b) => a.bucket.localeCompare(b.bucket)),
      sql: seriesSql,
      durationMs,
      engine: 'fallback',
    };
  }

  async getDimensionBreakdown(
    dimension: BreakdownDimension,
    metric: MetricTab,
    saleUnit: 'sales' | 'saleAmount',
    filters: AnalyticsFilters,
    limit = 12,
  ): Promise<{
    rows: BreakdownRow[];
    sql: string;
    durationMs: number;
  }> {
    if (this.loadPromise) await this.loadPromise;
    await this.init();
    const started = performance.now();
    const colExpr = DIMENSION_COL[dimension];
    const where = buildWhereClause(filters);

    const metricExpr =
      metric === 'leads'
        ? `CAST(SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END) AS DOUBLE)`
        : metric === 'sales'
          ? saleUnit === 'saleAmount'
            ? `CAST(SUM(sale_amount_cents) AS DOUBLE)`
            : `CAST(SUM(CASE WHEN event_type = 'sale' AND sale_status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END) AS DOUBLE)`
          : `CAST(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) AS DOUBLE)`;

    const sql = `SELECT
      COALESCE(NULLIF(${colExpr}, ''), '(none)') AS dim_key,
      CAST(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END) AS DOUBLE) AS clicks,
      CAST(SUM(CASE WHEN event_type = 'lead' THEN 1 ELSE 0 END) AS DOUBLE) AS leads,
      CAST(SUM(CASE WHEN event_type = 'sale' AND sale_status NOT IN ('refunded', 'disputed', 'dispute_lost') THEN 1 ELSE 0 END) AS DOUBLE) AS sales,
      CAST(SUM(sale_amount_cents) AS DOUBLE) AS sale_amount_cents,
      ${metricExpr} AS metric_val
    FROM events
    WHERE ${where}
    GROUP BY dim_key
    HAVING metric_val > 0
    ORDER BY metric_val DESC
    LIMIT ${Math.max(1, Math.min(100, limit))}`;

    if (this.conn && this.engineMode === 'duckdb-wasm') {
      const res = await this.conn.query(sql);
      const plain = arrowToPlainRows(res).rows;
      const durationMs = Number((performance.now() - started).toFixed(2));
      this.lastQueryMs = durationMs;

      return {
        rows: plain.map((r) => ({
          key: String(r.dim_key ?? '(none)'),
          clicks: Number(r.clicks) || 0,
          leads: Number(r.leads) || 0,
          sales: Number(r.sales) || 0,
          saleAmountCents: Number(r.sale_amount_cents) || 0,
          value: Number(r.metric_val) || 0,
        })),
        sql,
        durationMs,
      };
    }

    const filtered = this.filterFallbackEvents(filters);
    const map = new Map<string, BreakdownRow>();
    for (const ev of filtered) {
      const keyVal = String((ev as unknown as Record<string, unknown>)[dimension] ?? '') || '(none)';
      const row = map.get(keyVal) ?? {
        key: keyVal,
        clicks: 0,
        leads: 0,
        sales: 0,
        saleAmountCents: 0,
        value: 0,
      };
      if (ev.eventType === 'click') row.clicks += 1;
      if (ev.eventType === 'lead') row.leads += 1;
      if (ev.eventType === 'sale') {
        const excluded =
          ev.saleStatus === 'refunded' || ev.saleStatus === 'disputed' || ev.saleStatus === 'dispute_lost';
        if (!excluded) row.sales += 1;
        row.saleAmountCents += ev.saleAmountCents;
      }
      row.value =
        metric === 'leads'
          ? row.leads
          : metric === 'sales'
            ? saleUnit === 'saleAmount'
              ? row.saleAmountCents
              : row.sales
            : row.clicks;
      map.set(keyVal, row);
    }

    const rows = Array.from(map.values())
      .filter((r) => r.value > 0)
      .sort((a, b) => b.value - a.value)
      .slice(0, limit);
    const durationMs = Number((performance.now() - started).toFixed(2));
    return { rows, sql, durationMs };
  }

  /** Runs a query on DuckDB, or returns null when the JS fallback should be used. */
  private async queryPlain(sql: string): Promise<Record<string, unknown>[] | null> {
    if (this.loadPromise) await this.loadPromise;
    await this.init();
    if (!this.conn || this.engineMode !== 'duckdb-wasm') return null;
    const started = performance.now();
    const res = await this.conn.query(sql);
    this.lastQueryMs = Number((performance.now() - started).toFixed(2));
    return arrowToPlainRows(res).rows;
  }

  /** Orders, refunds and net sales for the filters (optionally for an explicit time range). */
  async getPeriodTotals(filters: AnalyticsFilters, range?: TimeRange): Promise<PeriodTotals> {
    const rows = await this.queryPlain(`SELECT ${PERF_COLUMNS} FROM events WHERE ${buildWhereClause(filters, range)}`);
    if (rows) return rowToTotals(rows[0]);
    return aggregateTotals(this.filterFallbackEvents(filters, range));
  }

  /** Per-link performance ledger (clicks, buy rate inputs, refunds, net, QR clicks). */
  async getLinkPerformance(filters: AnalyticsFilters, limit = 500): Promise<LinkPerfRow[]> {
    const rows = await this.queryPlain(`SELECT
      COALESCE(NULLIF(slug, ''), '(none)') AS slug_key,
      ${PERF_COLUMNS},
      CAST(COALESCE(SUM(CASE WHEN event_type = 'click' AND qr = 1 THEN 1 ELSE 0 END), 0) AS DOUBLE) AS qr_clicks
    FROM events
    WHERE ${buildWhereClause(filters)}
    GROUP BY slug_key
    ORDER BY net_cents DESC, clicks DESC
    LIMIT ${Math.max(1, Math.min(2000, limit))}`);
    if (rows) {
      return rows.map((r) => ({
        slug: String(r.slug_key ?? '(none)'),
        qrClicks: Number(r.qr_clicks) || 0,
        ...rowToTotals(r),
      }));
    }
    return aggregateLinks(this.filterFallbackEvents(filters));
  }

  /**
   * Clicks vs. orders per device / OS / browser / place. Sales inherit these
   * fields from the click they were matched to, so buy rate is meaningful.
   */
  async getBuyRates(dimension: RateDimension, filters: AnalyticsFilters, limit = 8): Promise<RateRow[]> {
    const col = RATE_DIMENSION_COL[dimension];
    const rows = await this.queryPlain(`SELECT
      COALESCE(NULLIF(${col}, ''), '(none)') AS dim_key,
      CAST(COALESCE(SUM(CASE WHEN event_type = 'click' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS clicks,
      CAST(COALESCE(SUM(CASE WHEN event_type = 'sale' AND COALESCE(sale_status, '') NOT IN (${LOST_SQL}) THEN 1 ELSE 0 END), 0) AS DOUBLE) AS orders,
      CAST(COALESCE(SUM(CASE WHEN event_type = 'sale' THEN sale_amount_cents ELSE 0 END), 0) AS DOUBLE) AS net_cents
    FROM events
    WHERE ${buildWhereClause(filters)} AND event_type IN ('click', 'sale')
    GROUP BY dim_key
    ORDER BY clicks DESC, net_cents DESC
    LIMIT ${Math.max(1, Math.min(100, limit))}`);
    if (rows) {
      return rows.map((r) => ({
        key: String(r.dim_key ?? '(none)'),
        clicks: Number(r.clicks) || 0,
        orders: Number(r.orders) || 0,
        netCents: Number(r.net_cents) || 0,
      }));
    }
    return aggregateRates(this.filterFallbackEvents(filters), dimension).slice(0, limit);
  }

  /** QR scans vs. regular link taps. Sales inherit the QR flag from their matched click. */
  async getQrSplit(filters: AnalyticsFilters): Promise<RateRow[]> {
    const rows = await this.queryPlain(`WITH f AS (
      SELECT * FROM events WHERE ${buildWhereClause(filters)} AND event_type IN ('click', 'sale')
    ), qr_clicks AS (
      SELECT DISTINCT COALESCE(NULLIF(click_id, ''), id) AS click_key FROM events
      WHERE event_type = 'click' AND qr = 1
    )
    SELECT
      CASE
        WHEN f.event_type = 'click' THEN CASE WHEN f.qr = 1 THEN 'qr' ELSE 'web' END
        WHEN q.click_key IS NOT NULL OR f.qr = 1 THEN 'qr'
        ELSE 'web'
      END AS bucket,
      CAST(COALESCE(SUM(CASE WHEN f.event_type = 'click' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS clicks,
      CAST(COALESCE(SUM(CASE WHEN f.event_type = 'sale' AND COALESCE(f.sale_status, '') NOT IN (${LOST_SQL}) THEN 1 ELSE 0 END), 0) AS DOUBLE) AS orders,
      CAST(COALESCE(SUM(CASE WHEN f.event_type = 'sale' THEN f.sale_amount_cents ELSE 0 END), 0) AS DOUBLE) AS net_cents
    FROM f
    LEFT JOIN qr_clicks q ON f.event_type = 'sale' AND COALESCE(f.click_id, '') <> '' AND f.click_id = q.click_key
    GROUP BY bucket`);
    if (rows) {
      const pick = (bucket: string, key: string): RateRow => {
        const r = rows.find((x) => x.bucket === bucket);
        return {
          key,
          clicks: Number(r?.clicks) || 0,
          orders: Number(r?.orders) || 0,
          netCents: Number(r?.net_cents) || 0,
        };
      };
      return [pick('web', 'Link taps'), pick('qr', 'QR code scans')];
    }
    return aggregateQrSplit(this.filterFallbackEvents(filters), this.cachedEvents);
  }

  /** Phase 2: Roll up clicks, orders, refunds and net sales by folder, tag, or campaign. */
  async getGroupRollup(groupBy: GroupBy, filters: AnalyticsFilters): Promise<GroupRollupRow[]> {
    const where = buildPrefixedEventsWhereClause(filters);
    const aggCols = `
      CAST(COALESCE(SUM(CASE WHEN e.event_type = 'click' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS clicks,
      CAST(COALESCE(SUM(CASE WHEN e.event_type = 'lead' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS leads,
      CAST(COALESCE(SUM(CASE WHEN e.event_type = 'sale' AND COALESCE(e.sale_status, '') NOT IN (${LOST_SQL}) THEN 1 ELSE 0 END), 0) AS DOUBLE) AS orders,
      CAST(COALESCE(SUM(CASE WHEN e.event_type = 'sale' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS all_orders,
      CAST(COALESCE(SUM(CASE WHEN e.event_type = 'sale' AND COALESCE(e.sale_status, '') IN (${REFUND_SQL}) THEN 1 ELSE 0 END), 0) AS DOUBLE) AS refunded_orders,
      CAST(COALESCE(SUM(CASE WHEN e.event_type = 'sale' THEN e.sale_amount_cents ELSE 0 END), 0) AS DOUBLE) AS net_cents,
      CAST(COUNT(DISTINCT COALESCE(NULLIF(e.link_id, ''), e.slug)) AS DOUBLE) AS link_count`;

    const sql =
      groupBy === 'folder'
        ? `SELECT
             COALESCE(NULLIF(l.folder_id, ''), '(none)') AS grp_key,
             COALESCE(NULLIF(f.name, ''), NULLIF(l.folder_id, ''), 'No folder') AS grp_label,
             '' AS grp_color,
             ${aggCols}
           FROM events e
           LEFT JOIN links l ON e.link_id = l.id
           LEFT JOIN folders f ON l.folder_id = f.id
           WHERE ${where}
           GROUP BY grp_key, grp_label
           ORDER BY net_cents DESC, clicks DESC, grp_label ASC`
        : groupBy === 'tag'
          ? `SELECT
               COALESCE(NULLIF(lt.tag_id, ''), '(none)') AS grp_key,
               COALESCE(NULLIF(t.name, ''), NULLIF(lt.tag_id, ''), 'Untagged') AS grp_label,
               COALESCE(t.color, '') AS grp_color,
               ${aggCols}
             FROM events e
             LEFT JOIN link_tags lt ON e.link_id = lt.link_id
             LEFT JOIN tags t ON lt.tag_id = t.id
             WHERE ${where}
             GROUP BY grp_key, grp_label, grp_color
             ORDER BY net_cents DESC, clicks DESC, grp_label ASC`
          : `SELECT
               COALESCE(NULLIF(TRIM(COALESCE(NULLIF(e.utm_campaign, ''), l.utm_campaign, '')), ''), '(none)') AS grp_key,
               COALESCE(NULLIF(TRIM(COALESCE(NULLIF(e.utm_campaign, ''), l.utm_campaign, '')), ''), 'No campaign') AS grp_label,
               '' AS grp_color,
               ${aggCols}
             FROM events e
             LEFT JOIN links l ON e.link_id = l.id
             WHERE ${where}
             GROUP BY grp_key, grp_label
             ORDER BY net_cents DESC, clicks DESC, grp_label ASC`;

    const rows = await this.queryPlain(sql);
    if (rows) {
      return rows.map((r) => ({
        key: String(r.grp_key ?? '(none)'),
        label: String(r.grp_label ?? 'None'),
        color: r.grp_color ? String(r.grp_color) : undefined,
        linkCount: Number(r.link_count) || 0,
        ...rowToTotals(r),
      }));
    }
    return aggregateGroupRollup(
      groupBy,
      this.filterFallbackEvents(filters),
      this.cachedLinks,
      this.cachedFolders,
      this.cachedTags,
    );
  }

  /** Phase 2: Gross -> Tax -> Refunds & Disputes -> Net kept waterfall from sales_records. */
  async getMoneyWaterfall(filters: AnalyticsFilters): Promise<MoneyWaterfall> {
    const where = buildSalesWhereClause(filters);
    const rows = await this.queryPlain(`SELECT
      CAST(COALESCE(SUM(GREATEST(s.gross_amount_cents, s.net_amount_cents + s.tax_cents)), 0) AS DOUBLE) AS gross_cents,
      CAST(COALESCE(SUM(s.tax_cents), 0) AS DOUBLE) AS tax_cents,
      CAST(COALESCE(SUM(s.refunded_cents), 0) AS DOUBLE) AS refunded_cents,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.status, '') IN ('disputed', 'dispute_lost') THEN GREATEST(0, s.net_amount_cents - s.refunded_cents) ELSE 0 END), 0) AS DOUBLE) AS disputed_cents,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.status, '') NOT IN (${LOST_SQL}) THEN s.effective_cents ELSE 0 END), 0) AS DOUBLE) AS net_kept_cents,
      CAST(COUNT(*) AS DOUBLE) AS order_count,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.status, '') NOT IN (${LOST_SQL}) THEN 1 ELSE 0 END), 0) AS DOUBLE) AS active_orders,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.status, '') IN ('refunded', 'partial_refund') THEN 1 ELSE 0 END), 0) AS DOUBLE) AS refunded_orders,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.status, '') IN ('disputed', 'dispute_lost') THEN 1 ELSE 0 END), 0) AS DOUBLE) AS disputed_orders
    FROM sales s
    LEFT JOIN events e ON s.event_id = e.id
    LEFT JOIN links l ON s.link_id = l.id
    WHERE ${where}`);

    if (rows) {
      const r = rows[0];
      if (!r) return EMPTY_WATERFALL;
      return {
        grossCents: Number(r.gross_cents) || 0,
        taxCents: Number(r.tax_cents) || 0,
        refundedCents: Number(r.refunded_cents) || 0,
        disputedCents: Number(r.disputed_cents) || 0,
        netKeptCents: Number(r.net_kept_cents) || 0,
        orderCount: Number(r.order_count) || 0,
        activeOrders: Number(r.active_orders) || 0,
        refundedOrders: Number(r.refunded_orders) || 0,
        disputedOrders: Number(r.disputed_orders) || 0,
      };
    }
    return aggregateMoneyWaterfall(this.filterFallbackSales(filters));
  }

  /** Phase 2: Attribution recovery split (link click vs discount code vs returning buyer). */
  async getAttributionRecovery(filters: AnalyticsFilters): Promise<RecoverySummary> {
    const where = buildSalesWhereClause(filters);
    const rows = await this.queryPlain(`SELECT
      CASE
        WHEN LOWER(COALESCE(s.attribution_source, '')) LIKE '%promo%'
          OR LOWER(COALESCE(s.attribution_source, '')) LIKE '%discount%'
          OR LOWER(COALESCE(s.attribution_source, '')) LIKE '%coupon%' THEN 'promo_code'
        WHEN LOWER(COALESCE(s.attribution_source, '')) LIKE '%customer%'
          OR LOWER(COALESCE(s.attribution_source, '')) LIKE '%lead%'
          OR LOWER(COALESCE(s.attribution_source, '')) LIKE '%sub%'
          OR LOWER(COALESCE(s.attribution_source, '')) LIKE '%repeat%'
          OR LOWER(COALESCE(s.attribution_source, '')) LIKE '%renewal%' THEN 'returning_buyer'
        ELSE 'link_click'
      END AS bucket,
      CAST(COUNT(*) AS DOUBLE) AS orders,
      CAST(COALESCE(SUM(s.effective_cents), 0) AS DOUBLE) AS net_cents
    FROM sales s
    LEFT JOIN events e ON s.event_id = e.id
    LEFT JOIN links l ON s.link_id = l.id
    WHERE ${where} AND COALESCE(s.status, '') NOT IN (${LOST_SQL})
    GROUP BY bucket`);

    if (rows) {
      const map = new Map<RecoveryBucket, { orders: number; netCents: number }>();
      let totalOrders = 0;
      let totalNetCents = 0;
      for (const r of rows) {
        const b = String(r.bucket ?? 'link_click') as RecoveryBucket;
        const orders = Number(r.orders) || 0;
        const netCents = Number(r.net_cents) || 0;
        map.set(b, { orders, netCents });
        totalOrders += orders;
        totalNetCents += netCents;
      }
      if (totalOrders === 0) return EMPTY_RECOVERY;
      const share = (net: number) => (totalNetCents > 0 ? Math.round((net / totalNetCents) * 100) : 0);
      const order: RecoveryBucket[] = ['link_click', 'promo_code', 'returning_buyer'];
      const recRows = order.map((bucket) => {
        const entry = map.get(bucket) ?? { orders: 0, netCents: 0 };
        return {
          bucket,
          label: RECOVERY_LABELS[bucket],
          orders: entry.orders,
          netCents: entry.netCents,
          sharePct: share(entry.netCents),
        };
      });
      const promo = map.get('promo_code') ?? { orders: 0, netCents: 0 };
      const ret = map.get('returning_buyer') ?? { orders: 0, netCents: 0 };
      const recoveredOrders = promo.orders + ret.orders;
      const recoveredNetCents = promo.netCents + ret.netCents;
      return {
        rows: recRows,
        totalOrders,
        totalNetCents,
        recoveredOrders,
        recoveredNetCents,
        recoveredSharePct: share(recoveredNetCents),
      };
    }
    return aggregateRecovery(this.filterFallbackSales(filters));
  }

  /** Phase 2: Time-to-purchase histogram joining active sales to their matching click. */
  async getTimeToPurchase(filters: AnalyticsFilters): Promise<TimeToPurchaseResult> {
    const where = buildSalesWhereClause(filters);
    const rows = await this.queryPlain(`WITH clicks AS (
      SELECT COALESCE(NULLIF(click_id, ''), id) AS click_key, ts
      FROM events
      WHERE event_type = 'click'
    ), matched AS (
      SELECT
        s.id AS sale_id,
        MAX(c.ts) AS click_ts,
        s.created_at AS sale_ts
      FROM sales s
      LEFT JOIN events e ON s.event_id = e.id
      LEFT JOIN links l ON s.link_id = l.id
      LEFT JOIN clicks c ON COALESCE(s.click_id, '') <> '' AND s.click_id = c.click_key AND c.ts <= s.created_at
      WHERE ${where} AND COALESCE(s.status, '') NOT IN (${LOST_SQL})
      GROUP BY s.id, s.created_at
    )
    SELECT
      CASE WHEN click_ts IS NOT NULL THEN GREATEST(0, epoch(sale_ts) - epoch(click_ts)) ELSE NULL END AS lag_sec
    FROM matched`);

    if (rows) {
      if (rows.length === 0) return EMPTY_LAG;
      const lags: number[] = [];
      let unmatched = 0;
      for (const r of rows) {
        if (r.lag_sec === null || r.lag_sec === undefined || Number.isNaN(Number(r.lag_sec))) {
          unmatched += 1;
        } else {
          lags.push(Number(r.lag_sec));
        }
      }
      return summarizeLagSeconds(lags, unmatched);
    }
    return aggregateTimeToPurchase(this.filterFallbackSales(filters), this.cachedEvents);
  }

  /** Phase 2: Day × 4-hour local-time buying heatmap for active kept orders. */
  async getBuyingHeatmap(filters: AnalyticsFilters, tzOffsetMinutes: number): Promise<HeatmapResult> {
    const where = buildSalesWhereClause(filters);
    const offsetSec = Math.round(tzOffsetMinutes) * 60;
    const rows = await this.queryPlain(`WITH shifted AS (
      SELECT
        CAST(FLOOR(epoch(s.created_at) + (${offsetSec})) AS BIGINT) AS ts_sec,
        s.effective_cents
      FROM sales s
      LEFT JOIN events e ON s.event_id = e.id
      LEFT JOIN links l ON s.link_id = l.id
      WHERE ${where} AND COALESCE(s.status, '') NOT IN (${LOST_SQL})
    )
    SELECT
      CAST(((FLOOR(ts_sec / 86400.0) + 3) % 7 + 7) % 7 AS INTEGER) AS day_idx,
      CAST(FLOOR((((ts_sec % 86400) + 86400) % 86400) / 14400.0) AS INTEGER) AS slot_idx,
      CAST(COUNT(*) AS DOUBLE) AS orders,
      CAST(COALESCE(SUM(effective_cents), 0) AS DOUBLE) AS net_cents
    FROM shifted
    GROUP BY day_idx, slot_idx`);

    if (rows) {
      if (rows.length === 0) return EMPTY_HEATMAP;
      return buildHeatmapFromBuckets(
        rows.map((r) => ({
          dayIdx: Number(r.day_idx) || 0,
          slotIdx: Number(r.slot_idx) || 0,
          orders: Number(r.orders) || 0,
          netCents: Number(r.net_cents) || 0,
        })),
      );
    }
    return aggregateBuyingHeatmap(this.filterFallbackSales(filters), tzOffsetMinutes);
  }

  /** Phase 3: New vs. repeat buyer cohorts & revenue per unique buyer. */
  async getBuyerCohorts(filters: AnalyticsFilters): Promise<BuyerCohortSummary> {
    const where = buildSalesWhereClause(filters);
    const rows = await this.queryPlain(`SELECT
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN 0 ELSE 1 END), 0) AS DOUBLE) AS new_orders,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN 0 ELSE s.effective_cents END), 0) AS DOUBLE) AS new_net_cents,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN 1 ELSE 0 END), 0) AS DOUBLE) AS repeat_orders,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN s.effective_cents ELSE 0 END), 0) AS DOUBLE) AS repeat_net_cents,
      CAST(COUNT(DISTINCT COALESCE(NULLIF(s.buyer_key, ''), s.id)) AS DOUBLE) AS unique_buyers,
      CAST(COUNT(DISTINCT CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN COALESCE(NULLIF(s.buyer_key, ''), s.id) ELSE NULL END) AS DOUBLE) AS repeat_buyers
    FROM sales s
    LEFT JOIN events e ON s.event_id = e.id
    LEFT JOIN links l ON s.link_id = l.id
    WHERE ${where} AND COALESCE(s.status, '') NOT IN (${LOST_SQL})`);

    if (rows) {
      const r = rows[0];
      if (!r) return EMPTY_COHORTS;
      const newOrders = Number(r.new_orders) || 0;
      const newNetCents = Number(r.new_net_cents) || 0;
      const repeatOrders = Number(r.repeat_orders) || 0;
      const repeatNetCents = Number(r.repeat_net_cents) || 0;
      const totalOrders = newOrders + repeatOrders;
      const totalNetCents = newNetCents + repeatNetCents;
      const uniqueBuyers = Number(r.unique_buyers) || 0;
      const repeatBuyers = Number(r.repeat_buyers) || 0;
      return {
        newOrders,
        newNetCents,
        repeatOrders,
        repeatNetCents,
        totalOrders,
        totalNetCents,
        uniqueBuyers,
        repeatBuyers,
        repeatSharePct: totalNetCents > 0 ? Math.round((repeatNetCents / totalNetCents) * 100) : 0,
        revenuePerBuyerCents: uniqueBuyers > 0 ? Math.round(totalNetCents / uniqueBuyers) : 0,
      };
    }
    return aggregateBuyerCohorts(this.filterFallbackSales(filters));
  }

  /** Phase 3: Per-link new vs. repeat revenue and average sales per unique buyer (LTV). */
  async getLinkLtv(filters: AnalyticsFilters, limit = 10): Promise<LinkLtvRow[]> {
    const where = buildSalesWhereClause(filters);
    const rows = await this.queryPlain(`SELECT
      COALESCE(NULLIF(s.slug, ''), '(none)') AS slug_key,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN 0 ELSE 1 END), 0) AS DOUBLE) AS new_orders,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN 0 ELSE s.effective_cents END), 0) AS DOUBLE) AS new_net_cents,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN 1 ELSE 0 END), 0) AS DOUBLE) AS repeat_orders,
      CAST(COALESCE(SUM(CASE WHEN COALESCE(s.is_repeat_buyer, FALSE) OR COALESCE(s.buyer_order_number, 1) >= 2 THEN s.effective_cents ELSE 0 END), 0) AS DOUBLE) AS repeat_net_cents,
      CAST(COUNT(DISTINCT COALESCE(NULLIF(s.buyer_key, ''), s.id)) AS DOUBLE) AS unique_buyers
    FROM sales s
    LEFT JOIN events e ON s.event_id = e.id
    LEFT JOIN links l ON s.link_id = l.id
    WHERE ${where} AND COALESCE(s.status, '') NOT IN (${LOST_SQL})
    GROUP BY slug_key
    ORDER BY repeat_net_cents DESC, (new_net_cents + repeat_net_cents) DESC
    LIMIT ${Math.max(1, Math.min(50, limit))}`);

    if (rows) {
      return rows
        .map((r) => {
          const newOrders = Number(r.new_orders) || 0;
          const newNetCents = Number(r.new_net_cents) || 0;
          const repeatOrders = Number(r.repeat_orders) || 0;
          const repeatNetCents = Number(r.repeat_net_cents) || 0;
          const totalNetCents = newNetCents + repeatNetCents;
          const uniqueBuyers = Number(r.unique_buyers) || 0;
          return {
            slug: String(r.slug_key ?? '(none)'),
            newOrders,
            newNetCents,
            repeatOrders,
            repeatNetCents,
            totalNetCents,
            uniqueBuyers,
            repeatSharePct: totalNetCents > 0 ? Math.round((repeatNetCents / totalNetCents) * 100) : 0,
            revenuePerBuyerCents: uniqueBuyers > 0 ? Math.round(totalNetCents / uniqueBuyers) : 0,
          };
        })
        .sort(
          (a, b) =>
            b.repeatNetCents - a.repeatNetCents ||
            b.revenuePerBuyerCents - a.revenuePerBuyerCents ||
            b.totalNetCents - a.totalNetCents,
        );
    }
    return aggregateLinkLtv(this.filterFallbackSales(filters)).slice(0, limit);
  }

  async runRawSql(sql: string): Promise<SqlQueryResult> {
    if (this.loadPromise) await this.loadPromise;
    await this.init();
    const started = performance.now();
    if (!this.conn || this.engineMode !== 'duckdb-wasm') {
      throw new Error(this.initError || 'DuckDB-WASM not ready yet.');
    }
    const table = await this.conn.query(sql);
    const { columns, rows } = arrowToPlainRows(table);
    const durationMs = Number((performance.now() - started).toFixed(2));
    this.lastQueryMs = durationMs;
    return {
      columns,
      rows,
      durationMs,
      engine: 'duckdb-wasm',
    };
  }

  async exportParquet(sql = 'SELECT * FROM events ORDER BY ts DESC'): Promise<Uint8Array> {
    if (this.loadPromise) await this.loadPromise;
    await this.init();
    if (!this.db || !this.conn || this.engineMode !== 'duckdb-wasm') {
      throw new Error('DuckDB-WASM is required for native Parquet export.');
    }
    const cleanSql = sql.trim().replace(/;+\s*$/, '');
    const fileName = `brel_export_${Date.now()}.parquet`;
    try {
      await this.conn.query(`COPY (${cleanSql}) TO '${fileName}' (FORMAT PARQUET)`);
      return await this.db.copyFileToBuffer(fileName);
    } finally {
      await this.db.dropFile(fileName).catch(() => {});
    }
  }

  async exportCsv(sql = 'SELECT * FROM events ORDER BY ts DESC'): Promise<string> {
    if (this.loadPromise) await this.loadPromise;
    await this.init();
    if (this.db && this.conn && this.engineMode === 'duckdb-wasm') {
      const cleanSql = sql.trim().replace(/;+\s*$/, '');
      const fileName = `brel_export_${Date.now()}.csv`;
      try {
        await this.conn.query(`COPY (${cleanSql}) TO '${fileName}' (HEADER, DELIMITER ',')`);
        const bytes = await this.db.copyFileToBuffer(fileName);
        return new TextDecoder().decode(bytes);
      } finally {
        await this.db.dropFile(fileName).catch(() => {});
      }
    }
    const headers = ['id', 'eventType', 'slug', 'url', 'timestamp', 'country', 'city', 'device', 'browser', 'os', 'referer', 'utmSource', 'colo', 'saleAmountCents'];
    const lines = [headers.join(',')];
    for (const ev of this.cachedEvents) {
      lines.push(headers.map((h) => JSON.stringify((ev as unknown as Record<string, unknown>)[h] ?? '')).join(','));
    }
    return lines.join('\n');
  }
}

export const duckDbEngine = new EdgeDuckDbEngine();
