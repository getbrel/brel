import { startAuthentication } from '@simplewebauthn/browser';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Fingerprint, Lock, ShieldCheck } from 'lucide-react';
import { renderSVG } from 'uqr';
import {
  beginPasskeyAuth,
  finishPasskeyAuth,
  loginWithPassword,
  registerWithEmail,
  requestEmailSignInCode,
  verifyEmailSignInCode,
  type AuthMode,
  type OAuthProvidersInfo,
  type SessionUser,
} from '../api.js';
import { BrelWordmark } from './BrelMark.js';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        },
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

interface AuthGateProps {
  authMode: AuthMode;
  oauthProviders?: OAuthProvidersInfo;
  turnstileSiteKey?: string;
  emailCodeEnabled?: boolean;
  sandboxMode?: boolean;
  connectionError?: string | null;
  initialError?: string | null;
  onRetryConnection?: () => Promise<void> | void;
  onSignedIn: (user: SessionUser) => void;
}

type ChannelKey = 'instagram' | 'tiktok' | 'email' | 'qr';
type RoleKey = 'shopify' | 'creators';

const CHANNELS: Record<
  ChannelKey,
  {
    label: string;
    link: string;
    source: string;
    follow: string;
    followSub: string;
    net: string;
    payout: string;
    outcome: string;
  }
> = {
  instagram: {
    label: 'Instagram Reel',
    link: 'brel.cc/spring',
    source: 'Added to an Instagram Reel sticker on mobile.',
    follow: 'Still counted 2 days later',
    followSub: 'Shopper leaves Instagram on Monday and orders on Wednesday. The sale still counts.',
    net: '$100.00 net',
    payout: 'Shopify order · $108.91 total, $8.91 tax removed.',
    outcome: 'No spreadsheets needed',
  },
  tiktok: {
    label: 'Creator Bio',
    link: 'go.yourstore.com/bio',
    source: 'Placed inside a creator TikTok profile bio.',
    follow: 'Phone to laptop matched',
    followSub: 'Follower clicks on their phone and pays on their desktop later that week.',
    net: '$79.00 net',
    payout: 'Stripe sale · $85.32 total, $6.32 tax removed.',
    outcome: 'Every creator sale counted',
  },
  email: {
    label: 'Email Launch',
    link: 'brel.cc/drop',
    source: 'Shared in a launch newsletter to subscribers.',
    follow: 'Repeat renewals tracked',
    followSub: 'Follows ongoing payments and adjusts automatically if someone refunds.',
    net: '$240.00 net',
    payout: 'Stripe annual plan · Tax removed automatically.',
    outcome: 'Real profit per campaign',
  },
  qr: {
    label: 'Box Insert QR',
    link: 'brel.cc/reorder',
    source: 'Printed on a small card inside every shipped box.',
    follow: 'Scans and codes united',
    followSub: 'Combines package scans and promo codes into one simple order total.',
    net: '$64.00 net',
    payout: 'Shopify repeat order · Counted once payment clears.',
    outcome: 'Works offline and online',
  },
};

const STORIES: Record<
  RoleKey,
  Array<{ badge: string; title: string; rows: Array<[string, string, boolean]>; body: string }>
