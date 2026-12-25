import { isProductionEnv } from './cf-access.js';
import type { BrelEnv } from './workspace-do.js';

export interface DiscoveredMetaPixel {
  id: string;
  name: string;
}

export interface DiscoveredGoogleAccount {
  customerId: string;
  name: string;
}

function metaSandboxBase(env: BrelEnv): string {
  if (isProductionEnv(env)) return '';
  return (env.META_OAUTH_SANDBOX_BASE?.trim() ?? '').replace(/\/+$/, '');
}

function googleAdsSandboxBase(env: BrelEnv): string {
  if (isProductionEnv(env)) return '';
  return (env.GOOGLE_ADS_OAUTH_SANDBOX_BASE?.trim() ?? '').replace(/\/+$/, '');
}

export function isMetaOAuthConfigured(env: BrelEnv): boolean {
  const hasReal = Boolean(env.META_APP_ID?.trim() && env.META_APP_SECRET?.trim());
  return hasReal || Boolean(metaSandboxBase(env));
}

export function isGoogleAdsOAuthConfigured(env: BrelEnv): boolean {
  const hasReal = Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
  return hasReal || Boolean(googleAdsSandboxBase(env));
}

export function hasPlatformGoogleAdsDevToken(env: BrelEnv): boolean {
  return Boolean(env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim());
}

export function buildMetaOAuthUrl(
  env: BrelEnv,
  params: { redirectUri: string; state: string },
): string {
  const sandbox = metaSandboxBase(env);
  const appId = env.META_APP_ID?.trim() || (sandbox ? 'sandbox_meta_app' : '');
  if (!appId) throw new Error('Meta sign-in is not configured on this server.');
  const base = sandbox ? `${sandbox}/dialog/oauth` : 'https://www.facebook.com/v21.0/dialog/oauth';
  const qs = new URLSearchParams({
    client_id: appId,
    redirect_uri: params.redirectUri,
    state: params.state,
    response_type: 'code',
    scope: 'ads_management,business_management',
  });
  return `${base}?${qs.toString()}`;
}

