# Brel Shopify App & 1-Click Web Pixel Extension

This directory packages Brel's official **Web Pixel Extension** (`type = "web_pixel_extension"`) for Shopify App Store distribution. When a merchant connects via OAuth, Brel's Worker automatically calls Shopify's `webPixelCreate` / `webPixelUpdate` GraphQL mutation so tracking activates across the storefront **and** checkout with **zero `theme.liquid` edits and zero Theme App Embed toggles**.

## Deploy Checklist (5 Steps)

1. Create a free **Shopify Partner** account at https://partners.shopify.com and create a new app named **Brel** (set App URL to `https://getbrel.com` and Allowed redirection URL to `https://getbrel.com/api/integrations/shopify/oauth/callback`).
2. Add the app's API credentials to the production Cloudflare Worker:
   ```bash
   wrangler secret put SHOPIFY_API_KEY --env production
   wrangler secret put SHOPIFY_API_SECRET --env production
   ```
3. Install dependencies inside the extension directory and link this app via Shopify CLI:
   ```bash
   cd shopify-app/extensions/brel-web-pixel && npm install
   cd ../..
   npx @shopify/cli app config link
   ```
4. Deploy the Web Pixel Extension to your Partner app:
   ```bash
   npx @shopify/cli app deploy
   ```
5. Install the app on a free Shopify Partner **Development Store** to verify end-to-end 1-click OAuth, automatic `webPixelCreate`, and checkout attribution before submitting to the Shopify App Store.

> **Note:** On the store side, the Brel Worker calls `POST /api/pixel/shopify/:pixelToken` directly. The extension validates `settings.pixelUrl` is `https://` and runs inside Shopify's strict sandbox with `keepalive: true`.
