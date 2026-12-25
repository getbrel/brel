import type {
  AbTestStatsResponse,
  AbVariant,
  ActiveSessionSummary,
  AdConversionLogRecord,
  AdFeedbackConfig,
  AdSpendEntryRecord,
  AgentActivityRecord,
  AgentKeyRecord,
  AnalyticsEventRecord,
  AnalyticsSaleRecord,
  AuthMode,
  BillingStatusResponse,
  CustomDomainRecord,
  CustomerAttributionRecord,
  DigestPreview,
  DigestSettingsResponse,
  FolderRecord,
  HijackFlagRecord,
  HijackReason,
  HijackResolution,
  MfaStatusResponse,
  OAuthProvidersInfo,
  PartnerCommissionRecord,
  PartnerCommissionStatus,
  PartnerCommissionType,
  PartnerPayoutRail,
  PartnerRecord,
  PartnersDashboardResponse,
  PasskeySummary,
  PayoutBatchRecord,
  PublicCreatorPortalPayload,
  PublicReportConfig,
  PublicSponsorReportPayload,
  QrStyleConfig,
  SaleLedgerRecord,
  SaleStatus,
  SavedViewRecord,
  SessionUser,
  ShortLinkRecord,
  ShopifyIntegrationConfig,
  StripeIntegrationConfig,
  StripeWebhookEventLog,
  SurveyConfig,
  SurveySummaryResponse,
  TagRecord,
  UtmTemplateRecord,
} from '../worker/types.js';

export type {
  AbTestStatsResponse,
  AbVariant,
  ActiveSessionSummary,
  AdConversionLogRecord,
  AdFeedbackConfig,
  AdSpendEntryRecord,
  AgentActivityRecord,
  AgentKeyRecord,
  AnalyticsEventRecord,
  AnalyticsSaleRecord,
  AuthMode,
  BillingStatusResponse,
  CustomDomainRecord,
  CustomerAttributionRecord,
  DigestPreview,
  DigestSettingsResponse,
  FolderRecord,
  HijackFlagRecord,
  HijackReason,
  HijackResolution,
  MfaStatusResponse,
  OAuthProvidersInfo,
  PartnerCommissionRecord,
  PartnerCommissionStatus,
  PartnerCommissionType,
  PartnerPayoutRail,
  PartnerRecord,
  PartnersDashboardResponse,
  PasskeySummary,
  PayoutBatchRecord,
  PublicCreatorPortalPayload,
  PublicReportConfig,
  PublicSponsorReportPayload,
  QrStyleConfig,
  SaleLedgerRecord,
  SaleStatus,
  SavedViewRecord,
  SessionUser,
  ShortLinkRecord,
  ShopifyIntegrationConfig,
  StripeIntegrationConfig,
  StripeWebhookEventLog,
  SurveyConfig,
  SurveySummaryResponse,
  TagRecord,
  UtmTemplateRecord,
};

export interface HealthInfo {
  ok: boolean;
  app: string;
  env: string;
  colo: string;
  workspacesBound: boolean;
  personalEmailsAllowed: boolean;
  mfaRequired?: boolean;
  oauthProviders?: OAuthProvidersInfo;
  billingConfigured?: boolean;
  sandboxMode?: boolean;
}

export interface MetatagsResult {
  ok: boolean;
  title: string;
  description: string;
  image: string;
  favicon: string;
}

export interface LinkInputPayload {
  key?: string;
  url: string;
  title?: string | null;
  description?: string | null;
  image?: string | null;
  proxy?: boolean;
  rewrite?: boolean;
  doIndex?: boolean;
  archived?: boolean;
  trackConversion?: boolean;
  password?: string | null;
  expiresAt?: string | null;
  expiredUrl?: string | null;
  ios?: string | null;
  android?: string | null;
  geo?: Record<string, string>;
  testVariants?: AbVariant[];
  qrStyle?: QrStyleConfig | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  promoCode?: string | null;
  comments?: string | null;
  folderId?: string | null;
  costCents?: number | null;
  tagIds?: string[];
}

function formatNetworkError(): Error {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return new Error('You appear to be offline. Reconnect and try again.');
  }
  const host = typeof window !== 'undefined' ? window.location.host : 'server';
  return new Error(
    `Could not reach Brel (${host}). Check your connection, then try again.`,
  );
}

