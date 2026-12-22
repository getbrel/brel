import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const printConfig = args.has('--print-config');

function stripJsonComments(input) {
  let out = '';
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
    } else if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function fail(msg) {
  console.error(`deploy-production failed: ${msg}`);
  process.exit(1);
}

const appHost = process.env.APP_HOST?.trim() || '';
const shortHost = process.env.SHORT_HOST?.trim() || '';
const cnameTarget = process.env.CUSTOM_DOMAIN_CNAME_TARGET?.trim() || '';
const cfSaasZoneId = process.env.CF_SAAS_ZONE_ID?.trim() || '';
const turnstileSiteKey = process.env.TURNSTILE_SITE_KEY?.trim() || '';
const routesRaw = process.env.PRODUCTION_ROUTES_JSON?.trim() || '';
const workerNameOverride = process.env.PRODUCTION_WORKER_NAME?.trim() || '';
const requireFull = process.env.REQUIRE_FULL_PROD_VARS === '1';

if (!appHost) {
  fail('APP_HOST is required.');
}

if (requireFull) {
  const missing = [];
  if (!shortHost) missing.push('SHORT_HOST');
  if (!cnameTarget) missing.push('CUSTOM_DOMAIN_CNAME_TARGET');
  if (!cfSaasZoneId) missing.push('CF_SAAS_ZONE_ID');
  if (missing.length > 0) {
    fail(`Missing required production environment variables: ${missing.join(', ')}`);
  }
}

if (!routesRaw) {
  fail('PRODUCTION_ROUTES_JSON is required.');
}

let parsedRoutes;
try {
  parsedRoutes = JSON.parse(routesRaw);
} catch (err) {
  fail(`PRODUCTION_ROUTES_JSON is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
}

if (!Array.isArray(parsedRoutes) || parsedRoutes.length === 0) {
  fail('PRODUCTION_ROUTES_JSON must be a non-empty JSON array.');
}

for (let i = 0; i < parsedRoutes.length; i += 1) {
  const entry = parsedRoutes[i];
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    fail(`PRODUCTION_ROUTES_JSON[${i}] must be an object.`);
  }
  if (typeof entry.pattern !== 'string' || !entry.pattern.trim()) {
    fail(`PRODUCTION_ROUTES_JSON[${i}].pattern must be a non-empty string.`);
  }
}

const root = process.cwd();
const wranglerPath = path.join(root, 'wrangler.jsonc');
if (!fs.existsSync(wranglerPath)) {
  fail('Missing wrangler.jsonc in repository root.');
}

let config;
try {
  config = JSON.parse(stripJsonComments(fs.readFileSync(wranglerPath, 'utf8')));
} catch (err) {
  fail(`Failed to parse wrangler.jsonc: ${err instanceof Error ? err.message : String(err)}`);
}

const prodBindings = config?.env?.production?.durable_objects?.bindings;
const hasWorkspaceDO =
  Array.isArray(prodBindings) &&
  prodBindings.some((b) => b && b.name === 'WORKSPACES' && b.class_name === 'LinkWorkspaceDO');
if (!hasWorkspaceDO) {
  fail('wrangler.jsonc env.production.durable_objects.bindings must include WORKSPACES -> LinkWorkspaceDO.');
}

if (workerNameOverride) {
  config.env.production.name = workerNameOverride;
}
config.env.production.routes = parsedRoutes;
config.env.production.vars = {
  ...config.env.production.vars,
  APP_HOST: appHost,
  ...(shortHost ? { SHORT_HOST: shortHost } : {}),
  ...(cnameTarget ? { CUSTOM_DOMAIN_CNAME_TARGET: cnameTarget } : {}),
  ...(cfSaasZoneId ? { CF_SAAS_ZONE_ID: cfSaasZoneId } : {}),
  ...(turnstileSiteKey ? { TURNSTILE_SITE_KEY: turnstileSiteKey } : {}),
};

if (printConfig) {
  process.stdout.write(`${JSON.stringify(config, null, 2)}\n`);
  process.exit(0);
}

const tmpConfigPath = path.join(root, 'wrangler.deploy.tmp.json');
const workerName = config.env.production.name || 'brel';
const wranglerArgs = ['wrangler', 'deploy', '--config', tmpConfigPath, '--env', 'production'];
if (dryRun) {
  wranglerArgs.push('--dry-run');
}

try {
  fs.writeFileSync(tmpConfigPath, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
  console.log(`Deploying worker "${workerName}" for ${appHost} (${parsedRoutes.length} routes)...`);
  const result = spawnSync('npx', wranglerArgs, {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.error) {
    fail(`Failed to invoke wrangler: ${result.error.message}`);
  }
  process.exit(result.status ?? 1);
} finally {
  if (fs.existsSync(tmpConfigPath)) {
    fs.unlinkSync(tmpConfigPath);
  }
}
