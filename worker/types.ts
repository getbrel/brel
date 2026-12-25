export type AuthMode = 'app-auth' | 'cloudflare-access' | 'misconfigured';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  workspaceSlug: string;
  mfaVerified: boolean;
  mfaEnrolled: boolean;
  requireMfaAlways?: boolean;
  amr?: string[];
  providers?: string[];
  exp?: number;
}

export interface PublicAppConfig {
  appName: string;
  appHost: string;
  shortHost: string;
  displayShortHost: string;
  cnameTarget: string;
}

export interface OAuthProvidersInfo {
  google: boolean;
  github: boolean;
  sandbox: boolean;
}

export interface PasskeySummary {
  credentialId: string;
  name: string;
  deviceType: string;
  backedUp: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ActiveSessionSummary {
  id: string;
  current: boolean;
  mfaVerified: boolean;
  amr: string[];
  userAgent: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: string;
}

export interface MfaStatusResponse {
  ok: boolean;
  totpEnabled: boolean;
  passkeys: PasskeySummary[];
  recoveryCodesRemaining: number;
  mfaEnrolled: boolean;
  requireMfaAlways?: boolean;
  providers: string[];
  activeSessions: ActiveSessionSummary[];
}

export interface BillingStatusResponse {
  ok: boolean;
  plan: 'free' | 'pro' | 'studio';
  status: string;
  interval: 'monthly' | 'yearly';
  linkLimit: number | null;
  clickLimit: number;
  domainLimit: number;
  seats: number;
  revenuePreviewDays: number | null;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  currentPeriodEnd: string;
  billingConfigured: boolean;
  sandboxMode: boolean;
  updatedAt: string;
}

export interface WorkspaceSummary {
  slug: string;
  name: string;
  ownerEmail: string;
  createdAt: string;
}

export interface AbVariant {
  label?: string;
  url: string;
  percentage: number;
}

export interface QrStyleConfig {
  fgColor: string;
  bgColor: string;
  logoMode: 'none' | 'initials';
  logoText: string;
  layout: 'plain' | 'card';
  brandTitle: string;
  caption: string;
}

export interface CustomDomainRecord {
  id: string;
  hostname: string;
  status: 'pending' | 'active';
  isDefault: boolean;
  rootRedirect: string;
  expiredRedirect: string;
  cnameTarget: string;
  cfHostnameId: string;
  linkCount: number;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicReportConfig {
  id: string;
  token: string;
  linkId: string;
  slug: string;
  enabled: boolean;
  brandName: string;
  campaignTitle: string;
  showClicks: boolean;
  showSales: boolean;
  showOrders: boolean;
  hasPasscode: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicSponsorReportPayload {
  ok: boolean;
  locked?: boolean;
  disabled?: boolean;
  brandName: string;
  campaignTitle: string;
  slug: string;
  interval: '7d' | '30d' | 'all';
  showClicks: boolean;
  showSales: boolean;
  showOrders: boolean;
  totals?: {
    clicks: number;
    orders: number;
    salesCents: number;
    conversionPct: number;
    epcCents: number;
  };
  series?: Array<{ bucket: string; clicks: number; salesCents: number }>;
  topCountries?: Array<{ country: string; clicks: number }>;
  topSources?: Array<{ source: string; clicks: number }>;
}

export interface AbTestStatsResponse {
  ok: boolean;
  linkId: string;
  slug: string;
  status: 'none' | 'running' | 'winner';
  startedAt: string | null;
  endedAt: string | null;
  winnerIndex: number | null;
  totalClicks: number;
  minRecommendedClicks: number;
  earlyData: boolean;
  leadingIndex: number | null;
  extraSalesCents: number;
  variants: Array<{
    index: number;
    label: string;
    url: string;
    percentage: number;
    clicks: number;
    leads: number;
    orders: number;
    saleAmountCents: number;
    epcCents: number;
    conversionPct: number;
  }>;
}

export type GeoRules = Record<string, string>;

export interface ShortLinkRecord {
  id: string;
  domain: string;
  key: string;
  url: string;
  title: string | null;
  description: string | null;
  image: string | null;
  proxy: boolean;
  rewrite: boolean;
  doIndex: boolean;
  archived: boolean;
  trackConversion: boolean;
  hasPassword: boolean;
  expiresAt: string | null;
  expiredUrl: string | null;
  ios: string | null;
  android: string | null;
  geo: GeoRules;
  testVariants: AbVariant[];
  qrStyle: QrStyleConfig | null;
  abWinnerIndex: number | null;
  abStartedAt: string | null;
  abEndedAt: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  promoCode: string | null;
  comments: string | null;
  folderId: string | null;
  tagIds: string[];
  costCents: number | null;
  clicks: number;
  leads: number;
  sales: number;
  saleAmountCents: number;
  lastClicked: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TagRecord {
  id: string;
  name: string;
  color: string;
  createdAt: string;
}

export interface FolderRecord {
  id: string;
  name: string;
  description: string;
  accessLevel: 'write' | 'read';
  costCents: number | null;
  createdAt: string;
}

export interface UtmTemplateRecord {
  id: string;
  name: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent: string;
  createdAt: string;
}

export type AnalyticsEventType = 'click' | 'lead' | 'sale';

export type SaleStatus =
  | ''
  | 'paid'
  | 'partial_refund'
  | 'refunded'
  | 'disputed'
  | 'dispute_won'
  | 'dispute_lost';

export interface AnalyticsEventRecord {
  id: string;
  eventType: AnalyticsEventType;
  linkId: string;
  slug: string;
  url: string;
  timestamp: string;
  country: string;
  region: string;
  city: string;
  continent: string;
  device: string;
  browser: string;
  os: string;
  referer: string;
  refererUrl: string;
  qr: number;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent?: string;
  utmTerm?: string;
  attributionSource?: string;
  adPlatform?: string;
  clickTokenType?: string;
  landingPath?: string;
  referrerHost?: string;
  colo: string;
  latencyMs: number;
  routeReason: string;
  customerId: string;
  eventName: string;
  saleAmountCents: number;
  clickId?: string;
  invoiceId?: string;
  paymentProcessor?: string;
  saleStatus?: SaleStatus;
  currency?: string;
  taxCents?: number;
}

export interface CustomerAttributionRecord {
  id: string;
  externalId: string | null;
  stripeCustomerId: string | null;
  email: string | null;
  name: string | null;
  clickId: string;
  linkId: string;
  slug: string;
  attributionSource: string;
  promoCode: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SaleLedgerRecord {
  id: string;
  eventId: string;
  linkId: string;
  slug: string;
  customerId: string;
  stripeCustomerId: string;
  clickId: string;
  invoiceId: string;
  chargeId: string;
  paymentIntentId: string;
  checkoutSessionId: string;
  paymentProcessor?: string;
  shopifyOrderId?: string;
  currency: string;
  grossAmountCents: number;
  taxCents: number;
  netAmountCents: number;
  refundedCents: number;
  effectiveCents: number;
  status: SaleStatus;
  attributionSource: string;
  metadata: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

/** Zero-PII sale record exposed to analytics/DuckDB (`/api/sales`). */
export interface AnalyticsSaleRecord {
  id: string;
  eventId: string;
  linkId: string;
  slug: string;
  buyerKey: string;
  clickId: string;
  invoiceId: string;
  paymentProcessor: string;
  shopifyOrderId: string;
  currency: string;
  grossAmountCents: number;
  taxCents: number;
  netAmountCents: number;
  refundedCents: number;
  effectiveCents: number;
  status: SaleStatus;
  attributionSource: string;
  adPlatform?: string;
  buyerOrderNumber: number;
  isRepeatBuyer: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SavedViewRecord {
  id: string;
  name: string;
  filters: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface DigestPreview {
  periodLabel: string;
  netCents: number;
  priorNetCents: number;
  deltaPct: number | null;
  orders: number;
  clicks: number;
  buyRatePct: number;
  epcCents: number;
  topWinner: { slug: string; netCents: number; epcCents: number; orders: number } | null;
  worstLeak: { slug: string; clicks: number; netCents: number } | null;
  mobileGap: { mobileRatePct: number; desktopRatePct: number; gapPct: number } | null;
}

export interface DigestSettingsResponse {
  ok: boolean;
  enabled: boolean;
  email: string;
  lastSentWeek: string;
  emailConfigured: boolean;
  preview: DigestPreview;
}

export interface StripeWebhookEventLog {
  id: string;
  eventType: string;
  status: string;
  summary: string;
  processedAt: string;
}

export interface StripeIntegrationConfig {
  configured: boolean;
  apiKeyConfigured: boolean;
  apiKeyPrefix: string | null;
  accountId: string;
  accountName: string;
  livemode: boolean;
  webhookEndpointId: string;
  webhookToken: string;
  webhookUrl: string;
  secretPrefix: string | null;
  cookieDays: number;
  cookieDomain: string;
  scriptUrl: string;
  sitePixelToken?: string;
  sitePixelUrl?: string;
}

export interface ShopifyIntegrationConfig {
  configured: boolean;
  oauthConfigured: boolean;
  accessTokenConfigured: boolean;
  accessTokenPrefix: string | null;
  shopDomain: string;
  shopName: string;
  registeredWebhooks: string[];
  webhookErrors?: string[];
  webPixelId?: string;
  webhookToken: string;
  pixelToken: string;
  webhookUrl: string;
  pixelUrl: string;
  secretPrefix: string | null;
  cookieDays: number;
  customPixelCode?: string;
}

export interface AgentKeyRecord {
  id: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AgentActivityRecord {
  id: string;
  actor: string;
  action: 'create_link' | 'update_link' | 'delete_link' | 'create_partner' | 'draft_payout_batch';
  linkId: string;
  slug: string;
  summary: string;
  previousJson: string | null;
  nextJson: string | null;
  undone: boolean;
  createdAt: string;
}

export interface EngagementSummary {
  interval: string;
  clicks: number;
  leads: number;
  sales: number;
  saleAmountCents: number;
  qrScans: number;
  safariClicks?: number;
  safariClickPct?: number;
  topLinks: Array<{ key: string; clicks: number; leads: number; sales: number; saleAmountCents: number }>;
  topCountries: Array<{ country: string; clicks: number }>;
  topCities: Array<{ city: string; country: string; clicks: number }>;
  topSources: Array<{ source: string; clicks: number }>;
  topDevices: Array<{ device: string; clicks: number }>;
  topCampaigns: Array<{ campaign: string; clicks: number }>;
}

// ─── Brel v2 Step 1: Anti-Hijack Partners, Creator Portal & Payout Batches ──

export type PartnerCommissionType = 'percent' | 'flat';
export type PartnerPayoutRail = 'wise' | 'mercury_ach' | 'paypal';
export type PartnerCommissionStatus = 'pending' | 'cleared' | 'voided_refund' | 'held_fraud' | 'paid';
export type PartnerCodeAttributionMode = 'allow_code_only' | 'require_click';
export type HijackReason =
  | 'paid_channel_hijack'
  | 'coupon_no_click'
  | 'code_leak_burst'
  | 'self_referral'
  | 'refund_clawback';
export type HijackResolution = 'open' | 'blocked' | 'dismissed';

export interface PartnerRecord {
  id: string;
  slug: string;
  displayName: string;
  handle: string;
  email: string;
  country: string;
  status: 'active' | 'paused';
  commissionType: PartnerCommissionType;
  commissionBps: number;
  commissionFlatCents: number;
  holdDays: number;
  linkId: string;
  linkSlug: string;
  promoCode: string;
  codeAttributionMode: PartnerCodeAttributionMode;
  payoutMethod: PartnerPayoutRail;
  payoutRecipient: string;
  portalToken: string;
  selfBuyerKeys: string[];
  createdAt: string;
  updatedAt: string;
  clicks: number;
  orders: number;
  netSalesCents: number;
  pendingCents: number;
  clearedCents: number;
  paidYtdCents: number;
  heldFraudCents: number;
  voidedRefundCents: number;
  openFlagsCount: number;
  requires1099: boolean;
}

export interface PartnerCommissionRecord {
  id: string;
  partnerId: string;
  saleId: string;
  orderId: string;
  linkId: string;
  netAmountCents: number;
  commissionCents: number;
  status: PartnerCommissionStatus;
  clearsAt: string;
  payoutBatchId: string;
  createdAt: string;
  updatedAt: string;
}

export interface HijackFlagRecord {
  id: string;
  saleId: string;
  partnerId: string;
  partnerName: string;
  partnerHandle: string;
  promoCode: string;
  reason: HijackReason;
  savedCents: number;
  details: string;
  resolution: HijackResolution;
  createdAt: string;
  resolvedAt: string | null;
}

export interface PayoutBatchRecord {
  id: string;
  periodLabel: string;
  totalCents: number;
  partnerCount: number;
  rail: PartnerPayoutRail;
  status: 'draft' | 'exported' | 'paid';
  notes: string;
  createdAt: string;
  paidAt: string | null;
}

export interface PartnersDashboardResponse {
  ok: boolean;
  partners: PartnerRecord[];
  flags: HijackFlagRecord[];
  batches: PayoutBatchRecord[];
  summary: {
    activePartners: number;
    clearedCents: number;
    pendingCents: number;
    paidYtdCents: number;
    cashProtectedCents: number;
    openFlagsCount: number;
    partnersOver1099Count: number;
    year: number;
  };
}

export interface PublicCreatorPortalPayload {
  ok: boolean;
  disabled?: boolean;
  brandName: string;
  partnerName: string;
  handle: string;
  shortUrl: string;
  shortDisplay: string;
  promoCode: string;
  commissionLabel: string;
  holdDays: number;
  status: 'active' | 'paused';
  totals: {
    clicks: number;
    orders: number;
    netSalesCents: number;
    pendingCents: number;
    clearedCents: number;
    paidYtdCents: number;
    blockedHijacksCount: number;
  };
  recentCommissions: Array<{
    id: string;
    date: string;
    netAmountCents: number;
    commissionCents: number;
    status: PartnerCommissionStatus;
    clearsAt: string;
  }>;
}

// ─── Brel v2 Step 2: Server-Side Ad Sync & Blended ROAS ──────────────────────

export interface AdFeedbackConfig {
  metaEnabled: boolean;
  metaOAuthConfigured: boolean;
  metaConnected: boolean;
  metaAccountName: string;
  metaPixels: Array<{ id: string; name: string }>;
  metaPixelId: string;
  metaAccessTokenConfigured: boolean;
  metaAccessTokenPrefix: string | null;
  metaIncludeHashedEmail: boolean;
  googleEnabled: boolean;
  googleOAuthConfigured: boolean;
  googleConnected: boolean;
  googleAccountName: string;
  googleAccounts: Array<{ customerId: string; name: string }>;
  googleHasDeveloperToken: boolean;
  googleExportableGclidCount: number;
  googleCustomerId: string;
  googleConversionActionId: string;
  googleDeveloperTokenConfigured: boolean;
  googleDeveloperTokenPrefix: string | null;
  googleAccessTokenConfigured: boolean;
  googleAccessTokenPrefix: string | null;
  sentMeta30d: number;
  sentGoogle30d: number;
  recentLogs: AdConversionLogRecord[];
}

export interface AdConversionLogRecord {
  id: string;
  saleId: string;
  platform: 'meta' | 'google';
  eventId: string;
  clickToken: string;
  valueCents: number;
  currency: string;
  status: 'sent' | 'failed' | 'skipped';
  httpStatus: number;
  errorMessage: string;
  createdAt: string;
}

export interface AdSpendEntryRecord {
  id: string;
  spendDate: string;
  platform: 'meta' | 'google' | 'tiktok' | 'other';
  campaignName: string;
  spendCents: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}
