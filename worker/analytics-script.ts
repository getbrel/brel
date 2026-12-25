/**
 * Generates the drop-in first-party conversion tracking script served from
 * `GET /s/analytics.js` (and aliased at `GET /track.js`). Stores the click ID
 * (`brel_id`) in a 90-day
 * first-party cookie, syncs Shopify cart attributes, and decorates Stripe
 * Payment Links / Pricing Tables.
 */
export function buildAnalyticsScript(origin: string): string {
  const safeOrigin = JSON.stringify(origin);
  return `(function () {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  var ORIGIN = ${safeOrigin};
  var CLICK_RE = /^[a-zA-Z0-9_-]{4,80}$/;
  var ds = (document.currentScript && document.currentScript.dataset) || {};
  var cookieName = (ds.cookieName || 'brel_id').trim() || 'brel_id';
  var rawDays = parseInt(ds.cookieDays || '90', 10);
  var cookieDays = isFinite(rawDays) ? Math.max(1, Math.min(365, rawDays)) : 90;
  var cookieDomain = (ds.cookieDomain || '').trim();
  var customParam = (ds.queryParam || '').trim();
  var stripParam = ds.stripParam !== 'false';
  var siteToken = (ds.site || '').trim();
  var DIRECT_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid', 'gbraid', 'wbraid', 'ttclid', 'msclkid'];
  var AI_HOSTS = ['chatgpt.com', 'chat.openai.com', 'perplexity.ai', 'claude.ai', 'copilot.microsoft.com', 'gemini.google.com'];

  function makeDirectId() {
    try {
      if (window.crypto && window.crypto.getRandomValues) {
        var b = new Uint8Array(8);
        window.crypto.getRandomValues(b);
        var hex = '';
        for (var i = 0; i < b.length; i++) hex += ('0' + b[i].toString(16)).slice(-2);
        return 'dir_' + hex;
      }
    } catch (e) {}
    return 'dir_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function hasAiReferrer(ref) {
    if (!ref) return false;
    try {
      var host = new URL(ref).hostname.toLowerCase().replace(/^www\./, '');
      for (var i = 0; i < AI_HOSTS.length; i++) {
        if (host === AI_HOSTS[i] || host.slice(-(AI_HOSTS[i].length + 1)) === '.' + AI_HOSTS[i]) return true;
      }
    } catch (e) {}
    return false;
  }

  function hasDirectSignal(u, ref) {
    for (var i = 0; i < DIRECT_PARAMS.length; i++) {
      if (u.searchParams.get(DIRECT_PARAMS[i])) return true;
    }
    return hasAiReferrer(ref);
  }

  function readCookie(name) {
    var parts = document.cookie ? document.cookie.split(';') : [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i].trim();
      if (p.indexOf(name + '=') === 0) {
        return decodeURIComponent(p.slice(name.length + 1));
      }
    }
    return null;
  }

  function writeCookie(name, value) {
    var maxAge = cookieDays * 86400;
    var segs = [
      name + '=' + encodeURIComponent(value),
      'Path=/',
      'Max-Age=' + maxAge,
      'SameSite=Lax'
    ];
    if (window.location.protocol === 'https:') segs.push('Secure');
    if (cookieDomain) segs.push('Domain=' + cookieDomain);
    document.cookie = segs.join('; ');
  }

  try {
    var url = new URL(window.location.href);
    var keys = [];
    if (customParam) keys.push(customParam);
    keys.push('brel_id');
    var found = null;
    for (var i = 0; i < keys.length; i++) {
      var v = url.searchParams.get(keys[i]);
      if (v && CLICK_RE.test(v)) {
        found = v;
        break;
      }
    }
    if (found) {
      writeCookie(cookieName, found);
      if (stripParam && window.history && window.history.replaceState) {
        var changed = false;
        for (var j = 0; j < keys.length; j++) {
          if (url.searchParams.has(keys[j])) {
            url.searchParams.delete(keys[j]);
            changed = true;
          }
        }
        if (changed) {
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
        }
      }
    } else {
      var ref = document.referrer || '';
      if (hasDirectSignal(url, ref)) {
        var directId = makeDirectId();
        writeCookie(cookieName, directId);
        if (siteToken && typeof fetch === 'function') {
          var dedupeKey = 'brel_dir_' + url.pathname + url.search + '|' + ref;
          var already = false;
          try {
            already = Boolean(window.sessionStorage && window.sessionStorage.getItem(dedupeKey));
            if (!already && window.sessionStorage) window.sessionStorage.setItem(dedupeKey, '1');
          } catch (e) {}
          if (!already) {
            fetch(ORIGIN + '/api/pixel/site/' + encodeURIComponent(siteToken), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                clickId: directId,
                url: window.location.href,
                referer: ref
              }),
              keepalive: true
            }).catch(function () {});
          }
        }
      }
    }
  } catch (e) {}

  function getClickId() {
    var v = readCookie(cookieName) || readCookie('brel_id');
    return v && CLICK_RE.test(v) ? v : null;
  }

  function getClientReferenceId() {
    var id = getClickId();
    return id ? 'brel_id_' + id : null;
  }

  function decorateStripe() {
    var refId = getClientReferenceId();
    if (!refId) return;
    var links = document.querySelectorAll('a[href*="buy.stripe.com"], a[href*="checkout.stripe.com"]');
    for (var i = 0; i < links.length; i++) {
      try {
        var a = links[i];
        var href = new URL(a.getAttribute('href'), window.location.href);
        if (!href.searchParams.has('client_reference_id')) {
          href.searchParams.set('client_reference_id', refId);
          a.setAttribute('href', href.toString());
        }
      } catch (e) {}
    }
    var tables = document.querySelectorAll('stripe-pricing-table');
    for (var k = 0; k < tables.length; k++) {
      if (!tables[k].getAttribute('client-reference-id')) {
        tables[k].setAttribute('client-reference-id', refId);
      }
    }
  }

  function getStripeMetadata(customerExternalId) {
    var meta = {};
    if (customerExternalId) meta.brelCustomerExternalId = String(customerExternalId);
    var id = getClickId();
    if (id) meta.brelClickId = id;
    return meta;
  }

  function syncShopifyCart() {
    var id = getClickId();
    if (!id || typeof window.Shopify === 'undefined' || typeof fetch !== 'function') return;
    try {
      var syncedKey = 'brel_shopify_synced_' + id;
      if (window.sessionStorage && window.sessionStorage.getItem(syncedKey)) return;
      var root = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || '/';
      fetch(root + 'cart/update.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ attributes: { brel_id: id } }),
        keepalive: true
      }).then(function (res) {
        if (res && res.ok && window.sessionStorage) {
          window.sessionStorage.setItem(syncedKey, '1');
        }
      }).catch(function () {});
    } catch (e) {}
  }

  function initTrackers() {
    decorateStripe();
    syncShopifyCart();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initTrackers);
  } else {
    initTrackers();
  }

  if (typeof MutationObserver !== 'undefined' && document.documentElement) {
    try {
      var obs = new MutationObserver(function () { decorateStripe(); });
      obs.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) {}
  }

  var brelApi = {
    origin: ORIGIN,
    getClickId: getClickId,
    getClientReferenceId: getClientReferenceId,
    getStripeMetadata: getStripeMetadata,
    decorateStripe: decorateStripe,
    syncShopifyCart: syncShopifyCart
  };
  window.brel = brelApi;
})();
`;
}
