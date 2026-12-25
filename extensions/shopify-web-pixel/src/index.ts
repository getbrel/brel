import { register } from '@shopify/web-pixels-extension';

const CLICK_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const DIRECT_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'fbclid',
  'gclid',
  'gbraid',
  'wbraid',
  'ttclid',
  'msclkid',
];
const AI_HOSTS = [
  'chatgpt.com',
  'chat.openai.com',
  'perplexity.ai',
  'claude.ai',
  'copilot.microsoft.com',
  'gemini.google.com',
];

function validClickId(raw: unknown): string | null {
  return typeof raw === 'string' && CLICK_ID_RE.test(raw.trim()) ? raw.trim() : null;
}

function generateDirectId(): string {
  const bytes = new Uint8Array(8);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
    return 'dir_' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return 'dir_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function hasAiReferrer(rawRef: string): boolean {
  if (!rawRef) return false;
  try {
    const host = new URL(rawRef).hostname.toLowerCase().replace(/^www\./, '');
    return AI_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return false;
  }
}

function hasDirectSignal(pageUrl: URL, referer: string): boolean {
  for (const key of DIRECT_PARAMS) {
    if (pageUrl.searchParams.get(key)) return true;
  }
  return hasAiReferrer(referer);
}

register(({ analytics, browser, settings }) => {
  const origin = String(settings.brel_origin || 'https://getbrel.com').replace(/\/+$/, '');
  const pixelToken = String(settings.pixel_token || '').trim();
  const cookieDays = Math.max(1, Math.min(365, Number(settings.cookie_days) || 90));
  const maxAgeSeconds = cookieDays * 86400;

  if (!origin || !pixelToken) {
    return;
  }

  const endpoint = `${origin}/api/pixel/shopify/${encodeURIComponent(pixelToken)}`;

  async function readCookieClickId(): Promise<string | null> {
    const raw = await browser.cookie.get('brel_id');
    return validClickId(raw);
  }

  function postPixelEvent(payload: Record<string, unknown>): void {
    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  }

  analytics.subscribe('page_viewed', async (event) => {
    try {
      const pageUrl = new URL(event.context.document.location.href);
      const referer = String(event.context.document.referrer || '');
      const paramId = validClickId(pageUrl.searchParams.get('brel_id'));
      if (paramId) {
        await browser.cookie.set(
          `brel_id=${paramId}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`,
        );
        postPixelEvent({
          eventType: 'page_viewed',
          clickId: paramId,
          url: pageUrl.href,
          referer,
        });
        return;
      }

      if (hasDirectSignal(pageUrl, referer)) {
        const directId = generateDirectId();
        await browser.cookie.set(
          `brel_id=${directId}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`,
        );
        postPixelEvent({
          eventType: 'page_viewed',
          isDirect: true,
          clickId: directId,
          url: pageUrl.href,
          referer,
        });
      }
    } catch {
      // Ignore malformed landing URLs inside sandboxed pixel
    }
  });

  analytics.subscribe('checkout_started', async (event) => {
    const clickId = await readCookieClickId();
    const checkout = event.data?.checkout;
    if (!clickId || !checkout) return;

    postPixelEvent({
      eventType: 'checkout_started',
      clickId,
      checkoutToken: checkout.token || '',
      email: checkout.email || '',
      url: event.context.document.location.href,
    });
  });

  analytics.subscribe('checkout_completed', async (event) => {
    const checkout = event.data?.checkout;
    if (!checkout) return;

    const attrs = Array.isArray(checkout.attributes) ? checkout.attributes : [];
    const attrClick = attrs.find((a) =>
      ['brel_id', '_brel_id'].includes(String(a?.key || '').toLowerCase()),
    );
    const clickId = validClickId(attrClick?.value) ?? (await readCookieClickId());
    const discountCodes = Array.isArray(checkout.discountApplications)
      ? checkout.discountApplications
          .map((d) => (d as { title?: string })?.title)
          .filter((v): v is string => typeof v === 'string' && v.length > 0)
      : [];

    if (!clickId && discountCodes.length === 0 && !checkout.email) {
      return;
    }

    postPixelEvent({
      eventType: 'checkout_completed',
      clickId,
      orderId: checkout.order?.id || checkout.token || event.id,
      checkoutToken: checkout.token || '',
      customerExternalId: checkout.order?.customer?.id
        ? `shopify_${checkout.order.customer.id}`
        : '',
      email: checkout.email || '',
      currency: checkout.currencyCode || checkout.totalPrice?.currencyCode || 'USD',
      subtotalAmount: checkout.subtotalPrice?.amount || checkout.totalPrice?.amount || '0',
      totalTaxAmount: checkout.totalTax?.amount || '0',
      totalAmount: checkout.totalPrice?.amount || checkout.subtotalPrice?.amount || '0',
      discountCodes,
      attributes: attrs,
    });
  });
});