> = {
  shopify: [
    {
      badge: 'Sample view',
      title: 'Stop guessing which creator deserves a renewal',
      rows: [
        ['brel.cc/creatorA · 840 clicks', '$0 sales', false],
        ['brel.cc/creatorB · 290 clicks', '$1,420 net', true],
      ],
      body: 'High clicks do not pay for retainers. See verified order dollars beside every partner link before renewing next month.',
    },
    {
      badge: 'Sample math',
      title: 'Stop arguing with conflicting ad dashboards',
      rows: [
        ['Order total', '$108.91', false],
        ['Sales tax removed', '$8.91', false],
        ['Refunds adjusted', '$0.00', false],
        ['Verified net', '$100.00', true],
      ],
      body: 'Sales come straight from paid Shopify orders or Stripe charges, so taxes and refunds never inflate your numbers.',
    },
    {
      badge: 'Sample report',
      title: 'Send partners a live link instead of spreadsheets',
      rows: [
        ['getbrel.com/stats/spring', 'Live', false],
        ['Access', 'Read only page', false],
        ['Manual work', 'Zero spreadsheets', true],
      ],
      body: 'Give every brand partner one calm page with shared numbers so monthly payouts stay clear and dispute free.',
    },
  ],
  creators: [
    {
      badge: 'Sample view',
      title: 'Prove your post actually moved product',
      rows: [
        ['brel.cc/reel', '620 clicks', false],
        ['Verified orders', '19 paid', true],
      ],
      body: 'Views fade in a week. Walk into every brand renewal with real paid orders tied to your exact post.',
    },
    {
      badge: 'Sample flow',
      title: 'Still count sales when followers buy on a laptop later',
      rows: [
        ['Monday · Tap in TikTok bio', 'Phone', false],
        ['Thursday · Order on desktop', 'Laptop', false],
        ['Result', 'Matched to your link', true],
      ],
      body: 'Followers rarely buy inside the social app. Your link stays matched for 90 days by default (up to 1 year in settings), and repeat orders count for life.',
    },
    {
      badge: 'Sample link',
      title: 'Share one clean link you can trust',
      rows: [
        ['brel.cc/favorites', 'Short and clean', false],
        ['Bio and Story ready', 'Yes', false],
        ['Printable QR', 'Included', true],
      ],
      body: 'Drop one tidy link in your bio, Stories, or newsletter and share a live sales page with sponsors anytime.',
    },
  ],
};