export function formatShortLinkDisplay(
  slug: string,
  defaultDomain?: string | null,
  shortHost?: string | null,
  displayShortHost = 'brel.cc',
): { hostLabel: string; displayText: string; href: string; copyUrl: string; qrUrl: string } {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://getbrel.com';
  const cleanSlug = slug.replace(/^\/+/, '');
  if (defaultDomain) {
    const url = `https://${defaultDomain}/${cleanSlug}`;
    return {
      hostLabel: defaultDomain,
      displayText: `${defaultDomain}/${cleanSlug}`,
      href: url,
      copyUrl: url,
      qrUrl: `${url}?qr=1`,
    };
  }
  if (shortHost) {
    const url = `https://${shortHost}/${cleanSlug}`;
    return {
      hostLabel: shortHost,
      displayText: `${shortHost}/${cleanSlug}`,
      href: url,
      copyUrl: url,
      qrUrl: `${url}?qr=1`,
    };
  }
  const localUrl = `${origin}/r/${cleanSlug}`;
  return {
    hostLabel: displayShortHost || 'brel.cc',
    displayText: `${displayShortHost || 'brel.cc'}/${cleanSlug}`,
    href: localUrl,
    copyUrl: localUrl,
    qrUrl: `${localUrl}?qr=1`,
  };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const canRetry = method === 'GET' || method === 'HEAD' || url === '/api/auth/login';
  const fetchInit: RequestInit = {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  };

  let res: Response;
  for (let attempt = 0; ; attempt += 1) {
    try {
      res = await fetch(url, fetchInit);
      break;
    } catch (err) {
      if (err instanceof TypeError) {
        if (canRetry && attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 350));
          continue;
        }
        throw formatNetworkError();
      }
      throw err;
    }
  }

  const data = (await res.json().catch(() => ({}))) as T & {
    ok?: boolean;
    code?: string;
    message?: string;
    ref?: string;
  };
  if (!res.ok) {
    const err = new Error(data.message || `Request failed (${res.status})`) as Error & {
      status?: number;
      code?: string;
      ref?: string;
    };
    err.status = res.status;
    err.code = data.code;
    err.ref = data.ref;
    throw err;
  }
  return data;
}

export async function fetchHealth(): Promise<HealthInfo> {
  return requestJson<HealthInfo>('/api/health');
}

export async function fetchMe(): Promise<{
  ok: boolean;
  authenticated: boolean;
  authMode?: AuthMode;
  appName?: string;
  appHost?: string;
  shortHost?: string;
  displayShortHost?: string;
  cnameTarget?: string;
  mfaRequired?: boolean;
  stepUpMfa?: boolean;
  mfaEnrolled?: boolean;
  mfaVerified?: boolean;
  requireMfaAlways?: boolean;
  oauthProviders?: OAuthProvidersInfo;
  billingConfigured?: boolean;
  turnstileSiteKey?: string;
  emailCodeEnabled?: boolean;
  sandboxMode?: boolean;
  user: SessionUser | null;
}> {
  return requestJson('/api/auth/me');
}

export async function updateMfaPolicy(requireMfaAlways: boolean): Promise<{ ok: boolean; requireMfaAlways: boolean }> {
  return requestJson('/api/auth/mfa/policy', {
    method: 'POST',
    body: JSON.stringify({ requireMfaAlways }),
  });
}

