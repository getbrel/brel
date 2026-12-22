const SLUG_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

const COUNTRY_CONTINENT: Record<string, string> = {
  US: 'NA', CA: 'NA', MX: 'NA',
  GB: 'EU', DE: 'EU', FR: 'EU', NL: 'EU', ES: 'EU', IT: 'EU', SE: 'EU', PL: 'EU', IE: 'EU',
  JP: 'AS', SG: 'AS', IN: 'AS', KR: 'AS', ID: 'AS', PH: 'AS',
  AU: 'OC', NZ: 'OC',
  BR: 'SA', AR: 'SA', CO: 'SA',
  ZA: 'AF', NG: 'AF', EG: 'AF',
};

const COUNTRY_DEFAULT_CITY: Record<string, { region: string; city: string }> = {
  US: { region: 'US-CA', city: 'San Francisco' },
  CA: { region: 'CA-ON', city: 'Toronto' },
  GB: { region: 'GB-LND', city: 'London' },
  DE: { region: 'DE-BE', city: 'Berlin' },
  FR: { region: 'FR-IDF', city: 'Paris' },
  JP: { region: 'JP-13', city: 'Tokyo' },
  SG: { region: 'SG-01', city: 'Singapore' },
  IN: { region: 'IN-KA', city: 'Bengaluru' },
  AU: { region: 'AU-NSW', city: 'Sydney' },
  BR: { region: 'BR-SP', city: 'Sao Paulo' },
  NL: { region: 'NL-NH', city: 'Amsterdam' },
};

/**
 * Validates that a URL uses only http: or https: and parses cleanly.
 */
export function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') {
    return false;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Rejects localhost, private RFC1918 ranges, link-local, and non-IP literal loopback targets
 * to prevent SSRF in edge metadata fetching.
 */
