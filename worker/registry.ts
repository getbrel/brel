import { normalizeSlug, sanitizeWorkspaceSlug } from './utils.js';
import type { BrelEnv } from './workspace-do.js';

const GLOBAL_REGISTRY_DO = '__global_registry__';

function getRegistryStub(env: BrelEnv): DurableObjectStub | null {
  if (!env.WORKSPACES) return null;
  return env.WORKSPACES.get(env.WORKSPACES.idFromName(GLOBAL_REGISTRY_DO));
}

export async function lookupSlugWorkspace(env: BrelEnv, rawSlug: string): Promise<string | null> {
  const slug = normalizeSlug(rawSlug);
  const stub = getRegistryStub(env);
  if (!slug || !stub) return null;
  const res = await stub.fetch(
    new Request(`https://registry.internal/registry/${encodeURIComponent(slug)}`, {
      redirect: 'manual',
    }),
  );
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { workspaceSlug?: string };
  return typeof data.workspaceSlug === 'string' && data.workspaceSlug ? data.workspaceSlug : null;
}

export async function claimSlugInRegistry(
  env: BrelEnv,
  rawSlug: string,
  workspaceSlug: string,
  force = false,
): Promise<{ ok: boolean; conflict?: boolean; message?: string }> {
  const slug = normalizeSlug(rawSlug);
  const stub = getRegistryStub(env);
  if (!slug || !stub) return { ok: true };
  const res = await stub.fetch(
    new Request(`https://registry.internal/registry/${encodeURIComponent(slug)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceSlug: sanitizeWorkspaceSlug(workspaceSlug), force }),
      redirect: 'manual',
    }),
  );
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
  if (res.status === 409) {
    return { ok: false, conflict: true, message: data.message || `Short slug "${slug}" is already claimed.` };
  }
  return { ok: res.ok, message: data.message };
}

export async function releaseSlugInRegistry(
  env: BrelEnv,
  rawSlug: string,
  workspaceSlug: string,
): Promise<void> {
  const slug = normalizeSlug(rawSlug);
  const stub = getRegistryStub(env);
  if (!slug || !stub) return;
  await stub.fetch(
    new Request(
      `https://registry.internal/registry/${encodeURIComponent(slug)}?workspaceSlug=${encodeURIComponent(
        sanitizeWorkspaceSlug(workspaceSlug),
      )}`,
      { method: 'DELETE', redirect: 'manual' },
    ),
  );
}

export async function bulkRegisterSlugs(
  env: BrelEnv,
  workspaceSlug: string,
  slugs: string[],
  force = false,
): Promise<void> {
  const stub = getRegistryStub(env);
  if (!stub || slugs.length === 0) return;
  await stub.fetch(
    new Request('https://registry.internal/registry/bulk-set', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceSlug: sanitizeWorkspaceSlug(workspaceSlug),
        slugs,
        force,
      }),
      redirect: 'manual',
    }),
  );
}

export async function clearWorkspaceSlugsInRegistry(env: BrelEnv, workspaceSlug: string): Promise<void> {
  const stub = getRegistryStub(env);
  if (!stub) return;
  await stub.fetch(
    new Request('https://registry.internal/registry/clear-workspace', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceSlug: sanitizeWorkspaceSlug(workspaceSlug) }),
      redirect: 'manual',
    }),
  );
}

export async function verifyWorkspaceAgentToken(
  env: BrelEnv,
  rawToken: string,
): Promise<{ workspaceSlug: string; keyId: string; name: string } | null> {
  const tokenMatch = /^lt_([a-z0-9-]+)_([a-z0-9]{16,64})$/.exec(rawToken.trim());
  if (!tokenMatch || !env.WORKSPACES) {
    return null;
  }
  const workspaceSlug = sanitizeWorkspaceSlug(tokenMatch[1]);
  const stub = env.WORKSPACES.get(env.WORKSPACES.idFromName(workspaceSlug));
  const verifyRes = await stub.fetch(
    new Request('https://workspace.internal/agent-keys/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: rawToken.trim() }),
      redirect: 'manual',
    }),
  );
  if (!verifyRes.ok) {
    return null;
  }
  const data = (await verifyRes.json().catch(() => ({}))) as { keyId?: string; name?: string };
  return {
    workspaceSlug,
    keyId: String(data.keyId ?? ''),
    name: String(data.name ?? 'AI Agent'),
  };
}

export async function registerWebhookToken(
  env: BrelEnv,
  token: string,
  workspaceSlug: string,
): Promise<void> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return;
  await stub.fetch(
    new Request(`https://registry.internal/registry/webhook/${encodeURIComponent(token.trim())}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceSlug: sanitizeWorkspaceSlug(workspaceSlug) }),
      redirect: 'manual',
    }),
  );
}

