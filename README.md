# Brel

Every link, tied to revenue — short links on `brel.cc` or your own custom domain with verified Shopify and Stripe attribution, built on Cloudflare Workers and SQLite Durable Objects.

- **App:** `https://getbrel.com`
- **Short links:** `https://brel.cc`
- **Custom domains:** CNAME to `cname.brel.cc` (Cloudflare for SaaS)
- **License:** [AGPL-3.0-only](LICENSE)

## Quick Start

```bash
npm install
cp dev.vars.example .dev.vars   # fill in local/sandbox values
npm run dev                     # Vite client (:5173) + Wrangler Worker (:8787)
```

## Verification

```bash
npm run typecheck
npm test
npm run build
npm run verify:pwa
```

## CI/CD & Security

- **`ci.yml`** — Runs `typecheck`, `test`, `build`, and `verify:pwa` on every PR and push to `main`.
- **`deploy.yml`** — Deploys `production` to Cloudflare Workers (`getbrel.com` / `brel.cc`) on push to `main` via the GitHub `production` environment (`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`).
- **`codeql.yml`** — Runs CodeQL (`security-extended`) on PRs, pushes to `main`, and weekly.
- **`dependency-review.yml`** & **`dependabot.yml`** — High-severity PR vulnerability checks and weekly grouped dependency updates.

Runtime secrets (`APP_SIGNING_SECRET`, `CF_API_TOKEN`, `GOOGLE_*`, `STRIPE_*`) live encrypted on Cloudflare Workers, never in git or GitHub Actions.

## Deploy Manually

```bash
npm run deploy   # vite build && wrangler deploy --env production
```
