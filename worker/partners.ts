import type {
  HijackReason,
  PartnerCodeAttributionMode,
  PartnerCommissionType,
  PartnerPayoutRail,
} from './types.js';

export const US_1099_THRESHOLD_CENTS_2026 = 200_000;

export function computePartnerCommissionCents(
  netAmountCents: number,
  commissionType: PartnerCommissionType,
  commissionBps: number,
  commissionFlatCents: number,
): number {
  const safeNet = Math.max(0, Math.round(Number(netAmountCents) || 0));
  if (safeNet <= 0) return 0;
  if (commissionType === 'flat') {
    return Math.max(0, Math.round(Number(commissionFlatCents) || 0));
  }
  const safeBps = Math.max(0, Math.min(10_000, Math.round(Number(commissionBps) || 0)));
  return Math.round((safeNet * safeBps) / 10_000);
}

export function formatCommissionLabel(
  commissionType: PartnerCommissionType,
  commissionBps: number,
  commissionFlatCents: number,
): string {
  if (commissionType === 'flat') {
    return `$${(Math.max(0, commissionFlatCents) / 100).toFixed(commissionFlatCents % 100 === 0 ? 0 : 2)} per order`;
  }
  const pct = commissionBps / 100;
  return `${Number.isInteger(pct) ? pct.toFixed(0) : pct.toFixed(1)}% of net sales`;
}

export interface HijackEvaluationInput {
  attributionSource: string;
  hasMatchingClickIn30Days: boolean;
  codeAttributionMode?: PartnerCodeAttributionMode;
  conflictingChannel?: string;
  promoCode?: string;
  buyerKeys: string[];
  partnerSelfBuyerKeys: string[];
  partnerEmail: string;
  recent7dPromoOnlyOrders: number;
  recent7dClickOrders: number;
  recent7dLinkClicks: number;
}

export function isPromoOnlyAttribution(attributionSource: string): boolean {
  const src = (attributionSource || '').toLowerCase();
  return (
    src.includes('promo') ||
    src.includes('discount') ||
    src.includes('coupon')
  );
}

export function evaluateHijackRules(input: HijackEvaluationInput): {
  flagged: boolean;
  reason?: HijackReason;
  details?: string;
} {
  const normalizedSelf = new Set<string>();
  for (const k of input.partnerSelfBuyerKeys) {
    const clean = k.trim().toLowerCase();
    if (clean) normalizedSelf.add(clean);
  }
  const cleanPartnerEmail = input.partnerEmail.trim().toLowerCase();
  if (cleanPartnerEmail) normalizedSelf.add(cleanPartnerEmail);

  for (const bk of input.buyerKeys) {
    const clean = bk.trim().toLowerCase();
    if (clean && normalizedSelf.has(clean)) {
      return {
        flagged: true,
        reason: 'self_referral',
        details: 'Buyer identifier matches this partner account.',
      };
    }
  }

  if (input.conflictingChannel && !input.hasMatchingClickIn30Days) {
    const codeLabel = (input.promoCode || '').trim().toUpperCase();
    return {
      flagged: true,
      reason: 'paid_channel_hijack',
      details: codeLabel
        ? `Discount code ${codeLabel} applied on a ${input.conflictingChannel} session with no creator link click in the past 30 days.`
        : `Discount code applied on a ${input.conflictingChannel} session with no creator link click in the past 30 days.`,
    };
  }

  const promoOnly = isPromoOnlyAttribution(input.attributionSource);
  if (promoOnly) {
    if (
      (input.recent7dPromoOnlyOrders >= 4 &&
        input.recent7dClickOrders > 0 &&
        input.recent7dPromoOnlyOrders > input.recent7dClickOrders * 4) ||
      (input.recent7dPromoOnlyOrders >= 5 && input.recent7dLinkClicks === 0)
    ) {
      return {
        flagged: true,
        reason: 'code_leak_burst',
        details: `${input.recent7dPromoOnlyOrders} coupon-only orders in 7 days vs ${input.recent7dClickOrders} click-matched orders.`,
      };
    }

    if (input.codeAttributionMode === 'require_click' && !input.hasMatchingClickIn30Days) {
      return {
        flagged: true,
        reason: 'coupon_no_click',
        details: 'Discount code used at checkout with no link click in the past 30 days (strict link-required mode).',
      };
    }
  }

  return { flagged: false };
}

