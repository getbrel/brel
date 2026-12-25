import { sanitizeCsvCell } from './partners.js';
import type { AdSpendEntryRecord } from './types.js';

export function isValidMetaPixelId(raw: string): boolean {
  return /^\d{6,24}$/.test(raw.trim());
}

export function normalizeGoogleCustomerId(raw: string): string {
  return raw.replace(/-/g, '').trim();
}

export function isValidGoogleCustomerId(raw: string): boolean {
  return /^\d{7,14}$/.test(normalizeGoogleCustomerId(raw));
}

export function isValidSha256Hex(raw: string): boolean {
  return /^[a-f0-9]{64}$/i.test(raw.trim());
}

export interface MetaPurchasePayloadInput {
  saleId: string;
  eventTimeSec: number;
  netCents: number;
  currency: string;
  fbclid?: string;
  fbc?: string;
  fbp?: string;
  eventSourceUrl?: string;
  includeHashedEmail: boolean;
  hashedEmail?: string;
}

export function buildMetaPurchasePayload(input: MetaPurchasePayloadInput): Record<string, unknown> {
  const userData: Record<string, unknown> = {};
  const fbc = input.fbc?.trim() || (input.fbclid?.trim() ? `fb.1.${input.eventTimeSec}.${input.fbclid.trim()}` : '');
  if (fbc) userData.fbc = fbc;
  if (input.fbp?.trim()) userData.fbp = input.fbp.trim();
  if (input.includeHashedEmail && input.hashedEmail && isValidSha256Hex(input.hashedEmail)) {
    userData.em = [input.hashedEmail.trim().toLowerCase()];
  }

  return {
    data: [
      {
        event_name: 'Purchase',
        event_time: Math.floor(input.eventTimeSec),
        event_id: `brel_sale_${input.saleId}`,
        action_source: 'website',
        ...(input.eventSourceUrl ? { event_source_url: input.eventSourceUrl } : {}),
        user_data: userData,
        custom_data: {
          value: Number((Math.max(0, input.netCents) / 100).toFixed(2)),
          currency: (input.currency || 'USD').toUpperCase().slice(0, 3),
        },
      },
    ],
  };
}

export interface GoogleConversionPayloadInput {
  customerId: string;
  conversionActionId: string;
  gclid: string;
  saleId: string;
  netCents: number;
  currency: string;
  conversionTimeIso: string;
}

function formatGoogleDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return new Date().toISOString().replace('T', ' ').slice(0, 19) + '+00:00';
  }
  return d.toISOString().replace('T', ' ').slice(0, 19) + '+00:00';
}

export function buildGoogleClickConversionPayload(
  input: GoogleConversionPayloadInput,
): Record<string, unknown> {
  const cleanCid = normalizeGoogleCustomerId(input.customerId);
  const action = input.conversionActionId.startsWith('customers/')
    ? input.conversionActionId
    : `customers/${cleanCid}/conversionActions/${input.conversionActionId.trim()}`;
  return {
    conversions: [
      {
        gclid: input.gclid.trim(),
        conversionAction: action,
        conversionDateTime: formatGoogleDateTime(input.conversionTimeIso),
        conversionValue: Number((Math.max(0, input.netCents) / 100).toFixed(2)),
        currencyCode: (input.currency || 'USD').toUpperCase().slice(0, 3),
        orderId: `brel_sale_${input.saleId}`,
      },
    ],
    partialFailure: true,
  };
}

