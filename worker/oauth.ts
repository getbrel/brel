import { base64UrlToBytes } from './auth-crypto.js';
import { isProductionEnv } from './cf-access.js';
import type { OAuthProvidersInfo } from './types.js';
import type { BrelEnv } from './workspace-do.js';

export type OAuthProvider = 'google' | 'github';

export interface VerifiedOAuthIdentity {
  provider: OAuthProvider;
  providerSub: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

function getSandboxBase(env: BrelEnv): string {
  if (isProductionEnv(env)) return '';
  const raw = typeof env.OAUTH_SANDBOX_BASE === 'string' ? env.OAUTH_SANDBOX_BASE.trim() : '';
  return raw.replace(/\/+$/, '');
}

function getSandboxPublicBase(env: BrelEnv): string {
  if (isProductionEnv(env)) return '';
  const pub = typeof env.OAUTH_SANDBOX_PUBLIC_BASE === 'string' ? env.OAUTH_SANDBOX_PUBLIC_BASE.trim() : '';
  return (pub || getSandboxBase(env)).replace(/\/+$/, '');
}

export function isSandboxOAuthProvider(provider: OAuthProvider, env: BrelEnv): boolean {
  if (isProductionEnv(env)) return false;
  const sandbox = getSandboxBase(env);
  if (!sandbox) return false;
  if (provider === 'google') {
    const realId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
    const realSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
    return !realId || !realSecret || realId.startsWith('sandbox_');
  }
  const realId = env.GITHUB_CLIENT_ID?.trim() ?? '';
  const realSecret = env.GITHUB_CLIENT_SECRET?.trim() ?? '';
  return !realId || !realSecret || realId.startsWith('sandbox_');
}

export function getOAuthProvidersInfo(env: BrelEnv): OAuthProvidersInfo {
  const sandbox = Boolean(getSandboxBase(env));
  const googleReal = Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
  const githubReal = Boolean(env.GITHUB_CLIENT_ID?.trim() && env.GITHUB_CLIENT_SECRET?.trim());
  return {
    google: googleReal || sandbox,
    github: githubReal || sandbox,
    sandbox: sandbox && (isSandboxOAuthProvider('google', env) || isSandboxOAuthProvider('github', env)),
  };
}

function getClientCreds(provider: OAuthProvider, env: BrelEnv): { clientId: string; clientSecret: string } {
  const useSandbox = isSandboxOAuthProvider(provider, env);
  if (provider === 'google') {
    return {
      clientId: env.GOOGLE_CLIENT_ID?.trim() || (useSandbox ? 'sandbox_google_client' : ''),
      clientSecret: env.GOOGLE_CLIENT_SECRET?.trim() || (useSandbox ? 'sandbox_google_secret' : ''),
    };
  }
  return {
    clientId: env.GITHUB_CLIENT_ID?.trim() || (useSandbox ? 'sandbox_github_client' : ''),
    clientSecret: env.GITHUB_CLIENT_SECRET?.trim() || (useSandbox ? 'sandbox_github_secret' : ''),
  };
}

export function buildOAuthAuthorizeUrl(
  provider: OAuthProvider,
  env: BrelEnv,
  params: {
    redirectUri: string;
    state: string;
    codeChallenge: string;
    nonce: string;
  },
): string {
  const { clientId } = getClientCreds(provider, env);
  if (!clientId) {
    throw new Error(`${provider} OAuth is not configured.`);
  }
  const useSandbox = isSandboxOAuthProvider(provider, env);
  const sandboxPub = getSandboxPublicBase(env);

  if (provider === 'google') {
    const base = useSandbox ? `${sandboxPub}/google/authorize` : 'https://accounts.google.com/o/oauth2/v2/auth';
    const qs = new URLSearchParams({
      client_id: clientId,
      redirect_uri: params.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: params.state,
      nonce: params.nonce,
      code_challenge: params.codeChallenge,
      code_challenge_method: 'S256',
      prompt: 'select_account',
    });
    return `${base}?${qs.toString()}`;
  }

  const base = useSandbox ? `${sandboxPub}/github/authorize` : 'https://github.com/login/oauth/authorize';
  const qs = new URLSearchParams({
    client_id: clientId,
    redirect_uri: params.redirectUri,
    response_type: 'code',
    scope: 'read:user user:email',
    state: params.state,
    code_challenge: params.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `${base}?${qs.toString()}`;
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = new TextDecoder().decode(base64UrlToBytes(parts[1]!));
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export async function exchangeOAuthCode(
  provider: OAuthProvider,
  env: BrelEnv,
  params: {
    code: string;
    redirectUri: string;
    codeVerifier: string;
    expectedNonce: string;
  },
): Promise<VerifiedOAuthIdentity> {
  const { clientId, clientSecret } = getClientCreds(provider, env);
  if (!clientId || !clientSecret) {
    throw new Error(`${provider} OAuth credentials are missing.`);
  }
  const useSandbox = isSandboxOAuthProvider(provider, env);
  const sandboxApi = getSandboxBase(env);

  if (provider === 'google') {
    const tokenUrl = useSandbox ? `${sandboxApi}/google/token` : 'https://oauth2.googleapis.com/token';
    const userinfoUrl = useSandbox
      ? `${sandboxApi}/google/userinfo`
      : 'https://openidconnect.googleapis.com/v1/userinfo';

    const tokenRes = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        redirect_uri: params.redirectUri,
        client_id: clientId,
        client_secret: clientSecret,
        code_verifier: params.codeVerifier,
      }).toString(),
    });
    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      id_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!tokenRes.ok || !tokenJson.access_token) {
      throw new Error(tokenJson.error_description || tokenJson.error || 'Google token exchange failed.');
    }

