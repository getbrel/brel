import * as duckdb from '@duckdb/duckdb-wasm';
import type { AnalyticsEventRecord, ShortLinkRecord } from '../api.js';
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
export function buildWhereClause(filters: AnalyticsFilters, range?: TimeRange): string {
  const clauses: string[] = ['1=1'];

  if (range) {
    clauses.push(`ts >= ${toSqlTimestamp(range.startMs)}`, `ts < ${toSqlTimestamp(range.endMs)}`);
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
    clauses.push(`ts >= TIMESTAMP ${escapeSqlLiteral(cutoff)}`);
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
        clauses.push(`COALESCE(${col}, '') = ''`);
      } else {
        clauses.push(`${col} = ${escapeSqlLiteral(val)}`);
      }
    }
  }

  if (filters.qr === '0' || filters.qr === '1') {
    clauses.push(`qr = ${filters.qr === '1' ? 1 : 0}`);
  }

  return clauses.join(' AND ');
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
            event_name VARCHAR, sale_amount_cents DOUBLE, sale_status VARCHAR, click_id VARCHAR
          );
          CREATE TABLE IF NOT EXISTS links (
            id VARCHAR, domain VARCHAR, slug VARCHAR, url VARCHAR, title VARCHAR,
            folder_id VARCHAR, track_conversion BOOLEAN, clicks INTEGER, leads INTEGER,
            sales INTEGER, sale_amount_cents DOUBLE, created_at TIMESTAMP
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

  async loadDataset(events: AnalyticsEventRecord[], links: ShortLinkRecord[]): Promise<void> {
    const run = (this.loadPromise ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        this.cachedEvents = events;
        this.cachedLinks = links;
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
        }));

        const mappedLinks = links.map((l) => ({
          id: l.id,
          domain: l.domain,
          slug: l.key,
          url: l.url,
          title: l.title ?? '',
          folder_id: l.folderId ?? '',
          track_conversion: l.trackConversion,
          clicks: l.clicks,
          leads: l.leads,
          sales: l.sales,
          sale_amount_cents: l.saleAmountCents,
          created_at: l.createdAt.replace('Z', ''),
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
                CAST(click_id AS VARCHAR) AS click_id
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
              event_name VARCHAR, sale_amount_cents DOUBLE, sale_status VARCHAR, click_id VARCHAR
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
              folder_id VARCHAR, track_conversion BOOLEAN, clicks INTEGER, leads INTEGER,
              sales INTEGER, sale_amount_cents DOUBLE, created_at TIMESTAMP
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
      return true;
    });
  }

  async getOverviewAndSeries(filters: AnalyticsFilters): Promise<{
    totals: OverviewTotals;
    series: TimeSeriesPoint[];
    sql: string;
    durationMs: number;
    engine: 'duckdb-wasm' | 'fallback';
  }> {
    if (this.loadPromise) await this.loadPromise;
    await this.init();
    const started = performance.now();
    const where = buildWhereClause(filters);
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
    const filtered = this.filterFallbackEvents(filters);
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
      SELECT DISTINCT click_id FROM events
      WHERE event_type = 'click' AND qr = 1 AND COALESCE(click_id, '') <> ''
    )
    SELECT
      CASE
        WHEN f.event_type = 'click' THEN CASE WHEN f.qr = 1 THEN 'qr' ELSE 'web' END
        WHEN q.click_id IS NOT NULL OR f.qr = 1 THEN 'qr'
        ELSE 'web'
      END AS bucket,
      CAST(COALESCE(SUM(CASE WHEN f.event_type = 'click' THEN 1 ELSE 0 END), 0) AS DOUBLE) AS clicks,
      CAST(COALESCE(SUM(CASE WHEN f.event_type = 'sale' AND COALESCE(f.sale_status, '') NOT IN (${LOST_SQL}) THEN 1 ELSE 0 END), 0) AS DOUBLE) AS orders,
      CAST(COALESCE(SUM(CASE WHEN f.event_type = 'sale' THEN f.sale_amount_cents ELSE 0 END), 0) AS DOUBLE) AS net_cents
    FROM f
    LEFT JOIN qr_clicks q ON f.event_type = 'sale' AND f.click_id = q.click_id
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