export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  if (host.includes(':')) {
    if (
      host === '::' ||
      host === '::1' ||
      host === '0:0:0:0:0:0:0:0' ||
      host === '0:0:0:0:0:0:0:1' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('::ffff:')
    ) {
      return true;
    }
  }

  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function normalizeSlug(raw: unknown): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const trimmed = raw.trim().replace(/^\/+|\/+$/g, '');
  if (!/^[a-zA-Z0-9._-]{1,64}$/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function generateRandomSlug(length = 7): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = '';
  for (const byte of bytes) {
    out += SLUG_ALPHABET[byte % SLUG_ALPHABET.length];
  }
  return out;
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export interface ParsedUserAgent {
  device: string;
  browser: string;
  os: string;
  isSocialBot: boolean;
}

export function parseUserAgent(uaRaw: string | null): ParsedUserAgent {
  const ua = (uaRaw ?? '').toLowerCase();

  const isSocialBot =
    /twitterbot|facebookexternalhit|linkedinbot|slackbot|discordbot|whatsapp|telegrambot|embedly|applebot/i.test(
      ua,
    );

  let os = 'Other';
  if (/iphone|ipad|ipod/.test(ua)) os = 'iOS';
  else if (/android/.test(ua)) os = 'Android';
  else if (/mac os x|macintosh/.test(ua)) os = 'macOS';
  else if (/windows/.test(ua)) os = 'Windows';
  else if (/linux/.test(ua)) os = 'Linux';

  let device = 'Desktop';
  if (/ipad|tablet/.test(ua)) device = 'Tablet';
  else if (/iphone|ipod|android.*mobile|mobile/.test(ua) || os === 'iOS' || os === 'Android') {
    device = 'Mobile';
  }

  let browser = 'Other';
  if (/edg\//.test(ua)) browser = 'Edge';
  else if (/opr\/|opera/.test(ua)) browser = 'Opera';
  else if (/chrome|crios/.test(ua)) browser = 'Chrome';
  else if (/firefox|fxios/.test(ua)) browser = 'Firefox';
  else if (/safari/.test(ua)) browser = 'Safari';
  else if (/curl|wget|node|undici/.test(ua)) browser = 'CLI';

  return { device, browser, os, isSocialBot };
}

export interface EdgeGeoContext {
  colo: string;
  country: string;
  region: string;
  city: string;
  continent: string;
  osOverride: string | null;
  deviceOverride: string | null;
}

export function readEdgeGeo(request: Request): EdgeGeoContext {
  const url = new URL(request.url);
  const cf = (
    request as Request & {
      cf?: {
        colo?: string;
        country?: string;
        region?: string;
        city?: string;
        continent?: string;
      };
    }
  ).cf;

  const geoOverride = url.searchParams.get('__geo')?.trim().toUpperCase() || '';
  const cfCountry =
    typeof cf?.country === 'string' && cf.country.length === 2
      ? cf.country
      : request.headers.get('X-CF-Country') ?? '';
  const country = /^[A-Z]{2}$/.test(geoOverride)
    ? geoOverride
    : /^[A-Z]{2}$/i.test(cfCountry)
      ? cfCountry.toUpperCase()
      : 'US';

  const coloOverride = url.searchParams.get('__colo')?.trim().toUpperCase() || '';
  const cfColo =
    typeof cf?.colo === 'string' && cf.colo.length > 0
      ? cf.colo
      : request.headers.get('X-CF-Colo') ?? '';
  const colo = /^[A-Z]{3}$/.test(coloOverride)
    ? coloOverride
    : cfColo.length > 0
      ? cfColo.toUpperCase()
      : 'YYZ';

  const defaults = COUNTRY_DEFAULT_CITY[country] ?? { region: `${country}-01`, city: 'Unknown' };
  const hdrRegion = request.headers.get('X-CF-Region') ?? '';
  const hdrCity = request.headers.get('X-CF-City') ?? '';
  const hdrContinent = request.headers.get('X-CF-Continent') ?? '';

  const region =
    geoOverride
      ? defaults.region
      : typeof cf?.region === 'string' && cf.region.length > 0
        ? cf.region
        : hdrRegion || defaults.region;
  const city =
    geoOverride
      ? defaults.city
      : typeof cf?.city === 'string' && cf.city.length > 0
        ? cf.city
        : hdrCity || defaults.city;
  const continent =
    geoOverride
      ? COUNTRY_CONTINENT[country] ?? 'NA'
      : typeof cf?.continent === 'string' && cf.continent.length > 0
        ? cf.continent
        : hdrContinent || COUNTRY_CONTINENT[country] || 'NA';

  const devParam = url.searchParams.get('__device')?.trim().toLowerCase() || '';
  let osOverride: string | null = null;
  let deviceOverride: string | null = null;
  if (devParam === 'ios') {
    osOverride = 'iOS';
    deviceOverride = 'Mobile';
  } else if (devParam === 'android') {
    osOverride = 'Android';
    deviceOverride = 'Mobile';
  } else if (devParam === 'desktop') {
    osOverride = 'macOS';
    deviceOverride = 'Desktop';
  }

  return { colo, country, region, city, continent, osOverride, deviceOverride };
}

export function appendUtmParams(
  destUrl: string,
  utms: {
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
    utmTerm?: string | null;
    utmContent?: string | null;
  },
): string {
  try {
    const parsed = new URL(destUrl);
    if (utms.utmSource) parsed.searchParams.set('utm_source', utms.utmSource);
    if (utms.utmMedium) parsed.searchParams.set('utm_medium', utms.utmMedium);
    if (utms.utmCampaign) parsed.searchParams.set('utm_campaign', utms.utmCampaign);
    if (utms.utmTerm) parsed.searchParams.set('utm_term', utms.utmTerm);
    if (utms.utmContent) parsed.searchParams.set('utm_content', utms.utmContent);
    return parsed.toString();
  } catch {
    return destUrl;
  }
}

export function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function sanitizeWorkspaceSlug(raw: unknown): string {
  if (typeof raw !== 'string') {
    return 'personal';
  }
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || 'personal';
}