export async function exchangeMetaOAuthCode(
  env: BrelEnv,
  params: { code: string; redirectUri: string },
): Promise<{
  accessToken: string;
  accountName: string;
  pixels: DiscoveredMetaPixel[];
}> {
  const sandbox = metaSandboxBase(env);
  const appId = env.META_APP_ID?.trim() || (sandbox ? 'sandbox_meta_app' : '');
  const appSecret = env.META_APP_SECRET?.trim() || (sandbox ? 'sandbox_meta_secret' : '');
  if (!appId || !appSecret) throw new Error('Meta app credentials are missing.');
  const graphBase = sandbox || 'https://graph.facebook.com';

  const shortQs = new URLSearchParams({
    client_id: appId,
    client_secret: appSecret,
    redirect_uri: params.redirectUri,
    code: params.code,
  });
  const shortRes = await fetch(`${graphBase}/v21.0/oauth/access_token?${shortQs.toString()}`);
  const shortJson = (await shortRes.json().catch(() => ({}))) as { access_token?: string; error?: { message?: string } };
  if (!shortRes.ok || !shortJson.access_token) {
    throw new Error(shortJson.error?.message || `Meta sign-in failed (${shortRes.status}).`);
  }

  // Upgrade short-lived user token to 60-day long-lived token (best effort).
  let accessToken = shortJson.access_token;
  try {
    const longQs = new URLSearchParams({
      grant_type: 'fb_exchange_token',
      client_id: appId,
      client_secret: appSecret,
      fb_exchange_token: shortJson.access_token,
    });
    const longRes = await fetch(`${graphBase}/v21.0/oauth/access_token?${longQs.toString()}`);
    const longJson = (await longRes.json().catch(() => ({}))) as { access_token?: string };
    if (longRes.ok && longJson.access_token) accessToken = longJson.access_token;
  } catch {
    // Keep short token if exchange endpoint unavailable.
  }

  // Auto-discover ad accounts and Pixels/Datasets so the merchant never copies IDs.
  let accountName = 'Meta Ads';
  const pixels: DiscoveredMetaPixel[] = [];
  const seen = new Set<string>();
  try {
    const acctRes = await fetch(
      `${graphBase}/v21.0/me/adaccounts?fields=id,name,adspixels{id,name}&limit=25`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    const acctJson = (await acctRes.json().catch(() => ({}))) as {
      data?: Array<{
        id?: string;
        name?: string;
        adspixels?: { data?: Array<{ id?: string; name?: string }> };
      }>;
    };
    for (const acct of acctJson.data ?? []) {
      if (acct.name && accountName === 'Meta Ads') accountName = acct.name;
      for (const px of acct.adspixels?.data ?? []) {
        const id = String(px.id || '').trim();
        if (id && !seen.has(id)) {
          seen.add(id);
          pixels.push({ id, name: String(px.name || `Dataset ${id}`) });
        }
      }
    }
  } catch {
    // Non-fatal: merchant can still pick or reconnect later.
  }

  return { accessToken, accountName, pixels };
}

export function buildGoogleAdsOAuthUrl(
  env: BrelEnv,
  params: { redirectUri: string; state: string; codeChallenge: string },
): string {
  const sandbox = googleAdsSandboxBase(env);
  const clientId = env.GOOGLE_CLIENT_ID?.trim() || (sandbox ? 'sandbox_google_ads_client' : '');
  if (!clientId) throw new Error('Google sign-in is not configured on this server.');
  const base = sandbox ? `${sandbox}/google/authorize` : 'https://accounts.google.com/o/oauth2/v2/auth';
  const qs = new URLSearchParams({
    client_id: clientId,
    redirect_uri: params.redirectUri,
    response_type: 'code',
    scope: 'https://www.googleapis.com/auth/adwords openid email',
    access_type: 'offline',
    prompt: 'consent',
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${base}?${qs.toString()}`;
}

export async function exchangeGoogleAdsOAuthCode(
  env: BrelEnv,
  params: { code: string; redirectUri: string; codeVerifier: string },
): Promise<{
  accessToken: string;
  refreshToken: string;
  expiresAtIso: string;
  accountName: string;
  accounts: DiscoveredGoogleAccount[];
}> {
  const sandbox = googleAdsSandboxBase(env);
  const clientId = env.GOOGLE_CLIENT_ID?.trim() || (sandbox ? 'sandbox_google_ads_client' : '');
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() || (sandbox ? 'sandbox_google_ads_secret' : '');
  if (!clientId || !clientSecret) throw new Error('Google OAuth credentials are missing.');

  const tokenUrl = sandbox ? `${sandbox}/google/token` : 'https://oauth2.googleapis.com/token';
  const tokenRes = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
      code_verifier: params.codeVerifier,
    }).toString(),
  });
  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(tokenJson.error_description || tokenJson.error || `Google Ads sign-in failed (${tokenRes.status}).`);
  }

  const expiresIn = Math.max(60, Number(tokenJson.expires_in) || 3600);
  const expiresAtIso = new Date(Date.now() + expiresIn * 1000).toISOString();
  let accountName = 'Google Ads';
  const accounts: DiscoveredGoogleAccount[] = [];

  // Read email label cleanly if available.
  try {
    const infoUrl = sandbox ? `${sandbox}/google/userinfo` : 'https://openidconnect.googleapis.com/v1/userinfo';
    const infoRes = await fetch(infoUrl, { headers: { Authorization: `Bearer ${tokenJson.access_token}` } });
    const infoJson = (await infoRes.json().catch(() => ({}))) as { email?: string };
    if (infoRes.ok && infoJson.email) accountName = infoJson.email;
  } catch {
    // Non-fatal.
  }

  // Auto-discover customer IDs when Brel's platform developer token is configured.
  const devToken = env.GOOGLE_ADS_DEVELOPER_TOKEN?.trim() || '';
  if (devToken) {
    try {
      const adsBase = sandbox || 'https://googleads.googleapis.com';
      const listRes = await fetch(`${adsBase}/v18/customers:listAccessibleCustomers`, {
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
          'developer-token': devToken,
        },
      });
      const listJson = (await listRes.json().catch(() => ({}))) as { resourceNames?: string[] };
      for (const rn of listJson.resourceNames ?? []) {
        const cid = rn.split('/').pop() || '';
        if (/^\d{7,14}$/.test(cid)) {
          accounts.push({ customerId: cid, name: `Account ${cid}` });
        }
      }
    } catch {
      // Non-fatal.
    }
  }

  return {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token || '',
    expiresAtIso,
    accountName,
    accounts,
  };
}

export async function refreshGoogleAdsAccessToken(
  env: BrelEnv,
  refreshToken: string,
): Promise<{ accessToken: string; expiresAtIso: string } | null> {
  const sandbox = googleAdsSandboxBase(env);
  const clientId = env.GOOGLE_CLIENT_ID?.trim() || (sandbox ? 'sandbox_google_ads_client' : '');
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() || (sandbox ? 'sandbox_google_ads_secret' : '');
  if (!clientId || !clientSecret || !refreshToken) return null;

  const tokenUrl = sandbox ? `${sandbox}/google/token` : 'https://oauth2.googleapis.com/token';
  try {
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
    });
    const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number };
    if (!res.ok || !json.access_token) return null;
    const expiresIn = Math.max(60, Number(json.expires_in) || 3600);
    return {
      accessToken: json.access_token,
      expiresAtIso: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
  } catch {
    return null;
  }
}
