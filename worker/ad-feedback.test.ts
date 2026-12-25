import { describe, expect, it } from 'vitest';
import {
  buildGoogleAdsOfflineCsv,
  buildGoogleClickConversionPayload,
  buildMetaPurchasePayload,
  computeBlendedRoas,
  isValidGoogleCustomerId,
  isValidMetaPixelId,
  parseAdSpendCsv,
} from './ad-feedback.js';

describe('server-side ad feedback and blended ROAS', () => {
  it('validates Meta Pixel IDs and Google Customer IDs strictly', () => {
    expect(isValidMetaPixelId('123456789012')).toBe(true);
    expect(isValidMetaPixelId('abc123')).toBe(false);
    expect(isValidGoogleCustomerId('123-456-7890')).toBe(true);
    expect(isValidGoogleCustomerId('99')).toBe(false);
  });

  it('builds zero-PII Meta CAPI payload by default and allows hashed email opt-in', () => {
    const base = buildMetaPurchasePayload({
      saleId: 'sal_123',
      eventTimeSec: 1766620000,
      netCents: 9487,
      currency: 'usd',
      fbclid: 'IwAR123',
      includeHashedEmail: false,
      hashedEmail: 'a'.repeat(64),
    }) as { data: Array<{ event_id: string; user_data: Record<string, unknown>; custom_data: Record<string, unknown> }> };

    expect(base.data[0]!.event_id).toBe('brel_sale_sal_123');
    expect(base.data[0]!.user_data.fbc).toBe('fb.1.1766620000.IwAR123');
    expect(base.data[0]!.user_data.em).toBeUndefined();
    expect(base.data[0]!.custom_data).toEqual({ value: 94.87, currency: 'USD' });

    const optIn = buildMetaPurchasePayload({
      saleId: 'sal_124',
      eventTimeSec: 1766620000,
      netCents: 5000,
      currency: 'USD',
      includeHashedEmail: true,
      hashedEmail: 'B'.repeat(64),
    }) as { data: Array<{ user_data: Record<string, unknown> }> };
    expect(optIn.data[0]!.user_data.em).toEqual(['b'.repeat(64)]);
  });

  it('builds Google click conversion upload payload', () => {
    const payload = buildGoogleClickConversionPayload({
      customerId: '123-456-7890',
      conversionActionId: '987654321',
      gclid: 'CjwKCAiA',
      saleId: 'sal_55',
      netCents: 12000,
      currency: 'usd',
      conversionTimeIso: '2026-12-20T15:30:00.000Z',
    }) as { conversions: Array<Record<string, unknown>>; partialFailure: boolean };

    expect(payload.partialFailure).toBe(true);
    expect(payload.conversions[0]!.conversionAction).toBe('customers/1234567890/conversionActions/987654321');
    expect(payload.conversions[0]!.conversionValue).toBe(120);
    expect(payload.conversions[0]!.orderId).toBe('brel_sale_sal_55');
  });

  it('parses ad spend CSV rows and computes blended ROAS', () => {
    const parsed = parseAdSpendCsv(
      [
        'date,platform,campaign,spend',
        '2026-12-01,Meta,spring_retarget,"$150.50"',
        '2026-12-02,Google Ads,serum_high_intent,100',
        'bad-row,TikTok,nope,-5',
      ].join('\n'),
    );
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.skipped).toBe(1);
    expect(parsed.rows[0]!.spendCents).toBe(15050);

    const summary = computeBlendedRoas(
      { meta: 60200, google: 30000 },
      parsed.rows,
    );
    expect(summary.totalSpendCents).toBe(25050);
    expect(summary.totalNetSalesCents).toBe(90200);
    expect(summary.blendedRoas).toBe(3.6);
  });

  it('builds formula-safe Google Ads offline conversion CSV in UTC format', () => {
    const csv = buildGoogleAdsOfflineCsv('=Brel Purchase', [
      {
        gclid: 'CjwKCAiA_test_1',
        conversionTimeIso: '2026-12-20T15:30:00.000Z',
        netCents: 9487,
        currency: 'usd',
      },
      {
        gclid: '',
        conversionTimeIso: '2026-12-20T15:30:00.000Z',
        netCents: 5000,
        currency: 'usd',
      },
    ]);
    expect(csv).toContain('Parameters:TimeZone=UTC');
    expect(csv).toContain('Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency');
    expect(csv).toContain("CjwKCAiA_test_1,'=Brel Purchase,2026-12-20 15:30:00,94.87,USD");
    expect(csv.trim().split('\n')).toHaveLength(3);
  });
});
