import {
  decryptSecret,
  encryptSecret,
  generateRecoveryCodes,
  hashPassword,
  hashRecoveryCode,
  isCurrentSecretVersion,
  randomBase64Url,
  verifyPassword,
  verifyTotpCode,
} from './auth-crypto.js';
import type { ActiveSessionSummary, PasskeySummary, SessionUser } from './types.js';
import { generateRandomSlug, sanitizeWorkspaceSlug, sha256Hex, timingSafeEqualHex } from './utils.js';

const SESSION_TTL_MS = 7 * 86400_000;
const PRE_MFA_TTL_MS = 15 * 60_000;

export function ensureAuthSchema(sql: SqlStorage): void {
  sql.exec(`
    CREATE TABLE IF NOT EXISTS auth_users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL,
      password_hash TEXT,
      workspace_slug TEXT NOT NULL,
      totp_secret_enc TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_last_step INTEGER NOT NULL DEFAULT 0,
      require_mfa_always INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  try {
    sql.exec(`ALTER TABLE auth_users ADD COLUMN require_mfa_always INTEGER NOT NULL DEFAULT 0`);
  } catch {
    // Column already exists on migrated databases.
  }
  sql.exec(`CREATE INDEX IF NOT EXISTS idx_auth_users_email ON auth_users(email)`);

  sql.exec(`
    CREATE TABLE IF NOT EXISTS auth_oauth_accounts (
      provider TEXT NOT NULL,
      provider_sub TEXT NOT NULL,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (provider, provider_sub)
    )
  `);
  sql.exec(`CREATE INDEX IF NOT EXISTS idx_auth_oauth_user ON auth_oauth_accounts(user_id)`);

  sql.exec(`
    CREATE TABLE IF NOT EXISTS auth_passkeys (
      credential_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      public_key_b64u TEXT NOT NULL,
      counter INTEGER NOT NULL DEFAULT 0,
      transports_json TEXT NOT NULL DEFAULT '[]',
      device_type TEXT NOT NULL DEFAULT 'singleDevice',
      backed_up INTEGER NOT NULL DEFAULT 0,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    )
  `);
  sql.exec(`CREATE INDEX IF NOT EXISTS idx_auth_passkeys_user ON auth_passkeys(user_id)`);

  sql.exec(`
    CREATE TABLE IF NOT EXISTS auth_recovery_codes (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      used_at TEXT
    )
  `);
  sql.exec(`CREATE INDEX IF NOT EXISTS idx_auth_recovery_user ON auth_recovery_codes(user_id)`);

  sql.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      user_id TEXT NOT NULL,
      workspace_slug TEXT NOT NULL,
      mfa_verified INTEGER NOT NULL DEFAULT 0,
      amr_json TEXT NOT NULL DEFAULT '[]',
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    )
  `);
  sql.exec(`CREATE INDEX IF NOT EXISTS idx_auth_sessions_user ON auth_sessions(user_id)`);

  sql.exec(`
    CREATE TABLE IF NOT EXISTS auth_challenges (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      user_id TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `);

  sql.exec(`
    CREATE TABLE IF NOT EXISTS auth_rate_limits (
      key TEXT PRIMARY KEY,
      count INTEGER NOT NULL,
      reset_at INTEGER NOT NULL
    )
  `);

  sql.exec(`
    CREATE TABLE IF NOT EXISTS digest_subscriptions (
      workspace_slug TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_sent_week TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )
  `);
}

