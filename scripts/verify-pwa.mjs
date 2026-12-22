import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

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

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function isRealPng(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(8);
    return fs.readSync(fd, header, 0, 8, 0) === 8 && header.equals(PNG_MAGIC);
  } catch {
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

try {
  const root = process.cwd();
  const wranglerPath = path.join(root, 'wrangler.jsonc');
  assert(fs.existsSync(wranglerPath), 'missing wrangler.jsonc');
  const wrangler = JSON.parse(stripJsonComments(fs.readFileSync(wranglerPath, 'utf8')));
  assert(typeof wrangler.name === 'string' && wrangler.name.length > 0, 'wrangler.name missing');
  assert(wrangler.assets?.not_found_handling === 'single-page-application', 'assets.not_found_handling must be "single-page-application"');
  assert(
    Array.isArray(wrangler.assets?.run_worker_first) &&
      (wrangler.assets.run_worker_first.includes('/api/*') || wrangler.assets.run_worker_first.includes('/*')),
    'assets.run_worker_first must include "/api/*" or "/*"',
  );

  const publicDir = path.join(root, 'public');
  const manifestPath = path.join(publicDir, 'manifest.webmanifest');
  assert(fs.existsSync(manifestPath), 'missing public/manifest.webmanifest');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert(manifest.display === 'standalone', 'manifest.display must be "standalone"');
  assert(Array.isArray(manifest.icons) && manifest.icons.length >= 3, 'manifest.icons must list 192, 512, and maskable icons');

  const sizesSeen = new Set();
  let hasMaskable = false;
  for (const icon of manifest.icons) {
    assert(typeof icon.src === 'string' && icon.src.startsWith('/'), `invalid icon src: ${icon.src}`);
    const diskIconPath = path.join(publicDir, icon.src.slice(1));
    assert(isRealPng(diskIconPath), `icon is missing or not a valid PNG: ${diskIconPath}`);
    if (typeof icon.sizes === 'string') sizesSeen.add(icon.sizes);
    if (typeof icon.purpose === 'string' && icon.purpose.split(/\s+/).includes('maskable')) hasMaskable = true;
  }
  assert(sizesSeen.has('192x192'), 'manifest.icons must include 192x192');
  assert(sizesSeen.has('512x512'), 'manifest.icons must include 512x512');
  assert(hasMaskable, 'manifest.icons must include a maskable icon');

  assert(fs.existsSync(path.join(publicDir, 'sw.js')), 'missing public/sw.js');
  const headersPath = path.join(publicDir, '_headers');
  assert(fs.existsSync(headersPath), 'missing public/_headers');
  const headersContent = fs.readFileSync(headersPath, 'utf8');
  assert(headersContent.includes('/sw.js') && headersContent.includes('no-cache'), 'public/_headers must disable caching on /sw.js');

  const distDir = path.join(root, 'dist');
  if (fs.existsSync(distDir)) {
    assert(fs.existsSync(path.join(distDir, 'index.html')), 'missing dist/index.html');
    assert(fs.existsSync(path.join(distDir, 'manifest.webmanifest')), 'missing dist/manifest.webmanifest');
    const distSw = fs.readFileSync(path.join(distDir, 'sw.js'), 'utf8');
    assert(!distSw.includes('__SW_CACHE_VERSION__'), 'dist/sw.js still contains unreplaced __SW_CACHE_VERSION__');
  }

  console.log('✔ Verified PWA manifest, PNG icons, SW, and Wrangler routing for brel');
} catch (err) {
  console.error(`verify-pwa failed: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
}
