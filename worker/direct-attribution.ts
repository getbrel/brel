/**
 * Pure classification helpers for store-wide direct visits (Meta, Google,
 * TikTok ads, email UTMs, and AI referrals) that land without a Brel short link.
 */

export type AdPlatform = 'meta' | 'google' | 'tiktok' | 'email' | 'ai' | 'other';
export type DirectAttributionSource = 'direct_ad' | 'direct_email' | 'direct_ai' | 'direct_utm';

export interface DirectVisitInput {
  url?: unknown;
  referer?: unknown;
  utmSource?: unknown;
  utmMedium?: unknown;
  utmCampaign?: unknown;
  utmContent?: unknown;
  utmTerm?: unknown;
  fbclid?: unknown;
  gclid?: unknown;
  ttclid?: unknown;
}

export interface DirectAttributionResult {
  adPlatform: AdPlatform;
  attributionSource: DirectAttributionSource;
  clickTokenType: 'fbclid' | 'gclid' | 'gbraid' | 'wbraid' | 'ttclid' | 'msclkid' | 'utm' | 'referrer';
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  utmTerm: string;
  fbclid: string;
  gclid: string;
  ttclid: string;
  landingUrl: string;
  landingPath: string;
  referrerHost: string;
  channelSlug: string;
  linkId: string;
}

const AI_HOSTS = [
  'chatgpt.com',
  'chat.openai.com',
  'perplexity.ai',
  'claude.ai',
  'copilot.microsoft.com',
  'gemini.google.com',
] as const;

const META_SOURCES = new Set(['meta', 'facebook', 'fb', 'ig', 'instagram']);
const GOOGLE_SOURCES = new Set(['google', 'adwords']);
const PAID_MEDIUMS = new Set(['cpc', 'ppc', 'paid', 'paid_social', 'paid-social', 'paidsocial', 'cpm', 'display', 'shopping']);
const EMAIL_SOURCES = new Set(['klaviyo', 'mailchimp', 'beehiiv', 'substack', 'convertkit', 'email', 'newsletter']);
const EMAIL_MEDIUMS = new Set(['email', 'newsletter']);

function cleanStr(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().slice(0, maxLen);
}

function slugPart(raw: string, maxLen = 40): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, maxLen);
}

function fnv1aHex(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function parseSafeHttpUrl(raw: unknown): URL | null {
  const str = cleanStr(raw, 2000);
  if (!str) return null;
  try {
    const parsed = new URL(str);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed;
  } catch {
    return null;
  }
}

function extractReferrerHost(raw: unknown): string {
  const str = cleanStr(raw, 1000);
  if (!str) return '';
  try {
    const parsed = str.includes('://') ? new URL(str) : new URL(`https://${str}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.hostname.toLowerCase().replace(/^www\./, '').slice(0, 120);
  } catch {
    return '';
  }
}

function matchesAiHost(host: string): boolean {
  if (!host) return false;
  return AI_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
}

export function classifyDirectVisit(input: DirectVisitInput): DirectAttributionResult | null {
  const parsedUrl = parseSafeHttpUrl(input.url);
  if (input.url !== undefined && input.url !== null && input.url !== '' && !parsedUrl) {
    return null;
  }

  const sp = parsedUrl?.searchParams;
  const utmSource = cleanStr(input.utmSource, 120) || cleanStr(sp?.get('utm_source'), 120);
  const utmMedium = cleanStr(input.utmMedium, 120) || cleanStr(sp?.get('utm_medium'), 120);
  const utmCampaign = cleanStr(input.utmCampaign, 160) || cleanStr(sp?.get('utm_campaign'), 160);
  const utmContent = cleanStr(input.utmContent, 160) || cleanStr(sp?.get('utm_content'), 160);
  const utmTerm = cleanStr(input.utmTerm, 160) || cleanStr(sp?.get('utm_term'), 160);

  const fbclid = cleanStr(input.fbclid, 240) || cleanStr(sp?.get('fbclid'), 240);
  const rawGclid = cleanStr(input.gclid, 240) || cleanStr(sp?.get('gclid'), 240);
  const gbraid = cleanStr(sp?.get('gbraid'), 240);
  const wbraid = cleanStr(sp?.get('wbraid'), 240);
  const msclkid = cleanStr(sp?.get('msclkid'), 240);
  const gclid = rawGclid || gbraid || wbraid;
  const ttclid = cleanStr(input.ttclid, 240) || cleanStr(sp?.get('ttclid'), 240);

  const referrerHost = extractReferrerHost(input.referer);
  const isAiReferrer = matchesAiHost(referrerHost);

  const srcLower = utmSource.toLowerCase();
  const medLower = utmMedium.toLowerCase();

  let adPlatform: AdPlatform | null = null;
  let attributionSource: DirectAttributionSource = 'direct_utm';
  let clickTokenType: DirectAttributionResult['clickTokenType'] = 'utm';

  if (fbclid || META_SOURCES.has(srcLower)) {
    adPlatform = 'meta';
    attributionSource = 'direct_ad';
    clickTokenType = fbclid ? 'fbclid' : 'utm';
  } else if (gclid || (GOOGLE_SOURCES.has(srcLower) && (PAID_MEDIUMS.has(medLower) || Boolean(gclid)))) {
    adPlatform = 'google';
    attributionSource = 'direct_ad';
    clickTokenType = rawGclid ? 'gclid' : gbraid ? 'gbraid' : wbraid ? 'wbraid' : 'utm';
  } else if (ttclid || srcLower === 'tiktok') {
    adPlatform = 'tiktok';
    attributionSource = 'direct_ad';
    clickTokenType = ttclid ? 'ttclid' : 'utm';
  } else if (msclkid) {
    adPlatform = 'other';
    attributionSource = 'direct_ad';
    clickTokenType = 'msclkid';
  } else if (EMAIL_MEDIUMS.has(medLower) || EMAIL_SOURCES.has(srcLower)) {
    adPlatform = 'email';
    attributionSource = 'direct_email';
    clickTokenType = 'utm';
  } else if (isAiReferrer) {
    adPlatform = 'ai';
    attributionSource = 'direct_ai';
    clickTokenType = 'referrer';
  } else if (utmSource || utmCampaign) {
    adPlatform = 'other';
    attributionSource = 'direct_utm';
    clickTokenType = 'utm';
  }

  if (!adPlatform) {
    return null;
  }

  const landingPath = (parsedUrl?.pathname || '/').slice(0, 240);
  const landingUrl = parsedUrl ? `${parsedUrl.origin}${landingPath}`.slice(0, 500) : '';

  const tailRaw =
    adPlatform === 'ai'
      ? referrerHost || utmSource || 'ai'
      : utmCampaign || utmSource || referrerHost || landingPath.replace(/^\/+/, '') || 'visit';
  const tail = slugPart(tailRaw, 48) || 'visit';
  const channelSlug = `direct:${adPlatform}:${tail}`;
  const linkId = `dir_${fnv1aHex(channelSlug)}`;

  return {
    adPlatform,
    attributionSource,
    clickTokenType,
    utmSource: utmSource || (adPlatform === 'ai' ? referrerHost : adPlatform),
    utmMedium: utmMedium || (attributionSource === 'direct_ad' ? 'paid' : attributionSource === 'direct_email' ? 'email' : attributionSource === 'direct_ai' ? 'ai_referral' : ''),
    utmCampaign,
    utmContent,
    utmTerm,
    fbclid,
    gclid,
    ttclid,
    landingUrl,
    landingPath,
    referrerHost,
    channelSlug,
    linkId,
  };
}