function parseJsonArray<T>(raw: unknown): T[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function getUserProviders(sql: SqlStorage, userRow: Record<string, SqlStorageValue>): string[] {
  const userId = String(userRow.id);
  const providers: string[] = [];
  if (userRow.password_hash) providers.push('password');
  const rows = sql
    .exec(`SELECT provider FROM auth_oauth_accounts WHERE user_id = ? ORDER BY created_at ASC`, userId)
    .toArray();
  for (const r of rows) {
    const p = String(r.provider);
    if (!providers.includes(p)) providers.push(p);
  }
  return providers;
}

function getUserMfaEnrolled(sql: SqlStorage, userRow: Record<string, SqlStorageValue>): boolean {
  if (Number(userRow.totp_enabled) === 1) return true;
  const pk = sql
    .exec(`SELECT COUNT(*) AS cnt FROM auth_passkeys WHERE user_id = ?`, String(userRow.id))
    .toArray()[0];
  return (Number(pk?.cnt) || 0) > 0;
}

function buildSessionUser(
  sql: SqlStorage,
  userRow: Record<string, SqlStorageValue>,
  sessionRow: {
    workspace_slug: unknown;
    mfa_verified: unknown;
    amr_json: unknown;
    expires_at: unknown;
  },
): SessionUser {
  const mfaEnrolled = getUserMfaEnrolled(sql, userRow);
  const mfaVerified = Number(sessionRow.mfa_verified) === 1;
  const requireMfaAlways = Number(userRow.require_mfa_always) === 1;
  return {
    id: String(userRow.id),
    email: String(userRow.email),
    name: String(userRow.name),
    workspaceSlug: String(sessionRow.workspace_slug || userRow.workspace_slug),
    mfaVerified,
    mfaEnrolled,
    requireMfaAlways,
    amr: parseJsonArray<string>(sessionRow.amr_json),
    providers: getUserProviders(sql, userRow),
    exp: Date.parse(String(sessionRow.expires_at)) || Date.now() + SESSION_TTL_MS,
  };
}

async function createSession(
  sql: SqlStorage,
  params: {
    userId: string;
    workspaceSlug: string;
    mfaVerified: boolean;
    longLived?: boolean;
    amr: string[];
    ip?: string;
    userAgent?: string;
  },
): Promise<{ sessionId: string; sessionToken: string; expiresAt: string }> {
  const sessionId = `ses_${generateRandomSlug(12)}`;
  const sessionToken = `brs_${randomBase64Url(32)}`;
  const tokenHash = await sha256Hex(sessionToken);
  const now = new Date();
  const ttl = params.mfaVerified || params.longLived ? SESSION_TTL_MS : PRE_MFA_TTL_MS;
  const expiresAt = new Date(now.getTime() + ttl).toISOString();
  const nowIso = now.toISOString();

  sql.exec(
    `INSERT INTO auth_sessions (
      id, token_hash, user_id, workspace_slug, mfa_verified, amr_json,
      ip, user_agent, created_at, expires_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    sessionId,
    tokenHash,
    params.userId,
    params.workspaceSlug,
    params.mfaVerified ? 1 : 0,
    JSON.stringify(params.amr),
    (params.ip ?? '').slice(0, 64),
    (params.userAgent ?? '').slice(0, 200),
    nowIso,
    expiresAt,
    nowIso,
  );
  return { sessionId, sessionToken, expiresAt };
}

async function rotateSessionToVerified(
  sql: SqlStorage,
  oldToken: string | undefined,
  userRow: Record<string, SqlStorageValue>,
  amrToAdd: string[],
  ip?: string,
  userAgent?: string,
): Promise<{ user: SessionUser; sessionToken: string; sessionId: string }> {
  let baseAmr: string[] = [];
  let workspaceSlug = String(userRow.workspace_slug);

  if (oldToken) {
    const oldHash = await sha256Hex(oldToken);
    const oldRow = sql
      .exec(`SELECT id, workspace_slug, amr_json FROM auth_sessions WHERE token_hash = ? LIMIT 1`, oldHash)
      .toArray()[0];
    if (oldRow) {
      baseAmr = parseJsonArray<string>(oldRow.amr_json);
      workspaceSlug = String(oldRow.workspace_slug || workspaceSlug);
      sql.exec(`DELETE FROM auth_sessions WHERE id = ?`, String(oldRow.id));
    }
  }

  const nextAmr = Array.from(new Set([...baseAmr, ...amrToAdd]));
  const created = await createSession(sql, {
    userId: String(userRow.id),
    workspaceSlug,
    mfaVerified: true,
    amr: nextAmr,
    ip,
    userAgent,
  });
  const user = buildSessionUser(sql, userRow, {
    workspace_slug: workspaceSlug,
    mfa_verified: 1,
    amr_json: JSON.stringify(nextAmr),
    expires_at: created.expiresAt,
  });
  return { user, sessionToken: created.sessionToken, sessionId: created.sessionId };
}

async function replaceRecoveryCodes(sql: SqlStorage, userId: string): Promise<string[]> {
  sql.exec(`DELETE FROM auth_recovery_codes WHERE user_id = ?`, userId);
  const plainCodes = generateRecoveryCodes(10);
  for (const code of plainCodes) {
    const codeHash = await hashRecoveryCode(code);
    sql.exec(
      `INSERT INTO auth_recovery_codes (id, user_id, code_hash, used_at) VALUES (?, ?, ?, NULL)`,
      `rec_${generateRandomSlug(8)}`,
      userId,
      codeHash,
    );
  }
  return plainCodes;
}

function defaultNameFromEmail(email: string): string {
  const local = email.split('@')[0]?.replace(/[._-]+/g, ' ').trim() || 'User';
  return (local.charAt(0).toUpperCase() + local.slice(1)).slice(0, 60);
}

function formatPasskeyRow(r: Record<string, SqlStorageValue>): PasskeySummary {
  return {
    credentialId: String(r.credential_id),
    name: String(r.name),
    deviceType: String(r.device_type),
    backedUp: Number(r.backed_up) === 1,
    createdAt: String(r.created_at),
    lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
  };
}

export async function handleAuthStoreRequest(
  sql: SqlStorage,
  request: Request,
  encryptionKey: string,
  fallbackEncryptionKeys: string[] = [],
): Promise<Response> {
  ensureAuthSchema(sql);
  const url = new URL(request.url);
  const path = url.pathname;
  const nowIso = new Date().toISOString();

  // Opportunistic cleanup of expired challenges & sessions
  sql.exec(`DELETE FROM auth_challenges WHERE expires_at <= ?`, nowIso);

  if (path === '/auth-store/rate-limit' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      key?: string;
      limit?: number;
      windowMs?: number;
    };
    const key = String(body.key ?? '').slice(0, 160);
    const limit = Math.max(1, Math.min(1000, Number(body.limit) || 10));
    const windowMs = Math.max(1000, Math.min(86400_000, Number(body.windowMs) || 60_000));
    const nowMs = Date.now();

    const row = sql
      .exec(`SELECT count, reset_at FROM auth_rate_limits WHERE key = ? LIMIT 1`, key)
      .toArray()[0];

    let count = 1;
    let resetAt = nowMs + windowMs;
    if (row && Number(row.reset_at) > nowMs) {
      count = Number(row.count) + 1;
      resetAt = Number(row.reset_at);
    }
    sql.exec(
      `INSERT INTO auth_rate_limits (key, count, reset_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at`,
      key,
      count,
      resetAt,
    );
    if (count > limit) {
      return Response.json(
        {
          ok: false,
          code: 'RATE_LIMITED',
          message: 'Too many attempts. Please wait a moment and try again.',
          retryAfterSec: Math.ceil((resetAt - nowMs) / 1000),
        },
        { status: 429 },
      );
    }
    return Response.json({ ok: true, count, remaining: Math.max(0, limit - count) });
  }

  if (path === '/auth-store/register' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
      name?: string;
      ip?: string;
      userAgent?: string;
    };
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return Response.json(
        { ok: false, code: 'INVALID_EMAIL', message: 'Enter a valid email address.' },
        { status: 400 },
      );
    }
    if (password.length < 10 || password.length > 128) {
      return Response.json(
        { ok: false, code: 'WEAK_PASSWORD', message: 'Password must be between 10 and 128 characters.' },
        { status: 400 },
      );
    }

    const existing = sql
      .exec(`SELECT id FROM auth_users WHERE LOWER(email) = LOWER(?) LIMIT 1`, email)
      .toArray()[0];
    if (existing) {
      return Response.json(
        { ok: false, code: 'EMAIL_EXISTS', message: 'An account with that email already exists. Sign in instead.' },
        { status: 409 },
      );
    }

    const hash = await sha256Hex(email);
    const userId = `usr_${generateRandomSlug(10)}`;
    const workspaceSlug = `u-${(await sha256Hex(userId)).slice(0, 16)}`;
    const name =
      typeof body.name === 'string' && body.name.trim().length > 0
        ? body.name.trim().slice(0, 60)
        : defaultNameFromEmail(email);
    const passwordHash = await hashPassword(password);

    sql.exec(
      `INSERT INTO auth_users (
        id, email, email_verified, name, password_hash, workspace_slug,
        totp_enabled, totp_last_step, created_at, updated_at
      ) VALUES (?, ?, 0, ?, ?, ?, 0, 0, ?, ?)`,
      userId,
      email,
      name,
      passwordHash,
      workspaceSlug,
      nowIso,
      nowIso,
    );
    void hash;

    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ?`, userId).toArray()[0]!;
    const session = await createSession(sql, {
      userId,
      workspaceSlug,
      mfaVerified: false,
      longLived: Number(userRow.require_mfa_always) !== 1,
      amr: ['pwd'],
      ip: body.ip,
      userAgent: body.userAgent,
    });
    const user = buildSessionUser(sql, userRow, {
      workspace_slug: workspaceSlug,
      mfa_verified: 0,
      amr_json: JSON.stringify(['pwd']),
      expires_at: session.expiresAt,
    });
    return Response.json({ ok: true, user, sessionToken: session.sessionToken }, { status: 201 });
  }

  if (path === '/auth-store/login' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      password?: string;
      ip?: string;
      userAgent?: string;
    };
    const email = String(body.email ?? '').trim().toLowerCase();
    const password = typeof body.password === 'string' ? body.password : '';
    const userRow = sql
      .exec(`SELECT * FROM auth_users WHERE LOWER(email) = LOWER(?) LIMIT 1`, email)
      .toArray()[0];

    if (!userRow || !userRow.password_hash) {
      return Response.json(
        { ok: false, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' },
        { status: 401 },
      );
    }
    const ok = await verifyPassword(password, String(userRow.password_hash));
    if (!ok) {
      return Response.json(
        { ok: false, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' },
        { status: 401 },
      );
    }

    const workspaceSlug = String(userRow.workspace_slug);
    const session = await createSession(sql, {
      userId: String(userRow.id),
      workspaceSlug,
      mfaVerified: false,
      longLived: Number(userRow.require_mfa_always) !== 1,
      amr: ['pwd'],
      ip: body.ip,
      userAgent: body.userAgent,
    });
    const user = buildSessionUser(sql, userRow, {
      workspace_slug: workspaceSlug,
      mfa_verified: 0,
      amr_json: JSON.stringify(['pwd']),
      expires_at: session.expiresAt,
    });
    return Response.json({ ok: true, user, sessionToken: session.sessionToken });
  }

  if (path === '/auth-store/oauth-upsert' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      provider?: string;
      providerSub?: string;
      email?: string;
      emailVerified?: boolean;
      name?: string;
      ip?: string;
      userAgent?: string;
    };
    const provider = String(body.provider ?? '').toLowerCase();
    const providerSub = String(body.providerSub ?? '').trim();
    const email = String(body.email ?? '').trim().toLowerCase();
    if (!provider || !providerSub || !email) {
      return Response.json({ ok: false, message: 'Missing OAuth identity fields.' }, { status: 400 });
    }
    if (body.emailVerified !== true) {
      return Response.json(
        { ok: false, code: 'EMAIL_NOT_VERIFIED', message: 'Your social provider must confirm a verified email address.' },
        { status: 403 },
      );
    }

    let userRow: Record<string, SqlStorageValue> | undefined;
    const oauthLink = sql
      .exec(
        `SELECT user_id FROM auth_oauth_accounts WHERE provider = ? AND provider_sub = ? LIMIT 1`,
        provider,
        providerSub,
      )
      .toArray()[0];

    if (oauthLink) {
      userRow = sql
        .exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, String(oauthLink.user_id))
        .toArray()[0];
    }

    if (!userRow) {
      const byEmail = sql
        .exec(`SELECT * FROM auth_users WHERE LOWER(email) = LOWER(?) LIMIT 1`, email)
        .toArray()[0];
      if (byEmail) {
        if (Number(byEmail.email_verified) === 0) {
          if (getUserMfaEnrolled(sql, byEmail)) {
            return Response.json(
              {
                ok: false,
                code: 'ACCOUNT_LINK_CONFLICT',
                message:
                  'An unverified account with that email already has MFA enrolled. Sign in with password or contact support.',
              },
              { status: 409 },
            );
          }
          // Pre-registration takeover defense: clear unverified password & existing sessions before linking verified OAuth.
          sql.exec(`DELETE FROM auth_sessions WHERE user_id = ?`, String(byEmail.id));
          sql.exec(
            `UPDATE auth_users SET password_hash = NULL, email_verified = 1, updated_at = ? WHERE id = ?`,
            nowIso,
            String(byEmail.id),
          );
          userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, String(byEmail.id)).toArray()[0]!;
        } else {
          userRow = byEmail;
        }
      } else {
        const userId = `usr_${generateRandomSlug(10)}`;
        const workspaceSlug = `u-${(await sha256Hex(userId)).slice(0, 16)}`;
        const name =
          typeof body.name === 'string' && body.name.trim().length > 0
            ? body.name.trim().slice(0, 60)
            : defaultNameFromEmail(email);
        sql.exec(
          `INSERT INTO auth_users (
            id, email, email_verified, name, password_hash, workspace_slug,
            totp_enabled, totp_last_step, created_at, updated_at
          ) VALUES (?, ?, 1, ?, NULL, ?, 0, 0, ?, ?)`,
          userId,
          email,
          name,
          workspaceSlug,
          nowIso,
          nowIso,
        );
        userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ?`, userId).toArray()[0]!;
      }

      sql.exec(
        `INSERT INTO auth_oauth_accounts (provider, provider_sub, user_id, email, created_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(provider, provider_sub) DO UPDATE SET email = excluded.email`,
        provider,
        providerSub,
        String(userRow.id),
        email,
        nowIso,
      );
    }

    const workspaceSlug = String(userRow.workspace_slug);
    const amr = [`oauth:${provider}`];
    const session = await createSession(sql, {
      userId: String(userRow.id),
      workspaceSlug,
      mfaVerified: false,
      longLived: Number(userRow.require_mfa_always) !== 1,
      amr,
      ip: body.ip,
      userAgent: body.userAgent,
    });
    const user = buildSessionUser(sql, userRow, {
      workspace_slug: workspaceSlug,
      mfa_verified: 0,
      amr_json: JSON.stringify(amr),
      expires_at: session.expiresAt,
    });
    return Response.json({ ok: true, user, sessionToken: session.sessionToken });
  }

  if (path === '/auth-store/sessions/verify' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { token?: string };
    const rawToken = typeof body.token === 'string' ? body.token.trim() : '';
    if (!rawToken) {
      return Response.json({ ok: false, message: 'Token required.' }, { status: 401 });
    }
    const tokenHash = await sha256Hex(rawToken);
    const sess = sql
      .exec(`SELECT * FROM auth_sessions WHERE token_hash = ? LIMIT 1`, tokenHash)
      .toArray()[0];
    if (!sess) {
      return Response.json({ ok: false, message: 'Session not found.' }, { status: 401 });
    }
    if (Date.parse(String(sess.expires_at)) <= Date.now()) {
      sql.exec(`DELETE FROM auth_sessions WHERE id = ?`, String(sess.id));
      return Response.json({ ok: false, message: 'Session expired.' }, { status: 401 });
    }
    const userRow = sql
      .exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, String(sess.user_id))
      .toArray()[0];
    if (!userRow) {
      sql.exec(`DELETE FROM auth_sessions WHERE id = ?`, String(sess.id));
      return Response.json({ ok: false, message: 'User not found.' }, { status: 401 });
    }

    sql.exec(`UPDATE auth_sessions SET last_seen_at = ? WHERE id = ?`, nowIso, String(sess.id));
    const user = buildSessionUser(sql, userRow, {
      workspace_slug: sess.workspace_slug,
      mfa_verified: sess.mfa_verified,
      amr_json: sess.amr_json,
      expires_at: sess.expires_at,
    });
    return Response.json({
      ok: true,
      sessionId: String(sess.id),
      user,
      mfaVerified: user.mfaVerified,
      mfaEnrolled: user.mfaEnrolled,
      amr: user.amr ?? [],
      providers: user.providers ?? [],
    });
  }

  if (path === '/auth-store/sessions/switch-workspace' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      token?: string;
      workspaceSlug?: string;
    };
    const tokenHash = await sha256Hex(String(body.token ?? ''));
    const sess = sql
      .exec(`SELECT * FROM auth_sessions WHERE token_hash = ? LIMIT 1`, tokenHash)
      .toArray()[0];
    if (!sess || Number(sess.mfa_verified) !== 1) {
      return Response.json({ ok: false, message: 'MFA-verified session required.' }, { status: 403 });
    }
    const userRow = sql
      .exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, String(sess.user_id))
      .toArray()[0];
    if (!userRow) return Response.json({ ok: false, message: 'User not found.' }, { status: 401 });

    // Scope workspace switching to user's own workspace namespace so users cannot jump to other tenants.
    const ownPrefix = String(userRow.workspace_slug);
    const requested = sanitizeWorkspaceSlug(body.workspaceSlug);
    const nextWs =
      requested === ownPrefix || requested.startsWith(`${ownPrefix}-`)
        ? requested
        : `${ownPrefix}-${requested}`.slice(0, 48);

    sql.exec(
      `UPDATE auth_sessions SET workspace_slug = ?, last_seen_at = ? WHERE id = ?`,
      nextWs,
      nowIso,
      String(sess.id),
    );
    const user = buildSessionUser(sql, userRow, {
      workspace_slug: nextWs,
      mfa_verified: 1,
      amr_json: sess.amr_json,
      expires_at: sess.expires_at,
    });
    return Response.json({ ok: true, user });
  }

  if (path === '/auth-store/sessions/revoke' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { token?: string };
    if (body.token) {
      const tokenHash = await sha256Hex(String(body.token));
      sql.exec(`DELETE FROM auth_sessions WHERE token_hash = ?`, tokenHash);
    }
    return Response.json({ ok: true });
  }

  if (path === '/auth-store/sessions/revoke-others' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      userId?: string;
      keepSessionId?: string;
    };
    if (!body.userId || !body.keepSessionId) {
      return Response.json({ ok: false, message: 'Missing userId or keepSessionId.' }, { status: 400 });
    }
    sql.exec(
      `DELETE FROM auth_sessions WHERE user_id = ? AND id != ?`,
      body.userId,
      body.keepSessionId,
    );
    return Response.json({ ok: true });
  }

  if (path === '/auth-store/challenges' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      id?: string;
      kind?: string;
      userId?: string;
      payload?: Record<string, unknown>;
      ttlSeconds?: number;
    };
    const id = body.id ? String(body.id) : randomBase64Url(24);
    const kind = String(body.kind ?? 'generic').slice(0, 48);
    const ttlSec = Math.max(30, Math.min(3600, Number(body.ttlSeconds) || 300));
    const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();
    sql.exec(
      `INSERT INTO auth_challenges (id, kind, user_id, payload_json, expires_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET kind = excluded.kind, user_id = excluded.user_id, payload_json = excluded.payload_json, expires_at = excluded.expires_at`,
      id,
      kind,
      String(body.userId ?? ''),
      JSON.stringify(body.payload ?? {}),
      expiresAt,
    );
    return Response.json({ ok: true, id, expiresAt });
  }

  if (path === '/auth-store/challenges/consume' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      id?: string;
      kind?: string;
      userId?: string;
    };
    const id = String(body.id ?? '').trim();
    const kind = String(body.kind ?? '').trim();
    if (!id || !kind) {
      return Response.json({ ok: false, message: 'Challenge id and kind required.' }, { status: 400 });
    }
    const row = sql
      .exec(`SELECT * FROM auth_challenges WHERE id = ? AND kind = ? LIMIT 1`, id, kind)
      .toArray()[0];
    if (!row) {
      return Response.json({ ok: false, code: 'INVALID_CHALLENGE', message: 'Challenge not found or already used.' }, { status: 400 });
    }
    // Single-use atomic delete before checking expiry/user match.
    sql.exec(`DELETE FROM auth_challenges WHERE id = ?`, id);
    if (Date.parse(String(row.expires_at)) <= Date.now()) {
      return Response.json({ ok: false, code: 'EXPIRED_CHALLENGE', message: 'Challenge expired. Please try again.' }, { status: 400 });
    }
    if (body.userId !== undefined && String(row.user_id) !== String(body.userId)) {
      return Response.json({ ok: false, code: 'CHALLENGE_USER_MISMATCH', message: 'Challenge user mismatch.' }, { status: 403 });
    }
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(String(row.payload_json)) as Record<string, unknown>;
    } catch {
      payload = {};
    }
    return Response.json({ ok: true, userId: String(row.user_id), payload });
  }

  if (path === '/auth-store/mfa/status' && request.method === 'GET') {
    const userId = url.searchParams.get('userId') ?? '';
    const sessionId = url.searchParams.get('sessionId') ?? '';
    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, userId).toArray()[0];
    if (!userRow) {
      return Response.json({ ok: false, message: 'User not found.' }, { status: 404 });
    }
    const pkRows = sql
      .exec(`SELECT * FROM auth_passkeys WHERE user_id = ? ORDER BY created_at DESC`, userId)
      .toArray();
    const recRow = sql
      .exec(`SELECT COUNT(*) AS cnt FROM auth_recovery_codes WHERE user_id = ? AND used_at IS NULL`, userId)
      .toArray()[0];
    const sessRows = sql
      .exec(
        `SELECT id, mfa_verified, amr_json, user_agent, ip, created_at, last_seen_at, expires_at
         FROM auth_sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC`,
        userId,
        nowIso,
      )
      .toArray();

    const activeSessions: ActiveSessionSummary[] = sessRows.map((s) => ({
      id: String(s.id),
      current: String(s.id) === sessionId,
      mfaVerified: Number(s.mfa_verified) === 1,
      amr: parseJsonArray<string>(s.amr_json),
      userAgent: String(s.user_agent ?? ''),
      ip: String(s.ip ?? ''),
      createdAt: String(s.created_at),
      lastSeenAt: String(s.last_seen_at),
      expiresAt: String(s.expires_at),
    }));

    return Response.json({
      ok: true,
      totpEnabled: Number(userRow.totp_enabled) === 1,
      passkeys: pkRows.map(formatPasskeyRow),
      recoveryCodesRemaining: Number(recRow?.cnt) || 0,
      mfaEnrolled: Number(userRow.totp_enabled) === 1 || pkRows.length > 0,
      requireMfaAlways: Number(userRow.require_mfa_always) === 1,
      providers: getUserProviders(sql, userRow),
      activeSessions,
    });
  }

  if (path === '/auth-store/mfa/policy' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      userId?: string;
      requireMfaAlways?: boolean;
    };
    const userId = String(body.userId ?? '');
    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, userId).toArray()[0];
    if (!userRow) {
      return Response.json({ ok: false, message: 'User not found.' }, { status: 404 });
    }
    const enable = body.requireMfaAlways === true;
    if (enable && !getUserMfaEnrolled(sql, userRow)) {
      return Response.json(
        {
          ok: false,
          code: 'MFA_NOT_ENROLLED',
          message: 'Set up a passkey or authenticator app before turning on always-on 2-step sign-in.',
        },
        { status: 400 },
      );
    }
    sql.exec(
      `UPDATE auth_users SET require_mfa_always = ?, updated_at = ? WHERE id = ?`,
      enable ? 1 : 0,
      nowIso,
      userId,
    );
    return Response.json({ ok: true, requireMfaAlways: enable });
  }

  if (path === '/auth-store/mfa/totp/enable' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      userId?: string;
      secretBase32?: string;
      step?: number;
      oldToken?: string;
      ip?: string;
      userAgent?: string;
    };
    const userId = String(body.userId ?? '');
    const secretBase32 = String(body.secretBase32 ?? '');
    const step = Number(body.step) || 0;
    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, userId).toArray()[0];
    if (!userRow || !secretBase32) {
      return Response.json({ ok: false, message: 'User or secret missing.' }, { status: 400 });
    }
    const enc = await encryptSecret(secretBase32, encryptionKey, `user:${userId}:totp`);
    sql.exec(
      `UPDATE auth_users SET totp_secret_enc = ?, totp_enabled = 1, totp_last_step = ?, updated_at = ? WHERE id = ?`,
      enc,
      step,
      nowIso,
      userId,
    );
    const recoveryCodes = await replaceRecoveryCodes(sql, userId);
    const refreshed = sql.exec(`SELECT * FROM auth_users WHERE id = ?`, userId).toArray()[0]!;
    const rotated = await rotateSessionToVerified(sql, body.oldToken, refreshed, ['totp'], body.ip, body.userAgent);
    return Response.json({ ok: true, recoveryCodes, user: rotated.user, sessionToken: rotated.sessionToken });
  }

  if (path === '/auth-store/mfa/totp/verify' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      userId?: string;
      code?: string;
      oldToken?: string;
      ip?: string;
      userAgent?: string;
    };
    const userId = String(body.userId ?? '');
    const code = String(body.code ?? '');
    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, userId).toArray()[0];
    if (!userRow || Number(userRow.totp_enabled) !== 1 || !userRow.totp_secret_enc) {
      return Response.json({ ok: false, code: 'TOTP_NOT_ENABLED', message: 'Authenticator app is not enabled.' }, { status: 400 });
    }
    let secretBase32: string;
    const rawEnc = String(userRow.totp_secret_enc);
    const totpContext = `user:${userId}:totp`;
    try {
      secretBase32 = await decryptSecret(rawEnc, encryptionKey, fallbackEncryptionKeys, totpContext);
      if (!isCurrentSecretVersion(rawEnc)) {
        const upgraded = await encryptSecret(secretBase32, encryptionKey, totpContext);
        sql.exec(`UPDATE auth_users SET totp_secret_enc = ?, updated_at = ? WHERE id = ?`, upgraded, nowIso, userId);
      }
    } catch {
      return Response.json({ ok: false, message: 'Could not decrypt authenticator secret.' }, { status: 500 });
    }
    const check = await verifyTotpCode(secretBase32, code, Number(userRow.totp_last_step) || 0);
    if (!check.ok) {
      return Response.json(
        {
          ok: false,
          code: check.replayed ? 'TOTP_REPLAYED' : 'INVALID_TOTP',
          message: check.replayed
            ? 'That code was already used. Wait for the next 30-second code.'
            : 'Invalid 6-digit code. Check your authenticator app clock and try again.',
        },
        { status: 401 },
      );
    }
    sql.exec(
      `UPDATE auth_users SET totp_last_step = ?, updated_at = ? WHERE id = ?`,
      check.step ?? 0,
      nowIso,
      userId,
    );
    const refreshed = sql.exec(`SELECT * FROM auth_users WHERE id = ?`, userId).toArray()[0]!;
    const rotated = await rotateSessionToVerified(sql, body.oldToken, refreshed, ['totp'], body.ip, body.userAgent);
    return Response.json({ ok: true, user: rotated.user, sessionToken: rotated.sessionToken });
  }

  if (path === '/auth-store/mfa/totp/disable' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { userId?: string };
    const userId = String(body.userId ?? '');
    const pkCountRow = sql
      .exec(`SELECT COUNT(*) AS cnt FROM auth_passkeys WHERE user_id = ?`, userId)
      .toArray()[0];
    if ((Number(pkCountRow?.cnt) || 0) === 0) {
      return Response.json(
        {
          ok: false,
          code: 'LAST_MFA_FACTOR',
          message: 'Add a passkey before removing your authenticator app. MFA is required on all accounts.',
        },
        { status: 400 },
      );
    }
    sql.exec(
      `UPDATE auth_users SET totp_secret_enc = NULL, totp_enabled = 0, totp_last_step = 0, updated_at = ? WHERE id = ?`,
      nowIso,
      userId,
    );
    return Response.json({ ok: true });
  }

  if (path === '/auth-store/mfa/recovery/verify' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      userId?: string;
      code?: string;
      oldToken?: string;
      ip?: string;
      userAgent?: string;
    };
    const userId = String(body.userId ?? '');
    const codeHash = await hashRecoveryCode(String(body.code ?? ''));
    const rec = sql
      .exec(
        `SELECT id FROM auth_recovery_codes WHERE user_id = ? AND code_hash = ? AND used_at IS NULL LIMIT 1`,
        userId,
        codeHash,
      )
      .toArray()[0];
    if (!rec) {
      return Response.json(
        { ok: false, code: 'INVALID_RECOVERY_CODE', message: 'Invalid or already-used recovery code.' },
        { status: 401 },
      );
    }
    sql.exec(`UPDATE auth_recovery_codes SET used_at = ? WHERE id = ?`, nowIso, String(rec.id));
    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ?`, userId).toArray()[0]!;
    const rotated = await rotateSessionToVerified(sql, body.oldToken, userRow, ['recovery_code'], body.ip, body.userAgent);
    const rem = sql
      .exec(`SELECT COUNT(*) AS cnt FROM auth_recovery_codes WHERE user_id = ? AND used_at IS NULL`, userId)
      .toArray()[0];
    return Response.json({
      ok: true,
      user: rotated.user,
      sessionToken: rotated.sessionToken,
      recoveryCodesRemaining: Number(rem?.cnt) || 0,
    });
  }

  if (path === '/auth-store/mfa/recovery/regenerate' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { userId?: string };
    const userId = String(body.userId ?? '');
    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, userId).toArray()[0];
    if (!userRow) return Response.json({ ok: false, message: 'User not found.' }, { status: 404 });
    const recoveryCodes = await replaceRecoveryCodes(sql, userId);
    return Response.json({ ok: true, recoveryCodes });
  }

  if (path === '/auth-store/passkeys' && request.method === 'GET') {
    const userId = url.searchParams.get('userId') ?? '';
    const rows = sql
      .exec(`SELECT * FROM auth_passkeys WHERE user_id = ? ORDER BY created_at DESC`, userId)
      .toArray();
    return Response.json({
      ok: true,
      passkeys: rows.map((r) => ({
        ...formatPasskeyRow(r),
        publicKeyB64u: String(r.public_key_b64u),
        counter: Number(r.counter) || 0,
        transports: parseJsonArray<string>(r.transports_json),
      })),
    });
  }

  if (path.startsWith('/auth-store/passkeys/by-credential/') && request.method === 'GET') {
    const credId = decodeURIComponent(path.slice('/auth-store/passkeys/by-credential/'.length));
    const row = sql
      .exec(`SELECT * FROM auth_passkeys WHERE credential_id = ? LIMIT 1`, credId)
      .toArray()[0];
    if (!row) {
      return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Passkey not found.' }, { status: 404 });
    }
    const userRow = sql
      .exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, String(row.user_id))
      .toArray()[0];
    if (!userRow) {
      return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Passkey owner not found.' }, { status: 404 });
    }
    return Response.json({
      ok: true,
      passkey: {
        credentialId: String(row.credential_id),
        userId: String(row.user_id),
        publicKeyB64u: String(row.public_key_b64u),
        counter: Number(row.counter) || 0,
        transports: parseJsonArray<string>(row.transports_json),
        deviceType: String(row.device_type),
        backedUp: Number(row.backed_up) === 1,
        name: String(row.name),
      },
      user: {
        id: String(userRow.id),
        email: String(userRow.email),
        name: String(userRow.name),
        workspaceSlug: String(userRow.workspace_slug),
      },
    });
  }

  if (path === '/auth-store/passkeys' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      userId?: string;
      credentialId?: string;
      publicKeyB64u?: string;
      counter?: number;
      transports?: string[];
      deviceType?: string;
      backedUp?: boolean;
      name?: string;
      oldToken?: string;
      ip?: string;
      userAgent?: string;
    };
    const userId = String(body.userId ?? '');
    const credentialId = String(body.credentialId ?? '').trim();
    const publicKeyB64u = String(body.publicKeyB64u ?? '').trim();
    if (!userId || !credentialId || !publicKeyB64u) {
      return Response.json({ ok: false, message: 'Missing passkey fields.' }, { status: 400 });
    }
    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, userId).toArray()[0];
    if (!userRow) return Response.json({ ok: false, message: 'User not found.' }, { status: 404 });

    sql.exec(
      `INSERT INTO auth_passkeys (
        credential_id, user_id, public_key_b64u, counter, transports_json,
        device_type, backed_up, name, created_at, last_used_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      credentialId,
      userId,
      publicKeyB64u,
      Math.max(0, Number(body.counter) || 0),
      JSON.stringify(Array.isArray(body.transports) ? body.transports : []),
      String(body.deviceType ?? 'multiDevice').slice(0, 32),
      body.backedUp ? 1 : 0,
      String(body.name ?? 'Passkey').trim().slice(0, 60) || 'Passkey',
      nowIso,
      nowIso,
    );

    // Ensure recovery codes exist when enrolling first MFA factor via Passkey
    const remRow = sql
      .exec(`SELECT COUNT(*) AS cnt FROM auth_recovery_codes WHERE user_id = ? AND used_at IS NULL`, userId)
      .toArray()[0];
    const recoveryCodes = (Number(remRow?.cnt) || 0) === 0 ? await replaceRecoveryCodes(sql, userId) : undefined;

    const refreshed = sql.exec(`SELECT * FROM auth_users WHERE id = ?`, userId).toArray()[0]!;
    const rotated = await rotateSessionToVerified(
      sql,
      body.oldToken,
      refreshed,
      ['passkey', 'uv'],
      body.ip,
      body.userAgent,
    );
    return Response.json({
      ok: true,
      user: rotated.user,
      sessionToken: rotated.sessionToken,
      ...(recoveryCodes ? { recoveryCodes } : {}),
    });
  }

  if (path === '/auth-store/passkeys/touch' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      credentialId?: string;
      newCounter?: number;
      oldToken?: string;
      ip?: string;
      userAgent?: string;
    };
    const credId = String(body.credentialId ?? '');
    const row = sql
      .exec(`SELECT * FROM auth_passkeys WHERE credential_id = ? LIMIT 1`, credId)
      .toArray()[0];
    if (!row) return Response.json({ ok: false, message: 'Passkey not found.' }, { status: 404 });
    sql.exec(
      `UPDATE auth_passkeys SET counter = ?, last_used_at = ? WHERE credential_id = ?`,
      Math.max(Number(row.counter) || 0, Number(body.newCounter) || 0),
      nowIso,
      credId,
    );
    const userRow = sql
      .exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, String(row.user_id))
      .toArray()[0]!;
    const rotated = await rotateSessionToVerified(
      sql,
      body.oldToken,
      userRow,
      ['passkey', 'uv'],
      body.ip,
      body.userAgent,
    );
    return Response.json({ ok: true, user: rotated.user, sessionToken: rotated.sessionToken });
  }

  if (path.startsWith('/auth-store/passkeys/') && request.method === 'DELETE') {
    const credId = decodeURIComponent(path.slice('/auth-store/passkeys/'.length));
    const userId = url.searchParams.get('userId') ?? '';
    const userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, userId).toArray()[0];
    if (!userRow) return Response.json({ ok: false, message: 'User not found.' }, { status: 404 });
    const countRow = sql
      .exec(`SELECT COUNT(*) AS cnt FROM auth_passkeys WHERE user_id = ?`, userId)
      .toArray()[0];
    const pkCount = Number(countRow?.cnt) || 0;
    if (Number(userRow.totp_enabled) !== 1 && pkCount <= 1) {
      return Response.json(
        {
          ok: false,
          code: 'LAST_MFA_FACTOR',
          message: 'Enable an authenticator app or add another passkey before removing this passkey.',
        },
        { status: 400 },
      );
    }
    sql.exec(`DELETE FROM auth_passkeys WHERE credential_id = ? AND user_id = ?`, credId, userId);
    return Response.json({ ok: true });
  }

  if (path === '/auth-store/email-otp/issue' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      name?: string;
      codeHash?: string;
      ttlSeconds?: number;
    };
    const email = String(body.email ?? '').trim().toLowerCase();
    const codeHash = String(body.codeHash ?? '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !/^[0-9a-f]{64}$/i.test(codeHash)) {
      return Response.json(
        { ok: false, code: 'INVALID_OTP_REQUEST', message: 'Enter a valid email address.' },
        { status: 400 },
      );
    }
    const ttlSec = Math.max(60, Math.min(900, Number(body.ttlSeconds) || 600));
    const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();
    const challengeId = `email-otp:${await sha256Hex(email)}`;
    const name = typeof body.name === 'string' && body.name.trim().length > 0 ? body.name.trim().slice(0, 60) : '';
    sql.exec(
      `INSERT INTO auth_challenges (id, kind, user_id, payload_json, expires_at) VALUES (?, 'email_otp', '', ?, ?)
       ON CONFLICT(id) DO UPDATE SET kind = 'email_otp', user_id = '', payload_json = excluded.payload_json, expires_at = excluded.expires_at`,
      challengeId,
      JSON.stringify({ email, name, codeHash: codeHash.toLowerCase(), attempts: 0 }),
      expiresAt,
    );
    return Response.json({ ok: true, expiresAt });
  }

  if (path === '/auth-store/email-otp/verify' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      email?: string;
      codeHash?: string;
      ip?: string;
      userAgent?: string;
    };
    const email = String(body.email ?? '').trim().toLowerCase();
    const codeHash = String(body.codeHash ?? '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || !/^[0-9a-f]{64}$/.test(codeHash)) {
      return Response.json(
        { ok: false, code: 'INVALID_OR_EXPIRED_CODE', message: 'That code is invalid or expired. Request a new code.' },
        { status: 400 },
      );
    }
    const challengeId = `email-otp:${await sha256Hex(email)}`;
    const row = sql
      .exec(`SELECT * FROM auth_challenges WHERE id = ? AND kind = 'email_otp' LIMIT 1`, challengeId)
      .toArray()[0];
    if (!row) {
      return Response.json(
        { ok: false, code: 'INVALID_OR_EXPIRED_CODE', message: 'That code is invalid or expired. Request a new code.' },
        { status: 400 },
      );
    }
    if (Date.parse(String(row.expires_at)) <= Date.now()) {
      sql.exec(`DELETE FROM auth_challenges WHERE id = ?`, challengeId);
      return Response.json(
        { ok: false, code: 'INVALID_OR_EXPIRED_CODE', message: 'That code expired. Request a new code.' },
        { status: 400 },
      );
    }
    let payload: { email?: string; name?: string; codeHash?: string; attempts?: number } = {};
    try {
      payload = JSON.parse(String(row.payload_json)) as typeof payload;
    } catch {
      payload = {};
    }
    const storedHash = String(payload.codeHash ?? '').toLowerCase();
    const attempts = Number(payload.attempts ?? 0);
    if (!storedHash || !timingSafeEqualHex(storedHash, codeHash)) {
      const nextAttempts = attempts + 1;
      if (nextAttempts >= 5) {
        sql.exec(`DELETE FROM auth_challenges WHERE id = ?`, challengeId);
        return Response.json(
          { ok: false, code: 'TOO_MANY_CODE_ATTEMPTS', message: 'Too many incorrect codes. Please request a new one.' },
          { status: 429 },
        );
      }
      sql.exec(
        `UPDATE auth_challenges SET payload_json = ? WHERE id = ?`,
        JSON.stringify({ ...payload, attempts: nextAttempts }),
        challengeId,
      );
      return Response.json(
        { ok: false, code: 'INVALID_OR_EXPIRED_CODE', message: 'Incorrect code. Please check your email and try again.' },
        { status: 400 },
      );
    }

    // Single-use delete before creating or verifying account.
    sql.exec(`DELETE FROM auth_challenges WHERE id = ?`, challengeId);

    const byEmail = sql
      .exec(`SELECT * FROM auth_users WHERE LOWER(email) = LOWER(?) LIMIT 1`, email)
      .toArray()[0];
    let userRow: Record<string, SqlStorageValue>;
    let created = false;
    if (byEmail) {
      if (Number(byEmail.email_verified) === 0) {
        if (getUserMfaEnrolled(sql, byEmail)) {
          return Response.json(
            {
              ok: false,
              code: 'UNVERIFIED_MFA_CONFLICT',
              message:
                'An unverified account with that email already has MFA enrolled. Sign in with password or contact support.',
            },
            { status: 409 },
          );
        }
        sql.exec(`DELETE FROM auth_sessions WHERE user_id = ?`, String(byEmail.id));
        sql.exec(
          `UPDATE auth_users SET password_hash = NULL, email_verified = 1, updated_at = ? WHERE id = ?`,
          nowIso,
          String(byEmail.id),
        );
        userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, String(byEmail.id)).toArray()[0]!;
      } else {
        userRow = byEmail;
      }
    } else {
      created = true;
      const userId = `usr_${generateRandomSlug(10)}`;
      const workspaceSlug = `u-${(await sha256Hex(userId)).slice(0, 16)}`;
      const displayName =
        typeof payload.name === 'string' && payload.name.trim().length > 0
          ? payload.name.trim().slice(0, 60)
          : defaultNameFromEmail(email);
      sql.exec(
        `INSERT INTO auth_users (
          id, email, email_verified, name, password_hash, workspace_slug,
          totp_enabled, totp_last_step, created_at, updated_at
        ) VALUES (?, ?, 1, ?, NULL, ?, 0, 0, ?, ?)`,
        userId,
        email,
        displayName,
        workspaceSlug,
        nowIso,
        nowIso,
      );
      userRow = sql.exec(`SELECT * FROM auth_users WHERE id = ? LIMIT 1`, userId).toArray()[0]!;
    }

    const workspaceSlug = String(userRow.workspace_slug);
    const session = await createSession(sql, {
      userId: String(userRow.id),
      workspaceSlug,
      mfaVerified: false,
      longLived: Number(userRow.require_mfa_always) !== 1,
      amr: ['email_otp'],
      ip: body.ip,
      userAgent: body.userAgent,
    });
    const user = buildSessionUser(sql, userRow, {
      workspace_slug: workspaceSlug,
      mfa_verified: 0,
      amr_json: JSON.stringify(['email_otp']),
      expires_at: session.expiresAt,
    });
    return Response.json({ ok: true, user, sessionToken: session.sessionToken, created });
  }

  if (path === '/auth-store/digest/sync' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as {
      workspaceSlug?: string;
      email?: string;
      enabled?: boolean;
    };
    const workspaceSlug = String(body.workspaceSlug ?? '').trim().slice(0, 64);
    const email = String(body.email ?? '').trim().toLowerCase().slice(0, 254);
    const enabled = body.enabled ? 1 : 0;
    if (!workspaceSlug || !/^[a-z0-9-]+$/i.test(workspaceSlug)) {
      return Response.json({ ok: false, message: 'Invalid workspace.' }, { status: 400 });
    }
    if (enabled === 1 && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      return Response.json({ ok: false, message: 'Enter a valid email address.' }, { status: 400 });
    }
    const nowIso = new Date().toISOString();
    sql.exec(
      `INSERT INTO digest_subscriptions (workspace_slug, email, enabled, last_sent_week, updated_at)
       VALUES (?, ?, ?, '', ?)
       ON CONFLICT(workspace_slug) DO UPDATE SET email = excluded.email, enabled = excluded.enabled, updated_at = excluded.updated_at`,
      workspaceSlug,
      email,
      enabled,
      nowIso,
    );
    return Response.json({ ok: true });
  }

  if (path === '/auth-store/digest/due' && request.method === 'GET') {
    const week = String(url.searchParams.get('week') ?? '').trim().slice(0, 16);
    if (!week) {
      return Response.json({ ok: false, message: 'Week required.' }, { status: 400 });
    }
    const rows = sql
      .exec(
        `SELECT workspace_slug, email, last_sent_week
         FROM digest_subscriptions
         WHERE enabled = 1 AND last_sent_week != ? AND email != ''
         ORDER BY updated_at ASC
         LIMIT 100`,
        week,
      )
      .toArray();
    return Response.json({
      ok: true,
      subscriptions: rows.map((r) => ({
        workspaceSlug: String(r.workspace_slug),
        email: String(r.email),
        lastSentWeek: String(r.last_sent_week ?? ''),
      })),
    });
  }

  if (path === '/auth-store/digest/mark-sent' && request.method === 'POST') {
    const body = (await request.json().catch(() => ({}))) as { workspaceSlug?: string; week?: string };
    const workspaceSlug = String(body.workspaceSlug ?? '').trim().slice(0, 64);
    const week = String(body.week ?? '').trim().slice(0, 16);
    if (!workspaceSlug || !week) {
      return Response.json({ ok: false, message: 'workspaceSlug and week required.' }, { status: 400 });
    }
    sql.exec(
      `UPDATE digest_subscriptions SET last_sent_week = ?, updated_at = ? WHERE workspace_slug = ?`,
      week,
      new Date().toISOString(),
      workspaceSlug,
    );
    return Response.json({ ok: true });
  }

  return Response.json({ ok: false, code: 'NOT_FOUND', message: 'Auth store route not found.' }, { status: 404 });
}