export function AuthGate({
  authMode,
  oauthProviders,
  turnstileSiteKey,
  emailCodeEnabled,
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
  const [emailMethod, setEmailMethod] = useState<'code' | 'password'>(emailCodeEnabled ? 'code' : 'password');
  const [otpStep, setOtpStep] = useState<'request' | 'verify'>('request');
  const [otpCode, setOtpCode] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [busy, setBusy] = useState<'email' | 'passkey' | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);

  const [channel, setChannel] = useState<ChannelKey>('instagram');
  const [role, setRole] = useState<RoleKey>('shopify');
  const [billingCycle, setBillingCycle] = useState<'yearly' | 'monthly'>('yearly');

  const [destInput, setDestInput] = useState('yourstore.com/products/serum');
  const [selectedDomain, setSelectedDomain] = useState<'brel.cc' | 'go.yourstore.com'>('brel.cc');
  const [shortName, setShortName] = useState('spring');
  const [copyStatus, setCopyStatus] = useState('');

  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    const key = turnstileSiteKey?.trim();
    if (!key || authMode !== 'app-auth') return;
    let cancelled = false;

    const mount = () => {
      if (cancelled || !turnstileRef.current || !window.turnstile || widgetIdRef.current) return;
      widgetIdRef.current = window.turnstile.render(turnstileRef.current, {
        sitekey: key,
        theme: 'light',
        callback: (token: string) => setTurnstileToken(token),
        'expired-callback': () => setTurnstileToken(''),
        'error-callback': () => setTurnstileToken(''),
      });
    };

    if (window.turnstile) {
      mount();
    } else {
      const existing = document.querySelector<HTMLScriptElement>('script[data-brel-turnstile="1"]');
      if (existing) {
        existing.addEventListener('load', mount);
      } else {
        const s = document.createElement('script');
        s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        s.async = true;
        s.defer = true;
        s.dataset.brelTurnstile = '1';
        s.addEventListener('load', mount);
        document.head.appendChild(s);
      }
    }

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {}
        widgetIdRef.current = null;
      }
    };
  }, [turnstileSiteKey, authMode]);

  function resetTurnstile() {
    setTurnstileToken('');
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {}
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const usingCode = Boolean(emailCodeEnabled && emailMethod === 'code');

    if (usingCode && otpStep === 'verify') {
      const cleanCode = otpCode.replace(/\s+/g, '');
      if (!/^\d{6}$/.test(cleanCode)) {
        setError('Enter the 6 digit code from your email.');
        return;
      }
      setBusy('email');
      try {
        const res = await verifyEmailSignInCode({ email, code: cleanCode });
        onSignedIn(res.user);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'That code is invalid or expired.');
      } finally {
        setBusy(null);
      }
      return;
    }

    if (turnstileSiteKey?.trim() && !turnstileToken) {
      setError('Please complete the quick security check below.');
      return;
    }
    setBusy('email');
    try {
      if (usingCode) {
        await requestEmailSignInCode({
          email,
          name: mode === 'signup' ? name.trim() || undefined : undefined,
          turnstileToken: turnstileToken || undefined,
        });
        resetTurnstile();
        setOtpCode('');
        setOtpStep('verify');
        return;
      }
      const res =
        mode === 'signup'
          ? await registerWithEmail({
              email,
              password,
              name: name.trim() || undefined,
              turnstileToken: turnstileToken || undefined,
            })
          : await loginWithPassword({
              email,
              password,
              turnstileToken: turnstileToken || undefined,
            });
      onSignedIn(res.user);
    } catch (err) {
      resetTurnstile();
      setError(err instanceof Error ? err.message : 'Unable to sign in right now.');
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
          : 'Passkey sign in was canceled or unavailable on this device.',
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

  const activeChannel = CHANNELS[channel];
  const cleanShortName = shortName.toLowerCase().replace(/[^a-z0-9]/g, '') || 'spring';
  const cleanDest = (destInput.trim() || 'yourstore.com/products/serum').replace(/^https?:\/\//i, '');
  const previewShort = `${selectedDomain}/${cleanShortName}`;

  const qrSvg = useMemo(() => {
    try {
      return renderSVG(`https://${previewShort}`, {
        border: 1,
        blackColor: '#171614',
        whiteColor: '#FFFFFF',
      });
    } catch {
      return '';
    }
  }, [previewShort]);

  async function handleCopyPreview() {
    try {
      await navigator.clipboard.writeText(`https://${previewShort}`);
      setCopyStatus('Copied sample link');
    } catch {
      setCopyStatus('Sample link ready to copy');
    }
  }

  return (
    <div className="brel-landing">
      <header className="brel-landing-container brel-landing-nav">
        <a href="#top" aria-label="brel home" style={{ textDecoration: 'none', display: 'inline-flex' }}>
          <BrelWordmark height={24} />
        </a>
        <nav className="brel-landing-navlinks" aria-label="Site navigation">
          <a className="brel-hide-mobile" href="#stories">Who it helps</a>
          <a className="brel-hide-mobile" href="#try">Try a link</a>
          <a className="brel-hide-mobile" href="#pricing">Pricing</a>
          <span className="mono" style={{ fontSize: 12.5, color: 'var(--ink-muted)' }}>brel.cc</span>
        </nav>
      </header>

      <main id="top">
        <section className="brel-landing-container brel-landing-hero">
          <div>
            <div className="brel-landing-eyebrow">For Shopify stores and social creators</div>
            <h1 className="brel-landing-title">Know which post actually made the sale.</h1>
            <p className="brel-landing-sub">
              Put a short brel.cc link or your own brand link in Reels, TikTok bios, emails, and box inserts. See
              every Shopify order and Stripe sale tied to the exact post that drove it.
            </p>

            <div className="brel-demo-card" aria-label="Interactive story preview">
              <div className="brel-demo-head">
                <strong style={{ fontSize: 14.5 }}>See what happens after a follower taps</strong>
                <span className="brel-demo-badge">Interactive preview · Sample numbers</span>
              </div>

              <div className="brel-channel-pills" role="tablist" aria-label="Sample channel">
                {(Object.keys(CHANNELS) as ChannelKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={channel === key}
                    className={`brel-ch-btn ${channel === key ? 'active' : ''}`}
                    onClick={() => setChannel(key)}
                  >
                    {CHANNELS[key].label}
                  </button>
                ))}
              </div>

              <div className="brel-trace-grid">
                <div className="brel-trace-step">
                  <span className="brel-trace-label">1. Link shared</span>
                  <span className="brel-trace-main mono">{activeChannel.link}</span>
                  <span className="brel-trace-sub">{activeChannel.source}</span>
                </div>
                <div className="brel-trace-step">
                  <span className="brel-trace-label">2. Follower buys later</span>
                  <span className="brel-trace-main">{activeChannel.follow}</span>
                  <span className="brel-trace-sub">{activeChannel.followSub}</span>
                </div>
                <div className="brel-trace-step final">
                  <span className="brel-trace-label">3. Net sale shown</span>
                  <span className="brel-trace-main mono">{activeChannel.net}</span>
                  <span className="brel-trace-sub">{activeChannel.payout}</span>
                </div>
              </div>

              <div className="brel-demo-foot">
                <span>Sample checkout flow. Connect Shopify or Stripe to see your store sales.</span>
                <span className="mono">{activeChannel.outcome}</span>
              </div>
            </div>
          </div>

          <aside className="brel-signup-card" aria-label="Account signup">
            {authMode === 'misconfigured' ? (
              <div style={{ display: 'grid', gap: 10 }}>
                <span className="status-badge red" style={{ alignSelf: 'flex-start' }}>
                  Setup Needed
                </span>
                <p style={{ margin: 0, fontSize: 14, color: 'var(--danger-ink)' }}>
                  Sign in is not finished being set up on this site yet. Please contact the site owner.
                </p>
              </div>
            ) : authMode === 'cloudflare-access' ? (
              <div style={{ display: 'grid', gap: 14 }}>
                <div>
                  <h2>Sign in securely</h2>
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-secondary)' }}>
                    Protected with two step sign in to keep your store data safe.
                  </p>
                </div>
                <button className="brel-google-btn" type="button" onClick={() => window.location.reload()}>
                  <ShieldCheck size={16} />
                  Continue to Sign In
                </button>
              </div>
            ) : (
              <>
                <div>
                  <h2 id="auth-heading">
                    {mode === 'signup' ? 'Start your 14 day free trial' : 'Welcome back'}
                  </h2>
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-secondary)' }}>
                    {mode === 'signup'
                      ? 'Pay $0 today. Cancel in one click anytime before day 14.'
                      : 'Sign in to check your links and latest sales.'}
                  </p>
                </div>

                <div className="brel-tab-switch" role="tablist" aria-label="Account mode">
                  <button
                    id="auth-tab-signup"
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signup'}
                    className={`brel-tab-btn ${mode === 'signup' ? 'active' : ''}`}
                    onClick={() => {
                      setMode('signup');
                      setOtpStep('request');
                      setOtpCode('');
                      setError(null);
                    }}
                  >
                    Create account
                  </button>
                  <button
                    id="auth-tab-signin"
                    type="button"
                    role="tab"
                    aria-selected={mode === 'signin'}
                    className={`brel-tab-btn ${mode === 'signin' ? 'active' : ''}`}
                    onClick={() => {
                      setMode('signin');
                      setOtpStep('request');
                      setOtpCode('');
                      setError(null);
                    }}
                  >
                    Sign in
                  </button>
                </div>

                {(error || connectionError) && (
                  <div
                    role="alert"
                    style={{
                      border: '1px solid var(--danger-ink)',
                      borderRadius: 10,
                      padding: '10px 12px',
                      background: 'rgba(153, 27, 27, 0.06)',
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
                    <a id="oauth-google-btn" className="brel-google-btn" href="/api/auth/oauth/google/start">
                      <span className="brel-google-badge">G</span>
                      <span>Continue with Google</span>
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
                      {busy === 'passkey' ? 'Waiting for Passkey…' : 'Sign in with Face ID / Passkey'}
                    </button>
                  )}
                </div>

                <div className="brel-divider">or continue with email</div>

                <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 11 }}>
                  {emailCodeEnabled && emailMethod === 'code' && otpStep === 'verify' ? (
                    <>
                      <div
                        style={{
                          padding: '10px 12px',
                          borderRadius: 10,
                          background: 'var(--emerald-bg)',
                          color: 'var(--emerald)',
                          fontSize: 13,
                          lineHeight: 1.45,
                        }}
                      >
                        We sent a 6 digit code to <strong>{email}</strong>. Enter it within 10 minutes.
                      </div>
                      <div className="field-group">
                        <label className="field-label" htmlFor="auth-otp-code">
                          6 digit sign in code
                        </label>
                        <input
                          id="auth-otp-code"
                          className="input mono"
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          required
                          maxLength={6}
                          placeholder="123456"
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          style={{ textAlign: 'center', fontSize: 22, letterSpacing: '0.28em', fontWeight: 700 }}
                        />
                      </div>
                      <button id="auth-otp-verify-btn" className="brel-submit-btn" type="submit" disabled={busy !== null}>
                        {busy === 'email' ? 'Checking code…' : 'Verify and continue'}
                      </button>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                        <button
                          type="button"
                          onClick={() => {
                            setOtpStep('request');
                            setOtpCode('');
                            setError(null);
                          }}
                          style={{
                            border: 0,
                            background: 'transparent',
                            color: 'var(--emerald)',
                            fontSize: 12.5,
                            fontWeight: 600,
                            padding: 0,
                            cursor: 'pointer',
                          }}
                        >
                          Send a new code
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOtpStep('request');
                            setOtpCode('');
                            setEmail('');
                            setError(null);
                          }}
                          style={{
                            border: 0,
                            background: 'transparent',
                            color: 'var(--ink-muted)',
                            fontSize: 12.5,
                            padding: 0,
                            cursor: 'pointer',
                          }}
                        >
                          Use a different email
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      {mode === 'signup' && (
                        <div className="field-group">
                          <label className="field-label" htmlFor="auth-name">
                            Your name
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
                          placeholder="you@yourstore.com"
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          autoComplete="email"
                        />
                      </div>

                      {(!emailCodeEnabled || emailMethod === 'password') && (
                        <div className="field-group">
                          <label className="field-label" htmlFor="auth-password">
                            Password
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
                      )}

                      {turnstileSiteKey?.trim() && (
                        <div ref={turnstileRef} style={{ minHeight: 65, display: 'flex', justifyContent: 'center' }} />
                      )}

                      <button id="auth-submit-btn" className="brel-submit-btn" type="submit" disabled={busy !== null}>
                        {emailCodeEnabled && emailMethod === 'code'
                          ? busy === 'email'
                            ? 'Sending code…'
                            : 'Email me a 6 digit code'
                          : busy === 'email'
                            ? mode === 'signup'
                              ? 'Creating account…'
                              : 'Signing in…'
                            : mode === 'signup'
                              ? 'Start 14 day free trial'
                              : 'Sign in'}
                      </button>

                      {emailCodeEnabled && (
                        <button
                          id="auth-toggle-email-method"
                          type="button"
                          onClick={() => {
                            setEmailMethod((prev) => (prev === 'code' ? 'password' : 'code'));
                            setOtpStep('request');
                            setOtpCode('');
                            setError(null);
                          }}
                          style={{
                            border: 0,
                            background: 'transparent',
                            color: 'var(--ink-secondary)',
                            fontSize: 12.5,
                            fontWeight: 600,
                            padding: '2px 0',
                            cursor: 'pointer',
                            textDecoration: 'underline',
                            justifySelf: 'center',
                          }}
                        >
                          {emailMethod === 'code' ? 'Use password instead' : 'Use 6 digit email code instead'}
                        </button>
                      )}
                    </>
                  )}
                </form>

                <div className="brel-trust-strip">
                  <span>Pay $0 today for 14 full days</span>
                  <span>Full Shopify and Stripe sales tracking included</span>
                  <span>Personal or store email welcome · Cancel anytime</span>
                </div>

                <p style={{ margin: 0, fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center', lineHeight: 1.45 }}>
                  By continuing, you agree to Brel&apos;s{' '}
                  <a href="/terms" style={{ color: 'var(--ink-secondary)', textDecoration: 'underline' }}>
                    Terms
                  </a>{' '}
                  and{' '}
                  <a href="/privacy" style={{ color: 'var(--ink-secondary)', textDecoration: 'underline' }}>
                    Privacy Policy
                  </a>
                  .
                </p>
              </>
            )}
          </aside>
        </section>

        <section id="stories" className="brel-band">
          <div className="brel-landing-container">
            <div className="brel-section-top">
              <div>
                <h2>Built for how you actually sell.</h2>
                <p>Switch roles to see the everyday problems Brel clears up with real order numbers.</p>
              </div>
              <div className="brel-role-switch" role="tablist" aria-label="Choose your role">
                <button
                  type="button"
                  role="tab"
                  aria-selected={role === 'shopify'}
                  className={`brel-role-btn ${role === 'shopify' ? 'active' : ''}`}
                  onClick={() => setRole('shopify')}
                >
                  For Shopify owners
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={role === 'creators'}
                  className={`brel-role-btn ${role === 'creators' ? 'active' : ''}`}
                  onClick={() => setRole('creators')}
                >
                  For social creators
                </button>
              </div>
            </div>

            <div className="brel-story-grid">
              {STORIES[role].map((card) => (
                <article key={card.title} className="brel-story-card">
                  <span className="brel-demo-badge">{card.badge}</span>
                  <h3>{card.title}</h3>
                  <div className="brel-ui-mini">
                    {card.rows.map(([k, v, em]) => (
                      <div key={k} className="brel-ui-row">
                        {em ? (
                          <>
                            <strong>{k}</strong>
                            <strong className="mono" style={{ color: 'var(--emerald)' }}>
                              {v}
                            </strong>
                          </>
                        ) : (
                          <>
                            <span>{k}</span>
                            <span className="mono">{v}</span>
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                  <p>{card.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="try" className="brel-band">
          <div className="brel-landing-container">
            <div className="brel-section-head">
              <h2>Try a clean brand link right now.</h2>
              <p>Type any product page and short link name to preview your link and printable QR code before signing up.</p>
            </div>

            <div className="brel-builder-grid">
              <div className="brel-panel">
                <div className="field-group">
                  <label className="field-label" htmlFor="landing-dest-input">
                    Your store or product page
                  </label>
                  <input
                    id="landing-dest-input"
                    className="input"
                    type="text"
                    value={destInput}
                    onChange={(e) => {
                      setDestInput(e.target.value);
                      setCopyStatus('');
                    }}
                  />
                </div>
                <div className="field-group">
                  <span className="field-label">Choose your link style</span>
                  <div className="brel-domain-toggle">
                    {(['brel.cc', 'go.yourstore.com'] as const).map((dom) => (
                      <button
                        key={dom}
                        type="button"
                        className={`brel-dom-btn ${selectedDomain === dom ? 'active' : ''}`}
                        onClick={() => {
                          setSelectedDomain(dom);
                          setCopyStatus('');
                        }}
                      >
                        {dom}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="landing-name-input">
                    Short link name
                  </label>
                  <input
                    id="landing-name-input"
                    className="input"
                    type="text"
                    maxLength={24}
                    value={shortName}
                    onChange={(e) => {
                      setShortName(e.target.value);
                      setCopyStatus('');
                    }}
                  />
                </div>
              </div>

              <div className="brel-output-card">
                <div style={{ display: 'grid', gap: 10, minWidth: 0, flex: 1 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--ink-muted)' }}>
                    Preview link card
                  </span>
                  <div className="mono" style={{ fontSize: '1.35rem', fontWeight: 700, color: 'var(--emerald)', wordBreak: 'break-word' }}>
                    {previewShort}
                  </div>
                  <div className="mono" style={{ fontSize: 12.5, color: 'var(--ink-secondary)', wordBreak: 'break-word' }}>
                    Sends shoppers to https://{cleanDest}
                  </div>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => void handleCopyPreview()}>
                      Copy preview
                    </button>
                    {copyStatus && (
                      <span style={{ fontSize: 12.5, color: 'var(--emerald)', fontWeight: 600 }}>{copyStatus}</span>
                    )}
                  </div>
                </div>
                {qrSvg && (
                  <div
                    className="brel-qr-box"
                    aria-label="Sample QR code preview"
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                )}
              </div>
            </div>
          </div>
        </section>

        <section className="brel-band">
          <div className="brel-landing-container">
            <div className="brel-section-head">
              <h2>Why stores switch from click counters.</h2>
              <p>Everything needed to tie posts, emails, and creator partnerships directly to paid revenue.</p>
            </div>

            <div className="brel-facts-grid">
              <div className="brel-fact-card">
                <strong>Your own brand domain</strong>
                <span>Start on brel.cc in seconds, or use go.yourstore.com with automatic HTTPS included.</span>
              </div>
              <div className="brel-fact-card">
                <strong>Real sales, after tax</strong>
                <span>Connects directly to Shopify or Stripe so taxes and refunds come out automatically.</span>
              </div>
              <div className="brel-fact-card">
                <strong>All time sales history</strong>
                <span>Keep every click, order, and repeat renewal forever, with an adjustable click window up to 1 year.</span>
              </div>
              <div className="brel-fact-card">
                <strong>Fair monthly price</strong>
                <span>Try everything free for 14 days, then $24/mo billed yearly instead of $90/mo.</span>
              </div>
            </div>
          </div>
        </section>

        <section id="pricing" className="brel-band">
          <div className="brel-landing-container">
            <div className="brel-section-top">
              <div>
                <h2>Two simple plans. Both start with a 14 day free trial.</h2>
                <p>Pay $0 today with full Shopify and Stripe tracking. Cancel anytime before day 14.</p>
              </div>
              <div className="brel-role-switch" role="tablist" aria-label="Billing cycle">
                <button
                  type="button"
                  role="tab"
                  aria-selected={billingCycle === 'yearly'}
                  className={`brel-role-btn ${billingCycle === 'yearly' ? 'active' : ''}`}
                  onClick={() => setBillingCycle('yearly')}
                >
                  Yearly · Save 17%
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={billingCycle === 'monthly'}
                  className={`brel-role-btn ${billingCycle === 'monthly' ? 'active' : ''}`}
                  onClick={() => setBillingCycle('monthly')}
                >
                  Monthly
                </button>
              </div>
            </div>

            <div className="pricing-grid-2">
              <div className="brel-price-card featured">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong>Pro</strong>
                  <span style={{ fontSize: 11.5, fontWeight: 700, color: 'var(--emerald)', background: 'var(--emerald-bg)', padding: '3px 9px', borderRadius: 999 }}>
                    Most popular
                  </span>
                </div>
                <div className="brel-price-amount">
                  {billingCycle === 'yearly' ? '$24' : '$29'}{' '}
                  <span className="brel-price-period">
                    {billingCycle === 'yearly' ? 'per month billed yearly ($288/yr)' : 'per month'}
                  </span>
                </div>
                <ul className="brel-price-list">
                  <li>14 day free trial · $0 due today</li>
                  <li>25,000 included clicks every month (never stops during a spike)</li>
                  <li>Your own brand domain with automatic HTTPS</li>
                  <li>Shopify and Stripe net sales after tax and refunds</li>
                  <li>All time sales history, lifetime renewals, and shareable partner reports</li>
                </ul>
              </div>

              <div className="brel-price-card">
                <strong>Studio</strong>
                <div className="brel-price-amount">
                  {billingCycle === 'yearly' ? '$65' : '$79'}{' '}
                  <span className="brel-price-period">
                    {billingCycle === 'yearly' ? 'per month billed yearly ($780/yr)' : 'per month'}
                  </span>
                </div>
                <ul className="brel-price-list">
                  <li>14 day free trial · $0 due today</li>
                  <li>250,000 included clicks every month (never stops during a spike)</li>
                  <li>Up to 5 custom brand domains and team access</li>
                  <li>Everything in Pro with all time history and higher order volume</li>
                  <li>Priority email support</li>
                </ul>
              </div>
            </div>

            <div className="brel-compare-bar">
              <span>
                <strong>Tracking never stops during a viral spike.</strong> Links stay live and every sale still counts.
                Need 1M+ clicks a month or more custom domains? Ask about Scale plans.
              </span>
              <a href="mailto:support@getbrel.com?subject=Brel%20Scale%20Plan" style={{ color: 'var(--emerald)', fontWeight: 700, textDecoration: 'none' }}>
                Contact Scale sales
              </a>
            </div>

            <div className="brel-compare-bar" style={{ marginTop: 12 }}>
              <span>
                <strong>Why no free forever plan:</strong> Keeping spammers and bots off brel.cc protects link trust
                and speed for real stores and creators.
              </span>
              <a href="#top" style={{ color: 'var(--emerald)', fontWeight: 700, textDecoration: 'none' }}>
                Start 14 day trial
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="brel-landing-footer">
        <div className="brel-landing-container brel-footer-inner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <BrelWordmark height={18} />
            <span>getbrel.com · brel.cc</span>
          </div>
          <nav aria-label="Legal and support" style={{ display: 'flex', gap: 18, flexWrap: 'wrap' }}>
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
            <a href="mailto:support@getbrel.com">support@getbrel.com</a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
