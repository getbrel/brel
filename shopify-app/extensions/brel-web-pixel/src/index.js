import { register } from '@shopify/web-pixels-extension';

const CLICK_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

function resolvePixelUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function clampCookieDays(raw) {
  const parsed = parseInt(String(raw ?? '90'), 10);
  if (!Number.isFinite(parsed)) return 90;
  return Math.max(1, Math.min(365, parsed));
}

register(({ analytics, browser, settings }) => {
  const pixelUrl = resolvePixelUrl(settings?.pixelUrl);
  if (!pixelUrl) return;

  const maxAge = clampCookieDays(settings?.cookieDays) * 86400;

  async function readClickId() {
    const raw = await browser.cookie.get('brel_id');
    return raw && CLICK_ID_RE.test(raw) ? raw : null;
  }

  analytics.subscribe('page_viewed', async (event) => {
    try {
      const pageUrl = new URL(event.context.document.location.href);
      const paramId = pageUrl.searchParams.get('brel_id');
      if (paramId && CLICK_ID_RE.test(paramId)) {
        await browser.cookie.set(`brel_id=${paramId}; path=/; max-age=${maxAge}; SameSite=Lax`);
        fetch(pixelUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            eventType: 'page_viewed',
            clickId: paramId,
            url: pageUrl.href,
          }),
          keepalive: true,
        }).catch(() => {});
      }
    } catch {
      // Ignore malformed page URLs in sandboxed storefront events.
    }
  });

  analytics.subscribe('checkout_started', async (event) => {
    try {
      const clickId = await readClickId();
      const checkout = event.data?.checkout;
      if (!clickId) return;
      fetch(pixelUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'checkout_started',
          clickId,
          checkoutToken: checkout?.token || '',
          email: checkout?.email || '',
          url: event.context.document.location.href,
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Ignore sandbox delivery errors so checkout is never disrupted.
    }
  });

  analytics.subscribe('checkout_completed', async (event) => {
    try {
      const checkout = event.data?.checkout || {};
      const cookieClickId = await readClickId();
      const attrs = Array.isArray(checkout.attributes) ? checkout.attributes : [];
      const attrMatch = attrs.find((a) =>
        ['brel_id', '_brel_id'].includes(String(a?.key || '').toLowerCase()),
      );
      const clickId = attrMatch?.value || cookieClickId;
      const discountCodes = Array.isArray(checkout.discountApplications)
        ? checkout.discountApplications.map((d) => d?.title).filter(Boolean)
        : [];

      if (!clickId && !discountCodes.length && !checkout.email) return;

      fetch(pixelUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventType: 'checkout_completed',
          clickId,
          orderId: checkout.order?.id || checkout.token || event.id,
          checkoutToken: checkout.token || '',
          customerExternalId: checkout.order?.customer?.id ? `shopify_${checkout.order.customer.id}` : '',
          email: checkout.email || '',
          currency: checkout.currencyCode || checkout.totalPrice?.currencyCode || 'USD',
          subtotalAmount: checkout.subtotalPrice?.amount || checkout.totalPrice?.amount || '0',
          totalTaxAmount: checkout.totalTax?.amount || '0',
          totalAmount: checkout.totalPrice?.amount || checkout.subtotalPrice?.amount || '0',
          discountCodes,
          attributes: attrs,
        }),
        keepalive: true,
      }).catch(() => {});
    } catch {
      // Ignore sandbox delivery errors so thank-you page is never disrupted.
    }
  });
});
