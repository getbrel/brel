import { startAuthentication } from '@simplewebauthn/browser';
import { useState, type FormEvent } from 'react';
import { Check, Fingerprint, KeyRound, Lock, Mail, ShieldCheck } from 'lucide-react';
import {
  beginPasskeyAuth,
  finishPasskeyAuth,
  loginWithPassword,
  registerWithEmail,
  type AuthMode,
  type OAuthProvidersInfo,
  type SessionUser,
} from '../api.js';

import { BrelMark } from './BrelMark.js';

interface AuthGateProps {
  authMode: AuthMode;
  oauthProviders?: OAuthProvidersInfo;
  sandboxMode?: boolean;
  connectionError?: string | null;
  initialError?: string | null;
  onRetryConnection?: () => Promise<void> | void;
  onSignedIn: (user: SessionUser) => void;
}

export function AuthGate({
  authMode,
  oauthProviders,
  connectionError,
  initialError,
  onRetryConnection,
  onSignedIn,
}: AuthGateProps) {
  const [mode, setMode] = useState<'signin' | 'signup'>(() => {
    try {
      return window.localStorage.getItem('brel_has_account') === '1' ? 'signin' : 'signup';
    } catch {
      return 'signup';
    }
  });
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<'email' | 'passkey' | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy('email');
    try {
      const res =
        mode === 'signup'
          ? await registerWithEmail({ email, password, name: name.trim() || undefined })
          : await loginWithPassword({ email, password });
      onSignedIn(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to authenticate.');
    } finally {
      setBusy(null);
    }
  }

  async function handlePasskeySignIn() {
    setError(null);
    setBusy('passkey');
    try {
      const { challengeId, options } = await beginPasskeyAuth();
      const assertion = await startAuthentication({
        optionsJSON: options as unknown as Parameters<typeof startAuthentication>[0]['optionsJSON'],
      });
      const verified = await finishPasskeyAuth(challengeId, assertion);
      onSignedIn(verified.user);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Passkey sign-in was canceled or unavailable on this device.',
      );
    } finally {
      setBusy(null);
    }
  }

  async function handleRetryConnection() {
    if (!onRetryConnection) return;
    setError(null);
    setRetrying(true);
    try {
      await onRetryConnection();
    } finally {
      setRetrying(false);
    }
  }

  return (
    <div className="landing-shell">
      <header className="landing-nav">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <BrelMark size={28} />
          <strong style={{ fontSize: 16, letterSpacing: '-0.02em' }}>Brel</strong>
        </div>
        <span className="mono" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
          getbrel.com · brel.cc
        </span>
      </header>

      <main className="landing-grid">
        <div>
          <div className="eyebrow">
            <span className="eyebrow-dot" />
            Built for creators &amp; independent stores
          </div>
          <h1 className="landing-headline">Every link, tied to revenue.</h1>
          <p className="landing-sub">
            Share clean short links on <strong className="mono">brel.cc</strong> or your own domain — and see exactly
            how much money each post, email, video, and QR code brings in from Shopify or Stripe.
          </p>

          <div className="surface-card" style={{ display: 'grid', gap: 12 }}>
            <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>
              Revenue attribution at $19/mo — not $90/mo.
            </div>
            <div style={{ display: 'grid', gap: 8, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <Check size={15} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 2 }} />
                <span>
                  <strong>Sales, not just clicks:</strong> Connect Shopify or Stripe and preview live net revenue
                  (taxes and refunds removed) right on the Free plan.
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <Check size={15} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 2 }} />
                <span>
                  <strong>First-party brand domains:</strong> Add one CNAME for <code className="mono">go.yourbrand.com</code> —
                  Brel manages SSL and keeps 90-day tracking intact across Safari &amp; iPhone.
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <Check size={15} style={{ color: 'var(--emerald-ink)', flexShrink: 0, marginTop: 2 }} />
                <span>
                  <strong>Start in 30 seconds:</strong> Create your first <code className="mono">brel.cc</code> link
                  right away — 2-step checks only kick in when you touch store keys, domains, or billing.
                </span>
              </div>
            </div>
          </div>
        </div>

        <div>
          {authMode === 'misconfigured' ? (
            <div className="surface-card" style={{ display: 'grid', gap: 10 }}>
              <span className="status-badge red" style={{ alignSelf: 'flex-start' }}>
                Setup Needed
              </span>
              <p style={{ margin: 0, fontSize: 14, color: 'var(--danger-ink)' }}>
                Sign-in isn&apos;t finished being set up on this site yet. Please contact the site owner.
              </p>
            </div>
          ) : authMode === 'cloudflare-access' ? (
            <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <div>
                <h2 style={{ margin: '0 0 4px', fontSize: 18, fontWeight: 700 }}>Sign in securely</h2>
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                  Protected with 2-step sign-in to keep your store data safe.
                </p>
              </div>
              <button className="btn btn-primary btn-full" type="button" onClick={() => window.location.reload()}>
                <ShieldCheck size={16} />
                Continue to Sign In
              </button>
            </div>
          ) : (
            <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <div>
                <h2 style={{ margin: '0 0 4px', fontSize: 19, fontWeight: 700 }}>
                  {mode === 'signup' ? 'Get started free' : 'Welcome back'}
                </h2>
                <p style={{ margin: 0, fontSize: 13.5, color: 'var(--ink-secondary)' }}>
                  Personal or work email welcome. Takes less than a minute.
                </p>
              </div>

              <div className="segmented" role="tablist" aria-label="Account mode" style={{ width: '100%' }}>
                <button
                  id="auth-tab-signup"
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signup'}
                  className={`seg-btn ${mode === 'signup' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => {
                    setMode('signup');
                    setError(null);
                  }}
                >
                  Create Account
                </button>
                <button
                  id="auth-tab-signin"
                  type="button"
                  role="tab"
                  aria-selected={mode === 'signin'}
                  className={`seg-btn ${mode === 'signin' ? 'active' : ''}`}
                  style={{ flex: 1 }}
                  onClick={() => {
                    setMode('signin');
                    setError(null);
                  }}
                >
                  Sign In
                </button>
              </div>

              {(error || connectionError) && (
                <div
                  role="alert"
                  style={{
                    border: '1px solid var(--danger-ink)',
                    borderRadius: 10,
                    padding: '10px 12px',
                    background: 'rgba(180, 35, 24, 0.06)',
                    display: 'grid',
                    gap: 8,
                    fontSize: 13,
                    color: 'var(--danger-ink)',
                    fontWeight: 500,
                  }}
                >
                  <span>{error || connectionError}</span>
                  {connectionError && !error && onRetryConnection && (
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      style={{ justifySelf: 'start' }}
                      onClick={() => void handleRetryConnection()}
                      disabled={retrying || busy !== null}
                    >
                      {retrying ? 'Checking…' : 'Retry connection'}
                    </button>
                  )}
                </div>
              )}

              <div style={{ display: 'grid', gap: 8 }}>
                {oauthProviders?.google !== false && (
                  <a
                    id="oauth-google-btn"
                    className="btn btn-primary btn-full"
                    href="/api/auth/oauth/google/start"
                    style={{ textDecoration: 'none' }}
                  >
                    <KeyRound size={15} />
                    Continue with Google
                  </a>
                )}
                {oauthProviders?.github !== false && (
                  <a
                    id="oauth-github-btn"
                    className="btn btn-secondary btn-full"
                    href="/api/auth/oauth/github/start"
                    style={{ textDecoration: 'none' }}
                  >
                    <Lock size={15} />
                    Continue with GitHub
                  </a>
                )}
                {mode === 'signin' && (
                  <button
                    id="passkey-login-btn"
                    type="button"
                    className="btn btn-secondary btn-full"
                    disabled={busy !== null}
                    onClick={() => void handlePasskeySignIn()}
                  >
                    <Fingerprint size={16} />
                    {busy === 'passkey' ? 'Waiting for Face ID / Passkey…' : 'Sign in with Face ID / Passkey'}
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12, color: 'var(--ink-muted)' }}>
                <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
                <span>or use email</span>
                <span style={{ flex: 1, height: 1, background: 'var(--line)' }} />
              </div>

              <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 10 }}>
                {mode === 'signup' && (
                  <div className="field-group">
                    <label className="field-label" htmlFor="auth-name">
                      Name
                    </label>
                    <input
                      id="auth-name"
                      className="input"
                      type="text"
                      placeholder="Alex Rivera"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      autoComplete="name"
                    />
                  </div>
                )}

                <div className="field-group">
                  <label className="field-label" htmlFor="auth-email">
                    Email address
                  </label>
                  <input
                    id="auth-email"
                    className="input"
                    type="email"
                    required
                    placeholder="you@domain.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    autoComplete="email"
                  />
                </div>

                <div className="field-group">
                  <label className="field-label" htmlFor="auth-password">
                    Password {mode === 'signup' ? '(min 10 chars)' : ''}
                  </label>
                  <input
                    id="auth-password"
                    className="input"
                    type="password"
                    required
                    minLength={mode === 'signup' ? 10 : 1}
                    placeholder={mode === 'signup' ? 'At least 10 characters' : 'Your password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  />
                </div>

                <button
                  id="auth-submit-btn"
                  className="btn btn-secondary btn-full"
                  type="submit"
                  disabled={busy !== null}
                >
                  <Mail size={15} />
                  {busy === 'email'
                    ? mode === 'signup'
                      ? 'Creating account…'
                      : 'Signing in…'
                    : mode === 'signup'
                      ? 'Create Free Account'
                      : 'Sign In'}
                </button>
              </form>

              <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center', lineHeight: 1.45 }}>
                By continuing, you agree to Brel&apos;s{' '}
                <a href="/terms" style={{ color: 'var(--ink-secondary)', textDecoration: 'underline' }}>
                  Terms of Service
                </a>{' '}
                and{' '}
                <a href="/privacy" style={{ color: 'var(--ink-secondary)', textDecoration: 'underline' }}>
                  Privacy Policy
                </a>
                .
              </p>
            </div>
          )}
        </div>
      </main>

      <footer
        style={{
          marginTop: 28,
          paddingTop: 18,
          borderTop: '1px solid var(--line)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          fontSize: 12.5,
          color: 'var(--ink-muted)',
        }}
      >
        <span>
          Brel · Ontario Business #1001855977 · Free $0 · Pro $19/mo (billed yearly) · Studio $49/mo (billed yearly)
        </span>
        <nav aria-label="Legal and support" style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
          <a href="/terms" style={{ color: 'var(--ink-secondary)', textDecoration: 'none' }}>
            Terms
          </a>
          <a href="/privacy" style={{ color: 'var(--ink-secondary)', textDecoration: 'none' }}>
            Privacy
          </a>
          <a href="mailto:support@getbrel.com" style={{ color: 'var(--ink-secondary)', textDecoration: 'none' }}>
            support@getbrel.com
          </a>
        </nav>
      </footer>
    </div>
  );
}