export async function lookupWebhookWorkspace(env: BrelEnv, token: string): Promise<string | null> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return null;
  const res = await stub.fetch(
    new Request(`https://registry.internal/registry/webhook/${encodeURIComponent(token.trim())}`, {
      redirect: 'manual',
    }),
  );
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { workspaceSlug?: string };
  return typeof data.workspaceSlug === 'string' && data.workspaceSlug ? data.workspaceSlug : null;
}

export async function unregisterWebhookToken(
  env: BrelEnv,
  token: string,
  workspaceSlug: string,
): Promise<void> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return;
  await stub.fetch(
    new Request(
      `https://registry.internal/registry/webhook/${encodeURIComponent(token.trim())}?workspaceSlug=${encodeURIComponent(
        sanitizeWorkspaceSlug(workspaceSlug),
      )}`,
      { method: 'DELETE', redirect: 'manual' },
    ),
  );
}

// ─── GLOBAL CUSTOM DOMAIN & PUBLIC REPORT REGISTRY ────────────────────────────
export function normalizeHostname(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    ?.split(':')[0]
    ?.replace(/\.+$/, '') ?? '';
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) {
    return '';
  }
  return cleaned;
}

export function isReservedPlatformHost(
  rawHostname: string,
  appHost = 'getbrel.com',
  shortHost = 'brel.cc',
): boolean {
  const host = normalizeHostname(rawHostname);
  if (!host) return true;
  const normApp = normalizeHostname(appHost) || 'getbrel.com';
  const normShort = normalizeHostname(shortHost) || 'brel.cc';
  if (
    host === normApp ||
    host === `www.${normApp}` ||
    host.endsWith(`.${normApp}`) ||
    host === normShort ||
    host.endsWith(`.${normShort}`) ||
    host === 'getbrel.com' ||
    host === 'www.getbrel.com' ||
    host.endsWith('.getbrel.com') ||
    host === 'brel.cc' ||
    host.endsWith('.brel.cc') ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.workers.dev') ||
    host.endsWith('.ts.net')
  ) {
    return true;
  }
  return false;
}

export async function claimDomainInRegistry(
  env: BrelEnv,
  rawHostname: string,
  workspaceSlug: string,
): Promise<{ ok: boolean; conflict?: boolean; message?: string }> {
  const hostname = normalizeHostname(rawHostname);
  const stub = getRegistryStub(env);
  if (!hostname) return { ok: false, message: 'Invalid domain name.' };
  if (!stub) return { ok: true };
  const res = await stub.fetch(
    new Request(`https://registry.internal/registry/domain/${encodeURIComponent(hostname)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceSlug: sanitizeWorkspaceSlug(workspaceSlug) }),
      redirect: 'manual',
    }),
  );
  const data = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
  if (res.status === 409) {
    return {
      ok: false,
      conflict: true,
      message: data.message || `Domain "${hostname}" is already connected to another account.`,
    };
  }
  return { ok: res.ok, message: data.message };
}

export async function lookupDomainWorkspace(env: BrelEnv, rawHostname: string): Promise<string | null> {
  const hostname = normalizeHostname(rawHostname);
  const stub = getRegistryStub(env);
  if (!hostname || !stub) return null;
  const res = await stub.fetch(
    new Request(`https://registry.internal/registry/domain/${encodeURIComponent(hostname)}`, {
      redirect: 'manual',
    }),
  );
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { workspaceSlug?: string };
  return typeof data.workspaceSlug === 'string' && data.workspaceSlug ? data.workspaceSlug : null;
}