export function computeRefundAdjustedCommissionCents(
  originalNetCents: number,
  nextEffectiveCents: number,
  commissionType: PartnerCommissionType,
  commissionBps: number,
  commissionFlatCents: number,
): number {
  const origNet = Math.max(0, Math.round(originalNetCents));
  const effNet = Math.max(0, Math.round(nextEffectiveCents));
  if (effNet <= 0 || origNet <= 0) return 0;
  if (commissionType === 'flat') {
    const full = Math.max(0, Math.round(commissionFlatCents));
    return Math.round((full * effNet) / origNet);
  }
  return computePartnerCommissionCents(effNet, 'percent', commissionBps, 0);
}

/** Neutralizes spreadsheet formula injection and applies RFC-4180 CSV quoting. */
export function sanitizeCsvCell(raw: string | number | boolean | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function toCsvLine(cells: Array<string | number | boolean | null | undefined>): string {
  return cells.map((c) => sanitizeCsvCell(c)).join(',');
}

function formatUsdPlain(cents: number): string {
  return (Math.max(0, Math.round(cents)) / 100).toFixed(2);
}

export interface PayoutCsvRow {
  partnerId: string;
  displayName: string;
  handle: string;
  email: string;
  payoutRecipient: string;
  amountCents: number;
}

export function buildPayoutCsv(
  rail: PartnerPayoutRail,
  rows: PayoutCsvRow[],
  periodLabel: string,
): string {
  const ref = periodLabel.trim() || 'Brel Payout';
  if (rail === 'wise') {
    const lines = [
      toCsvLine([
        'name',
        'recipientEmail',
        'paymentReference',
        'receiverType',
        'amountCurrency',
        'amount',
        'sourceCurrency',
        'targetCurrency',
      ]),
    ];
    for (const r of rows) {
      lines.push(
        toCsvLine([
          r.displayName,
          r.payoutRecipient || r.email,
          `Brel ${ref} ${r.handle || r.partnerId}`,
          'source',
          'USD',
          formatUsdPlain(r.amountCents),
          'USD',
          'USD',
        ]),
      );
    }
    return `${lines.join('\n')}\n`;
  }

  if (rail === 'mercury_ach') {
    const lines = [
      toCsvLine([
        'Recipient Name',
        'Recipient Email',
        'Amount (USD)',
        'Memo',
        'Payout Period',
        'Partner Handle',
      ]),
    ];
    for (const r of rows) {
      lines.push(
        toCsvLine([
          r.displayName,
          r.payoutRecipient || r.email,
          formatUsdPlain(r.amountCents),
          `Creator payout - ${ref}`,
          ref,
          r.handle,
        ]),
      );
    }
    return `${lines.join('\n')}\n`;
  }

  const lines = [toCsvLine(['Email/Recipient', 'Amount', 'Currency', 'Customer ID', 'Note'])];
  for (const r of rows) {
    lines.push(
      toCsvLine([
        r.payoutRecipient || r.email,
        formatUsdPlain(r.amountCents),
        'USD',
        r.partnerId,
        `Brel partner payout (${ref})`,
      ]),
    );
  }
  return `${lines.join('\n')}\n`;
}

export interface Tax1099CsvRow {
  displayName: string;
  handle: string;
  country: string;
  email: string;
  payoutMethod: PartnerPayoutRail;
  paidYtdCents: number;
}

export function isPartnerOver1099Threshold(country: string, paidYtdCents: number): boolean {
  const normCountry = (country || '').trim().toUpperCase();
  const isUs = normCountry === 'US' || normCountry === 'USA' || normCountry === 'UNITED STATES';
  return isUs && Math.round(paidYtdCents) >= US_1099_THRESHOLD_CENTS_2026;
}

export function build1099SummaryCsv(year: number, rows: Tax1099CsvRow[]): string {
  const lines = [
    toCsvLine([
      'Tax Year',
      'Partner Name',
      'Handle',
      'Country',
      'Recipient Email',
      'Payout Method',
      'Paid YTD (USD)',
      'Requires 1099-NEC (2026 $2000 US Threshold)',
      'Status',
    ]),
  ];
  for (const r of rows) {
    const req = isPartnerOver1099Threshold(r.country, r.paidYtdCents);
    const isUs = ['US', 'USA', 'UNITED STATES'].includes((r.country || '').trim().toUpperCase());
    const status = req
      ? 'File 1099-NEC'
      : isUs
        ? 'Below $2,000 US threshold'
        : 'Non-US (collect W-8BEN)';
    lines.push(
      toCsvLine([
        year,
        r.displayName,
        r.handle,
        (r.country || 'US').toUpperCase(),
        r.email,
        r.payoutMethod,
        formatUsdPlain(r.paidYtdCents),
        req ? 'YES' : 'NO',
        status,
      ]),
    );
  }
  return `${lines.join('\n')}\n`;
}