    if (tokenJson.id_token) {
      const claims = decodeJwtPayload(tokenJson.id_token);
      if (claims?.nonce !== undefined && String(claims.nonce) !== params.expectedNonce) {
        throw new Error('OIDC nonce mismatch.');
      }
    }

    const userRes = await fetch(userinfoUrl, {
      headers: { Authorization: `Bearer ${tokenJson.access_token}`, Accept: 'application/json' },
    });
    const info = (await userRes.json().catch(() => ({}))) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };
    if (!userRes.ok || !info.sub || !info.email) {
      throw new Error('Could not read Google account profile.');
    }
    if (info.email_verified !== true) {
      throw new Error('Google email address is not verified.');
    }
    return {
      provider: 'google',
      providerSub: String(info.sub),
      email: String(info.email).trim().toLowerCase(),
      emailVerified: true,
      name: String(info.name || info.email.split('@')[0] || 'User').trim().slice(0, 60),
    };
  }

  // GitHub OAuth 2.0 + PKCE S256
  const tokenUrl = useSandbox ? `${sandboxApi}/github/token` : 'https://github.com/login/oauth/access_token';
  const userUrl = useSandbox ? `${sandboxApi}/github/user` : 'https://api.github.com/user';
  const emailsUrl = useSandbox ? `${sandboxApi}/github/user/emails` : 'https://api.github.com/user/emails';

  const tokenRes = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({
      code: params.code,
      redirect_uri: params.redirectUri,
      client_id: clientId,
      client_secret: clientSecret,
      code_verifier: params.codeVerifier,
    }).toString(),
  });
  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(tokenJson.error_description || tokenJson.error || 'GitHub token exchange failed.');
  }

  const ghHeaders = {
    Authorization: `Bearer ${tokenJson.access_token}`,
    Accept: 'application/json',
    'User-Agent': 'Brel/1.0',
  };
  const [userRes, emailsRes] = await Promise.all([
    fetch(userUrl, { headers: ghHeaders }),
    fetch(emailsUrl, { headers: ghHeaders }),
  ]);

  const profile = (await userRes.json().catch(() => ({}))) as {
    id?: string | number;
    name?: string;
    login?: string;
  };
  if (!userRes.ok || profile.id === undefined) {
    throw new Error('Could not read GitHub account profile.');
  }

  const emails = (await emailsRes.json().catch(() => [])) as Array<{
    email?: string;
    primary?: boolean;
    verified?: boolean;
  }>;
  if (!emailsRes.ok || !Array.isArray(emails)) {
    throw new Error('Could not read GitHub verified emails.');
  }
  const primaryVerified = emails.find((e) => e.primary && e.verified && e.email);
  const anyVerified = emails.find((e) => e.verified && e.email);
  const chosen = primaryVerified ?? anyVerified;
  if (!chosen?.email) {
    throw new Error('GitHub account has no verified email address.');
  }

  return {
    provider: 'github',
    providerSub: String(profile.id),
    email: chosen.email.trim().toLowerCase(),
    emailVerified: true,
    name: String(profile.name || profile.login || chosen.email.split('@')[0] || 'User').trim().slice(0, 60),
  };
}
