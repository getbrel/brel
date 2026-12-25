import { describe, expect, it } from 'vitest';
import {
  build1099SummaryCsv,
  buildPayoutCsv,
  computePartnerCommissionCents,
  computeRefundAdjustedCommissionCents,
  evaluateHijackRules,
  isPartnerOver1099Threshold,
  sanitizeCsvCell,
} from './partners.js';

describe('partner commissions and anti-hijack rules', () => {
  it('calculates percent and flat commissions cleanly', () => {
    expect(computePartnerCommissionCents(10000, 'percent', 1500, 0)).toBe(1500);
    expect(computePartnerCommissionCents(6667, 'percent', 1500, 0)).toBe(1000);
    expect(computePartnerCommissionCents(4900, 'flat', 0, 1200)).toBe(1200);
    expect(computePartnerCommissionCents(0, 'flat', 0, 1200)).toBe(0);
  });

  it('allows organic code-only orders by default and flags paid hijacks, strict no-click, bursts, and self-referrals', () => {
    expect(
      evaluateHijackRules({
        attributionSource: 'shortlink',
        hasMatchingClickIn30Days: true,
        buyerKeys: ['maya@example.com'],
        partnerSelfBuyerKeys: [],
        partnerEmail: 'maya@example.com',
        recent7dPromoOnlyOrders: 0,
        recent7dClickOrders: 3,
        recent7dLinkClicks: 40,
      }),
    ).toMatchObject({ flagged: true, reason: 'self_referral' });

    // Organic TikTok / podcast code-only buyer passes through by default
    expect(
      evaluateHijackRules({
        attributionSource: 'shopify_discount_code',
        hasMatchingClickIn30Days: false,
        codeAttributionMode: 'allow_code_only',
        buyerKeys: ['cus_999'],
        partnerSelfBuyerKeys: ['cus_1'],
        partnerEmail: 'maya@example.com',
        recent7dPromoOnlyOrders: 1,
        recent7dClickOrders: 4,
        recent7dLinkClicks: 50,
      }),
    ).toEqual({ flagged: false });

    // Paid-ad / email session conflict with no creator link click -> paid_channel_hijack
    expect(
      evaluateHijackRules({
        attributionSource: 'direct_ad',
        hasMatchingClickIn30Days: false,
        codeAttributionMode: 'allow_code_only',
        conflictingChannel: 'Meta Paid',
        promoCode: 'MAYA15',
        buyerKeys: ['cus_888'],
        partnerSelfBuyerKeys: [],
        partnerEmail: 'maya@example.com',
        recent7dPromoOnlyOrders: 0,
        recent7dClickOrders: 4,
        recent7dLinkClicks: 50,
      }),
    ).toMatchObject({ flagged: true, reason: 'paid_channel_hijack' });

    // Paid-ad conflict is ignored when buyer also has a real click on this creator's link
    expect(
      evaluateHijackRules({
        attributionSource: 'direct_ad',
        hasMatchingClickIn30Days: true,
        codeAttributionMode: 'allow_code_only',
        conflictingChannel: 'Meta Paid',
        promoCode: 'MAYA15',
        buyerKeys: ['cus_889'],
        partnerSelfBuyerKeys: [],
        partnerEmail: 'maya@example.com',
        recent7dPromoOnlyOrders: 0,
        recent7dClickOrders: 4,
        recent7dLinkClicks: 50,
      }),
    ).toEqual({ flagged: false });

    // Strict require_click partner flags no-click coupon order as coupon_no_click
    expect(
      evaluateHijackRules({
        attributionSource: 'shopify_discount_code',
        hasMatchingClickIn30Days: false,
        codeAttributionMode: 'require_click',
        buyerKeys: ['cus_999'],
        partnerSelfBuyerKeys: ['cus_1'],
        partnerEmail: 'maya@example.com',
        recent7dPromoOnlyOrders: 1,
        recent7dClickOrders: 4,
        recent7dLinkClicks: 50,
      }),
    ).toMatchObject({ flagged: true, reason: 'coupon_no_click' });

    // Burst leak spike still flags even in allow_code_only mode
    expect(
      evaluateHijackRules({
        attributionSource: 'stripe_promo_code',
        hasMatchingClickIn30Days: false,
        codeAttributionMode: 'allow_code_only',
        buyerKeys: ['cus_22'],
        partnerSelfBuyerKeys: [],
        partnerEmail: 'devon@example.com',
        recent7dPromoOnlyOrders: 9,
        recent7dClickOrders: 2,
        recent7dLinkClicks: 10,
      }),
    ).toMatchObject({ flagged: true, reason: 'code_leak_burst' });

    expect(
      evaluateHijackRules({
        attributionSource: 'shortlink',
        hasMatchingClickIn30Days: true,
        buyerKeys: ['cus_clean'],
        partnerSelfBuyerKeys: ['cus_self'],
        partnerEmail: 'alex@example.com',
        recent7dPromoOnlyOrders: 0,
        recent7dClickOrders: 5,
        recent7dLinkClicks: 100,
      }),
    ).toEqual({ flagged: false });
  });

  it('claws back partial and full refunds pro-rata', () => {
    expect(computeRefundAdjustedCommissionCents(10000, 0, 'percent', 1500, 0)).toBe(0);
    expect(computeRefundAdjustedCommissionCents(10000, 6000, 'percent', 1500, 0)).toBe(900);
    expect(computeRefundAdjustedCommissionCents(10000, 5000, 'flat', 0, 2000)).toBe(1000);
  });

  it('neutralizes CSV formula injection and builds rail CSVs', () => {
    expect(sanitizeCsvCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(sanitizeCsvCell('+cmd|calc')).toBe("'+cmd|calc");
    expect(sanitizeCsvCell('Maya, "Creator"')).toBe('"Maya, ""Creator"""');

    const wise = buildPayoutCsv(
      'wise',
      [
        {
          partnerId: 'prt_1',
          displayName: '=EvilName',
          handle: '@maya',
          email: 'maya@example.com',
          payoutRecipient: 'maya@wise.test',
          amountCents: 42550,
        },
      ],
      'Dec 2026',
    );
    expect(wise).toContain("'=EvilName");
    expect(wise).toContain('425.50');
    expect(wise).toContain('paymentReference');

    const ach = buildPayoutCsv(
      'mercury_ach',
      [
        {
          partnerId: 'prt_1',
          displayName: 'Maya Lin',
          handle: '@maya',
          email: 'maya@example.com',
          payoutRecipient: 'maya@bank.test',
          amountCents: 15000,
        },
      ],
      'Dec 2026',
    );
    expect(ach).toContain('Recipient Name,Recipient Email,Amount (USD)');
    expect(ach).toContain('150.00');

    const pp = buildPayoutCsv(
      'paypal',
      [
        {
          partnerId: 'prt_2',
          displayName: 'Alex Rivera',
          handle: '@alex',
          email: 'alex@example.com',
          payoutRecipient: 'alex@paypal.test',
          amountCents: 8925,
        },
      ],
      'Dec 2026',
    );
    expect(pp).toContain('Email/Recipient,Amount,Currency');
    expect(pp).toContain('89.25');
  });

  it('applies 2026 $2,000 US 1099-NEC threshold accurately', () => {
    expect(isPartnerOver1099Threshold('US', 199999)).toBe(false);
    expect(isPartnerOver1099Threshold('US', 200000)).toBe(true);
    expect(isPartnerOver1099Threshold('CA', 500000)).toBe(false);

    const csv = build1099SummaryCsv(2026, [
      {
        displayName: 'Maya Lin',
        handle: '@maya',
        country: 'US',
        email: 'maya@example.com',
        payoutMethod: 'wise',
        paidYtdCents: 245000,
      },
      {
        displayName: 'Priya Nair',
        handle: '@priya',
        country: 'GB',
        email: 'priya@example.com',
        payoutMethod: 'wise',
        paidYtdCents: 310000,
      },
      {
        displayName: 'Alex Rivera',
        handle: '@alex',
        country: 'US',
        email: 'alex@example.com',
        payoutMethod: 'paypal',
        paidYtdCents: 199999,
      },
    ]);
    expect(csv).toContain("Maya Lin,'@maya,US,maya@example.com,wise,2450.00,YES,File 1099-NEC");
    expect(csv).toContain("Priya Nair,'@priya,GB,priya@example.com,wise,3100.00,NO,Non-US (collect W-8BEN)");
    expect(csv).toContain("Alex Rivera,'@alex,US,alex@example.com,paypal,1999.99,NO,\"Below $2,000 US threshold\"");
  });
});