export async function dispatchAdFeedbackEvent(params: {
  platform: 'meta' | 'google';
  testBaseUrl?: string;
  metaPixelId?: string;
  metaAccessToken?: string;
  googleCustomerId?: string;
  googleDeveloperToken?: string;
  googleAccessToken?: string;
  payload: Record<string, unknown>;
  testEventCode?: string;
}): Promise<{ ok: boolean; status: 'sent' | 'failed' | 'skipped'; httpStatus: number; errorMessage: string }> {
  try {
    if (params.platform === 'meta') {
      if (!params.metaPixelId || !params.metaAccessToken || !isValidMetaPixelId(params.metaPixelId)) {
        return { ok: false, status: 'skipped', httpStatus: 0, errorMessage: 'Meta pixel or token not configured.' };
      }
      const base = params.testBaseUrl ? params.testBaseUrl.replace(/\/+$/, '') : 'https://graph.facebook.com';
      const body = params.testEventCode
        ? { ...params.payload, test_event_code: params.testEventCode }
        : params.payload;
      const res = await fetch(`${base}/v21.0/${encodeURIComponent(params.metaPixelId)}/events`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.metaAccessToken}`,
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          status: 'failed',
          httpStatus: res.status,
          errorMessage: text.slice(0, 180) || `Meta HTTP ${res.status}`,
        };
      }
      return { ok: true, status: 'sent', httpStatus: res.status, errorMessage: '' };
    }

    const cleanCid = normalizeGoogleCustomerId(params.googleCustomerId || '');
    if (!cleanCid || !isValidGoogleCustomerId(cleanCid) || !params.googleAccessToken) {
      return { ok: false, status: 'skipped', httpStatus: 0, errorMessage: 'Google Ads credentials not configured.' };
    }
    const base = params.testBaseUrl ? params.testBaseUrl.replace(/\/+$/, '') : 'https://googleads.googleapis.com';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${params.googleAccessToken}`,
    };
    if (params.googleDeveloperToken) {
      headers['developer-token'] = params.googleDeveloperToken;
    }
    const res = await fetch(`${base}/v18/customers/${encodeURIComponent(cleanCid)}:uploadClickConversions`, {
      method: 'POST',
      headers,
      body: JSON.stringify(params.payload),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return {
        ok: false,
        status: 'failed',
        httpStatus: res.status,
        errorMessage: text.slice(0, 180) || `Google Ads HTTP ${res.status}`,
      };
    }
    return { ok: true, status: 'sent', httpStatus: res.status, errorMessage: '' };
  } catch (err) {
    return {
      ok: false,
      status: 'failed',
      httpStatus: 0,
      errorMessage: err instanceof Error ? err.message.slice(0, 180) : 'Network error',
    };
  }
}

export interface ParsedSpendRow {
  spendDate: string;
  platform: 'meta' | 'google' | 'tiktok' | 'other';
  campaignName: string;
  spendCents: number;
  notes: string;
}

function normalizeSpendPlatform(raw: string): 'meta' | 'google' | 'tiktok' | 'other' {
  const s = raw.trim().toLowerCase();
  if (s.includes('meta') || s.includes('facebook') || s.includes('instagram') || s === 'fb' || s === 'ig') {
    return 'meta';
  }
  if (s.includes('google') || s.includes('adwords') || s.includes('search') || s.includes('youtube')) {
    return 'google';
  }
  if (s.includes('tiktok') || s === 'tt') {
    return 'tiktok';
  }
  return 'other';
}

function parseCsvLineSimple(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function parseAdSpendCsv(csvText: string): { rows: ParsedSpendRow[]; skipped: number } {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return { rows: [], skipped: 0 };

  const headerCells = parseCsvLineSimple(lines[0]!).map((h) => h.toLowerCase());
  const looksLikeHeader = headerCells.some((h) => h.includes('date') || h.includes('spend') || h.includes('platform'));
  const startIdx = looksLikeHeader ? 1 : 0;

  const dateIdx = looksLikeHeader ? Math.max(0, headerCells.findIndex((h) => h.includes('date'))) : 0;
  const platIdx = looksLikeHeader ? headerCells.findIndex((h) => h.includes('platform') || h.includes('channel')) : 1;
  const campIdx = looksLikeHeader ? headerCells.findIndex((h) => h.includes('campaign')) : 2;
  const spendIdx = looksLikeHeader
    ? headerCells.findIndex((h) => h.includes('spend') || h.includes('amount') || h.includes('cost'))
    : 3;

  const rows: ParsedSpendRow[] = [];
  let skipped = 0;

  for (let i = startIdx; i < lines.length && rows.length < 500; i += 1) {
    const cols = parseCsvLineSimple(lines[i]!);
    const rawDate = cols[dateIdx] || '';
    const rawPlat = platIdx >= 0 ? cols[platIdx] || '' : 'other';
    const rawCamp = campIdx >= 0 ? cols[campIdx] || '' : '';
    const rawSpend = (spendIdx >= 0 ? cols[spendIdx] || '' : '').replace(/[$,\s]/g, '');
    const spendDollars = Number(rawSpend);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(rawDate) || !Number.isFinite(spendDollars) || spendDollars <= 0) {
      skipped += 1;
      continue;
    }
    rows.push({
      spendDate: rawDate,
      platform: normalizeSpendPlatform(rawPlat),
      campaignName: rawCamp.slice(0, 120),
      spendCents: Math.round(spendDollars * 100),
      notes: 'CSV import',
    });
  }

  return { rows, skipped };
}

export interface BlendedRoasSummary {
  totalSpendCents: number;
  totalNetSalesCents: number;
  blendedRoas: number | null;
  byPlatform: Array<{
    platform: 'meta' | 'google' | 'tiktok' | 'other';
    spendCents: number;
    netSalesCents: number;
    roas: number | null;
  }>;
}

export function computeBlendedRoas(
  netSalesByPlatform: Record<string, number>,
  spendRows: Pick<AdSpendEntryRecord, 'platform' | 'spendCents'>[],
): BlendedRoasSummary {
  const spendByPlat: Record<string, number> = { meta: 0, google: 0, tiktok: 0, other: 0 };
  let totalSpendCents = 0;
  for (const r of spendRows) {
    const key = ['meta', 'google', 'tiktok'].includes(r.platform) ? r.platform : 'other';
    const amt = Math.max(0, Math.round(r.spendCents));
    spendByPlat[key] = (spendByPlat[key] || 0) + amt;
    totalSpendCents += amt;
  }

  let totalNetSalesCents = 0;
  for (const v of Object.values(netSalesByPlatform)) {
    totalNetSalesCents += Math.max(0, Math.round(v));
  }

  const platforms: Array<'meta' | 'google' | 'tiktok' | 'other'> = ['meta', 'google', 'tiktok', 'other'];
  const byPlatform = platforms
    .map((platform) => {
      const spendCents = spendByPlat[platform] || 0;
      const netSalesCents = Math.max(0, Math.round(netSalesByPlatform[platform] || 0));
      return {
        platform,
        spendCents,
        netSalesCents,
        roas: spendCents > 0 ? Number((netSalesCents / spendCents).toFixed(2)) : null,
      };
    })
    .filter((p) => p.spendCents > 0 || p.netSalesCents > 0);

  return {
    totalSpendCents,
    totalNetSalesCents,
    blendedRoas: totalSpendCents > 0 ? Number((totalNetSalesCents / totalSpendCents).toFixed(2)) : null,
    byPlatform,
  };
}

export interface GoogleOfflineCsvRow {
  gclid: string;
  conversionTimeIso: string;
  netCents: number;
  currency: string;
}

/** Formats verified net gclid orders for Google Ads -> Goals -> Conversions -> Uploads. */
export function buildGoogleAdsOfflineCsv(
  conversionName: string,
  rows: GoogleOfflineCsvRow[],
): string {
  const safeName = conversionName.trim() || 'Brel Purchase';
  const lines = [
    'Parameters:TimeZone=UTC',
    ['Google Click ID', 'Conversion Name', 'Conversion Time', 'Conversion Value', 'Conversion Currency']
      .map((h) => sanitizeCsvCell(h))
      .join(','),
  ];
  for (const r of rows) {
    if (!r.gclid.trim()) continue;
    const d = new Date(r.conversionTimeIso);
    const ts = Number.isNaN(d.getTime())
      ? new Date().toISOString().replace('T', ' ').slice(0, 19)
      : d.toISOString().replace('T', ' ').slice(0, 19);
    lines.push(
      [
        r.gclid.trim(),
        safeName,
        ts,
        (Math.max(0, Math.round(r.netCents)) / 100).toFixed(2),
        (r.currency || 'USD').toUpperCase().slice(0, 3),
      ]
        .map((c) => sanitizeCsvCell(c))
        .join(','),
    );
  }
  return `${lines.join('\n')}\n`;
}
