import { describe, expect, it } from 'vitest';
import { classifyDirectVisit } from './direct-attribution.js';

describe('classifyDirectVisit', () => {
  it('classifies Meta paid ad visits with fbclid and strips query params from landingUrl', () => {
    const res = classifyDirectVisit({
      url: 'https://lumaskin.co/products/serum?utm_source=meta&utm_medium=paid_social&utm_campaign=spring_retarget&fbclid=IwAR2abc123',
      referer: 'https://www.facebook.com/',
    });
    expect(res).not.toBeNull();
    expect(res?.adPlatform).toBe('meta');
    expect(res?.attributionSource).toBe('direct_ad');
    expect(res?.clickTokenType).toBe('fbclid');
    expect(res?.fbclid).toBe('IwAR2abc123');
    expect(res?.landingPath).toBe('/products/serum');
    expect(res?.landingUrl).toBe('https://lumaskin.co/products/serum');
    expect(res?.channelSlug).toBe('direct:meta:spring_retarget');
    expect(res?.linkId).toMatch(/^dir_[0-9a-f]{8}$/);
  });

  it('classifies Google Ads visits via gclid', () => {
    const res = classifyDirectVisit({
      url: 'https://shop.example.com/kit?gclid=CjwKCAiA123',
    });
    expect(res?.adPlatform).toBe('google');
    expect(res?.attributionSource).toBe('direct_ad');
    expect(res?.clickTokenType).toBe('gclid');
    expect(res?.gclid).toBe('CjwKCAiA123');
  });

  it('classifies TikTok Ads and email UTMs', () => {
    const tt = classifyDirectVisit({
      url: 'https://shop.example.com/?ttclid=tt_xyz&utm_campaign=hook2',
    });
    expect(tt?.adPlatform).toBe('tiktok');
    expect(tt?.clickTokenType).toBe('ttclid');

    const em = classifyDirectVisit({
      url: 'https://shop.example.com/drop?utm_source=klaviyo&utm_medium=email&utm_campaign=welcome_flow',
    });
    expect(em?.adPlatform).toBe('email');
    expect(em?.attributionSource).toBe('direct_email');
  });

  it('classifies AI referrers without UTMs', () => {
    const res = classifyDirectVisit({
      url: 'https://shop.example.com/products/serum',
      referer: 'https://chatgpt.com/c/abc',
    });
    expect(res?.adPlatform).toBe('ai');
    expect(res?.attributionSource).toBe('direct_ai');
    expect(res?.clickTokenType).toBe('referrer');
    expect(res?.referrerHost).toBe('chatgpt.com');
    expect(res?.channelSlug).toBe('direct:ai:chatgpt.com');
  });

  it('returns null for ordinary browsing or unsafe URLs', () => {
    expect(
      classifyDirectVisit({
        url: 'https://shop.example.com/collections/all',
        referer: 'https://shop.example.com/',
      }),
    ).toBeNull();
    expect(
      classifyDirectVisit({
        url: 'javascript:alert(1)',
      }),
    ).toBeNull();
  });
});