export async function registerWithEmail(payload: {
  email: string;
  password: string;
  name?: string;
  turnstileToken?: string;
}): Promise<{ ok: boolean; user: SessionUser; mfaRequired: boolean; mfaEnrolled: boolean }> {
  return requestJson('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function loginWithPassword(payload: {
  email: string;
  password: string;
  turnstileToken?: string;
}): Promise<{ ok: boolean; user: SessionUser; mfaRequired: boolean; mfaEnrolled: boolean }> {
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function requestEmailSignInCode(payload: {
  email: string;
  name?: string;
  turnstileToken?: string;
}): Promise<{ ok: boolean; expiresInSeconds: number }> {
  return requestJson('/api/auth/email-code/start', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function verifyEmailSignInCode(payload: {
  email: string;
  code: string;
}): Promise<{ ok: boolean; user: SessionUser; mfaRequired: boolean; mfaEnrolled: boolean }> {
  return requestJson('/api/auth/email-code/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function switchWorkspace(workspaceSlug: string): Promise<{ ok: boolean; user: SessionUser }> {
  return requestJson('/api/auth/switch-workspace', {
    method: 'POST',
    body: JSON.stringify({ workspaceSlug }),
  });
}

export async function logout(): Promise<{ ok: boolean; redirectUrl?: string | null }> {
  return requestJson('/api/auth/logout', { method: 'POST' });
}

export async function revokeOtherSessions(): Promise<{ ok: boolean }> {
  return requestJson('/api/auth/sessions/revoke-others', { method: 'POST' });
}

// ─── MFA (TOTP + Recovery Codes + Passkeys / WebAuthn) ────────────────────────
export async function fetchMfaStatus(): Promise<MfaStatusResponse> {
  return requestJson<MfaStatusResponse>('/api/auth/mfa/status');
}

export async function startTotpSetup(): Promise<{ ok: boolean; secret: string; otpauthUri: string }> {
  return requestJson('/api/auth/mfa/totp/setup', { method: 'POST' });
}

export async function verifyTotpSetup(
  code: string,
): Promise<{ ok: boolean; user: SessionUser; recoveryCodes: string[] }> {
  return requestJson('/api/auth/mfa/totp/verify-setup', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function verifyTotpChallenge(code: string): Promise<{ ok: boolean; user: SessionUser }> {
  return requestJson('/api/auth/mfa/totp/verify', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function disableTotp(): Promise<{ ok: boolean }> {
  return requestJson('/api/auth/mfa/totp/disable', { method: 'POST' });
}

export async function verifyRecoveryCode(
  code: string,
): Promise<{ ok: boolean; user: SessionUser; recoveryCodesRemaining: number }> {
  return requestJson('/api/auth/mfa/recovery/verify', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

export async function regenerateRecoveryCodes(): Promise<{ ok: boolean; recoveryCodes: string[] }> {
  return requestJson('/api/auth/mfa/recovery/regenerate', { method: 'POST' });
}

export async function beginPasskeyRegister(): Promise<{ ok: boolean; options: Record<string, unknown> }> {
  return requestJson('/api/auth/passkey/register/options', { method: 'POST' });
}

export async function finishPasskeyRegister(
  response: unknown,
  name: string,
): Promise<{ ok: boolean; user: SessionUser; recoveryCodes?: string[] }> {
  return requestJson('/api/auth/passkey/register/verify', {
    method: 'POST',
    body: JSON.stringify({ response, name }),
  });
}

export async function beginPasskeyAuth(): Promise<{
  ok: boolean;
  challengeId: string;
  options: Record<string, unknown>;
}> {
  return requestJson('/api/auth/passkey/auth/options', { method: 'POST' });
}

export async function finishPasskeyAuth(
  challengeId: string,
  response: unknown,
): Promise<{ ok: boolean; user: SessionUser }> {
  return requestJson('/api/auth/passkey/auth/verify', {
    method: 'POST',
    body: JSON.stringify({ challengeId, response }),
  });
}

export async function deletePasskey(credentialId: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/auth/passkey/${encodeURIComponent(credentialId)}`, { method: 'DELETE' });
}

// ─── Links, Tags, Folders, UTM, Events ────────────────────────────────────────
export async function fetchLinks(params?: {
  search?: string;
  folderId?: string;
  tagId?: string;
  archived?: string;
  sort?: string;
}): Promise<ShortLinkRecord[]> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.folderId) qs.set('folderId', params.folderId);
  if (params?.tagId) qs.set('tagId', params.tagId);
  if (params?.archived) qs.set('archived', params.archived);
  if (params?.sort) qs.set('sort', params.sort);
  const query = qs.toString() ? `?${qs.toString()}` : '';
  const data = await requestJson<{ ok: boolean; links: ShortLinkRecord[] }>(`/api/links${query}`);
  return data.links;
}

export async function createLink(payload: LinkInputPayload): Promise<ShortLinkRecord> {
  const data = await requestJson<{ ok: boolean; link: ShortLinkRecord }>('/api/links', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.link;
}

export async function updateLink(id: string, payload: Partial<LinkInputPayload>): Promise<ShortLinkRecord> {
  const data = await requestJson<{ ok: boolean; link: ShortLinkRecord }>(`/api/links/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.link;
}

export async function deleteLink(id: string): Promise<void> {
  await requestJson(`/api/links/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function bulkLinksAction(payload: {
  action: 'archive' | 'unarchive' | 'delete' | 'move_folder' | 'add_tag';
  ids: string[];
  folderId?: string | null;
  tagId?: string;
}): Promise<void> {
  await requestJson('/api/links/bulk', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchTags(): Promise<TagRecord[]> {
  const data = await requestJson<{ ok: boolean; tags: TagRecord[] }>('/api/tags');
  return data.tags;
}

export async function createTag(name: string, color: string): Promise<TagRecord> {
  const data = await requestJson<{ ok: boolean; tag: TagRecord }>('/api/tags', {
    method: 'POST',
    body: JSON.stringify({ name, color }),
  });
  return data.tag;
}

export async function deleteTag(id: string): Promise<void> {
  await requestJson(`/api/tags/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchFolders(): Promise<FolderRecord[]> {
  const data = await requestJson<{ ok: boolean; folders: FolderRecord[] }>('/api/folders');
  return data.folders;
}

export async function createFolder(
  name: string,
  description: string,
  costCents?: number | null,
): Promise<FolderRecord> {
  const data = await requestJson<{ ok: boolean; folder: FolderRecord }>('/api/folders', {
    method: 'POST',
    body: JSON.stringify({ name, description, costCents: costCents ?? null }),
  });
  return data.folder;
}

export async function updateFolder(
  id: string,
  payload: { name?: string; description?: string; costCents?: number | null },
): Promise<FolderRecord> {
  const data = await requestJson<{ ok: boolean; folder: FolderRecord }>(`/api/folders/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
  return data.folder;
}

export async function fetchSavedViews(): Promise<SavedViewRecord[]> {
  const data = await requestJson<{ ok: boolean; views: SavedViewRecord[] }>('/api/saved-views');
  return data.views;
}

export async function createSavedView(name: string, filters: Record<string, string>): Promise<SavedViewRecord> {
  const data = await requestJson<{ ok: boolean; view: SavedViewRecord }>('/api/saved-views', {
    method: 'POST',
    body: JSON.stringify({ name, filters }),
  });
  return data.view;
}

export async function deleteSavedView(id: string): Promise<void> {
  await requestJson(`/api/saved-views/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchDigestSettings(): Promise<DigestSettingsResponse> {
  return requestJson<DigestSettingsResponse>('/api/digest/settings');
}

export async function saveDigestSettings(payload: {
  enabled: boolean;
  email: string;
}): Promise<DigestSettingsResponse> {
  return requestJson<DigestSettingsResponse>('/api/digest/settings', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function sendTestDigest(email?: string): Promise<{ ok: boolean; sentTo: string; subject: string }> {
  return requestJson<{ ok: boolean; sentTo: string; subject: string }>('/api/digest/send-test', {
    method: 'POST',
    body: JSON.stringify(email ? { email } : {}),
  });
}

export async function deleteFolder(id: string): Promise<void> {
  await requestJson(`/api/folders/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchUtmTemplates(): Promise<UtmTemplateRecord[]> {
  const data = await requestJson<{ ok: boolean; templates: UtmTemplateRecord[] }>('/api/utm-templates');
  return data.templates;
}

export async function createUtmTemplate(payload: {
  name: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm?: string;
  utmContent?: string;
}): Promise<UtmTemplateRecord> {
  const data = await requestJson<{ ok: boolean; template: UtmTemplateRecord }>('/api/utm-templates', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.template;
}

export async function deleteUtmTemplate(id: string): Promise<void> {
  await requestJson(`/api/utm-templates/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchMetatags(url: string): Promise<MetatagsResult> {
  return requestJson<MetatagsResult>(`/api/metatags?url=${encodeURIComponent(url)}`);
}

export async function fetchEvents(limit = 3500): Promise<AnalyticsEventRecord[]> {
  const data = await requestJson<{ ok: boolean; events: AnalyticsEventRecord[] }>(`/api/events?limit=${limit}`);
  return data.events;
}

export async function fetchSales(limit = 2000): Promise<AnalyticsSaleRecord[]> {
  const data = await requestJson<{ ok: boolean; sales: AnalyticsSaleRecord[] }>(`/api/sales?limit=${limit}`);
  return data.sales;
}

export async function resetWorkspace(): Promise<void> {
  await requestJson('/api/reset', { method: 'POST' });
}

export async function fetchAgentKeys(): Promise<AgentKeyRecord[]> {
  const data = await requestJson<{ ok: boolean; keys: AgentKeyRecord[] }>('/api/agent-keys');
  return data.keys;
}

export async function createAgentKey(name: string): Promise<{ key: AgentKeyRecord; token: string }> {
  const data = await requestJson<{ ok: boolean; key: AgentKeyRecord; token: string }>('/api/agent-keys', {
    method: 'POST',
    body: JSON.stringify({ name }),
  });
  return { key: data.key, token: data.token };
}

export async function deleteAgentKey(id: string): Promise<void> {
  await requestJson(`/api/agent-keys/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchAgentActivity(): Promise<AgentActivityRecord[]> {
  const data = await requestJson<{ ok: boolean; activities: AgentActivityRecord[] }>('/api/agent-activity');
  return data.activities;
}

export async function toggleUndoAgentActivity(id: string): Promise<{
  ok: boolean;
  activity: AgentActivityRecord;
  slugAction: 'claim' | 'release' | 'none';
}> {
  return requestJson(`/api/agent-activity/${encodeURIComponent(id)}/undo`, { method: 'POST' });
}

export async function callMcpRpc<T = Record<string, unknown>>(
  method: string,
  params?: Record<string, unknown>,
): Promise<T> {
  const res = await fetch('/mcp', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: Date.now(),
      method,
      ...(params ? { params } : {}),
    }),
  });
  const payload = (await res.json().catch(() => ({}))) as {
    result?: T;
    error?: { message?: string };
  };
  if (!res.ok || payload.error) {
    throw new Error(payload.error?.message || `MCP call failed (${res.status})`);
  }
  return payload.result as T;
}

// ─── Real Stripe Billing ──────────────────────────────────────────────────────
export async function fetchBillingStatus(): Promise<BillingStatusResponse> {
  return requestJson<BillingStatusResponse>('/api/billing/status');
}

export async function startBillingCheckout(
  interval: 'monthly' | 'yearly',
  plan: 'pro' | 'studio' = 'pro',
): Promise<{ ok: boolean; sessionId: string; checkoutUrl: string }> {
  return requestJson('/api/billing/checkout', {
    method: 'POST',
    body: JSON.stringify({ interval, plan }),
  });
}

export async function confirmBillingSession(sessionId: string): Promise<BillingStatusResponse> {
  return requestJson<BillingStatusResponse>('/api/billing/confirm-session', {
    method: 'POST',
    body: JSON.stringify({ sessionId }),
  });
}

export async function openBillingPortal(): Promise<{ ok: boolean; portalUrl: string }> {
  return requestJson('/api/billing/portal', { method: 'POST' });
}

// ─── Real Stripe & Shopify Attribution Integrations ───────────────────────────
export interface ConversionsLedgerResponse {
  ok: boolean;
  summary: {
    grossCents: number;
    taxCents: number;
    netRevenueCents: number;
    stripeRevenueCents: number;
    shopifyRevenueCents: number;
    refundedCents: number;
    disputedCents: number;
    activeSales: number;
    stripeSales: number;
    shopifySales: number;
    refundedSales: number;
    disputedSales: number;
    attributedCustomers: number;
  };
  customers: CustomerAttributionRecord[];
  sales: SaleLedgerRecord[];
  webhookEvents: StripeWebhookEventLog[];
}

export async function fetchStripeIntegration(): Promise<StripeIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: StripeIntegrationConfig }>('/api/integrations/stripe');
  return data.config;
}

export async function saveStripeIntegration(payload: {
  webhookSecret?: string;
  clearSecret?: boolean;
  cookieDays?: number;
  cookieDomain?: string;
}): Promise<StripeIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: StripeIntegrationConfig }>('/api/integrations/stripe', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return data.config;
}

export async function connectStripeApi(payload: {
  apiKey: string;
  registerWebhook?: boolean;
  webhookSecret?: string;
}): Promise<StripeIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: StripeIntegrationConfig }>(
    '/api/integrations/stripe/connect',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return data.config;
}

export async function syncStripeOrders(): Promise<{
  ok: boolean;
  imported: number;
  skipped: number;
  unattributed: number;
}> {
  return requestJson('/api/integrations/stripe/sync', { method: 'POST' });
}

export async function disconnectStripe(): Promise<StripeIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: StripeIntegrationConfig }>(
    '/api/integrations/stripe',
    { method: 'DELETE' },
  );
  return data.config;
}

export async function rotateStripeWebhookUrl(): Promise<StripeIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: StripeIntegrationConfig }>(
    '/api/integrations/stripe/rotate-url',
    { method: 'POST' },
  );
  return data.config;
}

export async function fetchConversionsLedger(): Promise<ConversionsLedgerResponse> {
  return requestJson<ConversionsLedgerResponse>('/api/integrations/stripe/conversions');
}

export async function fetchShopifyIntegration(): Promise<ShopifyIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: ShopifyIntegrationConfig }>('/api/integrations/shopify');
  return data.config;
}

export async function saveShopifyIntegration(payload: {
  webhookSecret?: string;
  clearSecret?: boolean;
  shopDomain?: string;
  cookieDays?: number;
}): Promise<ShopifyIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: ShopifyIntegrationConfig }>('/api/integrations/shopify', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return data.config;
}

export function getShopifyOAuthStartUrl(shopDomain: string): string {
  return `/api/integrations/shopify/oauth/start?shop=${encodeURIComponent(shopDomain.trim())}`;
}

export async function connectShopifyApi(payload: {
  shopDomain: string;
  accessToken: string;
  webhookSecret?: string;
  registerWebhooks?: boolean;
}): Promise<ShopifyIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: ShopifyIntegrationConfig }>(
    '/api/integrations/shopify/connect',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
  );
  return data.config;
}

export async function syncShopifyOrders(): Promise<{
  ok: boolean;
  imported: number;
  skipped: number;
  unattributed: number;
}> {
  return requestJson('/api/integrations/shopify/sync', { method: 'POST' });
}

export async function disconnectShopify(): Promise<ShopifyIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: ShopifyIntegrationConfig }>(
    '/api/integrations/shopify',
    { method: 'DELETE' },
  );
  return data.config;
}

export async function rotateShopifyWebhookUrl(): Promise<ShopifyIntegrationConfig> {
  const data = await requestJson<{ ok: boolean; config: ShopifyIntegrationConfig }>(
    '/api/integrations/shopify/rotate-url',
    { method: 'POST' },
  );
  return data.config;
}

// ─── Pro Features: Custom Brand Domains ───────────────────────────────────────
export async function fetchDomains(): Promise<{ domains: CustomDomainRecord[]; cnameTarget: string }> {
  const data = await requestJson<{ ok: boolean; domains: CustomDomainRecord[]; cnameTarget: string }>('/api/domains');
  return { domains: data.domains ?? [], cnameTarget: data.cnameTarget || 'cname.brel.cc' };
}

export async function createDomain(payload: {
  hostname: string;
  rootRedirect?: string;
  expiredRedirect?: string;
}): Promise<CustomDomainRecord> {
  const data = await requestJson<{ ok: boolean; domain: CustomDomainRecord }>('/api/domains', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.domain;
}

export async function updateDomain(
  id: string,
  payload: { isDefault?: boolean; rootRedirect?: string; expiredRedirect?: string },
): Promise<CustomDomainRecord> {
  const data = await requestJson<{ ok: boolean; domain: CustomDomainRecord }>(
    `/api/domains/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(payload) },
  );
  return data.domain;
}

export async function verifyDomain(
  id: string,
  opts?: { devVerify?: boolean },
): Promise<{ domain: CustomDomainRecord; message: string }> {
  const data = await requestJson<{ ok: boolean; domain: CustomDomainRecord; message: string }>(
    `/api/domains/${encodeURIComponent(id)}/verify`,
    { method: 'POST', body: JSON.stringify(opts ?? {}) },
  );
  return { domain: data.domain, message: data.message };
}

export async function deleteDomain(id: string): Promise<void> {
  await requestJson(`/api/domains/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

// ─── Pro Features: Shareable Sponsor Reports ──────────────────────────────────
export async function fetchLinkReport(linkId: string): Promise<PublicReportConfig | null> {
  const data = await requestJson<{ ok: boolean; report: PublicReportConfig | null }>(
    `/api/links/${encodeURIComponent(linkId)}/report`,
  );
  return data.report;
}

export async function saveLinkReport(
  linkId: string,
  payload: {
    enabled?: boolean;
    brandName?: string;
    campaignTitle?: string;
    showClicks?: boolean;
    showSales?: boolean;
    showOrders?: boolean;
    passcode?: string;
    clearPasscode?: boolean;
  },
): Promise<PublicReportConfig> {
  const data = await requestJson<{ ok: boolean; report: PublicReportConfig }>(
    `/api/links/${encodeURIComponent(linkId)}/report`,
    { method: 'PUT', body: JSON.stringify(payload) },
  );
  return data.report;
}

export async function fetchPublicReport(
  token: string,
  interval: '7d' | '30d' | 'all' = '30d',
): Promise<PublicSponsorReportPayload> {
  return requestJson<PublicSponsorReportPayload>(
    `/api/public/report/${encodeURIComponent(token)}?interval=${encodeURIComponent(interval)}`,
  );
}

export async function unlockPublicReport(
  token: string,
  passcode: string,
  interval: '7d' | '30d' | 'all' = '30d',
): Promise<PublicSponsorReportPayload> {
  return requestJson<PublicSponsorReportPayload>(
    `/api/public/report/${encodeURIComponent(token)}/unlock`,
    { method: 'POST', body: JSON.stringify({ passcode, interval }) },
  );
}

// ─── Pro Features: A/B Split Testing ──────────────────────────────────────────
export async function fetchAbTestStats(linkId: string): Promise<AbTestStatsResponse> {
  return requestJson<AbTestStatsResponse>(`/api/links/${encodeURIComponent(linkId)}/ab-stats`);
}

export async function pickAbWinner(
  linkId: string,
  payload: { winnerIndex?: number; reset?: boolean },
): Promise<ShortLinkRecord> {
  const data = await requestJson<{ ok: boolean; link: ShortLinkRecord }>(
    `/api/links/${encodeURIComponent(linkId)}/ab-winner`,
    { method: 'POST', body: JSON.stringify(payload) },
  );
  return data.link;
}

export interface VerifyScriptResult {
  ok: boolean;
  found: boolean;
  scriptSrc: string | null;
  detectedPlatform: 'shopify' | 'stripe' | 'generic';
  statusCode: number;
  checkedUrl: string;
  message: string;
}

export async function verifySiteScript(url: string): Promise<VerifyScriptResult> {
  return requestJson<VerifyScriptResult>('/api/integrations/verify-script', {
    method: 'POST',
    body: JSON.stringify({ url }),
  });
}

// ─── Brel v2 Step 1: Partners, Anti-Hijack, Creator Portal & Payouts ─────────
export async function fetchPartnersDashboard(): Promise<PartnersDashboardResponse> {
  return requestJson<PartnersDashboardResponse>('/api/partners');
}

export async function createPartner(payload: {
  displayName: string;
  handle?: string;
  email?: string;
  country?: string;
  url?: string;
  slug?: string;
  promoCode?: string;
  commissionType: PartnerCommissionType;
  commissionBps: number;
  commissionFlatCents: number;
  holdDays: number;
  payoutMethod: PartnerPayoutRail;
  payoutRecipient?: string;
  provisionStoreCode?: boolean;
}): Promise<{
  ok: boolean;
  partner: PartnerRecord;
  storeCodeResult?: { created: boolean; code: string; warning?: string } | null;
}> {
  return requestJson('/api/partners', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updatePartner(
  partnerId: string,
  payload: Partial<{
    displayName: string;
    handle: string;
    email: string;
    country: string;
    status: 'active' | 'paused';
    commissionType: PartnerCommissionType;
    commissionBps: number;
    commissionFlatCents: number;
    holdDays: number;
    promoCode: string;
    payoutMethod: PartnerPayoutRail;
    payoutRecipient: string;
  }>,
): Promise<{ ok: boolean; partner: PartnerRecord }> {
  return requestJson(`/api/partners/${encodeURIComponent(partnerId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function deletePartner(partnerId: string): Promise<{ ok: boolean }> {
  return requestJson(`/api/partners/${encodeURIComponent(partnerId)}`, {
    method: 'DELETE',
  });
}

export async function resolveHijackFlag(
  flagId: string,
  resolution: 'blocked' | 'dismissed',
): Promise<{ ok: boolean; id: string; resolution: string }> {
  return requestJson(`/api/partners/flags/${encodeURIComponent(flagId)}/resolve`, {
    method: 'POST',
    body: JSON.stringify({ resolution }),
  });
}

export async function createPayoutBatch(payload: {
  rail: PartnerPayoutRail;
  periodLabel: string;
  notes?: string;
}): Promise<{
  ok: boolean;
  batch: PayoutBatchRecord;
  csv: string;
}> {
  return requestJson('/api/payouts/batches', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function markPayoutBatchPaid(batchId: string): Promise<{ ok: boolean; status: string }> {
  return requestJson(`/api/payouts/batches/${encodeURIComponent(batchId)}/mark-paid`, {
    method: 'POST',
  });
}

export async function fetchPublicCreatorPortal(token: string): Promise<PublicCreatorPortalPayload> {
  return requestJson<PublicCreatorPortalPayload>(`/api/public/partner/${encodeURIComponent(token)}`);
}

// ─── Brel v2 Step 2: Ad Sync, Blended ROAS & Post-Purchase Survey ────────────
export async function fetchAdFeedbackConfig(): Promise<AdFeedbackConfig> {
  const data = await requestJson<{ ok: boolean; config: AdFeedbackConfig }>('/api/integrations/ad-feedback');
  return data.config;
}

export async function saveAdFeedbackConfig(payload: Record<string, unknown>): Promise<AdFeedbackConfig> {
  const data = await requestJson<{ ok: boolean; config: AdFeedbackConfig }>('/api/integrations/ad-feedback', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return data.config;
}

export async function testAdFeedback(platform: 'meta' | 'google', testEventCode?: string): Promise<{
  ok: boolean;
  result: { status: string; httpStatus: number; errorMessage: string };
}> {
  return requestJson('/api/integrations/ad-feedback/test', {
    method: 'POST',
    body: JSON.stringify({ platform, testEventCode }),
  });
}

export async function fetchAdSpend(): Promise<AdSpendEntryRecord[]> {
  const data = await requestJson<{ ok: boolean; entries: AdSpendEntryRecord[] }>('/api/ad-spend');
  return data.entries ?? [];
}

export async function createAdSpend(payload: {
  spendDate: string;
  platform: 'meta' | 'google' | 'tiktok' | 'other';
  campaignName: string;
  spendCents: number;
  notes?: string;
}): Promise<AdSpendEntryRecord> {
  const data = await requestJson<{ ok: boolean; entry: AdSpendEntryRecord }>('/api/ad-spend', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return data.entry;
}

export async function importAdSpendCsv(csv: string): Promise<{ ok: boolean; imported: number; skipped: number }> {
  return requestJson('/api/ad-spend/import-csv', {
    method: 'POST',
    body: JSON.stringify({ csv }),
  });
}

export async function deleteAdSpend(id: string): Promise<void> {
  await requestJson(`/api/ad-spend/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function fetchSurveyConfig(): Promise<SurveyConfig> {
  const data = await requestJson<{ ok: boolean; config: SurveyConfig }>('/api/survey/config');
  return data.config;
}

export async function saveSurveyConfig(payload: {
  enabled: boolean;
  question: string;
  choices: string[];
}): Promise<SurveyConfig> {
  const data = await requestJson<{ ok: boolean; config: SurveyConfig }>('/api/survey/config', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
  return data.config;
}

export async function fetchSurveySummary(): Promise<SurveySummaryResponse> {
  return requestJson<SurveySummaryResponse>('/api/survey/summary');
}
