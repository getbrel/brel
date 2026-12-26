import { startAuthentication } from '@simplewebauthn/browser';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, Check, Fingerprint, Play, ShieldCheck, X } from 'lucide-react';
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
import { BrelMark, BrelWordmark } from './BrelMark.js';
import { BentoShowcase } from './landing/BentoShowcase.js';
import { HeroStage } from './landing/HeroStage.js';
import { ScrollStory } from './landing/ScrollStory.js';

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

const INTEGRATIONS = [
  'Stripe Checkout',
  'Stripe Billing',
  'Payment Links',
  'Meta CAPI',
  'Google Ads',
  'Wise & PayPal CSV',
  '2026 1099-NEC',
];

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
    if (typeof window !== 'undefined' && window.location.pathname === '/login') return 'signin';
    if (typeof window !== 'undefined' && window.location.pathname === '/signup') return 'signup';
    try {
      return window.localStorage.getItem('brel_has_account') === '1' ? 'signin' : 'signup';
    } catch {
      return 'signup';
    }
  });
  const [authModalOpen, setAuthModalOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.location.pathname === '/login' || window.location.pathname === '/signup';
  });
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);
  const [heroEmail, setHeroEmail] = useState('');
  const [billingCycle, setBillingCycle] = useState<'yearly' | 'monthly'>('yearly');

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

  const rootRef = useRef<HTMLDivElement | null>(null);
  const turnstileRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);

  // Scroll progress CSS custom properties (--scroll-p, --hero-p) + lightweight reveals
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let rafId = 0;
    const updateScrollVars = () => {
      rafId = 0;
      const y = window.scrollY || 0;
      const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const scrollP = Math.min(1, Math.max(0, y / maxScroll));
      const heroP = Math.min(1, Math.max(0, y / 380));
      root.style.setProperty('--scroll-p', scrollP.toFixed(4));
      root.style.setProperty('--hero-p', heroP.toFixed(4));
    };

    const onScroll = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updateScrollVars);
    };

    updateScrollVars();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    const revealEls = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'));
    let obs: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== 'undefined') {
      obs = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              entry.target.classList.add('is-visible');
              obs?.unobserve(entry.target);
            }
          }
        },
        { threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
      );
      for (const el of revealEls) obs.observe(el);
    } else {
      for (const el of revealEls) el.classList.add('is-visible');
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      obs?.disconnect();
    };
  }, []);

  // Close auth or walkthrough modal on Escape
  useEffect(() => {
    if (!authModalOpen && !walkthroughOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAuthModalOpen(false);
        setWalkthroughOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [authModalOpen, walkthroughOpen]);

  // Explicit Turnstile mount / cleanup across inline <-> modal switching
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
  }, [turnstileSiteKey, authMode, authModalOpen, otpStep, emailMethod]);

  function openAuth(nextMode: 'signin' | 'signup', prefillEmail?: string) {
    setMode(nextMode);
    setOtpStep('request');
    setOtpCode('');
    setError(null);
    if (prefillEmail && prefillEmail.trim()) {
      setEmail(prefillEmail.trim());
    }
    setAuthModalOpen(true);
  }

  function resetTurnstile() {
    setTurnstileToken('');
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {}
    }
  }

  function handleHeroQuickStart(e: FormEvent) {
    e.preventDefault();
    openAuth('signup', heroEmail);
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

  // Single auth card instance (mounted in modal when open, otherwise inline inside #start)
  const authCardElement = (
    <div className="lp-auth-card" aria-label="Account signup">
      {authMode === 'misconfigured' ? (
        <div className="lp-auth-state">
          <span className="lp-status-danger">Setup Needed</span>
          <p>Sign in is not finished being set up on this site yet. Please contact the site owner.</p>
        </div>
      ) : authMode === 'cloudflare-access' ? (
        <div className="lp-auth-state">
          <h2>Sign in securely</h2>
          <p>Protected with two-step sign in to keep your store data safe.</p>
          <button className="lp-oauth-btn" type="button" onClick={() => window.location.reload()}>
            <ShieldCheck size={16} />
            Continue to Sign In
          </button>
        </div>
      ) : (
        <>
          <div className="lp-auth-header">
            <h2 id="auth-heading">
              {mode === 'signup' ? 'Start your 14-day free trial' : 'Welcome back'}
            </h2>
            <p>
              {mode === 'signup'
                ? 'Pay $0 today. Cancel in one click before day 14.'
                : 'Sign in to check your campaigns and payouts.'}
            </p>
          </div>

          <div className="lp-auth-tabs" role="tablist" aria-label="Account mode">
            <button
              id="auth-tab-signup"
              type="button"
              role="tab"
              aria-selected={mode === 'signup'}
              className={mode === 'signup' ? 'active' : ''}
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
              className={mode === 'signin' ? 'active' : ''}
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
            <div role="alert" className="lp-auth-error">
              <span>{error || connectionError}</span>
              {connectionError && !error && onRetryConnection && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ justifySelf: 'start' }}
                  onClick={() => void handleRetryConnection()}
                  disabled={retrying || busy !== null}
                >
                  {retrying ? 'Checking...' : 'Retry connection'}
                </button>
              )}
            </div>
          )}

          <div className="lp-oauth-stack">
            {oauthProviders?.google !== false && (
              <a id="oauth-google-btn" className="lp-oauth-btn" href="/api/auth/oauth/google/start">
                <span className="lp-google-g">G</span>
                <span>Continue with Google</span>
              </a>
            )}
            {mode === 'signin' && (
              <button
                id="passkey-login-btn"
                type="button"
                className="lp-oauth-btn secondary"
                disabled={busy !== null}
                onClick={() => void handlePasskeySignIn()}
              >
                <Fingerprint size={16} />
                <span>{busy === 'passkey' ? 'Waiting for Passkey...' : 'Sign in with Face ID / Passkey'}</span>
              </button>
            )}
          </div>

          <div className="lp-auth-divider">or continue with email</div>

          <form onSubmit={handleSubmit} className="lp-auth-form">
            {emailCodeEnabled && emailMethod === 'code' && otpStep === 'verify' ? (
              <>
                <div className="lp-otp-banner">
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
                <button id="auth-otp-verify-btn" className="lp-auth-submit" type="submit" disabled={busy !== null}>
                  {busy === 'email' ? 'Checking code...' : 'Verify and continue'}
                </button>
                <div className="lp-otp-links">
                  <button
                    type="button"
                    onClick={() => {
                      setOtpStep('request');
                      setOtpCode('');
                      setError(null);
                    }}
                  >
                    Send a new code
                  </button>
                  <button
                    type="button"
                    className="muted"
                    onClick={() => {
                      setOtpStep('request');
                      setOtpCode('');
                      setEmail('');
                      setError(null);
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
                    placeholder="founder@yourapp.com"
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

                <button id="auth-submit-btn" className="lp-auth-submit" type="submit" disabled={busy !== null}>
                  {emailCodeEnabled && emailMethod === 'code'
                    ? busy === 'email'
                      ? 'Sending code...'
                      : 'Email me a 6 digit code'
                    : busy === 'email'
                      ? mode === 'signup'
                        ? 'Creating account...'
                        : 'Signing in...'
                      : mode === 'signup'
                        ? 'Start 14-day free trial'
                        : 'Sign in'}
                </button>

                {emailCodeEnabled && (
                  <button
                    id="auth-toggle-email-method"
                    type="button"
                    className="lp-auth-toggle-method"
                    onClick={() => {
                      setEmailMethod((prev) => (prev === 'code' ? 'password' : 'code'));
                      setOtpStep('request');
                      setOtpCode('');
                      setError(null);
                    }}
                  >
                    {emailMethod === 'code' ? 'Use password instead' : 'Use 6 digit email code instead'}
                  </button>
                )}
              </>
            )}
          </form>

          <p className="lp-auth-legal">
            By continuing, you agree to Brel&apos;s <a href="/terms">Terms</a> and <a href="/privacy">Privacy Policy</a>.
          </p>
        </>
      )}
    </div>
  );

  return (
    <div ref={rootRef} className="lp-root">
      {/* Founding 25 Lock-In Ribbon */}
      <div className="lp-founding-bar">
        <span>
          Founding 25 Lock-In: Lock $24/mo forever
          <span className="lp-hide-mobile"> before Pro moves to $49/mo</span>
          {' '}· 25 spots
        </span>
        <a href="#pricing">Claim spot</a>
      </div>

      {/* Act 1: Sticky Glass Navigation */}
      <header className="lp-nav-wrap">
        <div className="lp-container lp-nav">
          <a href="#top" className="lp-brand" aria-label="brel home">
            <BrelMark size={24} />
            <BrelWordmark height={20} color="#171614" />
          </a>

          <nav className="lp-nav-links" aria-label="Primary">
            <a href="#story">How it works</a>
            <a href="#calculator">Savings</a>
            <a href="#pricing">Pricing</a>
            <a href="/docs">Docs</a>
          </nav>

          <div className="lp-nav-actions">
            <button
              id="nav-signin-btn"
              type="button"
              className="lp-nav-signin"
              onClick={() => openAuth('signin')}
            >
              Sign in
            </button>
            <button
              id="nav-cta-btn"
              type="button"
              className="lp-btn-primary sm"
              onClick={() => openAuth('signup')}
            >
              Start free trial
            </button>
          </div>
        </div>
        <div className="lp-scroll-progress" aria-hidden="true" />
      </header>

      <main id="top">
        {/* Act 2: Editorial Hero */}
        <section className="lp-hero">
          <div className="lp-hero-bg" aria-hidden="true" />
          <div className="lp-hero-grid-lines" aria-hidden="true" />

          <div className="lp-container lp-hero-inner">
            <div className="lp-hero-badge">
              <span className="lp-live-dot" />
              <span>Affiliate tracking for Stripe</span>
            </div>

            <h1 className="lp-hero-title">
              Stripe affiliate tracking
              <br />
              <em>with zero revenue caps.</em>
            </h1>

            <p className="lp-hero-sub">
              Track trials, Stripe renewals, promo codes, and ad clicks. Flat $24/mo pricing with unlimited partner revenue and 0% Brel payout fees.
            </p>

            <form className="lp-hero-cta-pill" onSubmit={handleHeroQuickStart}>
              <input
                id="hero-email-input"
                type="email"
                aria-label="Work email"
                placeholder="founder@yourapp.com"
                value={heroEmail}
                onChange={(e) => setHeroEmail(e.target.value)}
              />
              <button id="hero-cta-btn" type="submit" className="lp-btn-primary">
                <span>Start 14-day trial</span>
                <ArrowRight size={15} />
              </button>
            </form>

            <div className="lp-hero-trust-row">
              <p className="lp-hero-trust mono">14-day free trial ($0 today) · Cancel in 1 click</p>
              <button
                id="hero-walkthrough-btn"
                type="button"
                className="lp-walkthrough-btn"
                onClick={() => setWalkthroughOpen(true)}
              >
                <Play size={11} />
                <span>90s Stripe setup</span>
              </button>
            </div>
            <p className="lp-fit-note">
              Built for curated programs (3 to 40 partners) paying via Wise, PayPal, or bank ACH CSV.
            </p>

            <HeroStage />
          </div>

          {/* Native integration strip */}
          <div className="lp-container lp-integrations" aria-label="Supported integrations">
            <span className="lp-int-label mono">Connects with</span>
            <div className="lp-int-list">
              {INTEGRATIONS.map((item) => (
                <span key={item} className="lp-int-item">
                  {item}
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Act 3: Scroll-Driven Story Cinema */}
        <ScrollStory />

        {/* Act 4: Deep Forest Obsidian Bento Showcase */}
        <BentoShowcase />

        {/* Act 5: Pricing */}
        <section id="pricing" className="lp-section lp-pricing-section">
          <div className="lp-container">
            <div className="lp-pricing-head" data-reveal>
              <div>
                <span className="lp-eyebrow">Pricing</span>
                <h2 className="lp-h2">Flat pricing. Zero revenue caps.</h2>
                <p className="lp-sub">Unlimited affiliates, unlimited partner revenue, and 0% Brel payout fees on every plan.</p>
              </div>

              <div className="lp-cycle-toggle" role="tablist" aria-label="Billing cycle">
                <button
                  id="price-tab-yearly"
                  type="button"
                  role="tab"
                  aria-selected={billingCycle === 'yearly'}
                  className={billingCycle === 'yearly' ? 'active' : ''}
                  onClick={() => setBillingCycle('yearly')}
                >
                  Yearly · Save 17%
                </button>
                <button
                  id="price-tab-monthly"
                  type="button"
                  role="tab"
                  aria-selected={billingCycle === 'monthly'}
                  className={billingCycle === 'monthly' ? 'active' : ''}
                  onClick={() => setBillingCycle('monthly')}
                >
                  Monthly
                </button>
              </div>
            </div>

            <div className="lp-pricing-grid">
              <article className="lp-price-card featured" data-reveal>
                <div className="lp-price-top">
                  <strong>Pro</strong>
                  <span className="lp-pop-pill">Founding 25 Lock-In</span>
                </div>
                <div className="lp-price-num">
                  <span id="price-pro-amt" className="mono">
                    {billingCycle === 'yearly' ? '$24' : '$29'}
                  </span>
                  <s className="lp-price-strike mono">
                    {billingCycle === 'yearly' ? '$39' : '$49'}
                  </s>
                  <small>
                    {billingCycle === 'yearly'
                      ? '/mo forever ($288/yr · standard $39/mo)'
                      : '/mo forever (standard $49/mo)'}
                  </small>
                </div>
                <p className="lp-price-desc">For SaaS apps, AI tools, paid communities, and digital products running affiliates on Stripe.</p>
                <ul className="lp-price-features">
                  <li><Check size={15} /> 1 workspace · 1 custom brand domain</li>
                  <li><Check size={15} /> 25,000 clicks/mo · unlimited affiliates &amp; revenue</li>
                  <li><Check size={15} /> Stripe Checkout, Payment Links, $0 trials &amp; renewals</li>
                  <li><Check size={15} /> Hijack Guard holds, refund &amp; dispute clawbacks</li>
                  <li><Check size={15} /> Live partner portals + Wise, PayPal, ACH &amp; 1099 CSVs</li>
                </ul>
                <button
                  type="button"
                  className="lp-btn-primary full"
                  onClick={() => openAuth('signup')}
                >
                  Start 14-day free trial
                </button>
              </article>

              <article className="lp-price-card" data-reveal>
                <div className="lp-price-top">
                  <strong>Studio</strong>
                  <span className="lp-muted-pill">Ads &amp; High Volume</span>
                </div>
                <div className="lp-price-num">
                  <span id="price-studio-amt" className="mono">
                    {billingCycle === 'yearly' ? '$65' : '$79'}
                  </span>
                  <s className="lp-price-strike mono">
                    {billingCycle === 'yearly' ? '$79' : '$99'}
                  </s>
                  <small>
                    {billingCycle === 'yearly' ? '/mo billed yearly ($780/yr)' : '/mo billed monthly'}
                  </small>
                </div>
                <p className="lp-price-desc">For Stripe businesses running paid Meta and Google ads alongside their partner program.</p>
                <ul className="lp-price-features">
                  <li><Check size={15} /> 1 workspace · up to 5 custom brand domains</li>
                  <li><Check size={15} /> 250,000 clicks/mo · unlimited affiliates &amp; revenue</li>
                  <li><Check size={15} /> Everything in Pro</li>
                  <li><Check size={15} /> Server-side Meta Conversions API for Stripe purchases</li>
                  <li><Check size={15} /> Refund-adjusted Google Ads CSV + priority support</li>
                </ul>
                <button
                  type="button"
                  className="lp-btn-secondary full"
                  onClick={() => openAuth('signup')}
                >
                  Start 14-day free trial
                </button>
              </article>
            </div>

            <div className="lp-honesty-strip" data-reveal>
              <div className="lp-honesty-row">
                <span>No affiliate revenue caps. Spikes never pause tracking.</span>
                <span className="lp-dot-sep" aria-hidden="true">·</span>
                <span>14-day trial ($0 today, card required, cancel in 1 click).</span>
              </div>
              <a href="mailto:support@getbrel.com?subject=Brel%20Multi-Workspace%20Pricing">Running multiple products or client accounts? Ask about multi-workspace pricing</a>
            </div>
          </div>
        </section>

        {/* Closing Conversion Band */}
        <section id="start" className="lp-closing-section">
          <div className="lp-container lp-closing-grid">
            <div className="lp-closing-copy" data-reveal>
              <span className="lp-eyebrow">Start tracking</span>
              <h2 className="lp-h2 lp-closing-h2">
                Keep your Stripe revenue. Skip the platform rake.
              </h2>
              <p className="lp-sub">
                Connect Stripe in two minutes and track every trial, renewal, promo code, and ad click.
              </p>
              <ul className="lp-closing-checks">
                <li><Check size={15} /> Works with Stripe Checkout, Billing, and Payment Links</li>
                <li><Check size={15} /> Unlimited affiliates and partner revenue · 0% Brel payout fee</li>
                <li><Check size={15} /> Built in Ontario, Canada by Hafeez Haq · support@getbrel.com</li>
              </ul>
              <p className="lp-founder-note">
                Reply to your welcome email and I will help connect your Stripe key personally.
              </p>
            </div>

            <div className="lp-closing-dock">
              {authModalOpen ? (
                <div className="lp-dock-placeholder">
                  <BrelMark size={32} />
                  <h3>Signup window is open</h3>
                  <p>Finish creating your account in the open form above.</p>
                  <button
                    type="button"
                    className="lp-btn-secondary"
                    onClick={() => setAuthModalOpen(false)}
                  >
                    Show form here instead
                  </button>
                </div>
              ) : (
                authCardElement
              )}
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-container lp-footer-inner">
          <div className="lp-footer-brand">
            <BrelWordmark height={18} color="#171614" />
            <span className="mono">getbrel.com</span>
          </div>
          <nav className="lp-footer-links" aria-label="Footer">
            <a href="/docs">Docs</a>
            <a href="/vs/rewardful">vs Rewardful</a>
            <a href="/vs/tolt">vs Tolt</a>
            <a href="/vs/dub">vs Dub</a>
            <a href="/terms">Terms</a>
            <a href="/privacy">Privacy</a>
            <a href="mailto:support@getbrel.com">support@getbrel.com</a>
          </nav>
        </div>
      </footer>

      {/* 90-Second Stripe Setup Walkthrough Modal */}
      {walkthroughOpen && (
        <div
          id="lp-walkthrough-modal"
          className="lp-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="90-second Stripe setup overview"
          onClick={(e) => {
            if (e.target === e.currentTarget) setWalkthroughOpen(false);
          }}
        >
          <div className="lp-modal-panel lp-auth-card">
            <button
              type="button"
              className="lp-modal-close"
              aria-label="Close walkthrough overview"
              onClick={() => setWalkthroughOpen(false)}
            >
              <X size={18} />
            </button>
            <div className="lp-auth-header">
              <h2>90-second Stripe setup</h2>
              <p>Connect Stripe read-only before adding a card. Live walkthrough video coming at launch.</p>
            </div>
            <div className="lp-walkthrough-list">
              <div className="lp-walkthrough-item">
                <span className="lp-wt-time mono">0:00</span>
                <div>
                  <strong>Paste read-only Stripe Restricted Key</strong>
                  <p>5 read permissions pre-checked in Stripe. Never touches payouts or customer cards.</p>
                </div>
              </div>
              <div className="lp-walkthrough-item">
                <span className="lp-wt-time mono">0:32</span>
                <div>
                  <strong>Add partner link + Hijack Guard</strong>
                  <p>Organic YouTube and podcast codes pass through. Paid-ad conflicts hold for review.</p>
                </div>
              </div>
              <div className="lp-walkthrough-item">
                <span className="lp-wt-time mono">1:05</span>
                <div>
                  <strong>Export Wise, PayPal, or bank ACH CSV</strong>
                  <p>Pull cleared balances plus your 2026 $2,000 1099-NEC summary with $0 Brel markup.</p>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="lp-btn-primary"
                style={{ flex: '1 1 180px' }}
                onClick={() => {
                  setWalkthroughOpen(false);
                  openAuth('signup', heroEmail);
                }}
              >
                <span>Start 14-day trial</span>
                <ArrowRight size={15} />
              </button>
              <a href="/docs" className="lp-btn-secondary">
                Read /docs
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Frosted-Glass Auth Modal (mounts single authCardElement when triggered) */}
      {authModalOpen && (
        <div
          id="lp-auth-modal"
          className="lp-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Account access"
          onClick={(e) => {
            if (e.target === e.currentTarget) setAuthModalOpen(false);
          }}
        >
          <div className="lp-modal-panel">
            <button
              id="lp-modal-close"
              type="button"
              className="lp-modal-close"
              aria-label="Close sign in dialog"
              onClick={() => setAuthModalOpen(false)}
            >
              <X size={18} />
            </button>
            {authCardElement}
          </div>
        </div>
      )}
    </div>
  );
}