export async function releaseDomainInRegistry(
  env: BrelEnv,
  rawHostname: string,
  workspaceSlug: string,
): Promise<void> {
  const hostname = normalizeHostname(rawHostname);
  const stub = getRegistryStub(env);
  if (!hostname || !stub) return;
  await stub.fetch(
    new Request(
      `https://registry.internal/registry/domain/${encodeURIComponent(hostname)}?workspaceSlug=${encodeURIComponent(
        sanitizeWorkspaceSlug(workspaceSlug),
      )}`,
      { method: 'DELETE', redirect: 'manual' },
    ),
  );
}

export async function registerReportToken(
  env: BrelEnv,
  token: string,
  workspaceSlug: string,
  linkId: string,
): Promise<void> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return;
  await stub.fetch(
    new Request(`https://registry.internal/registry/report/${encodeURIComponent(token.trim())}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceSlug: sanitizeWorkspaceSlug(workspaceSlug),
        linkId,
      }),
      redirect: 'manual',
    }),
  );
}

export async function lookupReportToken(
  env: BrelEnv,
  token: string,
): Promise<{ workspaceSlug: string; linkId: string } | null> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return null;
  const res = await stub.fetch(
    new Request(`https://registry.internal/registry/report/${encodeURIComponent(token.trim())}`, {
      redirect: 'manual',
    }),
  );
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { workspaceSlug?: string; linkId?: string };
  if (typeof data.workspaceSlug === 'string' && data.workspaceSlug) {
    return { workspaceSlug: data.workspaceSlug, linkId: String(data.linkId ?? '') };
  }
  return null;
}

export async function unregisterReportToken(
  env: BrelEnv,
  token: string,
  workspaceSlug: string,
): Promise<void> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return;
  await stub.fetch(
    new Request(
      `https://registry.internal/registry/report/${encodeURIComponent(token.trim())}?workspaceSlug=${encodeURIComponent(
        sanitizeWorkspaceSlug(workspaceSlug),
      )}`,
      { method: 'DELETE', redirect: 'manual' },
    ),
  );
}

export async function registerPartnerPortalToken(
  env: BrelEnv,
  token: string,
  workspaceSlug: string,
  partnerId: string,
): Promise<void> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return;
  await stub.fetch(
    new Request(`https://registry.internal/registry/partner-portal/${encodeURIComponent(token.trim())}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workspaceSlug: sanitizeWorkspaceSlug(workspaceSlug),
        partnerId,
      }),
      redirect: 'manual',
    }),
  );
}

export async function lookupPartnerPortalToken(
  env: BrelEnv,
  token: string,
): Promise<{ workspaceSlug: string; partnerId: string } | null> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return null;
  const res = await stub.fetch(
    new Request(`https://registry.internal/registry/partner-portal/${encodeURIComponent(token.trim())}`, {
      redirect: 'manual',
    }),
  );
  if (!res.ok) return null;
  const data = (await res.json().catch(() => ({}))) as { workspaceSlug?: string; partnerId?: string };
  if (typeof data.workspaceSlug === 'string' && data.workspaceSlug) {
    return { workspaceSlug: data.workspaceSlug, partnerId: String(data.partnerId ?? '') };
  }
  return null;
}

export async function unregisterPartnerPortalToken(
  env: BrelEnv,
  token: string,
  workspaceSlug: string,
): Promise<void> {
  const stub = getRegistryStub(env);
  if (!stub || !token.trim()) return;
  await stub.fetch(
    new Request(
      `https://registry.internal/registry/partner-portal/${encodeURIComponent(token.trim())}?workspaceSlug=${encodeURIComponent(
        sanitizeWorkspaceSlug(workspaceSlug),
      )}`,
      { method: 'DELETE', redirect: 'manual' },
    ),
  );
}
